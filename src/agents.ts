// How agents find the boards with no setup: a fixed launcher for the docket CLI in the store
// (`<store>/bin/docket`), and a user-level Claude skill (`~/.claude/skills/orca-docket/SKILL.md`)
// that sends an agent to `docket prime`. The worker writes both when it starts (src/worker.ts).
// Only Node's own modules here, so a script can load this file outside Orca.
import { createHash, randomBytes } from 'node:crypto'
import {
  chmodSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmdirSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join, sep } from 'node:path'

/** The launcher: the one path agents and prompts name, whichever folder the plugin is loaded from. */
export const launcherPath = (store: string): string => join(store, 'bin', 'docket')

/** A word the shell takes as it is. */
const quoted = (s: string): string => `'${s.replace(/'/g, `'\\''`)}'`

/** The launcher's text: runs `cli` with every argument, or says the CLI is missing and exits 1.
 * `store`, for a store other than the default, is the one the CLI reads unless DOCKET_HOME names another. */
export function launcherText(cli: string, store?: string): string {
  const lines = [
    '#!/bin/sh',
    '# The docket CLI of the Orca Docket plugin loaded in Orca. Orca Docket writes this file each time it starts.',
    `cli=${quoted(cli)}`,
    'if [ ! -f "$cli" ]; then',
    `  printf "Orca Docket's CLI is missing at %s; open Orca to restore it\\n" "$cli" >&2`,
    '  exit 1',
    'fi',
  ]
  if (store !== undefined)
    lines.push(`[ -n "$DOCKET_HOME" ] || DOCKET_HOME=${quoted(store)}`, 'export DOCKET_HOME')
  lines.push('exec "$cli" "$@"', '')
  return lines.join('\n')
}

const lstatOrNull = (p: string) => {
  try {
    return lstatSync(p)
  } catch {
    return null
  }
}

/** Writes `text` to `file` by a rename from a new file beside it, so a reader never sees half of it
 * and a symlink at `file` is replaced, never followed. */
function replaceFile(file: string, text: string, mode: number): void {
  const tmp = `${file}.${process.pid}.${randomBytes(6).toString('hex')}`
  writeFileSync(tmp, text, { flag: 'wx', mode })
  try {
    chmodSync(tmp, mode)
    renameSync(tmp, file)
  } catch (e) {
    try {
      unlinkSync(tmp)
    } catch {}
    throw e
  }
}

/** Writes the launcher for `cli` in `store` (mode 755), every time: a moved or updated plugin
 * points it at its own CLI. `defaultStore`: the store is the CLI's default, so the launcher names none. */
export function writeLauncher(store: string, cli: string, defaultStore: boolean): string {
  const bin = join(store, 'bin')
  const before = lstatOrNull(bin)
  if (before?.isSymbolicLink())
    throw new Error(`${bin} is a symlink: remove it so Orca Docket can write its launcher`)
  if (before && !before.isDirectory())
    throw new Error(`${bin} is not a folder: remove it so Orca Docket can write its launcher`)
  mkdirSync(bin, { recursive: true, mode: 0o755 })
  // Another user who can write to the folder could swap the launcher for their own script.
  const st = lstatSync(bin)
  if (!st.isDirectory())
    throw new Error(`${bin} is not a folder: remove it so Orca Docket can write its launcher`)
  if (typeof process.getuid === 'function' && st.uid !== process.getuid())
    throw new Error(
      `${bin} belongs to another user: Orca Docket writes its launcher only in a folder of yours`,
    )
  if (st.mode & 0o022)
    throw new Error(
      `${bin} can be written by others (mode ${(st.mode & 0o777).toString(8)}): run chmod 755 on it so Orca Docket can write its launcher`,
    )
  const file = launcherPath(store)
  replaceFile(file, launcherText(cli, defaultStore ? undefined : store), 0o755)
  return file
}

/** The skill's version: an installed copy older than this one is replaced, a newer one kept. */
export const SKILL_VERSION = 4
export const SKILL_NAME = 'orca-docket'
/** The last line: the version, and a hash of everything above it as the plugin wrote it. */
const MARKER = /\n<!-- orca-docket-skill (\d+)(?: ([0-9a-f]{16}))? -->\n?$/
const bodyHash = (body: string): string =>
  createHash('sha256').update(body).digest('hex').slice(0, 16)
export const SKILL_DESCRIPTION =
  'Tracks work on the user\'s Orca Docket board, which is their to-do and task list: use it only when the user explicitly asks to track work or to add items to their board, to-do list or task list ("track this", "add these to my to-do list", "make cards for ..."), mentions their board, cards or Orca Docket, names a card id like web-12, or sends a message that starts with "Board card <id>:".'

/** The skill, naming the launcher as `launcher` (its path as an agent types it). */
export function skillText(launcher: string): string {
  const body = [
    '---',
    `name: ${SKILL_NAME}`,
    `description: ${JSON.stringify(SKILL_DESCRIPTION)}`,
    '---',
    '',
    '# Orca Docket',
    '',
    `Run \`${launcher} prime\` and follow the guide it prints before you add, read or change any card.`,
    '',
    "If that command is not found, or says Orca Docket's CLI is missing:",
    'Orca Docket is not available, so tell the user their board cannot be reached here,',
    'and do not create, change or imitate cards or boards in any other way.',
    '',
  ].join('\n')
  return `${body}<!-- orca-docket-skill ${SKILL_VERSION} ${bodyHash(body)} -->\n`
}

/** Where Claude Code reads the user's own skills. */
export const defaultSkillsDir = (): string => join(homedir(), '.claude', 'skills')
export const skillFolder = (skills: string): string => join(skills, SKILL_NAME)

/** The marker of an installed skill file: its version, and whether the text above the marker is
 * still what the plugin wrote (`edited` when it is not, or when the marker carries no hash); null
 * when the file is not Orca Docket's. */
const markerOf = (text: string): { version: number; edited: boolean } | null => {
  const m = MARKER.exec(text)
  return m
    ? { version: Number(m[1]), edited: !m[2] || m[2] !== bodyHash(text.slice(0, m.index + 1)) }
    : null
}

/** What is at the skill's path: `ours` (Orca Docket's skill, at `version`, `edited` since it was
 * written or not), `missing`, or `other` (a symlink, or a file or folder Orca Docket did not
 * write), which is never written or removed. */
export type SkillState =
  | { kind: 'ours'; version: number; edited: boolean; text: string }
  | { kind: 'missing' }
  | { kind: 'other'; why: string }

export function skillState(skills: string): SkillState {
  const folder = skillFolder(skills)
  const f = lstatOrNull(folder)
  if (!f) return { kind: 'missing' }
  if (f.isSymbolicLink()) return { kind: 'other', why: `${folder} is a symlink` }
  if (!f.isDirectory()) return { kind: 'other', why: `${folder} is not a folder` }
  const file = join(folder, 'SKILL.md')
  const s = lstatOrNull(file)
  if (!s) return { kind: 'missing' }
  if (!s.isFile())
    return { kind: 'other', why: `${file} is ${s.isSymbolicLink() ? 'a symlink' : 'not a file'}` }
  const text = readFileSync(file, 'utf8')
  const marker = markerOf(text)
  return marker === null
    ? { kind: 'other', why: `${file} is not Orca Docket's skill` }
    : { kind: 'ours', ...marker, text }
}

/** Whether `p` is `home` or inside it. */
const within = (p: string, home: string): boolean =>
  p === home || p.startsWith(home.endsWith(sep) ? home : home + sep)
const realOrNull = (p: string): string | null => {
  try {
    return realpathSync(p)
  } catch {
    return null
  }
}

/** Why the skill may not be written under `skills`: its parent (`~/.claude`) is missing
 * (`no-claude`; it is never created), or it or the skills folder resolves outside `home`. */
export function skillsPlace(
  skills: string,
  home: string = homedir(),
): 'no-claude' | 'outside-home' | null {
  const parent = realOrNull(dirname(skills))
  if (parent === null) return 'no-claude'
  const realHome = realOrNull(home)
  // The skills folder itself, when it exists, may be a link elsewhere too.
  const realSkills = lstatOrNull(skills) ? realOrNull(skills) : join(parent, basename(skills))
  return realHome !== null &&
    within(parent, realHome) &&
    realSkills !== null &&
    within(realSkills, realHome)
    ? null
    : 'outside-home'
}

/** Writes the skill when it is missing, or when the installed copy is unedited and older than `text`
 * or the same version with other text (the launcher moved). Nothing is written when the skills
 * folder's parent (`~/.claude`) is missing or resolves outside `home`; a newer copy, an edited copy,
 * a symlink and a skill Orca Docket did not write are left alone. */
export function installSkill(
  skills: string,
  text: string,
  home: string = homedir(),
): 'written' | 'current' | 'newer' | 'edited' | 'other' | 'no-claude' | 'outside-home' {
  const place = skillsPlace(skills, home)
  if (place) return place
  const now = skillState(skills)
  if (now.kind === 'other') return 'other'
  if (now.kind === 'ours') {
    if (now.edited) return 'edited'
    const mine = markerOf(text)?.version ?? SKILL_VERSION
    if (now.version > mine) return 'newer'
    if (now.version === mine && now.text === text) return 'current'
  }
  const folder = skillFolder(skills)
  mkdirSync(folder, { recursive: true })
  // The folder was checked above; a symlink put there since would show here.
  if (!lstatSync(folder).isDirectory()) return 'other'
  replaceFile(join(folder, 'SKILL.md'), text, 0o644)
  return 'written'
}

/** Removes Orca Docket's skill: its SKILL.md, then its folder when nothing else is in it. Never
 * anything Orca Docket did not write. */
export function removeSkill(skills: string): 'removed' | 'missing' {
  const now = skillState(skills)
  if (now.kind === 'other') throw new Error(`${now.why}: Orca Docket leaves it alone`)
  const folder = skillFolder(skills)
  if (now.kind === 'ours') unlinkSync(join(folder, 'SKILL.md'))
  try {
    rmdirSync(folder)
  } catch {}
  return now.kind === 'ours' ? 'removed' : 'missing'
}

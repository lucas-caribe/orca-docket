// The plugin's worker: finds the board of the focused workspace (or of the folder a tab is bound
// to), runs the `docket` CLI for the pages (list, show, init, and the move, note and close writes),
// sends a card to an agent in Orca (Send to agent)
// and watches the board file. Boards live in the CLI's central store; its registry maps each
// registered folder to its board.
// It runs in Node with the user's access, which the sandboxed pages do not have.
import { execFile } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import type { OrcaWorkerApi } from 'orca/worker'
import type {
  BoardRef,
  Card,
  Phase,
  ProjectPhases,
  SendChoice,
  SendTarget,
  Started,
  Status,
  Surface,
  Where,
} from './protocol'
import { mapDocket, type DocketJson } from './docket'
import { folderBelow, repoNameOf } from './repo'
import {
  defaultSkillsDir,
  installSkill,
  launcherPath,
  removeSkill,
  skillsPlace,
  skillState,
  skillText,
  writeLauncher,
} from './agents'
import {
  buildPrompt,
  chatLaunchArgs,
  cliError,
  DEFAULT_SURFACE,
  findOrcaCli,
  NEW_AGENT,
  parseAgentList,
  parseLaunch,
  parseSurface,
  shownPath,
  targetsIn,
  wsLabel,
  type CliAgent,
  type Running,
  type Ws,
} from './send'
import {
  cardCommand,
  mapRoadmap,
  ROADMAP_STATUSES,
  roadmapFiles,
  roadmapMtime,
  writeArgs,
  type RoadmapJson,
} from './roadmap'

const run = promisify(execFile)
// A GUI-launched Orca hands plugins a thin PATH.
const searchPath = () => `/opt/homebrew/bin:/usr/local/bin:${nvmBins()}${process.env.PATH ?? ''}`
/** The newest node installed under nvm: a roadmap board runs `npm run card`, and a GUI-launched Orca does not source nvm. */
function nvmBins(): string {
  try {
    const root = join(homedir(), '.nvm', 'versions', 'node')
    const newest = readdirSync(root)
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
      .pop()
    return newest ? `${join(root, newest, 'bin')}:` : ''
  } catch {
    return ''
  }
}
/** What a failed child process or host call carries beyond an Error. */
type Failure = Error & {
  code?: string
  stderr?: string
  stdout?: string
  killed?: boolean
  signal?: string | null
  timedOut?: boolean
  /** Orca's error code and, for a launch it could not settle, the operation id (`orcaRun`). */
  orcaCode?: string
  /** Orca's own message of its JSON error, when it gave one. */
  orcaReason?: string
  /** The process started and ended by an exit code or a signal; false for a spawn error. */
  exited?: boolean
  /** The launch answered, but not in a way that says whether it started (`parseLaunch`). */
  unknownOutcome?: boolean
  operationId?: string
}

const ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/
const STATUSES: Status[] = ['pending', 'progress', 'review', 'blocked', 'done', 'archived']
const MAX_TEXT = 4000
const POLL_MS = 5000
/** The CLI waits up to 30 s for the board lock; allow for that and its page rebuild. */
export const CLI_TIMEOUT_MS = 45_000
/** The worker stops watching when no panel has asked for this long. */
const IDLE_MS = 30_000
/** After a send, the same target takes no other for this long (tests shorten it). */
export const SEND_COOLDOWN = { ms: 5000 }
/** How long the Orca CLI may take to list agents, to hand a chat a prompt, and to start a new chat
 * (tests shorten them). A launch waits for the chat session to come up, which takes longer than a send. */
export const ORCA_TIMEOUTS = { listMs: 15_000, sendMs: 20_000, launchMs: 45_000 }

/** The CLI's central store: $DOCKET_HOME, else ~/.local/share/orca-docket (cli/docket `store()`).
 * A relative DOCKET_HOME is refused: the worker and the CLI run in different folders. */
export function defaultStore(env: Record<string, string | undefined> = process.env): string {
  const home = env.DOCKET_HOME
  if (!home) return join(homedir(), '.local', 'share', 'orca-docket')
  if (!isAbsolute(home)) throw new Error(`DOCKET_HOME must be an absolute path, not ${home}`)
  return home
}

/** The tab placeholder: `<folder>/.orca-docket/Orca Docket` (the manifest's customEditors filename),
 * in a folder whose .gitignore keeps it out of git. It holds the root of a board, which binds the
 * tab. The folder is a registered root or a workspace folder below one. */
export const PLACEHOLDER_DIR = '.orca-docket'
export const PLACEHOLDER = 'Orca Docket'
export const placeholderText = (root: string): string =>
  `${JSON.stringify({ root, about: "Opens the Orca Docket tab on this folder's board." }, null, 2)}\n`

/** A board the worker resolved: a registered folder's board in the store, or a roadmap repo. */
export type Resolved = { kind: 'docket' | 'roadmap'; file: string; root: string; name: string }

const trimSlash = (p: string) => p.replace(/\/+$/, '') || '/'
/** The path with symlinks resolved, as the CLI registers it; the path itself when it does not exist. */
const real = (p: string): string => {
  try {
    return realpathSync(p)
  } catch {
    return trimSlash(p)
  }
}

/** The registry (registered folder -> board name), only well-formed entries. */
export function readRegistry(store: string): Record<string, string> {
  try {
    const data = JSON.parse(readFileSync(join(store, 'registry.json'), 'utf8'))
    if (!data || typeof data !== 'object' || Array.isArray(data)) return {}
    return Object.fromEntries(
      Object.entries(data).filter(
        (e): e is [string, string] =>
          typeof e[1] === 'string' && ID.test(e[1]) && e[1] !== 'registry',
      ),
    )
  } catch {
    return {}
  }
}

/** A registered folder's board. */
const docketBoard = (store: string, root: string, name: string): Resolved => ({
  kind: 'docket',
  file: join(store, `${name}.json`),
  root,
  name,
})
/** A roadmap repo's board: its identity is roadmap/board.js. */
const roadmapBoard = (root: string): Resolved => ({
  kind: 'roadmap',
  file: join(root, 'roadmap', 'board.js'),
  root,
  name: basename(root),
})

/** The board of a workspace folder: a registered folder's board when the folder is registered;
 * else the repo's roadmap when it holds roadmap/board.js; else the nearest registered folder above. */
export function boardOf(store: string, dir: string): Resolved | null {
  const registry = readRegistry(store)
  const root = real(dir)
  if (registry[root]) return docketBoard(store, root, registry[root])
  if (roadmapFiles(root)) return roadmapBoard(root)
  let d = root
  while (true) {
    const up = dirname(d)
    if (up === d) return null
    d = up
    if (registry[d]) return docketBoard(store, d, registry[d])
  }
}

const ref = (b: Resolved): BoardRef => ({ file: b.file, name: b.name, root: b.root, kind: b.kind })

/** The docket CLI bundled in the plugin folder (cli/docket), found from this file's own location. It
 * is never looked up on the PATH or taken from a setting or a page, which the pages could change. */
export function findCli(): string {
  return fileURLToPath(new URL('../cli/docket', import.meta.url))
}

/** A workspace on this machine: `hostId` is `local`, or null for a folder Orca records no host for.
 * Boards are local files, so a remote workspace has none here. */
const isLocal = (w: { hostId: string | null }) => w.hostId === null || w.hostId === 'local'

/** `cli` is for tests only: Orca calls activate(orca), so the bundled CLI is what runs. */
/** Writes `<folder>/.orca-docket/Orca Docket` naming the board root `root` when it is missing or
 * names another root, and the folder's .gitignore (`*`) when missing; answers the placeholder's path. */
export function writePlaceholder(folder: string, root: string): string {
  // No write follows a symlink: the folder must be a real one, the .gitignore is created only when
  // nothing has its name (O_EXCL), and the placeholder replaces whatever has its name by a rename.
  const dir = join(folder, PLACEHOLDER_DIR)
  if (lstatOrNull(dir)?.isSymbolicLink())
    throw new Error(`${dir} is a symlink: remove it and try again`)
  mkdirSync(dir, { recursive: true })
  try {
    writeFileSync(join(dir, '.gitignore'), '*\n', { flag: 'wx' })
  } catch (raw) {
    const e = raw as Failure
    if (e?.code !== 'EEXIST') throw e
  }
  const file = join(dir, PLACEHOLDER)
  let named: unknown = null
  if (lstatOrNull(file)?.isFile()) {
    try {
      named = JSON.parse(readFileSync(file, 'utf8'))?.root
    } catch {}
  }
  if (named !== root) {
    const tmp = join(dir, `.placeholder.${process.pid}.${randomBytes(6).toString('hex')}`)
    writeFileSync(tmp, placeholderText(root), { flag: 'wx' })
    renameSync(tmp, file)
  }
  return file
}
const lstatOrNull = (p: string) => {
  try {
    return lstatSync(p)
  } catch {
    return null
  }
}

/** Storage key of the person's choice that agents do not know about the boards (`removed`). */
export const AGENTS_KEY = 'agents.skill'
/** Storage key of what a new agent starts as, `chat` or `terminal` (absent or unknown: `chat`). */
export const SURFACE_KEY = 'send.surface'
/** The one Orca variable the CLI keeps: it selects this Orca's profile, and with it the local server. */
const ORCA_ENV_KEPT = 'ORCA_USER_DATA_PATH'

/** `cli`, `store`, `orcaCli` and `skillsDir` are for tests only: Orca calls activate(orca), so the
 * bundled CLI, the user's store, Orca's own CLI (found where Orca installs it, `findOrcaCli`) and
 * `~/.claude/skills` are what run. A test that names a store and no skills folder installs no skill. */
export default function activate(
  orca: OrcaWorkerApi,
  cli: string = findCli(),
  storeDir?: string,
  orcaCli?: string | null,
  skillsDir?: string | null,
): void {
  /** Read on each use, so a bad DOCKET_HOME fails the request that needs it, with its message. */
  const home = (): string => storeDir ?? defaultStore()
  const skills =
    skillsDir !== undefined ? skillsDir : storeDir === undefined ? defaultSkillsDir() : null

  // Agents find the boards through two files this worker keeps: the launcher, rewritten on every
  // start so it runs this copy of the CLI, and the Claude skill that sends them to `docket prime`,
  // unless the person removed it from the panel.
  /** The CLI as agents call it: the launcher once it is written, else this plugin's own copy. */
  const agentCli = (): string => {
    const launcher = launcherPath(home())
    return lstatOrNull(launcher)?.isFile() ? launcher : cli
  }
  function installAgents(): string {
    const r = installSkill(skills!, skillText(shownPath(agentCli())))
    orca.log(`agent skill: ${r}`)
    return r
  }
  async function startAgents(): Promise<void> {
    try {
      const store = home()
      writeLauncher(store, cli, store === defaultStore({}))
    } catch (raw) {
      const e = raw as Failure
      orca.log(`launcher: ${e.message}`)
    }
    if (!skills) return
    try {
      if ((await orca.storage.get(AGENTS_KEY)) === 'removed') return
      installAgents()
    } catch (raw) {
      const e = raw as Failure
      orca.log(`agent skill: ${e.message}`)
    }
  }
  const agentsReady = startAgents()
  /** Why the skill cannot be in place, as the panel says it; null when nothing stands in the way. */
  function blocked(): string | null {
    if (!skills) return 'no skills folder'
    const place = skillsPlace(skills)
    if (place === 'no-claude')
      return `${shownPath(dirname(skills))} is missing, so Claude Code has not run here`
    if (place === 'outside-home') return `${shownPath(skills)} is outside your home folder`
    return skillState(skills).kind === 'other'
      ? `something else is at ${shownPath(join(skills, 'orca-docket'))}`
      : null
  }
  /** Whether agents know about the boards: the skill is Orca Docket's and in place. */
  async function agents(): Promise<{ on: boolean; problem: string | null }> {
    await agentsReady
    const problem = blocked()
    return { on: !problem && skillState(skills!).kind === 'ours', problem }
  }
  /** Every board this worker has resolved, by file; a write may target only one of these. */
  const known = new Map<string, Resolved>()
  const remember = (b: Resolved | null) => {
    if (b) known.set(b.file, b)
    return b
  }

  /** The focused workspace, as `workspace.list` names it (it holds the path), with the name of the
   * repo its folder belongs to when it is on this machine (src/repo.ts: a worktree names its repo). */
  async function focusedEntry(): Promise<{
    id: string
    workspace: NonNullable<Where['workspace']>
  } | null> {
    const ctx = await orca.host.call('workspace.readContext')
    if (!ctx?.workspaceId) return null
    const { workspaces } = await orca.host.call('workspace.list')
    const w = workspaces.find((x) => x.id === ctx.workspaceId)
    if (!w) return null
    const local = isLocal(w)
    return {
      id: w.id,
      workspace: {
        name: w.name || ctx.displayName,
        root: w.path,
        local,
        repo: local ? repoNameOf(w.path) : null,
      },
    }
  }
  const focused = async () => (await focusedEntry())?.workspace ?? null

  /** The focused workspace's board, when that workspace is on this machine. */
  async function focusedBoard(): Promise<{
    board: Resolved | null
    workspace: Where['workspace']
  }> {
    return boardOfWorkspace(await focused())
  }
  function boardOfWorkspace(workspace: Where['workspace']): {
    board: Resolved | null
    workspace: Where['workspace']
  } {
    const board = remember(workspace?.local ? boardOf(home(), workspace.root) : null)
    // The folder below the board's root, which may name a project (ui/model.ts projectForWorkspace).
    return {
      board,
      workspace:
        workspace && board
          ? { ...workspace, folder: folderBelow(board.root, workspace.root) }
          : workspace,
    }
  }

  /** The board of a folder a tab names (its placeholder's root): only a registered folder, or a
   * roadmap repo that is one of Orca's local workspaces. Any other path is refused. */
  async function boundBoard(root: unknown): Promise<Resolved> {
    if (typeof root !== 'string' || !isAbsolute(root) || root.length > 4096)
      throw new Error('This tab names no folder: open it again with Orca Docket: Open')
    const r = real(root)
    const name = readRegistry(home())[r]
    if (name) return remember(docketBoard(home(), r, name))!
    if (roadmapFiles(r)) {
      const { workspaces } = await orca.host.call('workspace.list')
      if (workspaces.some((w) => isLocal(w) && real(w.path) === r))
        return remember(roadmapBoard(r))!
    }
    throw new Error(`No board is registered for ${root}: run docket init there`)
  }

  /** The board to show: the one a tab is bound to (`root`), else the focused workspace's. */
  async function where(root?: unknown): Promise<Where> {
    if (root !== undefined && root !== null) {
      const b = await boundBoard(root)
      return { board: ref(b), workspace: { name: b.name, root: b.root, local: true, repo: null } }
    }
    const f = await focusedBoard()
    return { board: f.board ? ref(f.board) : null, workspace: f.workspace }
  }
  const resolvedOf = (w: Where): Resolved | null =>
    w.board ? (known.get(w.board.file) ?? null) : null

  /** A board file from a page, accepted only when this worker resolved it itself. */
  function trusted(file: unknown): Resolved {
    const b = typeof file === 'string' ? known.get(file) : undefined
    if (!b) throw new Error('Unknown board: reload the board and try again')
    return b
  }

  // Always an argument array, never a shell string; the board is named per call.
  async function boardRaw(file: string | null, args: string[], cwd?: string): Promise<string> {
    const env: Record<string, string | undefined> = { ...process.env, PATH: searchPath() }
    if (file) env.DOCKET_FILE = file
    else delete env.DOCKET_FILE
    env.DOCKET_HOME = home()
    try {
      return (await run(cli, args, { env, cwd, maxBuffer: 64 << 20, timeout: CLI_TIMEOUT_MS }))
        .stdout
    } catch (raw) {
      const e = raw as Failure
      throw new Error((e.stderr || e.message).trim(), { cause: raw })
    }
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the board's JSON, read by its callers as the types they expect
  async function board(file: string, args: string[]): Promise<any> {
    return JSON.parse(await boardRaw(file, args))
  }

  /** The card CLI of a roadmap board, run in the repo root that holds it. */
  async function cardRaw(root: string, args: string[]): Promise<string> {
    const c = cardCommand(args)
    try {
      return (
        await run(c.file, c.args, {
          env: { ...process.env, PATH: searchPath() },
          cwd: root,
          maxBuffer: 64 << 20,
          timeout: CLI_TIMEOUT_MS,
        })
      ).stdout
    } catch (raw) {
      const e = raw as Failure
      throw new Error((e.stderr || e.message).trim(), { cause: raw })
    }
  }

  /** The statuses a board takes, in column order: a roadmap has no blocked. */
  const statusesOf = (b: Resolved): Status[] => (b.kind === 'roadmap' ? ROADMAP_STATUSES : STATUSES)

  type Listed = {
    updated: string
    cards: Card[]
    phases?: Phase[]
    current?: number | null
    projects?: Record<string, ProjectPhases>
  }
  /** What the board's files looked like at a read: the cache key. Nanosecond mtimes of the board file,
   * and of both roadmap files for a roadmap (src/roadmap.ts roadmapFiles), so a change is never
   * mistaken for the read already held. A missing file is its own stamp. */
  const stampOf = (b: Resolved): string => {
    const files = b.kind === 'roadmap' ? (roadmapFiles(b.root) ?? [b.file]) : [b.file]
    return files
      .map((f) => {
        try {
          return String(statSync(f, { bigint: true }).mtimeNs)
        } catch {
          return '-'
        }
      })
      .join(':')
  }
  /** One read per board file and stamp: concurrent and back-to-back lists (the panel and the tab, a
   * write's follow-up, a roadmap card opened) share its promise. A failed read is not kept. */
  const reads = new Map<string, { stamp: string; read: Promise<Listed> }>()
  async function readBoard(b: Resolved): Promise<Listed> {
    if (b.kind === 'roadmap')
      return mapRoadmap(JSON.parse(await cardRaw(b.root, ['json'])) as RoadmapJson, b.name)
    if (!existsSync(b.file))
      throw new Error(`Board ${b.name} for ${b.root} is missing; run docket init there`)
    return mapDocket((await board(b.file, ['list', '--json', '-a'])) as DocketJson)
  }
  /** Every card of a board, whichever kind it is. */
  function listOf(b: Resolved): Promise<Listed> {
    const stamp = stampOf(b)
    const held = reads.get(b.file)
    if (held && held.stamp === stamp) return held.read
    const read = readBoard(b)
    const entry = { stamp, read }
    reads.set(b.file, entry)
    read.catch(() => {
      if (reads.get(b.file) === entry) reads.delete(b.file)
    })
    return read
  }
  async function showOf(b: Resolved, id: string): Promise<Card> {
    if (b.kind === 'docket') return (await board(b.file, ['show', id, '--json'])) as Card
    // A roadmap card comes from the list already read, not from another `card json` run.
    const card = (await listOf(b)).cards.find((c) => c.id === id)
    if (!card) throw new Error(`No card ${id}`)
    return card
  }

  const mtimeOf = (b: Resolved | null): number => {
    if (!b) return 0
    if (b.kind === 'roadmap') {
      const files = roadmapFiles(b.root)
      return files ? roadmapMtime(files) : 0
    }
    return existsSync(b.file) ? Math.floor(statSync(b.file).mtimeMs) : 0
  }

  let last = 0
  let lastBoard: string | null = null
  let seen = 0
  let timer: ReturnType<typeof setInterval> | null = null
  async function tick() {
    if (Date.now() - seen > IDLE_MS) {
      if (timer) clearInterval(timer)
      timer = null
      return
    }
    try {
      const b = (await focusedBoard()).board
      const file = b?.file ?? null
      const m = mtimeOf(b)
      if (file !== lastBoard) {
        orca.log(`board is now ${file ?? 'none'}; posting docket.changed`)
        orca.panels.post('docket.changed', { mtime: m, board: file })
      } else if (last && m !== last) {
        orca.log(`board file changed (mtime ${m}); posting docket.changed`)
        orca.panels.post('docket.changed', { mtime: m, board: file })
      }
      last = m
      lastBoard = file
    } catch (raw) {
      const e = raw as Failure
      orca.log(`poll: ${e.message}`)
    }
  }
  function touch() {
    seen = Date.now()
    if (!timer) timer = setInterval(() => void tick(), POLL_MS)
  }

  const rootOf = (input: unknown): unknown =>
    input && typeof input === 'object' ? (input as { root?: unknown }).root : undefined

  orca.panels.handle('docket.where', async (input) => {
    touch()
    return where(rootOf(input))
  })

  orca.panels.handle('docket.list', async (input) => {
    touch()
    const root = rootOf(input)
    const w = await where(root)
    const b = resolvedOf(w)
    if (!b)
      return { updated: '', cards: [], mtime: 0, board: null, workspace: w.workspace, statuses: [] }
    const m = mtimeOf(b)
    const out = await listOf(b)
    // The poll follows the focused workspace's board; a bound tab polls its own.
    if (root === undefined || root === null) {
      last = m
      lastBoard = b.file
    }
    // The list carries no long text (Orca caps an answer at 1 MiB); docket.show answers the full card.
    const cards = out.cards.map((c) => {
      const {
        what: _what,
        description: _description,
        ...rest
      } = c as Card & {
        what?: unknown
      }
      return { ...rest, check: null }
    })
    return {
      ...out,
      cards,
      mtime: m,
      board: w.board,
      workspace: w.workspace,
      statuses: statusesOf(b),
    }
  })

  orca.panels.handle('docket.show', async ({ id, board: b }) => {
    touch()
    if (!ID.test(id)) throw new Error(`Invalid card id: ${id}`)
    const board = b === undefined ? (await focusedBoard()).board : trusted(b)
    if (!board) throw new Error('This workspace has no board')
    return { card: await showOf(board, id) }
  })

  // The only writes: move, note and close. Each names the board it targets, which must be one this
  // worker resolved; checks the card against what the CLI lists there now, runs the CLI with an
  // argument array, then tells every open surface to reload.
  async function write(b: unknown, id: string, kind: 'move' | 'note' | 'close', value: string) {
    touch()
    const board = trusted(b)
    const file = board.file
    if (typeof id !== 'string' || !ID.test(id)) throw new Error(`Invalid card id: ${id}`)
    if (kind === 'move' && !statusesOf(board).includes(value as Status))
      throw new Error(`This board has no ${value} status`)
    const listed = await listOf(board)
    if (!listed.cards.some((c) => c.id === id)) throw new Error(`No card ${id}`)
    // A blank verdict closes without text: the roadmap CLI's close expects text, so it moves to done instead.
    const bare = kind === 'close' && !value.trim()
    if (board.kind === 'roadmap')
      await cardRaw(board.root, bare ? writeArgs('move', id, 'done') : writeArgs(kind, id, value))
    else if (bare) await boardRaw(file, ['close', id])
    // A note or verdict goes after --, so one that reads as an option (-h, --help, --board) is saved as typed.
    else await boardRaw(file, kind === 'move' ? [kind, id, value] : [kind, id, '--', value])
    // The write has happened. Whatever fails from here on must not read as a failed write, or a retry
    // would append the note twice; the panels reload on their own from the event or the next poll.
    try {
      const m = mtimeOf(board)
      if (file === lastBoard) last = m
      orca.panels.post('docket.changed', { mtime: m, board: file })
      return { card: await showOf(board, id), mtime: m }
    } catch (raw) {
      const e = raw as Failure
      orca.log(`write done, follow-up failed: ${e.message}`)
      return { card: null, mtime: null }
    }
  }
  const text = (value: unknown, what: string, optional = false) => {
    if (typeof value !== 'string' || (!optional && !value.trim()))
      throw new Error(`${what} cannot be empty`)
    if (value.length > MAX_TEXT) throw new Error(`${what} is longer than ${MAX_TEXT} characters`)
    return value
  }

  orca.panels.handle('docket.move', ({ id, status, board: b }) => {
    if (!STATUSES.includes(status)) throw new Error(`Status must be one of ${STATUSES.join(', ')}`)
    return write(b, id, 'move', status)
  })
  orca.panels.handle('docket.note', ({ id, text: t, board: b }) =>
    write(b, id, 'note', text(t, 'Note')),
  )
  orca.panels.handle('docket.close', ({ id, verdict, board: b }) =>
    write(b, id, 'close', text(verdict, 'Verdict', true)),
  )

  orca.panels.handle('docket.mtime', async (input) => {
    touch()
    const b = resolvedOf(await where(rootOf(input)))
    return { mtime: mtimeOf(b), board: b?.file ?? null }
  })

  // Create the board: `docket init` in the given workspace's folder, which the caller resolved from
  // focus once. The board is read back from that same folder, never from focus.
  async function createBoard(workspace: Where['workspace']): Promise<Resolved> {
    touch()
    if (!workspace) throw new Error('No workspace is focused')
    if (!workspace.local)
      throw new Error('Boards are local only: this workspace is on another host')
    await boardRaw(null, ['init'], workspace.root)
    const board = remember(boardOf(home(), workspace.root))
    if (!board) throw new Error('docket init ran but no board was found')
    lastBoard = board.file
    last = mtimeOf(board)
    orca.panels.post('docket.changed', { mtime: last, board: board.file })
    return board
  }
  // Create board here: only when no board sits at or above the focused workspace's folder. The folder
  // comes from Orca, never from the page.
  orca.panels.handle('docket.init', async () => {
    const w = await where()
    if (w.board) throw new Error(`This workspace already has a board: ${w.board.file}`)
    return { board: ref(await createBoard(w.workspace)) }
  })

  // Orca Docket: Open. Opens the board in a tab on the placeholder in the focused workspace's own
  // folder, creating the board first when none sits at or above the workspace. The placeholder (and
  // its folder's .gitignore) is written when it is missing or names another board root, so the tab
  // always opens inside the focused workspace, whether its folder is the board's root or below it.
  async function openTab() {
    const focus = await focusedEntry()
    if (!focus) throw new Error('No workspace is focused')
    const b = boardOfWorkspace(focus.workspace).board ?? (await createBoard(focus.workspace))
    writePlaceholder(real(focus.workspace.root), b.root)
    await orca.host.call('editor.open', {
      workspaceId: focus.id,
      path: `${PLACEHOLDER_DIR}/${PLACEHOLDER}`,
    })
    return { opened: true as const, workspaceId: focus.id }
  }
  // Requests run one after another, each resolving the focused workspace when its turn comes, so a
  // double click creates the board once and a request after focus moved opens its own workspace's board.
  let opening: Promise<unknown> = Promise.resolve()
  orca.panels.handle('docket.openTab', () => {
    const run = opening.then(openTab, openTab)
    opening = run.catch(() => undefined)
    return run
  })

  // Send to agent. The page names a card, a board this worker resolved and a target; the worker reads
  // the card itself, builds the prompt, and sends only to a target in the focused workspace that Orca
  // lists now: an agent there at its prompt (agent:read lists it, terminal:send types the prompt) or a
  // new agent there (agent:launch). terminal.sendText is called here only, with that prompt only.
  // A new agent starts as the page's surface (the Chat | CLI switch it showed, remembered in storage
  // for the next preview). CLI is the host's agent.launch, which answers the terminal for Show. Chat
  // is Orca's CLI (`orca agent launch --surface chat`, the host API has no chat launch): its answer
  // says what started, and a fallback to a terminal still counts as sent.
  const granted = (...kinds: string[]) => kinds.every((k) => orca.grantedCapabilities.includes(k))
  /** Terminals this worker sent a card to: the only ones docket.showAgent focuses. */
  const sentTo = new Set<string>()
  /** Per target (its key: a terminal, or a workspace for a new agent), when it takes a send again:
   * Infinity while one is in flight, then the end of its cooldown. */
  const busyUntil = new Map<string, number>()

  // Orca chats have no host API call that takes a prompt, so they are reached through Orca's CLI:
  // `orca agent list --json` lists them, `orca agent send` hands one the prompt (queued behind a
  // working chat's turn). Always an argument array, on this machine's Orca: a paired server named
  // in the environment is left out.
  const orcaBin = (): string | null => (orcaCli === undefined ? findOrcaCli() : orcaCli)
  async function orcaRun(args: string[], timeout: number): Promise<string> {
    const bin = orcaBin()
    if (!bin)
      throw new Error("Orca's command-line tool was not found, so its chats cannot be reached")
    const env: Record<string, string | undefined> = { ...process.env, PATH: searchPath() }
    // Orca's CLI reads its routing and the calling agent's identity from the environment: another
    // server (ORCA_ENVIRONMENT, ORCA_PAIRING_CODE, ORCA_REMOTE_PAIRING), a calling session or terminal
    // (ORCA_AGENT_SESSION_*, ORCA_TERMINAL_HANDLE), and a shared tool process that trades a token for
    // an identity and routing (ORCA_SHARED_TOOL_PROCESS_PROVIDER, ANTIGRAVITY_CONVERSATION_ID,
    // HERMES_SESSION_*). A launch from the plugin never goes to a paired server and is never
    // attributed to a session, so every such variable goes except the one that picks this Orca's
    // profile: ORCA_USER_DATA_PATH (the CLI's `getDefaultUserDataPath`).
    for (const name of Object.keys(env))
      if (/^(ORCA_|ANTIGRAVITY_|HERMES_SESSION_)/.test(name) && name !== ORCA_ENV_KEPT)
        delete env[name]
    try {
      return (await run(bin, args, { env, timeout, maxBuffer: 16 << 20 })).stdout
    } catch (raw) {
      const e = raw as Failure
      let why: string | null = null
      let orcaCode: string | undefined
      let operationId: string | undefined
      let reason: string | undefined
      try {
        const answer = JSON.parse(String(e.stdout))
        why = cliError(answer)
        reason = why ?? undefined
        if (typeof answer?.error?.code === 'string') orcaCode = answer.error.code
        if (typeof answer?.error?.data?.operationId === 'string')
          operationId = answer.error.data.operationId
      } catch {}
      why ??=
        String(e.stderr || '').trim() ||
        (e.killed ? `no answer in ${Math.round(timeout / 1000)} s` : e.message)
      // Killed on the timeout: the command may have done its work before it was stopped.
      throw Object.assign(new Error(`orca ${args.slice(0, 2).join(' ')} failed: ${why}`), {
        timedOut: !!e.killed,
        // The process ran and ended by an exit code or a signal (not a spawn error such as ENOENT).
        exited: typeof e.code === 'number' || !!e.signal,
        orcaCode,
        operationId,
        orcaReason: reason,
      })
    }
  }
  // A storage read that fails reads as chat: the preview does not depend on it.
  const surfaceNow = async (): Promise<Surface> => {
    try {
      return parseSurface(await orca.storage.get(SURFACE_KEY)) ?? DEFAULT_SURFACE
    } catch (e) {
      orca.log(`surface: could not read the remembered pick: ${(e as Error)?.message ?? e}`)
      return DEFAULT_SURFACE
    }
  }
  const chatsNow = async (): Promise<CliAgent[]> =>
    parseAgentList(await orcaRun(['agent', 'list', '--json'], ORCA_TIMEOUTS.listMs))

  async function sendable(id: unknown, b: unknown): Promise<{ card: Card; prompt: string }> {
    const board = trusted(b)
    if (typeof id !== 'string' || !ID.test(id)) throw new Error(`Invalid card id: ${id}`)
    if (board.kind !== 'docket')
      throw new Error('Only a docket board card goes to an agent: the prompt names the docket CLI')
    const card = await showOf(board, id)
    if (card.id !== id) throw new Error(`No card ${id}`)
    // A store other than the CLI's default goes into the prompt, so the agent reads the same board.
    const store = home()
    return {
      card,
      prompt: buildPrompt(
        id,
        board.name,
        shownPath(agentCli()),
        store === defaultStore({}) ? undefined : store,
      ),
    }
  }

  /** The targets in the workspace focused now, a local one: read from Orca on every call. */
  /** The targets in the workspace focused now, a local one: read from Orca on every call. Chats come
   * with the same grants as terminal agents; `chatError` says why none could be read. */
  async function targets(): Promise<{
    targets: SendTarget[]
    workspace: string | null
    chatError: string | null
  }> {
    const launch = granted('agent:launch')
    const running = granted('agent:read', 'terminal:send')
    const ctx = await orca.host.call('workspace.readContext')
    if (!ctx?.workspaceId || (!launch && !running))
      return { targets: [], workspace: null, chatError: null }
    const { workspaces } = await orca.host.call('workspace.list')
    const w = workspaces.find((x) => x.id === ctx.workspaceId && isLocal(x))
    if (!w) return { targets: [], workspace: null, chatError: null }
    const ws: Ws = { id: w.id, name: w.name, path: w.path }
    let agents: Running[] = []
    let chats: CliAgent[] = []
    let chatError: string | null = null
    if (running) {
      try {
        chats = await chatsNow()
      } catch (raw) {
        const e = raw as Failure
        chatError = String(e?.message ?? e)
        orca.log(`chats: ${chatError}`)
      }
      // The terminal agents are listed after the chats, which may take seconds: their states are
      // the last read before a send types into one.
      try {
        agents = (await orca.host.call('agents.list', { workspaceId: ws.id })).agents.map((a) => ({
          ws,
          ...a,
        }))
      } catch (raw) {
        const e = raw as Failure
        orca.log(`agents.list for ${ws.id}: ${e.message}`)
      }
    }
    return { targets: targetsIn(ws, agents, launch, chats), workspace: wsLabel(ws), chatError }
  }

  orca.panels.handle('docket.sendPreview', async ({ id, board: b }) => {
    touch()
    const { prompt } = await sendable(id, b)
    return {
      prompt,
      targets: (await targets()).targets,
      surface: await surfaceNow(),
      canChat: !!orcaBin(),
    }
  })

  orca.panels.handle('docket.setSurface', async ({ surface }) => {
    const s = parseSurface(surface)
    if (!s) throw new Error('surface must be chat or terminal')
    await orca.storage.set(SURFACE_KEY, s)
    return { surface: s }
  })

  orca.panels.handle('docket.send', async ({ id, board: b, target, prompt: seen, surface: sf }) => {
    touch()
    const { card, prompt } = await sendable(id, b)
    if (seen !== prompt)
      throw new Error('The card changed since the preview: look at the prompt again before sending')
    const choice = target as SendChoice | undefined
    const key =
      choice?.kind === 'chat'
        ? `chat:${choice.sessionId}`
        : choice?.kind === 'agent'
          ? `agent:${choice.terminalId}`
          : choice?.kind === 'new'
            ? `new:${choice.workspaceId}`
            : ''
    const now = await targets()
    const t = now.targets.find((x) => x.key === key)
    if (!t) {
      const where = now.workspace ? `in ${now.workspace}` : 'in the focused workspace'
      const why =
        choice?.kind === 'chat'
          ? now.chatError
            ? `The chats ${where} could not be read: ${now.chatError}.`
            : `That chat is not one ${where} that is idle or working now.`
          : choice?.kind === 'agent'
            ? `That session is not an agent waiting at its prompt ${where} now.`
            : choice?.kind === 'new'
              ? `That workspace is not the one in focus in Orca now.`
              : `That target is not one Orca lists ${where}.`
      throw new Error(`${why} Nothing was sent: pick again from the refreshed list.`)
    }
    const surface = parseSurface(sf)
    if (t.kind === 'new' && !surface)
      throw new Error(
        'Say whether the new agent starts as a chat or in a terminal. Nothing was sent.',
      )
    if (t.kind === 'new' && surface === 'chat' && !orcaBin())
      throw new Error(
        `Orca's command-line tool was not found, so a chat cannot start here. Nothing was sent: pick Terminal under Open in.`,
      )
    // One send per target at a time, and a pause after each: a double press or a second page sends nothing.
    if ((busyUntil.get(t.key) ?? 0) > Date.now())
      throw new Error(
        `A card just went to ${t.label} in ${t.workspace}. Nothing was sent: wait a few seconds and try again.`,
      )
    busyUntil.set(t.key, Infinity)
    let terminalId: string | null
    let started: Started | undefined
    try {
      try {
        if (t.kind === 'chat') {
          const out = await orcaRun(
            ['agent', 'send', '--id', `orca_session_id:${t.sessionId}`, '--text', prompt, '--json'],
            ORCA_TIMEOUTS.sendMs,
          )
          let answer: { ok?: boolean; error?: unknown } | null = null
          try {
            answer = JSON.parse(out)
          } catch {}
          if (!answer || answer.ok === false)
            throw new Error(
              `${t.label} in ${t.workspace} did not take the prompt${cliError(answer) ? `: ${cliError(answer)}` : ''}`,
            )
          terminalId = null
        } else if (t.kind === 'agent') {
          const { accepted } = await orca.host.call('terminal.sendText', {
            terminalId: t.terminalId,
            text: prompt,
            enter: true,
          })
          if (!accepted) throw new Error(`${t.label} in ${t.workspace} did not take the prompt`)
          terminalId = t.terminalId
        } else if (surface === 'chat') {
          // The terminal handle of a fallback is Orca's CLI handle, not a host terminal id: no Show.
          started = parseLaunch(
            await orcaRun(chatLaunchArgs(t.workspaceId, prompt), ORCA_TIMEOUTS.launchMs),
          )
          terminalId = null
        } else {
          terminalId = (
            await orca.host.call('agent.launch', {
              workspaceId: t.workspaceId,
              agent: NEW_AGENT.id,
              prompt,
            })
          ).terminalId
          // The host answers when the terminal exists; Orca types the prompt later, and never confirms it.
          started = { surface: 'terminal', why: null, delivery: 'pending', warning: null }
        }
      } catch (raw) {
        const e = raw as Failure
        if (t.kind === 'new' && e?.orcaCode === 'agent_launch_surface_unavailable') {
          // Orca's own reason, unless it is only the code again.
          const reason = (e.orcaReason ?? '').trim().replace(/\.$/, '')
          throw new Error(
            `Orca cannot open ${NEW_AGENT.name} as a chat here${reason && !/^[a-z_]+$/.test(reason) ? `: ${reason}` : ''}. Nothing was sent: pick Terminal under Open in.`,
            { cause: raw },
          )
        }
        // A call that timed out after it started may have gone through: say so, never "not sent".
        if (e?.timedOut || e?.code === 'timeout') {
          orca.log(`send of ${card.id} to ${t.label} timed out: ${e.message}`)
          throw new Error(
            `${t.label} in ${t.workspace} did not answer in time: the card may have been sent. Look there before sending it again.`,
            { cause: raw },
          )
        }
        // A launch whose outcome Orca could not establish (an operation id, an agent that may already
        // be running, an answer that cannot be read, a process that ended with no readable error)
        // may have started the agent: say so, and never retry. A spawn error, or an error code Orca
        // raises before it starts anything, is a plain failure.
        if (
          t.kind === 'new' &&
          surface === 'chat' &&
          (e?.unknownOutcome ||
            e?.orcaCode === 'agent_session_operation_unknown' ||
            e?.operationId ||
            (e?.exited && !e.orcaCode))
        ) {
          orca.log(`send of ${card.id} to ${t.label}: launch outcome unknown: ${e.message}`)
          throw new Error(
            `Orca could not tell whether ${t.label} in ${t.workspace} started: the card may have been sent. Look there before sending it again.`,
            { cause: raw },
          )
        }
        throw e
      }
    } finally {
      // The gate stays shut for the cooldown whatever happened, a timeout included.
      busyUntil.set(t.key, Date.now() + SEND_COOLDOWN.ms)
    }
    if (terminalId) sentTo.add(terminalId)
    orca.log(`sent ${card.id} to ${t.label} in ${t.workspace}`)
    return { target: t, terminalId, ...(started ? { started } : {}) }
  })

  orca.panels.handle('docket.showAgent', async ({ terminalId }) => {
    if (typeof terminalId !== 'string' || !sentTo.has(terminalId))
      throw new Error('Only an agent a card was sent to opens from here')
    return { focused: (await orca.host.call('terminal.focus', { terminalId })).focused }
  })

  orca.panels.handle('docket.agents', () => agents())
  // Remove deletes only Orca Docket's skill folder and keeps the choice, so a restart does not put it
  // back; Add forgets the choice and writes the skill again.
  orca.panels.handle('docket.setAgents', async ({ on }) => {
    await agentsReady
    if (on !== true && on !== false) throw new Error('on must be true or false')
    const problem = blocked()
    if (problem) throw new Error(`Orca Docket leaves the skill alone: ${problem}`)
    if (on) {
      await orca.storage.delete(AGENTS_KEY)
      installAgents()
    } else {
      await orca.storage.set(AGENTS_KEY, 'removed')
      removeSkill(skills!)
      orca.log('agent skill: removed')
    }
    return agents()
  })
}

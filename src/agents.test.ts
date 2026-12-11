// How agents find the boards (src/agents.ts, run by the worker when it starts): the launcher in the
// store, the Claude skill in ~/.claude/skills, and the panel's Remove and Add. HOME and DOCKET_HOME
// point at temporary folders for the whole file, and each test makes its own, so nothing here
// reaches the user's ~/.claude or ~/.local/share/orca-docket.
import './testenv'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import * as main from './worker'
import {
  installSkill,
  launcherPath,
  launcherText,
  SKILL_DESCRIPTION,
  SKILL_VERSION,
  skillText,
  writeLauncher,
} from './agents'

const temp = (prefix: string) => realpathSync(mkdtempSync(join(tmpdir(), prefix)))

/** A fresh HOME (with ~/.claude unless `claude` is false) and DOCKET_HOME, set in the environment
 * for the test, with a stand-in CLI. The store sits outside HOME, so paths show in full. */
function sandbox(prefix: string, claude: boolean = true) {
  const top = temp(prefix)
  const home = join(top, 'home')
  const store = join(top, 'store')
  mkdirSync(home)
  if (claude) mkdirSync(join(home, '.claude'))
  process.env.HOME = home
  process.env.DOCKET_HOME = store
  assert.equal(homedir(), home)
  return {
    top,
    home,
    store,
    skills: join(home, '.claude', 'skills'),
    cli: stubCli(join(top, 'plugin', 'cli')),
  }
}
sandbox('docket-agents-file-')

/** A stand-in CLI that prints its arguments, one per line, and the store it would read. */
function stubCli(dir: string, name: string = 'docket'): string {
  mkdirSync(dir, { recursive: true })
  const file = join(dir, name)
  writeFileSync(
    file,
    '#!/bin/sh\nfor a in "$@"; do echo "arg:$a"; done\necho "home:$DOCKET_HOME"\n',
  )
  chmodSync(file, 0o755)
  return file
}

type AgentsState = { on: boolean; problem: string | null }
/** The worker over `cli`, `store` and `skills`, with the plugin's storage holding `storage`. */
async function mount(
  cli: string,
  store: string,
  skills: string | null,
  storage: Record<string, any> = {},
) {
  const host = mockHost({ storage })
  const worker = await mountWorker(
    {
      ...main,
      default: (o: Parameters<typeof main.default>[0]) => main.default(o, cli, store, null, skills),
    },
    { host },
  )
  // docket.agents answers once the start-up writes are done.
  const state = (await worker.request('docket.agents')) as AgentsState
  return { host, worker, state }
}

const runLauncher = (file: string, args: string[], home?: string) => {
  const env: Record<string, string | undefined> = { ...process.env }
  if (home) env.DOCKET_HOME = home
  else delete env.DOCKET_HOME
  return spawnSync(file, args, { env, encoding: 'utf8' })
}

/** A skill file at `version` whose marker hashes `body`, as the plugin writes one. */
const marked = (body: string, version: number) =>
  `${body}<!-- orca-docket-skill ${version} ${createHash('sha256').update(body).digest('hex').slice(0, 16)} -->\n`
const bodyOf = (text: string) => text.slice(0, text.lastIndexOf('<!-- orca-docket-skill'))

test("the launcher runs the loaded plugin's CLI with every argument, follows the plugin when it moves, and names the missing CLI when it is gone", async () => {
  const { top, store, cli: first } = sandbox('docket-launch-')
  const { worker } = await mount(first, store, null)
  const file = launcherPath(store)
  const st = lstatSync(file)
  assert.ok(st.isFile() && !st.isSymbolicLink())
  assert.equal(st.mode & 0o777, 0o755)
  assert.equal(lstatSync(join(store, 'bin')).mode & 0o022, 0)
  assert.equal(readFileSync(file, 'utf8'), launcherText(first, store))
  let out = runLauncher(file, ['note', 'web-1', 'two words', '--', '-h'])
  assert.equal(out.status, 0, out.stderr)
  assert.equal(out.stdout, `arg:note\narg:web-1\narg:two words\narg:--\narg:-h\nhome:${store}\n`)
  // DOCKET_HOME in the caller's environment wins over the store the launcher was written for.
  assert.match(runLauncher(file, ['where'], '/elsewhere').stdout, /home:\/elsewhere\n$/)
  await worker.deactivate()

  // The plugin loads from another folder: the next start points the launcher at that copy.
  const moved = stubCli(join(top, "plugin b's copy", 'cli'))
  const again = await mount(moved, store, null)
  assert.equal(readFileSync(file, 'utf8'), launcherText(moved, store))
  assert.equal(runLauncher(file, ['list']).stdout, `arg:list\nhome:${store}\n`)
  await again.worker.deactivate()

  rmSync(join(top, "plugin b's copy"), { recursive: true })
  out = runLauncher(file, ['list'])
  assert.equal(out.status, 1)
  assert.equal(out.stdout, '')
  assert.equal(out.stderr, `Orca Docket's CLI is missing at ${moved}; open Orca to restore it\n`)
  // The CLI's default store names no store in the launcher: DOCKET_HOME stays the caller's.
  assert.ok(!/DOCKET_HOME/.test(launcherText('/x/cli/docket')))
})

test("the launcher is written only in a bin folder of the user's that nobody else can write to", async () => {
  const { store, cli } = sandbox('docket-launch-perm-')
  const bin = join(store, 'bin')
  mkdirSync(bin, { recursive: true })
  for (const mode of [0o775, 0o757, 0o777]) {
    chmodSync(bin, mode)
    assert.throws(
      () => writeLauncher(store, cli, false),
      new RegExp(`can be written by others \\(mode ${mode.toString(8)}\\): run chmod 755`),
    )
    assert.ok(!existsSync(launcherPath(store)))
  }
  // The worker logs the refusal and starts anyway; nothing is written.
  const { worker } = await mount(cli, store, null)
  assert.ok(!existsSync(launcherPath(store)))
  await worker.deactivate()
  chmodSync(bin, 0o755)
  writeLauncher(store, cli, false)
  assert.ok(existsSync(launcherPath(store)))

  const plain = join(store, 'other')
  mkdirSync(plain)
  writeFileSync(join(plain, 'bin'), 'a file\n')
  assert.throws(() => writeLauncher(plain, cli, false), /is not a folder/)
  // A bin folder of another user (root's /usr/bin) is refused before anything is written.
  if (process.getuid?.() !== 0)
    assert.throws(() => writeLauncher('/usr', cli, false), /\/usr\/bin belongs to another user/)
})

test('the skill is written with its single-sentence description of explicit tracking, sends agents to prime, and leaves other skills alone', async () => {
  const { store, skills, cli } = sandbox('docket-skill-')
  mkdirSync(join(skills, 'other'), { recursive: true })
  writeFileSync(join(skills, 'other', 'SKILL.md'), 'not ours\n')
  const { worker, state } = await mount(cli, store, skills)
  assert.deepEqual(state, { on: true, problem: null })
  const text = readFileSync(join(skills, 'orca-docket', 'SKILL.md'), 'utf8')
  assert.equal(text, skillText(launcherPath(store)))
  assert.match(text, /^---\nname: orca-docket\ndescription: (.+)\n---\n/)
  assert.equal(JSON.parse(/^description: (.+)$/m.exec(text)![1]), SKILL_DESCRIPTION)
  // One sentence that names what triggers it, and none of the words that collide with planning,
  // Claude's own memory or listing files.
  assert.equal(SKILL_DESCRIPTION.split(/\.(\s|$)/).filter((s) => s.trim()).length, 1)
  for (const word of [
    'explicitly asks to track',
    'track this',
    'which is their to-do and task list',
    'add items to their board, to-do list or task list',
    'add these to my to-do list',
    'make cards for',
    'board, cards or Orca Docket',
    'web-12',
    'starts with "Board card <id>:"',
  ])
    assert.ok(SKILL_DESCRIPTION.includes(word), word)
  assert.ok(!/\b(remember|plan|planning|list things)\b/i.test(SKILL_DESCRIPTION))
  assert.ok(text.includes(`Run \`${launcherPath(store)} prime\``))
  assert.match(text, /says Orca Docket's CLI is missing/)
  assert.match(text, new RegExp(`\\n<!-- orca-docket-skill ${SKILL_VERSION} [0-9a-f]{16} -->\\n$`))
  assert.equal(text, marked(bodyOf(text), SKILL_VERSION))
  assert.equal(readFileSync(join(skills, 'other', 'SKILL.md'), 'utf8'), 'not ours\n')
  assert.deepEqual(readdirSync(join(skills, 'orca-docket')), ['SKILL.md'])
  await worker.deactivate()
})

test("the worker's own defaults are HOME's ~/.claude/skills and DOCKET_HOME", async () => {
  const { home, store, cli } = sandbox('docket-skill-d-')
  const host = mockHost()
  const worker = await mountWorker(
    { ...main, default: (o: Parameters<typeof main.default>[0]) => main.default(o, cli) },
    { host },
  )
  assert.deepEqual(await worker.request('docket.agents'), { on: true, problem: null })
  assert.ok(existsSync(launcherPath(store)))
  assert.equal(
    readFileSync(join(home, '.claude', 'skills', 'orca-docket', 'SKILL.md'), 'utf8'),
    skillText(launcherPath(store)),
  )
  await worker.deactivate()
})

test('an unedited skill is replaced when older or naming another launcher; a newer or edited copy is kept', async () => {
  const { top, store, skills, cli } = sandbox('docket-skill-v-')
  const file = join(skills, 'orca-docket', 'SKILL.md')
  mkdirSync(join(skills, 'orca-docket'), { recursive: true })
  const current = skillText(launcherPath(store))
  writeFileSync(file, marked(bodyOf(current).replace('Run ', 'Please run '), SKILL_VERSION - 1))
  await (await mount(cli, store, skills)).worker.deactivate()
  assert.equal(readFileSync(file, 'utf8'), current)

  // Same version, another store: the launcher it names moved, so it is written again.
  const other = join(top, 'other-store')
  await (await mount(cli, other, skills)).worker.deactivate()
  assert.equal(readFileSync(file, 'utf8'), skillText(launcherPath(other)))

  // A newer copy (another Orca Docket, updated first) is not downgraded.
  const newer = marked(`${bodyOf(current)}newer body\n`, SKILL_VERSION + 1)
  writeFileSync(file, newer)
  const kept = await mount(cli, store, skills)
  assert.equal(readFileSync(file, 'utf8'), newer)
  assert.deepEqual(kept.state, { on: true, problem: null })
  await kept.worker.deactivate()

  // An older copy someone edited, and one whose marker has no hash, are theirs now.
  for (const edited of [
    `${bodyOf(marked(bodyOf(current), SKILL_VERSION - 1))}Also note the user's own rule.\n<!-- orca-docket-skill ${SKILL_VERSION - 1} ${'0'.repeat(16)} -->\n`,
    current.replace(/ [0-9a-f]{16} -->/, ' -->'),
  ]) {
    writeFileSync(file, edited)
    const e = await mount(cli, other, skills)
    assert.equal(readFileSync(file, 'utf8'), edited)
    assert.deepEqual(e.state, { on: true, problem: null })
    await e.worker.deactivate()
    assert.equal(installSkill(skills, skillText(launcherPath(other))), 'edited')
  }
})

test('the skill is written only under an existing ~/.claude that resolves inside the home folder', async () => {
  // No ~/.claude: nothing is written and ~/.claude is not created.
  const none = sandbox('docket-skill-h-', false)
  const a = await mount(none.cli, none.store, none.skills)
  assert.ok(!existsSync(join(none.home, '.claude')))
  assert.deepEqual(a.state, {
    on: false,
    problem: '~/.claude is missing, so Claude Code has not run here',
  })
  await assert.rejects(
    () => a.worker.request('docket.setAgents', { on: true }),
    /leaves the skill alone: ~\/\.claude is missing/,
  )
  assert.ok(!existsSync(join(none.home, '.claude')))
  await a.worker.deactivate()

  // ~/.claude, or ~/.claude/skills, links outside the home folder: nothing is written there.
  for (const link of ['.claude', join('.claude', 'skills')]) {
    const s = sandbox('docket-skill-o-', link !== '.claude')
    const outside = join(s.top, 'outside')
    mkdirSync(outside)
    symlinkSync(outside, join(s.home, link))
    const b = await mount(s.cli, s.store, s.skills)
    assert.deepEqual(readdirSync(outside), [])
    assert.deepEqual(b.state, {
      on: false,
      problem: '~/.claude/skills is outside your home folder',
    })
    await assert.rejects(
      () => b.worker.request('docket.setAgents', { on: true }),
      /outside your home folder/,
    )
    assert.deepEqual(readdirSync(outside), [])
    await b.worker.deactivate()
  }

  // A link that stays inside the home folder (dotfiles kept in ~/dotfiles) is fine.
  const dot = sandbox('docket-skill-i-', false)
  mkdirSync(join(dot.home, 'dotfiles', 'claude'), { recursive: true })
  symlinkSync(join(dot.home, 'dotfiles', 'claude'), join(dot.home, '.claude'))
  const c = await mount(dot.cli, dot.store, dot.skills)
  assert.deepEqual(c.state, { on: true, problem: null })
  assert.ok(existsSync(join(dot.home, 'dotfiles', 'claude', 'skills', 'orca-docket', 'SKILL.md')))
  await c.worker.deactivate()
})

test("a symlink or a skill Orca Docket did not write at the skill's path is never followed, written over or removed", async () => {
  const { top, home, store, skills, cli } = sandbox('docket-skill-l-')
  const problem = 'something else is at ~/.claude/skills/orca-docket'

  // The skill folder is a symlink: nothing is written through it.
  const target = join(home, 'target')
  mkdirSync(target)
  mkdirSync(skills)
  symlinkSync(target, join(skills, 'orca-docket'))
  const a = await mount(cli, store, skills)
  assert.deepEqual(readdirSync(target), [])
  assert.ok(lstatSync(join(skills, 'orca-docket')).isSymbolicLink())
  assert.deepEqual(a.state, { on: false, problem })
  await assert.rejects(
    () => a.worker.request('docket.setAgents', { on: true }),
    /leaves the skill alone: something else/,
  )
  await assert.rejects(
    () => a.worker.request('docket.setAgents', { on: false }),
    /leaves the skill alone: something else/,
  )
  // A refused Remove keeps no choice.
  assert.ok(!(main.AGENTS_KEY in a.host.data().storage))
  assert.deepEqual(readdirSync(target), [])
  assert.ok(lstatSync(join(skills, 'orca-docket')).isSymbolicLink())
  await a.worker.deactivate()

  // SKILL.md is a symlink to a file elsewhere: that file keeps its text.
  rmSync(join(skills, 'orca-docket'))
  mkdirSync(join(skills, 'orca-docket'))
  const elsewhere = join(top, 'elsewhere.md')
  writeFileSync(elsewhere, 'mine\n')
  symlinkSync(elsewhere, join(skills, 'orca-docket', 'SKILL.md'))
  const b = await mount(cli, store, skills)
  assert.equal(readFileSync(elsewhere, 'utf8'), 'mine\n')
  assert.ok(lstatSync(join(skills, 'orca-docket', 'SKILL.md')).isSymbolicLink())
  assert.deepEqual(b.state, { on: false, problem })
  await b.worker.deactivate()

  // A skill of the same name that someone else wrote.
  rmSync(join(skills, 'orca-docket'), { recursive: true })
  mkdirSync(join(skills, 'orca-docket'))
  writeFileSync(
    join(skills, 'orca-docket', 'SKILL.md'),
    '---\nname: orca-docket\n---\nsomeone else\n',
  )
  const c = await mount(cli, store, skills)
  assert.equal(
    readFileSync(join(skills, 'orca-docket', 'SKILL.md'), 'utf8'),
    '---\nname: orca-docket\n---\nsomeone else\n',
  )
  assert.deepEqual(c.state, { on: false, problem })
  await assert.rejects(
    () => c.worker.request('docket.setAgents', { on: false }),
    /leaves the skill alone/,
  )
  assert.ok(existsSync(join(skills, 'orca-docket', 'SKILL.md')))
  await c.worker.deactivate()
})

test('Remove deletes only the skill and is kept across restarts until Add writes it again', async () => {
  const { store, skills, cli } = sandbox('docket-skill-r-')
  mkdirSync(join(skills, 'other'), { recursive: true })
  writeFileSync(join(skills, 'other', 'SKILL.md'), 'other\n')
  const a = await mount(cli, store, skills)
  assert.deepEqual(await a.worker.request('docket.setAgents', { on: false }), {
    on: false,
    problem: null,
  })
  assert.ok(!existsSync(join(skills, 'orca-docket')))
  assert.deepEqual(readdirSync(skills), ['other'])
  assert.equal(a.host.data().storage[main.AGENTS_KEY], 'removed')
  // The launcher stays: Send to agent and docket show still name it.
  assert.ok(existsSync(launcherPath(store)))
  await assert.rejects(
    () => a.worker.request('docket.setAgents', { on: 'yes' } as any),
    /on must be true or false/,
  )
  await a.worker.deactivate()

  // A restart with the choice stored does not put it back.
  const b = await mount(cli, store, skills, a.host.data().storage)
  assert.deepEqual(b.state, { on: false, problem: null })
  assert.ok(!existsSync(join(skills, 'orca-docket')))
  assert.deepEqual(await b.worker.request('docket.setAgents', { on: true }), {
    on: true,
    problem: null,
  })
  assert.equal(
    readFileSync(join(skills, 'orca-docket', 'SKILL.md'), 'utf8'),
    skillText(launcherPath(store)),
  )
  assert.ok(!(main.AGENTS_KEY in b.host.data().storage))
  await b.worker.deactivate()

  // Something else left in the skill's folder stays, with the folder.
  writeFileSync(join(skills, 'orca-docket', 'notes.txt'), 'kept\n')
  const c = await mount(cli, store, skills)
  await c.worker.request('docket.setAgents', { on: false })
  assert.deepEqual(readdirSync(join(skills, 'orca-docket')), ['notes.txt'])
  await c.worker.deactivate()
})

test('a worker given a store and no skills folder writes no skill', async () => {
  const { store, cli } = sandbox('docket-skill-n-')
  const { worker, state } = await mount(cli, store, null)
  assert.deepEqual(state, { on: false, problem: 'no skills folder' })
  await assert.rejects(() => worker.request('docket.setAgents', { on: true }), /no skills folder/)
  await worker.deactivate()
})

test("the skill's frontmatter is valid YAML and carries the description as written", () => {
  const front = /^---\n([\s\S]*?)\n---\n/.exec(skillText('/x/bin/docket'))![1]
  const py = 'import sys, json, yaml; print(json.dumps(yaml.safe_load(sys.stdin.read())))'
  const r = spawnSync('python3', ['-I', '-c', py], { input: front, encoding: 'utf8' })
  if (r.status !== 0 && /No module named 'yaml'|ENOENT/.test(`${r.stderr}${r.error ?? ''}`)) return // no YAML parser here
  assert.equal(r.status, 0, r.stderr)
  assert.deepEqual(JSON.parse(r.stdout), { name: 'orca-docket', description: SKILL_DESCRIPTION })
})

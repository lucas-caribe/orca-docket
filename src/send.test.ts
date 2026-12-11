// Send to agent: the prompt, the targets in the focused workspace, and the worker's checks over a
// mock host (a card only from a board the worker resolved, a target only from what Orca lists now).
import './testenv'
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import * as main from './worker'
import { launcherPath } from './agents'
import {
  buildPrompt,
  chatTargetsIn,
  findOrcaCli,
  inWorkspace,
  parseAgentList,
  shownPath,
  targetsIn,
  wsLabel,
  type CliAgent,
  type Running,
  type Ws,
} from './send'

const CARD = {
  id: 'web-96',
  project: 'web',
  title: 'JPEG $(touch /tmp/pwned) experiment',
  status: 'review',
  model: 'sonnet',
  ref: null,
  repo: 'site-backend',
  deps: [],
  check: null,
  parent: null,
  notes: [],
  verdict: null,
}

test('the prompt carries only the card id, the board name and the CLI path, never card text', () => {
  const prompt = buildPrompt('web-96', 'projects', '~/Documents/orca-docket/cli/docket')
  assert.equal(
    prompt,
    'Board card web-96: first run ~/Documents/orca-docket/cli/docket prime and follow it, then ~/Documents/orca-docket/cli/docket --board projects show web-96 for the details. Move the card to progress when you start, note what you do as you go, and move it to review when you report back.',
  )
  // One line, so it goes in as a single message; the workflow is named in it.
  assert.ok(!/[\r\n]/.test(prompt))
  for (const step of [
    'prime and follow it',
    'to progress when you start',
    'note what you do as you go',
    'to review when you report back',
  ])
    assert.ok(prompt.includes(step), step)
  assert.throws(() => buildPrompt('web-96', '-rf', '/x/docket'), /Invalid board name/)
  assert.throws(() => buildPrompt('$(id)', 'projects', '/x/docket'), /Invalid card id/)
  for (const bad of [
    '/home/me/my plugins/docket',
    '/x/$(id)/docket',
    '/x/`id`/docket',
    "/x/a'b/docket",
    '/x/a;b/docket',
  ]) {
    assert.throws(() => buildPrompt('web-96', 'projects', bad), /cannot carry as one word/)
  }
})

test('the CLI path shows the home folder as ~', () => {
  assert.equal(
    shownPath('/home/me/Documents/orca-docket/cli/docket', '/home/me'),
    '~/Documents/orca-docket/cli/docket',
  )
  assert.equal(shownPath('/home/meant/cli/docket', '/home/me'), '/home/meant/cli/docket')
  assert.equal(
    shownPath('/opt/orca/plugins/docket/cli/docket', '/home/me/'),
    '/opt/orca/plugins/docket/cli/docket',
  )
})

const ws = (id: string, path: string): Ws => ({ id, name: basename(path), path })

test("targets: the focused workspace's agents at their prompt, then a new agent there; nothing from elsewhere", () => {
  const f = ws('f', '/w/focus'),
    other = ws('o', '/w/other')
  const running: Running[] = [
    { ws: f, terminalId: 't-idle', title: 'Fixing tests', agent: 'claude', state: 'done' },
    { ws: f, terminalId: 't-busy', title: 'Busy', agent: 'claude', state: 'working' },
    { ws: f, terminalId: 't-ask', title: 'Asking', agent: 'claude', state: 'blocked' },
    { ws: f, terminalId: 't-wait', title: 'Waiting', agent: 'codex', state: 'waiting' },
    { ws: f, terminalId: null, title: 'No terminal', agent: 'codex', state: 'done' },
    { ws: f, terminalId: 't-codex', title: null, agent: 'codex', state: 'done' },
    { ws: other, terminalId: 't-other', title: 'Elsewhere', agent: 'claude', state: 'done' },
  ]
  assert.deepEqual(
    targetsIn(f, running, true).map((t) => [t.key, t.label, t.workspace]),
    [
      ['agent:t-idle', 'Fixing tests', 'focus'],
      ['agent:t-codex', 'codex', 'focus'],
      ['new:f', 'New Claude agent', 'focus'],
    ],
  )
  assert.deepEqual(
    targetsIn(f, running, false).map((t) => t.key),
    ['agent:t-idle', 'agent:t-codex'],
  )
})

test("a workspace reads as its folder, with Orca's name when that differs", () => {
  assert.equal(wsLabel({ id: 'x', name: 'site-backend', path: '/w/site-backend/' }), 'site-backend')
  assert.equal(
    wsLabel({ id: 'x', name: 'master', path: '/w/site-ansible' }),
    'site-ansible · master',
  )
})

// The worker over a stub CLI that answers `show <id> --json` with CARD and `list` with it.
const STUBS = mkdtempSync(join(tmpdir(), 'docket-send-stub-'))
const CLI = join(STUBS, 'docket')
writeFileSync(
  CLI,
  `#!/bin/sh\nif [ "$1" = list ]; then echo '{"updated":"u","cards":[${JSON.stringify(CARD)}]}'; elif [ "$2" = web-96 ]; then echo '${JSON.stringify(CARD)}'; else echo "docket: no card $2" >&2; exit 1; fi\n`,
)
chmodSync(CLI, 0o755)
const STORE = mkdtempSync(join(tmpdir(), 'docket-send-store-'))
// A stand-in for Orca's CLI: `agent list --json` answers the chats in ORCA_CHATS, `agent send` answers
// accepted; ORCA_MODE makes either fail (or the send hang). Every call's argv goes to ORCA_LOG.
// No test runs the real Orca CLI, so no real session is ever listed or sent to.
const ORCA = join(STUBS, 'orca')
const ORCA_CHATS = join(STUBS, 'orca-chats.json')
const ORCA_LOG = join(STUBS, 'orca-calls.json')
const ORCA_MODE = join(STUBS, 'orca-mode')
writeFileSync(
  ORCA,
  `#!/usr/bin/env node
const fs = require('fs'); const a = process.argv.slice(2)
const log = ${JSON.stringify(ORCA_LOG)}
fs.writeFileSync(log, JSON.stringify([...(fs.existsSync(log) ? JSON.parse(fs.readFileSync(log, 'utf8')) : []), a]))
const mode = fs.existsSync(${JSON.stringify(ORCA_MODE)}) ? fs.readFileSync(${JSON.stringify(ORCA_MODE)}, 'utf8') : ''
const fail = (m) => { process.stdout.write(JSON.stringify({ ok: false, error: { code: 'x', message: m } })); process.exit(1) }
if (a[0] === 'agent' && a[1] === 'list') {
  if (mode === 'fail-list') fail('the Orca runtime is not reachable')
  const count = ${JSON.stringify(join(STUBS, 'orca-lists'))}
  fs.writeFileSync(count, String(Number(fs.existsSync(count) ? fs.readFileSync(count, 'utf8') : 0) + 1))
  process.stdout.write(JSON.stringify({ ok: true, result: { agents: JSON.parse(fs.readFileSync(${JSON.stringify(ORCA_CHATS)}, 'utf8')), truncated: false } }))
} else if (a[0] === 'agent' && a[1] === 'send') {
  if (mode === 'fail-send') fail('that chat is closed')
  if (mode === 'hang-send') { setTimeout(() => process.stdout.write(JSON.stringify({ ok: true, result: {} })), 3000); return }
  process.stdout.write(JSON.stringify({ ok: true, result: { requestId: 'r-1', accepted: true } }))
} else fail('unexpected command')
`,
)
chmodSync(ORCA, 0o755)
const orcaCalls = (): string[][] =>
  existsSync(ORCA_LOG) ? JSON.parse(readFileSync(ORCA_LOG, 'utf8')) : []
const orcaSends = () => orcaCalls().filter((a) => a[1] === 'send')
function orcaWorld(chats: unknown[] = [], mode = '') {
  writeFileSync(ORCA_CHATS, JSON.stringify(chats))
  writeFileSync(ORCA_MODE, mode)
  rmSync(ORCA_LOG, { force: true })
  rmSync(ORCA_LISTS, { force: true })
}
/** How many times the stand-in listed agents. */
const ORCA_LISTS = join(STUBS, 'orca-lists')
const orcaLists = () => (existsSync(ORCA_LISTS) ? Number(readFileSync(ORCA_LISTS, 'utf8')) : 0)
orcaWorld()
const stubbed = {
  ...main,
  default: (orca: Parameters<typeof main.default>[0]) => main.default(orca, CLI, STORE, ORCA),
}
const noOrca = {
  ...main,
  default: (orca: Parameters<typeof main.default>[0]) => main.default(orca, CLI, STORE, null),
}
const BOARD_ROOT = realpathSync(mkdtempSync(join(tmpdir(), 'send-board-')))
writeFileSync(join(STORE, 'registry.json'), JSON.stringify({ [BOARD_ROOT]: 'send' }))
writeFileSync(join(STORE, 'send.json'), '{}')
const FILE = join(STORE, 'send.json')

const WORKSPACES = [
  { id: 'focus', kind: 'folder', name: 'focus', path: BOARD_ROOT, branch: null, hostId: 'local' },
  {
    id: 'remote',
    kind: 'worktree',
    name: 'remote',
    path: '/srv/remote',
    branch: 'b',
    hostId: 'ssh:box',
  },
  {
    id: 'repo',
    kind: 'worktree',
    name: 'site-backend',
    path: '/w/site-backend',
    branch: 'b',
    hostId: 'local',
  },
]
/** What the mock Orca answers; a test changes it between calls, as Orca would change. */
type World = {
  focus: string
  agents: Record<
    string,
    {
      terminalId: string | null
      title: string | null
      agent: string | null
      state: string
      stateStartedAt: number
    }[]
  >
}
const world = (): World => ({
  focus: 'focus',
  agents: {
    focus: [
      {
        terminalId: 't-idle',
        title: 'Reviewing',
        agent: 'claude',
        state: 'done',
        stateStartedAt: 0,
      },
      { terminalId: 't-busy', title: 'Busy', agent: 'claude', state: 'working', stateStartedAt: 0 },
    ],
    repo: [
      {
        terminalId: 't-repo',
        title: 'Repo agent',
        agent: 'claude',
        state: 'done',
        stateStartedAt: 0,
      },
    ],
    remote: [
      {
        terminalId: 't-remote',
        title: 'Remote',
        agent: 'claude',
        state: 'done',
        stateStartedAt: 0,
      },
    ],
  },
})
const GRANTED = [
  'storage:own',
  'workspace:write',
  'workspace:read',
  'agent:launch',
  'agent:read',
  'terminal:send',
]
function host(w: World = world(), capabilities: string[] = GRANTED) {
  return mockHost({
    capabilities,
    results: {
      'workspace.readContext': () => ({
        workspaceId: w.focus,
        branch: '',
        displayName: w.focus,
        terminals: [{ id: 't-shell', title: 'zsh' }, { id: 't-idle' }, { id: 't-busy' }],
      }),
      'workspace.list': () => ({ workspaces: WORKSPACES, truncated: false }),
      'agents.list': (p: { workspaceId: string }) => ({ agents: w.agents[p.workspaceId] ?? [] }),
      'terminal.sendText': () => ({ accepted: true }),
      'agent.launch': () => ({ terminalId: 't-new' }),
      'terminal.focus': () => ({ focused: true }),
    },
  })
}
/** A worker that has resolved the board (as a page's docket.list does first). */
async function worker(h = host(), plugin = stubbed) {
  const w = await mountWorker(plugin, { host: h })
  const list: any = await w.request('docket.list', { root: BOARD_ROOT })
  assert.equal(list.board.file, FILE)
  assert.equal(list.board.kind, 'docket')
  return w
}
// The tests' store is not the default one, so the prompt names it.
// The prompt names the launcher the worker writes in the store, never the plugin's own CLI path.
const PROMPT = buildPrompt('web-96', 'send', launcherPath(STORE), STORE)
const send = (
  w: Awaited<ReturnType<typeof worker>>,
  target: unknown,
  extra: Record<string, unknown> = {},
) =>
  w.request('docket.send', { id: 'web-96', board: FILE, prompt: PROMPT, target, ...extra } as any)

test('the preview builds the prompt from the card the worker reads, and offers only the focused workspace', async () => {
  const h = host()
  const w = await worker(h)
  const out: any = await w.request('docket.sendPreview', { id: 'web-96', board: FILE })
  assert.equal(
    out.prompt,
    `Board card web-96: first run DOCKET_HOME=${STORE} ${STORE}/bin/docket prime and follow it, then DOCKET_HOME=${STORE} ${STORE}/bin/docket --board send show web-96 for the details. Move the card to progress when you start, note what you do as you go, and move it to review when you report back.`,
  )
  assert.equal(out.prompt.includes('touch'), false)
  assert.deepEqual(
    out.targets.map((t: any) => t.key),
    ['agent:t-idle', 'new:focus'],
  )
  // Only the focused workspace is asked for its agents.
  assert.deepEqual(h.callsOf('agents.list'), [{ workspaceId: 'focus' }])
  assert.deepEqual(h.refusals, [])
  await w.deactivate()
})

test('send types the prompt into an idle agent, or launches a new agent with it, and changes no card', async () => {
  const h = host()
  const w = await worker(h)
  const one: any = await send(w, { kind: 'agent', terminalId: 't-idle' })
  assert.equal(one.terminalId, 't-idle')
  assert.deepEqual(h.callsOf('terminal.sendText'), [
    { terminalId: 't-idle', text: PROMPT, enter: true },
  ])
  const two: any = await send(w, { kind: 'new', workspaceId: 'focus' })
  assert.equal(two.terminalId, 't-new')
  assert.deepEqual(h.callsOf('agent.launch'), [
    { workspaceId: 'focus', agent: 'claude', prompt: PROMPT },
  ])
  assert.deepEqual(await w.request('docket.showAgent', { terminalId: 't-new' }), { focused: true })
  assert.deepEqual(h.refusals, [])
  await w.deactivate()
})

test('the worker never sends to a terminal Orca does not list as an idle agent in the focused workspace', async () => {
  const state = world()
  const h = host(state)
  const w = await worker(h)
  // A shell of the focused workspace, a busy agent, agents of another local or remote workspace, an
  // unknown id, a forged kind: each refused, at send time, from Orca's list.
  for (const target of [
    { kind: 'agent', terminalId: 't-shell' },
    { kind: 'agent', terminalId: 't-busy' },
    { kind: 'agent', terminalId: 't-repo' },
    { kind: 'agent', terminalId: 't-remote' },
    { kind: 'agent', terminalId: 't-nobody' },
    { kind: 'new', workspaceId: 'repo' },
    { kind: 'new', workspaceId: 'remote' },
    { kind: 'shell', command: 'rm -rf /' },
  ]) {
    await assert.rejects(
      () => send(w, target),
      /Nothing was sent: pick again from the refreshed list/,
    )
  }
  // Previewed while idle, then busy by the time Send is pressed: refused, and the new preview drops it.
  assert.deepEqual(
    ((await w.request('docket.sendPreview', { id: 'web-96', board: FILE })) as any).targets.map(
      (t: any) => t.key,
    ),
    ['agent:t-idle', 'new:focus'],
  )
  state.agents.focus[0].state = 'working'
  await assert.rejects(
    () => send(w, { kind: 'agent', terminalId: 't-idle' }),
    /That session is not an agent waiting at its prompt in .* now\. Nothing was sent/,
  )
  assert.deepEqual(
    ((await w.request('docket.sendPreview', { id: 'web-96', board: FILE })) as any).targets.map(
      (t: any) => t.key,
    ),
    ['new:focus'],
  )
  // Idle again, but Orca's focus moved to another workspace: its agents were never offered here.
  state.agents.focus[0].state = 'done'
  state.focus = 'repo'
  await assert.rejects(
    () => send(w, { kind: 'agent', terminalId: 't-idle' }),
    /not an agent waiting at its prompt in site-backend now/,
  )
  await assert.rejects(() => send(w, { kind: 'new', workspaceId: 'focus' }), /not the one in focus/)
  // A remote workspace in focus offers nothing.
  state.focus = 'remote'
  assert.deepEqual(
    ((await w.request('docket.sendPreview', { id: 'web-96', board: FILE })) as any).targets,
    [],
  )
  assert.deepEqual(h.callsOf('terminal.sendText'), [])
  assert.deepEqual(h.callsOf('agent.launch'), [])
  await assert.rejects(
    () => w.request('docket.showAgent', { terminalId: 't-idle' }),
    /Only an agent a card was sent to/,
  )
  await w.deactivate()
})

test('send refuses a changed prompt, a board the worker did not resolve, an unknown card and a bad id', async () => {
  const h = host()
  const w = await worker(h)
  const t = { kind: 'new', workspaceId: 'focus' }
  await assert.rejects(() => send(w, t, { prompt: 'echo hi' }), /changed since the preview/)
  await assert.rejects(() => send(w, t, { board: '/tmp/other.json' }), /Unknown board/)
  await assert.rejects(() => send(w, t, { id: 'web-1' }), /no card web-1/)
  await assert.rejects(() => send(w, t, { id: '--json' }), /Invalid card id/)
  assert.deepEqual(h.callsOf('terminal.sendText'), [])
  assert.deepEqual(h.callsOf('agent.launch'), [])
  await w.deactivate()
})

test('targets follow the grants: without agent:read and terminal:send no agent is listed or typed into', async () => {
  const h = host(world(), ['storage:own', 'workspace:write', 'workspace:read', 'agent:launch'])
  const w = await worker(h)
  const out: any = await w.request('docket.sendPreview', { id: 'web-96', board: FILE })
  assert.deepEqual(
    out.targets.map((t: any) => t.key),
    ['new:focus'],
  )
  await assert.rejects(() => send(w, { kind: 'agent', terminalId: 't-idle' }), /Nothing was sent/)
  assert.deepEqual(h.callsOf('agents.list'), [])
  assert.deepEqual(h.refusals, [])
  await w.deactivate()
})

test('one send per target at a time, then a cooldown; another target is not held up', async () => {
  const before = main.SEND_COOLDOWN.ms
  main.SEND_COOLDOWN.ms = 200
  let release!: () => void
  const gate = new Promise<void>((r) => (release = r))
  const h = mockHost({
    capabilities: GRANTED,
    results: {
      'workspace.readContext': () => ({
        workspaceId: 'focus',
        branch: '',
        displayName: 'focus',
        terminals: [],
      }),
      'workspace.list': () => ({ workspaces: WORKSPACES, truncated: false }),
      'agents.list': () => ({ agents: world().agents.focus }),
      'terminal.sendText': async () => (await gate, { accepted: true }),
      'agent.launch': () => ({ terminalId: 't-new' }),
    },
  })
  const w = await worker(h)
  try {
    const first = send(w, { kind: 'agent', terminalId: 't-idle' })
    await new Promise((r) => setTimeout(r, 20))
    // While the first is in flight, and during the cooldown after it: refused, nothing typed.
    await assert.rejects(
      () => send(w, { kind: 'agent', terminalId: 't-idle' }),
      /A card just went to Reviewing in .*Nothing was sent: wait a few seconds/,
    )
    release()
    await first
    await assert.rejects(
      () => send(w, { kind: 'agent', terminalId: 't-idle' }),
      /A card just went to/,
    )
    // A new agent in the workspace is another target.
    assert.equal(
      ((await send(w, { kind: 'new', workspaceId: 'focus' })) as any).terminalId,
      't-new',
    )
    await assert.rejects(
      () => send(w, { kind: 'new', workspaceId: 'focus' }),
      /A card just went to New Claude agent/,
    )
    assert.equal(h.callsOf('terminal.sendText').length, 1)
    assert.equal(h.callsOf('agent.launch').length, 1)
    await new Promise((r) => setTimeout(r, 230))
    await send(w, { kind: 'agent', terminalId: 't-idle' })
    assert.equal(h.callsOf('terminal.sendText').length, 2)
  } finally {
    main.SEND_COOLDOWN.ms = before
    await w.deactivate()
  }
})

// Chats, as `orca agent list --json` lists them: session ids are UUIDs.
const sid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const chat = (n: number, extra: Partial<CliAgent> = {}): CliAgent => ({
  orcaSessionId: sid(n),
  kind: 'chat',
  state: 'done',
  worktreeId: 'focus',
  hostId: 'local',
  title: `Chat ${n}`,
  agent: 'claude',
  updatedAt: n,
  ...extra,
})
const CHATS = [
  chat(1),
  chat(2, { state: 'working', title: 'Working chat' }),
  chat(3, { state: 'blocked' }),
  chat(4, { state: 'waiting' }),
  chat(5, { worktreeId: 'repo' }),
  chat(6, { hostId: 'ssh:box' }),
  chat(7, { orcaSessionId: '-x; not a session' }),
  { ...chat(8), kind: 'terminal', orcaSessionId: null },
]

test("chat targets: the focused workspace's chats, idle or working, newest first; never blocked, waiting, elsewhere or remote", () => {
  const f = ws('focus', '/w/focus')
  assert.deepEqual(
    chatTargetsIn(f, CHATS).map((t) => [t.key, t.kind === 'chat' && t.state, t.label]),
    [
      [`chat:${sid(2)}`, 'working', 'Working chat'],
      [`chat:${sid(1)}`, 'idle', 'Chat 1'],
    ],
  )
  // Chats come first, then terminal agents at their prompt, then a new agent.
  const running: Running[] = [
    { ws: f, terminalId: 't-idle', title: 'Term', agent: 'claude', state: 'done' },
  ]
  assert.deepEqual(
    targetsIn(f, running, true, CHATS).map((t) => t.kind),
    ['chat', 'chat', 'agent', 'new'],
  )
})

test("the agent list is read only in the Orca CLI's JSON shape", () => {
  assert.equal(
    parseAgentList(JSON.stringify({ ok: true, result: { agents: [chat(1)] } }))[0].orcaSessionId,
    sid(1),
  )
  assert.throws(() => parseAgentList('not json'), /did not answer JSON/)
  assert.throws(
    () => parseAgentList(JSON.stringify({ ok: false, error: { message: 'down' } })),
    /down/,
  )
  assert.throws(() => parseAgentList(JSON.stringify({ ok: true, result: {} })), /no agents list/)
})

test("Orca's CLI is found where Orca installs it, never on the PATH and never the screen reader", () => {
  const all = () => true
  assert.equal(
    findOrcaCli({ ORCA_CLI_COMMAND: '/opt/orca/bin/orca' }, '/home/me', 'linux', all),
    '/opt/orca/bin/orca',
  )
  assert.equal(
    findOrcaCli({ ORCA_CLI_BIN_DIR: '/opt/shim' }, '/home/me', 'linux', all),
    '/opt/shim/orca',
  )
  assert.equal(
    findOrcaCli({ ORCA_USER_DATA_PATH: '/data/orca' }, '/home/me', 'linux', all),
    '/data/orca/linux-orca-cli-shim/orca',
  )
  assert.equal(
    findOrcaCli({}, '/home/me', 'linux', all),
    '/home/me/.config/orca/linux-orca-cli-shim/orca',
  )
  assert.equal(
    findOrcaCli(
      { ORCA_CLI_COMMAND: '/usr/bin/orca' },
      '/home/me',
      'linux',
      (p) => p === '/usr/bin/orca',
    ),
    null,
  )
  assert.equal(
    findOrcaCli(
      { ORCA_CLI_COMMAND: 'orca', PATH: '/usr/bin' },
      '/home/me',
      'linux',
      (p) => p === 'orca',
    ),
    null,
  )
  assert.equal(findOrcaCli({}, '/home/me', 'darwin', all), null)
  assert.equal(
    findOrcaCli({}, '/home/me', 'linux', () => false),
    null,
  )
})

test("the preview offers the focused workspace's chats first; a chat send goes through Orca's CLI with the worker's prompt only", async () => {
  orcaWorld(CHATS)
  const h = host()
  const w = await worker(h)
  const out: any = await w.request('docket.sendPreview', { id: 'web-96', board: FILE })
  assert.deepEqual(
    out.targets.map((t: any) => t.key),
    [`chat:${sid(2)}`, `chat:${sid(1)}`, 'agent:t-idle', 'new:focus'],
  )
  assert.deepEqual(orcaCalls(), [['agent', 'list', '--json']])
  const one: any = await send(w, { kind: 'chat', sessionId: sid(1) })
  assert.equal(one.terminalId, null)
  assert.equal(one.target.state, 'idle')
  // A working chat takes it too: the CLI queues it behind the turn (never --now).
  const two: any = await send(w, { kind: 'chat', sessionId: sid(2) })
  assert.equal(two.target.state, 'working')
  assert.deepEqual(orcaSends(), [
    ['agent', 'send', '--id', `orca_session_id:${sid(1)}`, '--text', PROMPT, '--json'],
    ['agent', 'send', '--id', `orca_session_id:${sid(2)}`, '--text', PROMPT, '--json'],
  ])
  assert.ok(!orcaCalls().flat().includes('--now'))
  // The list is read again at each send.
  assert.equal(orcaCalls().filter((a) => a[1] === 'list').length, 3)
  assert.deepEqual(h.callsOf('terminal.sendText'), [])
  await assert.rejects(
    () => w.request('docket.showAgent', { terminalId: sid(1) }),
    /Only an agent a card was sent to/,
  )
  await w.deactivate()
})

test('a chat that is blocked, waiting, elsewhere, remote, unknown, gone or blocked since the preview is never sent to', async () => {
  orcaWorld(CHATS)
  const w = await worker()
  for (const n of [3, 4, 5, 6, 99]) {
    await assert.rejects(
      () => send(w, { kind: 'chat', sessionId: sid(n) }),
      /That chat is not one in .*focus that is idle or working now\. Nothing was sent/,
    )
  }
  await assert.rejects(
    () => send(w, { kind: 'chat', sessionId: 'not-a-session' }),
    /Nothing was sent/,
  )
  // Previewed idle, then gone; previewed working, then blocked.
  await w.request('docket.sendPreview', { id: 'web-96', board: FILE })
  orcaWorld([chat(2, { state: 'blocked' })])
  await assert.rejects(() => send(w, { kind: 'chat', sessionId: sid(1) }), /Nothing was sent/)
  await assert.rejects(() => send(w, { kind: 'chat', sessionId: sid(2) }), /Nothing was sent/)
  // Idle again, but Orca's focus moved to another workspace.
  orcaWorld(CHATS)
  const state = world()
  state.focus = 'repo'
  const moved = await worker(host(state))
  await assert.rejects(
    () => send(moved, { kind: 'chat', sessionId: sid(1) }),
    /not one in site-backend that is idle or working now/,
  )
  assert.deepEqual(orcaSends(), [])
  await w.deactivate()
  await moved.deactivate()
})

test("without Orca's CLI, or when it fails, the preview has no chats and a chat send says why; a refused send says so", async () => {
  orcaWorld(CHATS)
  const none = await worker(host(), noOrca)
  const out: any = await none.request('docket.sendPreview', { id: 'web-96', board: FILE })
  assert.deepEqual(
    out.targets.map((t: any) => t.key),
    ['agent:t-idle', 'new:focus'],
  )
  await assert.rejects(
    () => send(none, { kind: 'chat', sessionId: sid(1) }),
    /The chats in .*focus could not be read: Orca's command-line tool was not found, so its chats cannot be reached\. Nothing was sent/,
  )
  await none.deactivate()
  orcaWorld(CHATS, 'fail-list')
  const down = await worker()
  assert.deepEqual(
    ((await down.request('docket.sendPreview', { id: 'web-96', board: FILE })) as any).targets.map(
      (t: any) => t.key,
    ),
    ['agent:t-idle', 'new:focus'],
  )
  await assert.rejects(
    () => send(down, { kind: 'chat', sessionId: sid(1) }),
    /could not be read: orca agent list failed: the Orca runtime is not reachable\. Nothing was sent/,
  )
  await down.deactivate()
  orcaWorld(CHATS, 'fail-send')
  const refused = await worker()
  await assert.rejects(
    () => send(refused, { kind: 'chat', sessionId: sid(1) }),
    /orca agent send failed: that chat is closed/,
  )
  assert.equal(orcaSends().length, 1)
  await refused.deactivate()
  orcaWorld()
})

test('a chat takes one send at a time, then a cooldown', async () => {
  const before = main.SEND_COOLDOWN.ms
  main.SEND_COOLDOWN.ms = 200
  orcaWorld(CHATS)
  const w = await worker()
  try {
    await send(w, { kind: 'chat', sessionId: sid(1) })
    await assert.rejects(
      () => send(w, { kind: 'chat', sessionId: sid(1) }),
      /A card just went to Chat 1 in .*Nothing was sent/,
    )
    // Another chat is another target.
    await send(w, { kind: 'chat', sessionId: sid(2) })
    assert.equal(orcaSends().length, 2)
    await new Promise((r) => setTimeout(r, 230))
    await send(w, { kind: 'chat', sessionId: sid(1) })
    assert.equal(orcaSends().length, 3)
  } finally {
    main.SEND_COOLDOWN.ms = before
    orcaWorld()
    await w.deactivate()
  }
})

test('chats with real Orca session ids and workspace ids: UUIDs and claude_ ids, folder and repo::path workspaces', () => {
  // Shapes as `orca agent list --json` and the host API's workspace.list give them.
  const folderWs: Ws = {
    id: 'folder:21812276-d96a-4b88-b124-89b7a4f4e407',
    name: 'studio workspace',
    path: '/home/me/code/studio',
  }
  const repoWs: Ws = {
    id: '9e0ae9f1-65eb-42c2-aebe-1766e1f5e39b::/home/me/code/studio/pantry/pantry-workspace',
    name: 'master',
    path: '/home/me/code/studio/pantry/pantry-workspace',
  }
  const chats = [
    chat(1, {
      orcaSessionId: 'c286301f-7c58-414f-90cf-dda62d8d86b8',
      worktreeId: 'folder:21812276-d96a-4b88-b124-89b7a4f4e407',
    }),
    chat(2, {
      orcaSessionId: 'claude_5f0e2c1a_9b3d_4e7f_8a21_0c6d9e4b7f13',
      worktreeId: 'folder:21812276-d96a-4b88-b124-89b7a4f4e407',
    }),
    chat(3, {
      orcaSessionId: 'claude_1a2b3c4d_5e6f_4a1b_9c8d_7e6f5a4b3c2d',
      worktreeId:
        '9e0ae9f1-65eb-42c2-aebe-1766e1f5e39b::/home/me/code/studio/pantry/pantry-workspace',
    }),
    chat(4, {
      orcaSessionId: '7d6cd760-7ac5-44bc-9ffb-83cbd03a840c',
      worktreeId:
        '2cadb390-99a4-4d30-9b0c-13b30c7786ce::/home/me/code/studio/red/redstone-workspace',
    }),
    chat(5, { orcaSessionId: '--now', worktreeId: 'folder:21812276-d96a-4b88-b124-89b7a4f4e407' }),
    chat(6, { orcaSessionId: 'a b', worktreeId: 'folder:21812276-d96a-4b88-b124-89b7a4f4e407' }),
  ]
  assert.deepEqual(
    chatTargetsIn(folderWs, chats).map((t) => t.kind === 'chat' && t.sessionId),
    ['claude_5f0e2c1a_9b3d_4e7f_8a21_0c6d9e4b7f13', 'c286301f-7c58-414f-90cf-dda62d8d86b8'],
  )
  assert.deepEqual(
    chatTargetsIn(repoWs, chats).map((t) => t.kind === 'chat' && t.sessionId),
    ['claude_1a2b3c4d_5e6f_4a1b_9c8d_7e6f5a4b3c2d'],
  )
  // The same worktree under another id form matches by its path; another path never does.
  assert.equal(
    inWorkspace(
      '9e0ae9f1-65eb-42c2-aebe-1766e1f5e39b::/home/me/code/studio/pantry/pantry-workspace/',
      { ...repoWs, id: 'other-form' },
    ),
    true,
  )
  assert.equal(
    inWorkspace(
      '9e0ae9f1-65eb-42c2-aebe-1766e1f5e39b::/home/me/code/studio/pantry/pantry-workspace-old',
      repoWs,
    ),
    false,
  )
  assert.equal(inWorkspace('folder:00000000-0000-4000-8000-000000000000', folderWs), false)
  assert.equal(inWorkspace(null, folderWs), false)
})

test('the prompt names a store other than the default as DOCKET_HOME, an absolute path', () => {
  assert.equal(
    buildPrompt('web-96', 'projects', '~/x/docket', '/srv/boards'),
    'Board card web-96: first run DOCKET_HOME=/srv/boards ~/x/docket prime and follow it, then DOCKET_HOME=/srv/boards ~/x/docket --board projects show web-96 for the details. Move the card to progress when you start, note what you do as you go, and move it to review when you report back.',
  )
  assert.throws(() => buildPrompt('web-96', 'projects', '~/x/docket', 'boards'), /absolute path/)
  assert.throws(
    () => buildPrompt('web-96', 'projects', '~/x/docket', '/srv/my boards'),
    /absolute path/,
  )
})

test('a send that times out after it started says the card may have been sent, and the gate stays shut for the cooldown', async () => {
  const before = { ...main.ORCA_TIMEOUTS }
  main.ORCA_TIMEOUTS.sendMs = 300
  orcaWorld(CHATS, 'hang-send')
  const w = await worker()
  try {
    await assert.rejects(
      () => send(w, { kind: 'chat', sessionId: sid(1) }),
      /Chat 1 in .* did not answer in time: the card may have been sent\. Look there before sending it again\./,
    )
    await assert.rejects(
      () => send(w, { kind: 'chat', sessionId: sid(1) }),
      /A card just went to Chat 1/,
    )
  } finally {
    Object.assign(main.ORCA_TIMEOUTS, before)
    orcaWorld()
    await w.deactivate()
  }
  // A terminal whose host call times out reads the same.
  const h = mockHost({
    capabilities: GRANTED,
    results: {
      'workspace.readContext': () => ({
        workspaceId: 'focus',
        branch: '',
        displayName: 'focus',
        terminals: [],
      }),
      'workspace.list': () => ({ workspaces: WORKSPACES, truncated: false }),
      'agents.list': () => ({ agents: world().agents.focus }),
      'terminal.sendText': () => {
        throw Object.assign(new Error('timed out'), { code: 'timeout', retryable: true })
      },
    },
  })
  const t = await worker(h)
  await assert.rejects(
    () => send(t, { kind: 'agent', terminalId: 't-idle' }),
    /Reviewing in .* did not answer in time: the card may have been sent/,
  )
  await assert.rejects(
    () => send(t, { kind: 'agent', terminalId: 't-idle' }),
    /A card just went to Reviewing/,
  )
  await t.deactivate()
})

test("a terminal agent's state is read after the chat listing, right before it is typed into", async () => {
  orcaWorld(CHATS)
  const state = world()
  // The terminal turns blocked while the chats are listed for the send (the stand-in's second listing).
  const h = mockHost({
    capabilities: GRANTED,
    results: {
      'workspace.readContext': () => ({
        workspaceId: 'focus',
        branch: '',
        displayName: 'focus',
        terminals: [],
      }),
      'workspace.list': () => ({ workspaces: WORKSPACES, truncated: false }),
      'agents.list': () => ({
        agents: state.agents.focus.map((a) => (orcaLists() >= 2 ? { ...a, state: 'blocked' } : a)),
      }),
      'terminal.sendText': () => ({ accepted: true }),
    },
  })
  const w = await worker(h)
  const out: any = await w.request('docket.sendPreview', { id: 'web-96', board: FILE })
  assert.ok(out.targets.some((t: any) => t.key === 'agent:t-idle'))
  await assert.rejects(
    () => send(w, { kind: 'agent', terminalId: 't-idle' }),
    /not an agent waiting at its prompt .*Nothing was sent/,
  )
  assert.deepEqual(h.callsOf('terminal.sendText'), [])
  orcaWorld()
  await w.deactivate()
})

// Runs src/worker.ts's activate(orca) over a mock host, with a stub docket CLI.
import './testenv'
import { execFileSync } from 'node:child_process'
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
  utimesSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test as nodeTest } from 'node:test'
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import * as main from './worker'

/** The CLI bundled in the plugin folder, which the worker runs. */
const REAL = main.findCli()
// Most tests run a stand-in CLI, handed to activate(); the one real-CLI test and the init test use REAL.
const STUBS = mkdtempSync(join(tmpdir(), 'docket-stub-'))
const CLI = join(STUBS, 'docket')
/** The store every test registers its folders in (each test uses its own folders and names). */
const STORE = mkdtempSync(join(tmpdir(), 'docket-store-'))
// No test reaches Orca's own CLI (null: none found), so no real chat is ever listed or sent to.
const stubbed = {
  ...main,
  default: (orca: Parameters<typeof main.default>[0]) => main.default(orca, CLI, STORE, null),
}
const real = {
  ...main,
  default: (orca: Parameters<typeof main.default>[0]) =>
    main.default(orca, main.findCli(), STORE, null),
}

/** Registers `root` in `store` as `name` with `board` as its board file's content; answers the board file. */
function register(
  root: string,
  board: string = '{}',
  name: string = basename(root),
  store: string = STORE,
): string {
  const registry = join(store, 'registry.json')
  const all = existsSync(registry) ? JSON.parse(readFileSync(registry, 'utf8')) : {}
  writeFileSync(registry, JSON.stringify({ ...all, [realpathSync(root)]: name }))
  const file = join(store, `${name}.json`)
  writeFileSync(file, board)
  return file
}

type Ws = {
  id: string
  kind: 'worktree' | 'folder'
  name: string
  path: string
  branch: string | null
  hostId: string | null
}
/** A host whose focused workspace is `focus()` among `workspaces`. */
function hostOf(
  workspaces: Ws[],
  focus: () => string,
  results: Record<string, (params: any) => unknown> = {},
) {
  return mockHost({
    results: {
      'workspace.readContext': () => ({
        workspaceId: focus(),
        branch: '',
        displayName: focus(),
        terminals: [],
      }),
      'workspace.list': () => ({ workspaces, truncated: false }),
      ...results,
    },
  })
}
/** A host focused on the local folder workspace `dir`. */
const hostAt = (dir: string, results: Record<string, (params: any) => unknown> = {}) =>
  hostOf(
    [{ id: 'w', kind: 'folder', name: 'w', path: dir, branch: null, hostId: 'local' }],
    () => 'w',
    results,
  )

test('lists cards, shows one, refuses a bad id and posts when the file moves', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'board-'))
  const file = register(dir)
  const bin = CLI
  writeFileSync(
    bin,
    '#!/bin/sh\nif [ "$1" = list ]; then echo \'{"updated":"u","cards":[{"id":"a-1"}]}\'; else echo \'{"id":"a-1"}\'; fi\n',
  )
  chmodSync(bin, 0o755)
  // Settings no longer pick the board or the CLI: these stored values are ignored.
  const host = mockHost({
    settings: { boardPath: '/bin/false', boardFile: '/elsewhere/board.json' },
    results: {
      'workspace.readContext': () => ({
        workspaceId: 'w',
        branch: '',
        displayName: 'w',
        terminals: [],
      }),
      'workspace.list': () => ({
        workspaces: [
          { id: 'w', kind: 'folder', name: 'w', path: dir, branch: null, hostId: 'local' },
        ],
        truncated: false,
      }),
    },
  })
  const worker = await mountWorker(stubbed, { host })
  const list: any = await worker.request('docket.list')
  assert.equal(list.cards[0].id, 'a-1')
  assert.equal(list.updated, 'u')
  assert.equal(list.board.file, file)
  assert.deepEqual(await worker.request('docket.show', { id: 'a-1' }), { card: { id: 'a-1' } })
  await assert.rejects(() => worker.request('docket.show', { id: '--x' }))
  utimesSync(file, new Date(), new Date(Date.now() + 5000))
  assert.notEqual(((await worker.request('docket.mtime')) as any).mtime, list.mtime)
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('writes: validates, passes text verbatim as one argument, posts the change', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'board-w-'))
  register(dir)
  const log = join(dir, 'calls.json')
  const bin = CLI
  // A stand-in CLI: records each call's argv, answers list and show.
  writeFileSync(
    bin,
    `#!/usr/bin/env node
const fs = require('fs'); const a = process.argv.slice(2)
const calls = fs.existsSync(${JSON.stringify(log)}) ? JSON.parse(fs.readFileSync(${JSON.stringify(log)})) : []
calls.push(a); fs.writeFileSync(${JSON.stringify(log)}, JSON.stringify(calls))
const card = { id: 'a-1', project: 'a', title: 't', status: 'pending', model: null, ref: null, repo: null, deps: [], check: null, parent: null, notes: [], verdict: null }
if (a[0] === 'list') console.log(JSON.stringify({ updated: 'u', cards: [card] }))
else if (a[0] === 'show') console.log(JSON.stringify(card))
`,
  )
  chmodSync(bin, 0o755)
  const worker = await mountWorker(stubbed, { host: hostAt(dir) })
  const calls = () =>
    JSON.parse(readFileSync(log, 'utf8')).filter((a: string[]) => !['list', 'show'].includes(a[0]))
  const board = ((await worker.request('docket.list')) as any).board.file as string
  for (const t of ['--json', '-a', '-x --y', 'plain'])
    await worker.request('docket.note', { id: 'a-1', text: t, board })
  await worker.request('docket.move', { id: 'a-1', status: 'review', board })
  await worker.request('docket.close', { id: 'a-1', verdict: '-p', board })
  assert.deepEqual(calls(), [
    ['note', 'a-1', '--', '--json'],
    ['note', 'a-1', '--', '-a'],
    ['note', 'a-1', '--', '-x --y'],
    ['note', 'a-1', '--', 'plain'],
    ['move', 'a-1', 'review'],
    ['close', 'a-1', '--', '-p'],
  ])
  const before = calls().length
  await assert.rejects(() =>
    worker.request('docket.move', { id: 'a-1', status: 'nope' as any, board }),
  )
  await assert.rejects(() => worker.request('docket.note', { id: 'a-1', text: '   ', board }))
  await assert.rejects(() =>
    worker.request('docket.close', { id: 'a-1', verdict: 5 as any, board }),
  )
  await assert.rejects(() =>
    worker.request('docket.close', { id: 'a-1', verdict: 'x'.repeat(5000), board }),
  )
  await assert.rejects(() => worker.request('docket.note', { id: 'zz-9', text: 'x', board }))
  await assert.rejects(() => worker.request('docket.note', { id: '-a', text: 'x', board }))
  // Only a board this worker resolved itself: never a path a page made up, nor none.
  await assert.rejects(
    () => worker.request('docket.note', { id: 'a-1', text: 'x', board: join(STORE, 'other.json') }),
    /Unknown board/,
  )
  await assert.rejects(
    () => worker.request('docket.note', { id: 'a-1', text: 'x' } as any),
    /Unknown board/,
  )
  assert.equal(calls().length, before)
  assert.equal(worker.posts.filter((p) => p.event === 'docket.changed').length, 6)
  // A blank verdict closes with no text and no --.
  await worker.request('docket.close', { id: 'a-1', verdict: '', board })
  await worker.request('docket.close', { id: 'a-1', verdict: '  \n ', board })
  assert.deepEqual(calls().slice(before), [
    ['close', 'a-1'],
    ['close', 'a-1'],
  ])
  await worker.deactivate()
})

test('a write that went through is reported as done even if reading it back fails', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'board-f-'))
  register(dir)
  const bin = CLI
  // list answers; note succeeds; show fails.
  writeFileSync(
    bin,
    `#!/bin/sh
if [ "$1" = list ]; then echo '{"updated":"u","cards":[{"id":"a-1"}]}'; elif [ "$1" = show ]; then echo boom >&2; exit 1; fi
`,
  )
  chmodSync(bin, 0o755)
  const worker = await mountWorker(stubbed, { host: hostAt(dir) })
  const board = ((await worker.request('docket.where')) as any).board.file
  const out: any = await worker.request('docket.note', { id: 'a-1', text: 'once', board })
  assert.equal(out.card, null)
  await worker.deactivate()
})

// orca/testing's test takes no options; node:test's skips the case when the CLI is missing.
nodeTest('the worker runs the CLI bundled in the plugin folder, and no other', () => {
  const plugin = resolve(dirname(fileURLToPath(import.meta.url)), '..')
  assert.equal(REAL, join(plugin, 'cli', 'docket'))
  assert.ok(REAL.startsWith(plugin + sep))
  assert.ok(existsSync(REAL))
})

nodeTest('real CLI on a temp board: move, note, close', { skip: !existsSync(REAL) }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'board-r-'))
  const card = {
    id: 't-1',
    project: 't',
    title: 'Test card',
    status: 'pending',
    notes: ['2026-01-01 00:00 first'],
  }
  register(dir, JSON.stringify({ updated: 'x', cards: [card] }))
  const worker = await mountWorker(real, { host: hostAt(dir) })
  const board = ((await worker.request('docket.list')) as any).board.file
  const moved: any = await worker.request('docket.move', { id: 't-1', status: 'review', board })
  assert.equal(moved.card.status, 'review')
  const noted: any = await worker.request('docket.note', { id: 't-1', text: '--json', board })
  assert.deepEqual(
    noted.card.notes.map((n: any) => n.text),
    ['first', '--json'],
  )
  // A note that reads as an option is saved as typed: the worker passes -- before it.
  for (const text of ['-h', '--help', '--board', '--board=other', '--']) {
    const n: any = await worker.request('docket.note', { id: 't-1', text, board })
    assert.equal(n.card.notes[n.card.notes.length - 1].text, text)
  }
  const closed: any = await worker.request('docket.close', { id: 't-1', verdict: '--help', board })
  assert.equal(closed.card.status, 'done')
  assert.equal(closed.card.verdict, '--help')
  assert.equal(noted.card.notes[0].at, '2026-01-01 00:00')
  await worker.deactivate()
})

test('each workspace shows the board of the nearest registered folder at or above it; none offers docket init in its folder', async () => {
  const root = mkdtempSync(join(tmpdir(), 'board-ws-'))
  const studio = join(root, 'studio')
  const repo = join(studio, 'site-backend')
  const arcade = join(root, 'arcade')
  const bare = join(root, 'bare')
  for (const d of [repo, arcade, bare]) mkdirSync(d, { recursive: true })
  const card = (id: string) => ({
    id,
    project: id.split('-')[0],
    title: id,
    status: 'pending',
    notes: [],
  })
  const studioBoard = register(
    studio,
    JSON.stringify({ updated: 't', cards: [card('web-1'), card('orca-1')] }),
    'studio-ws',
  )
  const arcadeBoard = register(
    arcade,
    JSON.stringify({ updated: 'm', cards: [card('arcade-1')] }),
    'arcade-ws',
  )
  const log = join(root, 'calls.json')
  const bin = CLI
  // A stand-in CLI that reads the board DOCKET_FILE names, as the real one does, and records each call.
  writeFileSync(
    bin,
    `#!/usr/bin/env node
const fs = require('fs'); const a = process.argv.slice(2); const file = process.env.DOCKET_FILE
const calls = fs.existsSync(${JSON.stringify(log)}) ? JSON.parse(fs.readFileSync(${JSON.stringify(log)})) : []
calls.push({ a, file: file || null, cwd: process.cwd() }); fs.writeFileSync(${JSON.stringify(log)}, JSON.stringify(calls))
if (a[0] === 'init') {
  const reg = process.env.DOCKET_HOME + '/registry.json'
  fs.writeFileSync(reg, JSON.stringify({ ...JSON.parse(fs.readFileSync(reg)), [process.cwd()]: 'bare-ws' }))
  fs.writeFileSync(process.env.DOCKET_HOME + '/bare-ws.json', JSON.stringify({ updated: 'i', cards: [] })); process.exit(0)
}
const b = JSON.parse(fs.readFileSync(file))
const full = (c) => ({ model: null, ref: null, repo: null, deps: [], check: null, parent: null, verdict: null, ...c })
if (a[0] === 'list') console.log(JSON.stringify({ updated: b.updated, cards: b.cards.map(full) }))
else if (a[0] === 'show') console.log(JSON.stringify(full(b.cards.find((c) => c.id === a[1]))))
`,
  )
  chmodSync(bin, 0o755)
  const workspaces: Ws[] = [
    {
      id: 'w-studio',
      kind: 'worktree',
      name: 'site-backend',
      path: repo,
      branch: 'main',
      hostId: 'local',
    },
    { id: 'w-arcade', kind: 'folder', name: 'arcade', path: arcade, branch: null, hostId: null },
    { id: 'w-bare', kind: 'folder', name: 'bare', path: bare, branch: null, hostId: 'local' },
  ]
  let focus = 'w-studio'
  const host = hostOf(workspaces, () => focus)
  const worker = await mountWorker(stubbed, { host })
  const ids = (l: any) => l.cards.map((c: any) => c.id)

  const t: any = await worker.request('docket.list')
  assert.deepEqual(t.board, {
    file: studioBoard,
    name: 'studio-ws',
    root: realpathSync(studio),
    kind: 'docket',
  })
  assert.deepEqual(ids(t), ['web-1', 'orca-1'])

  focus = 'w-arcade'
  const m: any = await worker.request('docket.list')
  assert.equal(m.board.file, arcadeBoard)
  assert.deepEqual(ids(m), ['arcade-1'])
  assert.equal(((await worker.request('docket.mtime')) as any).board, arcadeBoard)
  // A write names its board: the studio board stays writable from a page still showing it.
  await worker.request('docket.note', { id: 'web-1', text: 'x', board: t.board.file })
  const calls = () => JSON.parse(readFileSync(log, 'utf8'))
  assert.deepEqual(
    calls()
      .filter((c: any) => c.a[0] === 'note')
      .map((c: any) => c.file),
    [studioBoard],
  )
  // and a card of one board is not found on the other.
  await assert.rejects(
    () => worker.request('docket.note', { id: 'web-1', text: 'x', board: m.board.file }),
    /No card web-1/,
  )

  focus = 'w-bare'
  const none: any = await worker.request('docket.list')
  assert.equal(none.board, null)
  assert.deepEqual(none.cards, [])
  assert.deepEqual(none.workspace, { name: 'bare', root: bare, local: true, repo: basename(bare) })
  const made: any = await worker.request('docket.init')
  assert.equal(made.board.file, join(STORE, 'bare-ws.json'))
  const init = calls().find((c: any) => c.a[0] === 'init')
  assert.equal(init.cwd, realpathSync(bare))
  assert.equal(init.file, null)
  await assert.rejects(() => worker.request('docket.init'), /already has a board/)
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('docket.openTab opens the placeholder in the workspace folder itself, writing it and its .gitignore when missing', async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'board-open-')))
  register(root)
  writeFileSync(join(root, 'notes.md'), '')
  const placeholder = join(root, '.orca-docket', 'Orca Docket')
  const workspaces: Ws[] = [
    { id: 'w-root', kind: 'folder', name: 'root', path: root, branch: null, hostId: 'local' },
  ]
  const host = hostOf(workspaces, () => 'w-root', { 'editor.open': () => ({ opened: true }) })
  const worker = await mountWorker(stubbed, { host })
  // A path from the page is ignored: only the focused workspace's own placeholder opens.
  await worker.request('docket.openTab', { path: join(root, 'notes.md') } as any)
  assert.deepEqual(JSON.parse(readFileSync(placeholder, 'utf8')).root, root)
  assert.equal(readFileSync(join(root, '.orca-docket', '.gitignore'), 'utf8'), '*\n')
  assert.deepEqual(host.callsOf('editor.open'), [
    { workspaceId: 'w-root', path: '.orca-docket/Orca Docket' },
  ])
  // A placeholder that names another folder is rewritten; the .gitignore is left as it is.
  writeFileSync(placeholder, '{"root": "/elsewhere"}')
  writeFileSync(join(root, '.orca-docket', '.gitignore'), '*\n# mine\n')
  await worker.request('docket.openTab')
  assert.equal(JSON.parse(readFileSync(placeholder, 'utf8')).root, root)
  assert.equal(readFileSync(join(root, '.orca-docket', '.gitignore'), 'utf8'), '*\n# mine\n')
  await worker.deactivate()
})

test('docket.openTab in a folder below a registered one writes its own placeholder naming the parent, and creates no board', async () => {
  const parent = realpathSync(mkdtempSync(join(tmpdir(), 'board-parent-')))
  const child = join(parent, 'camp', 'workspace')
  mkdirSync(child, { recursive: true })
  register(parent)
  const log = join(parent, 'calls.json')
  writeFileSync(CLI, `#!/bin/sh\necho "$1" >> ${JSON.stringify(log)}\n`)
  chmodSync(CLI, 0o755)
  // The parent is not an Orca workspace: only the child is.
  const workspaces: Ws[] = [
    {
      id: 'w-child',
      kind: 'folder',
      name: 'workspace',
      path: child,
      branch: null,
      hostId: 'local',
    },
  ]
  const host = hostOf(workspaces, () => 'w-child', { 'editor.open': () => ({ opened: true }) })
  const worker = await mountWorker(stubbed, { host })
  await worker.request('docket.openTab')
  assert.equal(existsSync(log), false)
  assert.deepEqual(
    JSON.parse(readFileSync(join(child, '.orca-docket', 'Orca Docket'), 'utf8')).root,
    parent,
  )
  assert.equal(readFileSync(join(child, '.orca-docket', '.gitignore'), 'utf8'), '*\n')
  assert.equal(existsSync(join(parent, '.orca-docket')), false)
  assert.deepEqual(host.callsOf('editor.open'), [
    { workspaceId: 'w-child', path: '.orca-docket/Orca Docket' },
  ])
  await worker.deactivate()
})

test('docket.openTab creates the board at the workspace root when none exists, then opens the placeholder', async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'board-open-new-')))
  const log = join(root, 'calls.json')
  // A stand-in CLI whose init registers its working folder, as the real one does.
  writeFileSync(
    CLI,
    `#!/usr/bin/env node
const fs = require('fs'); const a = process.argv.slice(2)
const calls = fs.existsSync(${JSON.stringify(log)}) ? JSON.parse(fs.readFileSync(${JSON.stringify(log)})) : []
calls.push({ a, cwd: process.cwd() }); fs.writeFileSync(${JSON.stringify(log)}, JSON.stringify(calls))
if (a[0] === 'init') {
  const reg = process.env.DOCKET_HOME + '/registry.json'
  const all = fs.existsSync(reg) ? JSON.parse(fs.readFileSync(reg)) : {}
  fs.writeFileSync(reg, JSON.stringify({ ...all, [process.cwd()]: 'fresh-ws' }))
  fs.writeFileSync(process.env.DOCKET_HOME + '/fresh-ws.json', JSON.stringify({ updated: 'i', cards: [] }))
}
if (a[0] === 'list') console.log(JSON.stringify({ updated: 'i', cards: [] }))
`,
  )
  chmodSync(CLI, 0o755)
  const workspaces: Ws[] = [
    { id: 'w-fresh', kind: 'folder', name: 'fresh', path: root, branch: null, hostId: 'local' },
  ]
  const host = hostOf(workspaces, () => 'w-fresh', { 'editor.open': () => ({ opened: true }) })
  const worker = await mountWorker(stubbed, { host })
  const opened: any = await worker.request('docket.openTab')
  assert.deepEqual(opened, { opened: true, workspaceId: 'w-fresh' })
  const inits = JSON.parse(readFileSync(log, 'utf8')).filter((c: any) => c.a[0] === 'init')
  assert.deepEqual(inits, [{ a: ['init'], cwd: root }])
  assert.equal(worker.posts.filter((p) => p.event === 'docket.changed').length, 1)
  assert.deepEqual(
    JSON.parse(readFileSync(join(root, '.orca-docket', 'Orca Docket'), 'utf8')).root,
    root,
  )
  assert.deepEqual(host.callsOf('editor.open'), [
    { workspaceId: 'w-fresh', path: '.orca-docket/Orca Docket' },
  ])
  const list: any = await worker.request('docket.list')
  assert.equal(list.board.file, join(STORE, 'fresh-ws.json'))
  // The board now exists: opening again creates nothing.
  await worker.request('docket.openTab')
  assert.equal(
    JSON.parse(readFileSync(log, 'utf8')).filter((c: any) => c.a[0] === 'init').length,
    1,
  )
  await worker.deactivate()
})

test('overlapping docket.openTab requests run one after another: one init, both open the same placeholder, no error', async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'board-open-twice-')))
  const log = join(root, 'calls.json')
  writeFileSync(
    CLI,
    `#!/usr/bin/env node
const fs = require('fs'); const a = process.argv.slice(2)
const calls = fs.existsSync(${JSON.stringify(log)}) ? JSON.parse(fs.readFileSync(${JSON.stringify(log)})) : []
calls.push(a); fs.writeFileSync(${JSON.stringify(log)}, JSON.stringify(calls))
if (a[0] === 'init') {
  const reg = process.env.DOCKET_HOME + '/registry.json'
  const all = fs.existsSync(reg) ? JSON.parse(fs.readFileSync(reg)) : {}
  fs.writeFileSync(reg, JSON.stringify({ ...all, [process.cwd()]: 'twice-ws' }))
  fs.writeFileSync(process.env.DOCKET_HOME + '/twice-ws.json', JSON.stringify({ updated: 'i', cards: [] }))
}
if (a[0] === 'list') console.log(JSON.stringify({ updated: 'i', cards: [] }))
`,
  )
  chmodSync(CLI, 0o755)
  const workspaces: Ws[] = [
    { id: 'w-twice', kind: 'folder', name: 'twice', path: root, branch: null, hostId: 'local' },
  ]
  const host = hostOf(workspaces, () => 'w-twice', { 'editor.open': () => ({ opened: true }) })
  const worker = await mountWorker(stubbed, { host })
  const both = await Promise.all([
    worker.request('docket.openTab'),
    worker.request('docket.openTab'),
  ])
  assert.deepEqual(both, [
    { opened: true, workspaceId: 'w-twice' },
    { opened: true, workspaceId: 'w-twice' },
  ])
  const inits = JSON.parse(readFileSync(log, 'utf8')).filter((a: string[]) => a[0] === 'init')
  assert.equal(inits.length, 1)
  assert.deepEqual(host.callsOf('editor.open'), [
    { workspaceId: 'w-twice', path: '.orca-docket/Orca Docket' },
    { workspaceId: 'w-twice', path: '.orca-docket/Orca Docket' },
  ])
  await worker.deactivate()
})

/** A stand-in CLI whose init registers its working folder as `name`; it logs each call to `log`. */
function initStub(log: string, name: string) {
  writeFileSync(
    CLI,
    `#!/usr/bin/env node
const fs = require('fs'); const a = process.argv.slice(2)
const calls = fs.existsSync(${JSON.stringify(log)}) ? JSON.parse(fs.readFileSync(${JSON.stringify(log)})) : []
calls.push(a); fs.writeFileSync(${JSON.stringify(log)}, JSON.stringify(calls))
if (a[0] === 'init') {
  const reg = process.env.DOCKET_HOME + '/registry.json'
  const all = fs.existsSync(reg) ? JSON.parse(fs.readFileSync(reg)) : {}
  fs.writeFileSync(reg, JSON.stringify({ ...all, [process.cwd()]: ${JSON.stringify(name)} }))
  fs.writeFileSync(process.env.DOCKET_HOME + '/' + ${JSON.stringify(name)} + '.json', JSON.stringify({ updated: 'i', cards: [] }))
}
if (a[0] === 'list') console.log(JSON.stringify({ updated: 'i', cards: [] }))
`,
  )
  chmodSync(CLI, 0o755)
}

/** Two local folders: A has no board, B has a registered one. Focus is A until A's init has run, then B. */
function focusMovesDuringInit() {
  const a = realpathSync(mkdtempSync(join(tmpdir(), 'board-focus-a-')))
  const b = realpathSync(mkdtempSync(join(tmpdir(), 'board-focus-b-')))
  const bBoard = register(b, JSON.stringify({ updated: 'b', cards: [] }), 'b-ws')
  const log = join(a, 'calls.json')
  initStub(log, 'a-ws')
  const ran = () =>
    existsSync(log) && JSON.parse(readFileSync(log, 'utf8')).some((c: string[]) => c[0] === 'init')
  const workspaces: Ws[] = [
    { id: 'w-a', kind: 'folder', name: 'a', path: a, branch: null, hostId: 'local' },
    { id: 'w-b', kind: 'folder', name: 'b', path: b, branch: null, hostId: 'local' },
  ]
  const host = hostOf(workspaces, () => (ran() ? 'w-b' : 'w-a'), {
    'editor.open': () => ({ opened: true }),
  })
  return { host, a, b, bBoard, aBoard: join(STORE, 'a-ws.json') }
}

test('docket.openTab keeps the workspace it resolved when focus moves during init', async () => {
  const { host, a, aBoard } = focusMovesDuringInit()
  const worker = await mountWorker(stubbed, { host })
  const opened: any = await worker.request('docket.openTab')
  assert.deepEqual(opened, { opened: true, workspaceId: 'w-a' })
  assert.deepEqual(host.callsOf('editor.open'), [
    { workspaceId: 'w-a', path: '.orca-docket/Orca Docket' },
  ])
  assert.equal(JSON.parse(readFileSync(join(a, '.orca-docket', 'Orca Docket'), 'utf8')).root, a)
  const changed = worker.posts.filter((p) => p.event === 'docket.changed')
  assert.equal(changed.length, 1)
  assert.equal((changed[0].payload as any).board, aBoard)
  await worker.deactivate()
})

test('a docket.openTab request after focus moved opens its own workspace, not the earlier result', async () => {
  const { host, b, bBoard } = focusMovesDuringInit()
  const worker = await mountWorker(stubbed, { host })
  const both = await Promise.all([
    worker.request('docket.openTab'),
    worker.request('docket.openTab'),
  ])
  assert.deepEqual(both, [
    { opened: true, workspaceId: 'w-a' },
    { opened: true, workspaceId: 'w-b' },
  ])
  assert.equal(JSON.parse(readFileSync(join(b, '.orca-docket', 'Orca Docket'), 'utf8')).root, b)
  assert.equal(((await worker.request('docket.list')) as any).board.file, bBoard)
  await worker.deactivate()
})

test('a workspace on another host has no board here, and no init', async () => {
  // The remote path also exists on this machine, with a board: it must not be read.
  const dir = mkdtempSync(join(tmpdir(), 'board-remote-'))
  const file = register(dir)
  writeFileSync(CLI, '#!/bin/sh\necho \'{"updated":"u","cards":[{"id":"a-1"}]}\'\n')
  chmodSync(CLI, 0o755)
  const host = hostOf(
    [
      {
        id: 'r',
        kind: 'worktree',
        name: 'gpu-box',
        path: dir,
        branch: 'main',
        hostId: 'ssh:gpu-box',
      },
    ],
    () => 'r',
  )
  const worker = await mountWorker(stubbed, { host })
  const list: any = await worker.request('docket.list')
  assert.equal(list.board, null)
  assert.deepEqual(list.cards, [])
  assert.deepEqual(list.workspace, { name: 'gpu-box', root: dir, local: false, repo: null })
  await assert.rejects(() => worker.request('docket.init'), /local only/)
  await assert.rejects(() => worker.request('docket.openTab'), /local only/)
  assert.deepEqual(host.callsOf('editor.open'), [])
  await assert.rejects(
    () => worker.request('docket.note', { id: 'a-1', text: 'x', board: file }),
    /Unknown board/,
  )
  await worker.deactivate()
})

test('a roadmap board is read and written through the repo card CLI, with no board file or registry entry', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'board-r-'))
  mkdirSync(join(dir, 'roadmap'))
  writeFileSync(join(dir, 'roadmap', 'board.js'), '// cards')
  const log = join(dir, 'calls.json')
  // A stand-in for `npm run card`: package.json names a script, the script records its argv and answers json.
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ scripts: { card: 'node card.js' } }))
  writeFileSync(
    join(dir, 'card.js'),
    `const fs = require('fs'); const a = process.argv.slice(2)
const calls = fs.existsSync(${JSON.stringify(log)}) ? JSON.parse(fs.readFileSync(${JSON.stringify(log)})) : []
calls.push(a); fs.writeFileSync(${JSON.stringify(log)}, JSON.stringify(calls))
if (a[0] === 'json') console.log(JSON.stringify({ updated: '2026-12-10', current: 3, phases: [{ n: 2, name: 'Playable' }, { n: 3, name: 'Single' }], cards: [
  { id: 'x-1', title: 'X', what: 'Why', area: 'Tools', phase: 3, status: 'progress', model: 'sonnet', size: 'M', deps: ['x-0'], specs: ['05'], check: 'It holds.' },
  { id: 'x-0', title: 'Z', what: '', area: 'Tools', phase: 2, status: 'done', model: 'you', size: 'S', deps: [], specs: [], check: '' }] }))
`,
  )
  const worker = await mountWorker(stubbed, { host: hostAt(dir) })
  const list: any = await worker.request('docket.list')
  assert.equal(list.current, 3)
  assert.deepEqual(list.phases, [
    { n: 2, name: 'Playable' },
    { n: 3, name: 'Single' },
  ])
  assert.equal('defaultProject' in list, false)
  assert.deepEqual(
    list.cards.map((c: any) => [c.id, c.project, c.phase, c.status, c.model]),
    [
      ['x-1', basename(dir), 3, 'progress', 'sonnet'],
      ['x-0', basename(dir), 2, 'done', 'you'],
    ],
  )
  assert.ok(!('what' in list.cards[0]))
  assert.equal(list.cards[0].check, null)
  assert.equal(list.cards[1].check, null)
  const shown: any = ((await worker.request('docket.show', { id: 'x-1' })) as any).card
  assert.equal(shown.what, 'Why')
  assert.equal(shown.check, 'It holds.')
  assert.deepEqual(list.cards[0].specs, ['05'])
  assert.equal(list.cards[1].check, null)
  assert.equal(((await worker.request('docket.show', { id: 'x-1' })) as any).card.area, 'Tools')
  const board = list.board.file as string
  await worker.request('docket.move', { id: 'x-1', status: 'review', board })
  await worker.request('docket.note', { id: 'x-1', text: '--json  and quotes "\'', board })
  await worker.request('docket.close', { id: 'x-1', verdict: 'Verified.', board })
  const calls = JSON.parse(readFileSync(log, 'utf8')).filter((a: string[]) => a[0] !== 'json')
  assert.deepEqual(calls, [
    ['move', 'x-1', 'review'],
    ['note', 'x-1', '--json  and quotes "\''],
    ['close', 'x-1', 'Verified.'],
  ])
  // The card CLI's close expects text, so a blank verdict moves the card to done.
  await worker.request('docket.close', { id: 'x-1', verdict: ' ', board })
  const after = JSON.parse(readFileSync(log, 'utf8')).filter((a: string[]) => a[0] !== 'json')
  assert.deepEqual(after.at(-1), ['move', 'x-1', 'done'])
  assert.equal(after.length, calls.length + 1)
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('a roadmap list stays under 1 MiB for a large board', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'board-big-'))
  mkdirSync(join(dir, 'roadmap'))
  writeFileSync(join(dir, 'roadmap', 'board.js'), '// cards')
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ scripts: { card: 'node card.js' } }))
  writeFileSync(
    join(dir, 'card.js'),
    `const cards = []
for (let i = 0; i < 600; i++) cards.push({ id: 'c-' + i, title: 'T' + i, what: 'w'.repeat(1000), area: 'Tools', phase: 1, status: 'done', model: 'sonnet', size: 'M', deps: [], specs: [], check: 'c'.repeat(3000) })
console.log(JSON.stringify({ updated: 'u', current: 1, phases: [{ n: 1, name: 'P' }], cards }))
`,
  )
  const worker = await mountWorker(stubbed, { host: hostAt(dir) })
  const list: any = await worker.request('docket.list')
  assert.equal(list.cards.length, 600)
  assert.ok(JSON.stringify(list).length < 1024 * 1024)
  assert.equal(
    ((await worker.request('docket.show', { id: 'c-5' })) as any).card.check.length,
    3000,
  )
  await worker.deactivate()
})

test('a roadmap board lists its own statuses, without blocked, and refuses a move to blocked', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'board-rs-'))
  mkdirSync(join(dir, 'roadmap'))
  writeFileSync(join(dir, 'roadmap', 'board.js'), '// cards')
  const log = join(dir, 'calls.json')
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ scripts: { card: 'node card.js' } }))
  writeFileSync(
    join(dir, 'card.js'),
    `const fs = require('fs'); const a = process.argv.slice(2)
const calls = fs.existsSync(${JSON.stringify(log)}) ? JSON.parse(fs.readFileSync(${JSON.stringify(log)})) : []
calls.push(a); fs.writeFileSync(${JSON.stringify(log)}, JSON.stringify(calls))
if (a[0] === 'json') console.log(JSON.stringify({ updated: 'u', current: 1, phases: [{ n: 1, name: 'One' }], cards: [
  { id: 'x-1', title: 'X', what: '', area: '', phase: 1, status: 'review', model: 'sonnet', size: 'S', deps: [], specs: [], check: '' }] }))
`,
  )
  const worker = await mountWorker(stubbed, { host: hostAt(dir) })
  const list: any = await worker.request('docket.list')
  assert.deepEqual(list.statuses, ['pending', 'progress', 'review', 'done', 'archived'])
  await assert.rejects(
    () => worker.request('docket.move', { id: 'x-1', status: 'blocked', board: list.board.file }),
    /no blocked status/,
  )
  // Refused before the card CLI runs: only the list was read.
  assert.deepEqual(
    JSON.parse(readFileSync(log, 'utf8')).map((a: string[]) => a[0]),
    ['json'],
  )
  await worker.deactivate()
})

test('a tab bound to a root keeps that board when the focus moves; any root not registered or not a roadmap workspace is refused', async () => {
  const top = realpathSync(mkdtempSync(join(tmpdir(), 'board-bind-')))
  const [a, b, rm, rmAway, stray] = ['a', 'b', 'rm', 'rm-away', 'stray'].map((d) => join(top, d))
  const sub = join(a, 'sub')
  for (const d of [sub, b, stray]) mkdirSync(d, { recursive: true })
  const card = (id: string) => ({
    id,
    project: id.split('-')[0],
    title: id,
    status: 'pending',
    notes: [],
  })
  const aBoard = register(a, JSON.stringify({ updated: 'a', cards: [card('a-1')] }), 'bind-a')
  register(b, JSON.stringify({ updated: 'b', cards: [card('b-1')] }), 'bind-b')
  // Two roadmap repos with no board file and no registry entry; only `rm` is one of Orca's workspaces.
  for (const r of [rm, rmAway]) {
    mkdirSync(join(r, 'roadmap'), { recursive: true })
    writeFileSync(join(r, 'roadmap', 'board.js'), '// cards')
    writeFileSync(join(r, 'package.json'), JSON.stringify({ scripts: { card: 'node card.js' } }))
    writeFileSync(
      join(r, 'card.js'),
      `console.log(JSON.stringify({ updated: 'r', current: 1, phases: [{ n: 1, name: 'One' }], cards: [
  { id: 'r-1', title: 'R', what: '', area: '', phase: 1, status: 'pending', model: 'you', size: 'S', deps: [], specs: [], check: '' }] }))\n`,
    )
  }
  writeFileSync(
    CLI,
    `#!/usr/bin/env node
const fs = require('fs'); const a = process.argv.slice(2); const b = JSON.parse(fs.readFileSync(process.env.DOCKET_FILE))
const full = (c) => ({ model: null, ref: null, repo: null, deps: [], check: null, parent: null, verdict: null, ...c })
if (a[0] === 'list') console.log(JSON.stringify({ updated: b.updated, cards: b.cards.map(full) }))
else if (a[0] === 'show') console.log(JSON.stringify(full(b.cards.find((c) => c.id === a[1]))))
`,
  )
  chmodSync(CLI, 0o755)
  const workspaces: Ws[] = [
    { id: 'w-a', kind: 'folder', name: 'a', path: a, branch: null, hostId: 'local' },
    { id: 'w-b', kind: 'folder', name: 'b', path: b, branch: null, hostId: 'local' },
    { id: 'w-rm', kind: 'folder', name: 'rm', path: rm, branch: null, hostId: null },
  ]
  let focus = 'w-a'
  const worker = await mountWorker(stubbed, { host: hostOf(workspaces, () => focus) })
  const ids = (l: any) => l.cards.map((c: any) => c.id)

  const tab: any = await worker.request('docket.list', { root: a })
  assert.deepEqual(tab.board, { file: aBoard, name: 'bind-a', root: a, kind: 'docket' })
  focus = 'w-b'
  // The sidebar follows the focus; the tab stays on its board, reads and writes.
  assert.deepEqual(ids(await worker.request('docket.list')), ['b-1'])
  assert.deepEqual(ids(await worker.request('docket.list', { root: a })), ['a-1'])
  assert.equal(((await worker.request('docket.mtime', { root: a })) as any).board, aBoard)
  assert.equal(((await worker.request('docket.where', { root: a })) as any).board.file, aBoard)
  assert.equal(
    ((await worker.request('docket.show', { id: 'a-1', board: aBoard })) as any).card.id,
    'a-1',
  )

  // A roadmap repo binds when it is one of Orca's local workspaces, with no board file.
  const road: any = await worker.request('docket.list', { root: rm })
  assert.deepEqual(road.board, {
    file: join(rm, 'roadmap', 'board.js'),
    name: 'rm',
    root: rm,
    kind: 'roadmap',
  })
  assert.deepEqual(ids(road), ['r-1'])

  for (const root of [rmAway, stray, sub, join(top, 'missing')]) {
    await assert.rejects(() => worker.request('docket.list', { root }), /No board is registered/)
    await assert.rejects(() => worker.request('docket.mtime', { root }), /No board is registered/)
  }
  for (const root of ['relative/a', 42, ''] as any[])
    await assert.rejects(() => worker.request('docket.list', { root }), /names no folder/)
  await worker.deactivate()
})

test('the store comes from an absolute DOCKET_HOME or ~/.local/share/orca-docket; a relative one is refused', () => {
  assert.equal(main.defaultStore({ DOCKET_HOME: '/x/store' }), '/x/store')
  assert.ok(main.defaultStore({}).endsWith(join('.local', 'share', 'orca-docket')))
  assert.throws(
    () => main.defaultStore({ DOCKET_HOME: 'store' }),
    /DOCKET_HOME must be an absolute path, not store/,
  )
})

test('the placeholder never writes through a symlink', () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'board-link-')))
  const target = join(root, 'target')
  writeFileSync(target, 'keep')
  mkdirSync(join(root, '.orca-docket'))
  symlinkSync(target, join(root, '.orca-docket', 'Orca Docket'))
  symlinkSync(target, join(root, '.orca-docket', '.gitignore'))
  const file = main.writePlaceholder(root, root)
  assert.equal(readFileSync(target, 'utf8'), 'keep')
  assert.equal(lstatSync(file).isSymbolicLink(), false)
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).root, root)
  const other = realpathSync(mkdtempSync(join(tmpdir(), 'board-link-')))
  symlinkSync(root, join(other, '.orca-docket'))
  assert.throws(() => main.writePlaceholder(other, other), /is a symlink/)
})

test('a registered board whose file is missing says so in plain words', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'board-gone-'))
  unlinkSync(register(dir, '{}', 'gone-board'))
  const worker = await mountWorker(stubbed, { host: hostAt(dir) })
  await assert.rejects(
    () => worker.request('docket.list'),
    /Board gone-board for .* is missing; run docket init there/,
  )
  await worker.deactivate()
})

test("a linked folder shows its board like any registered one, and the answer names the focused worktree's repo", async () => {
  const t = realpathSync(mkdtempSync(join(tmpdir(), 'docket-link-')))
  const home = join(t, 'projects')
  const repo = join(t, 'orca-docket')
  mkdirSync(home)
  const git = (cwd: string, ...a: string[]) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd, stdio: 'pipe' })
  git(t, 'init', '-q', repo)
  git(repo, 'commit', '-q', '--allow-empty', '-m', 'first')
  const wt = join(t, 'orca-docket-follow-wt')
  git(repo, 'worktree', 'add', '-q', '-b', 'follow', wt)
  const name = `linked-${basename(t)}`
  const file = register(home, '{}', name)
  // `docket link` from the repo: a second registry entry for the same board.
  const reg = join(STORE, 'registry.json')
  writeFileSync(reg, JSON.stringify({ ...JSON.parse(readFileSync(reg, 'utf8')), [repo]: name }))
  writeFileSync(CLI, '#!/bin/sh\necho \'{"updated":"u","cards":[]}\'\n')
  chmodSync(CLI, 0o755)
  let focus = 'repo'
  const host = hostOf(
    [
      { id: 'repo', kind: 'folder', name: 'orca-docket', path: repo, branch: null, hostId: null },
      { id: 'wt', kind: 'worktree', name: 'follow', path: wt, branch: 'follow', hostId: 'local' },
      { id: 'home', kind: 'folder', name: 'projects', path: home, branch: null, hostId: null },
    ],
    () => focus,
  )
  const worker = await mountWorker(stubbed, { host })
  const a: any = await worker.request('docket.list')
  assert.equal(a.board.file, file)
  assert.equal(a.board.root, repo)
  assert.equal(a.workspace.repo, 'orca-docket')
  focus = 'home'
  const b: any = await worker.request('docket.list')
  assert.equal(b.board.file, file)
  assert.equal(b.board.root, home)
  assert.equal(b.workspace.repo, 'projects')
  // The worktree is not under a registered folder: no board, but its repo is named all the same.
  focus = 'wt'
  const c: any = await worker.request('docket.list')
  assert.equal(c.board, null)
  assert.equal(c.workspace.repo, 'orca-docket')
  // A tab bound to the linked folder shows the same board.
  const bound: any = await worker.request('docket.list', { root: repo })
  assert.equal(bound.board.file, file)
  assert.equal(bound.workspace.repo, null)
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test("the answer names the focused workspace's first folder below its board's root, none at the root itself", async () => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'docket-folder-')))
  const ws = join(home, 'pantry', 'pantry-workspace')
  mkdirSync(ws, { recursive: true })
  register(home, '{}', `folder-${basename(home)}`)
  writeFileSync(CLI, '#!/bin/sh\necho \'{"updated":"u","cards":[]}\'\n')
  chmodSync(CLI, 0o755)
  let focus = 'ws'
  const host = hostOf(
    [
      {
        id: 'ws',
        kind: 'folder',
        name: 'pantry-workspace',
        path: ws,
        branch: null,
        hostId: 'local',
      },
      { id: 'home', kind: 'folder', name: 'projects', path: home, branch: null, hostId: null },
    ],
    () => focus,
  )
  const worker = await mountWorker(stubbed, { host })
  const a: any = await worker.request('docket.list')
  assert.equal(a.workspace.folder, 'pantry')
  assert.equal(a.workspace.repo, 'pantry-workspace')
  focus = 'home'
  assert.equal(((await worker.request('docket.list')) as any).workspace.folder, null)
  await worker.deactivate()
})

// How many CLI runs the worker spends: one read per board change however many pages ask, a roadmap
// card opened from the list already read, and Orca's agent list only when the send menu opens or a send happens.
import './testenv'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import * as main from './worker'

const STUBS = mkdtempSync(join(tmpdir(), 'docket-reads-stub-'))
const STORE = mkdtempSync(join(tmpdir(), 'docket-reads-store-'))
const lines = (f: string): number =>
  existsSync(f) ? readFileSync(f, 'utf8').split('\n').filter(Boolean).length : 0
const later = (f: string, s: number) =>
  utimesSync(f, new Date(Date.now() + s * 1000), new Date(Date.now() + s * 1000))

const hostAt = (dir: string, results: Record<string, (p: any) => unknown> = {}) =>
  mockHost({
    capabilities: ['storage:own', 'workspace:read', 'agent:read', 'terminal:send', 'agent:launch'],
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
      'agents.list': () => ({ agents: [] }),
      'agent.launch': () => ({ terminalId: 't-new' }),
      ...results,
    },
  })

test('a docket board change costs one CLI list for the panel and the tab together; a new mtime reads again', async () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'reads-d-')))
  const runs = join(STUBS, 'docket-runs')
  const cli = join(STUBS, 'docket')
  writeFileSync(
    cli,
    `#!/bin/sh\nif [ "$1" = list ]; then echo list >> ${runs}; sleep 0.2; echo '{"updated":"u","cards":[{"id":"a-1"}]}'; else echo '{"id":"a-1"}'; fi\n`,
  )
  chmodSync(cli, 0o755)
  writeFileSync(join(STORE, 'registry.json'), JSON.stringify({ [dir]: 'reads-d' }))
  const file = join(STORE, 'reads-d.json')
  writeFileSync(file, '{}')
  const worker = await mountWorker(
    {
      ...main,
      default: (o: Parameters<typeof main.default>[0]) => main.default(o, cli, STORE, null),
    },
    { host: hostAt(dir) },
  )
  // Two pages ask at once.
  const [a, b]: any[] = await Promise.all([
    worker.request('docket.list'),
    worker.request('docket.list', { root: dir }),
  ])
  assert.equal(a.cards[0].id, 'a-1')
  assert.equal(b.cards[0].id, 'a-1')
  assert.equal(lines(runs), 1)
  // A third, later, with the file unchanged.
  await worker.request('docket.list')
  assert.equal(lines(runs), 1)
  // The file moves: the next two pages read once more, together.
  later(file, 10)
  const [c, d]: any[] = await Promise.all([
    worker.request('docket.list'),
    worker.request('docket.list', { root: dir }),
  ])
  assert.equal(lines(runs), 2)
  assert.notEqual(c.mtime, a.mtime)
  assert.equal(d.mtime, c.mtime)
  // A failed read is not kept.
  writeFileSync(cli, `#!/bin/sh\necho list >> ${runs}; echo broken >&2; exit 1\n`)
  later(file, 20)
  await assert.rejects(() => worker.request('docket.list'))
  await assert.rejects(() => worker.request('docket.list'))
  assert.equal(lines(runs), 4)
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('a roadmap board costs one card json run per change, none for opening a card, and reads again when a roadmap file changes', async () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'reads-r-')))
  mkdirSync(join(dir, 'roadmap'))
  const mainFile = join(dir, 'roadmap', 'board.js')
  const doneFile = join(dir, 'roadmap', 'board-done.js')
  writeFileSync(mainFile, '')
  writeFileSync(doneFile, '')
  const runs = join(dir, 'runs')
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ scripts: { card: 'node card.js' } }))
  // `json` answers one card and counts itself; a write moves board.js's mtime, as the real CLI's does.
  writeFileSync(
    join(dir, 'card.js'),
    `const fs = require('fs'); const a = process.argv.slice(2)
if (a[0] === 'json') { fs.appendFileSync(${JSON.stringify(runs)}, 'json\\n'); console.log(JSON.stringify({ updated: 'u', current: 1, phases: [{ n: 1, name: 'P' }], cards: [{ id: 'x-1', title: 'X', what: 'Why', area: 'A', phase: 1, status: 'progress', model: 'm', size: 'S', deps: [], specs: [], check: 'It holds.' }] })) }
else { const t = new Date(Date.now() + 60000 * (1 + fs.readdirSync(${JSON.stringify(dir)}).length)); fs.utimesSync(${JSON.stringify(mainFile)}, t, t) }
`,
  )
  const worker = await mountWorker(
    {
      ...main,
      default: (o: Parameters<typeof main.default>[0]) =>
        main.default(o, join(STUBS, 'docket'), STORE, null),
    },
    { host: hostAt(dir) },
  )
  const [a, b]: any[] = await Promise.all([
    worker.request('docket.list'),
    worker.request('docket.list', { root: dir }),
  ])
  assert.equal(lines(runs), 1)
  const board = a.board.file as string
  assert.equal(b.board.file, board)
  // Opening a card reads nothing, and still answers the full card.
  const shown: any = ((await worker.request('docket.show', { id: 'x-1' })) as any).card
  assert.equal(shown.what, 'Why')
  assert.equal(shown.check, 'It holds.')
  await worker.request('docket.show', { id: 'x-1', board })
  assert.equal(lines(runs), 1)
  // A write is one change: one read after it, shared by both pages' reloads.
  await worker.request('docket.move', { id: 'x-1', status: 'review', board })
  await Promise.all([worker.request('docket.list'), worker.request('docket.list', { root: dir })])
  await worker.request('docket.show', { id: 'x-1', board })
  assert.equal(lines(runs), 2)
  // A change to the done file alone (the roadmap tracks both) invalidates too.
  later(doneFile, 3600)
  await Promise.all([worker.request('docket.list'), worker.request('docket.list', { root: dir })])
  assert.equal(lines(runs), 3)
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test("Orca's agent list runs when the send menu opens and when a send is checked, never to show the button or open a card", async () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'reads-s-')))
  const cli = join(STUBS, 'docket-s')
  writeFileSync(
    cli,
    `#!/bin/sh\nif [ "$1" = list ]; then echo '{"updated":"u","cards":[{"id":"s-1"}]}'; else echo '{"id":"s-1","title":"T","status":"pending"}'; fi\n`,
  )
  chmodSync(cli, 0o755)
  writeFileSync(join(STORE, 'registry.json'), JSON.stringify({ [dir]: 'reads-s' }))
  writeFileSync(join(STORE, 'reads-s.json'), '{}')
  const lists = join(STUBS, 'orca-lists')
  const orca = join(STUBS, 'orca')
  writeFileSync(
    orca,
    `#!/bin/sh\necho "$1 $2" >> ${lists}\necho '{"ok":true,"result":{"agents":[],"truncated":false}}'\n`,
  )
  chmodSync(orca, 0o755)
  const worker = await mountWorker(
    {
      ...main,
      default: (o: Parameters<typeof main.default>[0]) => main.default(o, cli, STORE, orca),
    },
    { host: hostAt(dir) },
  )
  const list: any = await worker.request('docket.list')
  const board = list.board.file as string
  await worker.request('docket.where')
  await worker.request('docket.show', { id: 's-1', board })
  await worker.request('docket.mtime')
  assert.equal(lines(lists), 0)
  const preview: any = await worker.request('docket.sendPreview', { id: 's-1', board })
  assert.equal(lines(lists), 1)
  const target = preview.targets.find((t: any) => t.kind === 'new')
  await worker.request('docket.send', {
    id: 's-1',
    board,
    prompt: preview.prompt,
    target: { kind: 'new', workspaceId: target.workspaceId },
    surface: 'terminal',
  })
  assert.equal(lines(lists), 2)
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

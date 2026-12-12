// A docket board's phases: the list mapping (src/docket.ts), and the worker reading them through the
// bundled CLI from a board with phased projects and from one written before phases.
import './testenv'
import { mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import type { Card } from './protocol'
import { mapDocket } from './docket'
import * as main from './worker'

const card = (id: string, extra: Partial<Card> = {}): Card => ({
  id,
  project: id.split('-')[0],
  title: id,
  status: 'pending',
  model: null,
  ref: null,
  repo: null,
  deps: [],
  check: null,
  parent: null,
  notes: [],
  verdict: null,
  ...extra,
})

test('a docket list maps each phased project to the roadmap shape; a board without phases has no projects', () => {
  const phases = [
    { n: 1, name: 'Rebuild' },
    { n: 2, name: 'Switch' },
  ]
  const r = mapDocket({
    updated: 'u',
    cards: [card('web-1', { phase: 2 }), card('orca-1')],
    projects: { web: { phases, current: 2 } },
  })
  assert.deepEqual(r.projects, { web: { phases, current: 2 } })
  assert.deepEqual(
    r.cards.map((c) => [c.id, c.phase]),
    [
      ['web-1', 2],
      ['orca-1', undefined],
    ],
  )
  const old = mapDocket({ updated: null, cards: [card('web-1')] })
  assert.equal('projects' in old, false)
  assert.equal(old.updated, '')
})

test('projects named constructor and __proto__ map as plain keys', () => {
  const json = JSON.parse(
    '{"updated":"u","cards":[],"projects":{"constructor":{"phases":[{"n":1,"name":"A"}],"current":1},"__proto__":{"phases":[{"n":1,"name":"B"}],"current":1}}}',
  )
  const r = mapDocket(json)
  assert.deepEqual(Object.keys(r.projects ?? {}).sort(), ['__proto__', 'constructor'])
  assert.equal(Object.getPrototypeOf(r.projects), Object.prototype)
  assert.equal(Object.hasOwn(r.projects ?? {}, '__proto__'), true)
  assert.equal(Object.getOwnPropertyDescriptor(r.projects, '__proto__')?.value.phases[0].name, 'B')
})

test('malformed phases drop out: a phase without a name, an unknown current, a project left with none, a fractional card phase', () => {
  const r = mapDocket({
    updated: 'u',
    cards: [card('web-1', { phase: 1.5 }), card('web-2', { phase: 1 })],
    projects: {
      web: { phases: [{ n: 1, name: 'A' }, { n: 2 }, 'x'], current: 7 },
      orca: { phases: [] },
      bad: { phases: 'no' },
    },
  })
  assert.deepEqual(r.projects, { web: { phases: [{ n: 1, name: 'A' }], current: null } })
  assert.equal('phase' in r.cards[0], false)
  assert.equal(r.cards[1].phase, 1)
})

const STORE = mkdtempSync(join(tmpdir(), 'docket-phase-store-'))
const real = {
  ...main,
  default: (orca: Parameters<typeof main.default>[0]) => main.default(orca, main.findCli(), STORE),
}
function boardAt(board: object): string {
  const dir = mkdtempSync(join(tmpdir(), 'docket-phase-'))
  writeFileSync(
    join(STORE, 'registry.json'),
    JSON.stringify({ [realpathSync(dir)]: basename(dir) }),
  )
  writeFileSync(join(STORE, `${basename(dir)}.json`), JSON.stringify(board))
  return dir
}
const hostAt = (dir: string) =>
  mockHost({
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

test("the worker lists a docket board's project phases and each card's phase through the CLI", async () => {
  const dir = boardAt({
    updated: 'u',
    projects: {
      web: {
        phases: [
          { n: 1, name: 'Rebuild' },
          { n: 2, name: 'Switch' },
        ],
        current: 2,
      },
    },
    cards: [
      { id: 'web-1', project: 'web', title: 'A', status: 'done', phase: 1, notes: [] },
      { id: 'orca-1', project: 'orca', title: 'B', status: 'pending', notes: [] },
    ],
  })
  const worker = await mountWorker(real, { host: hostAt(dir) })
  const list: any = await worker.request('docket.list')
  assert.deepEqual(list.projects, {
    web: {
      phases: [
        { n: 1, name: 'Rebuild' },
        { n: 2, name: 'Switch' },
      ],
      current: 2,
    },
  })
  assert.equal(list.phases, undefined)
  assert.deepEqual(
    list.cards.map((c: Card) => [c.id, c.phase]),
    [
      ['web-1', 1],
      ['orca-1', undefined],
    ],
  )
  assert.equal(((await worker.request('docket.show', { id: 'web-1' })) as any).card.phase, 1)
  await worker.deactivate()
})

test('the list carries no description key and no check; show answers them in full', async () => {
  const dir = boardAt({
    updated: 'u',
    cards: [
      {
        id: 'web-1',
        project: 'web',
        title: 'A',
        description: 'Why',
        check: 'How',
        status: 'pending',
        notes: [],
      },
    ],
  })
  const worker = await mountWorker(real, { host: hostAt(dir) })
  const list: any = await worker.request('docket.list')
  assert.equal('description' in list.cards[0], false)
  assert.equal(list.cards[0].check, null)
  const shown: any = await worker.request('docket.show', { id: 'web-1' })
  assert.equal(shown.card.description, 'Why')
  await worker.deactivate()
})

test('a board written before phases lists as before: no projects, no card phase', async () => {
  const dir = boardAt({
    updated: 'u',
    cards: [{ id: 'web-1', project: 'web', title: 'A', status: 'pending', notes: [] }],
  })
  const worker = await mountWorker(real, { host: hostAt(dir) })
  const list: any = await worker.request('docket.list')
  assert.equal(list.projects, undefined)
  assert.equal('phase' in list.cards[0], false)
  await worker.deactivate()
})

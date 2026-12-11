// The bundled docket CLI's phases: `docket phase`, `set <id> phase`, `add --phase`, and what list and
// show print, over a board file named by DOCKET_FILE.
import './testenv'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { assert } from 'orca/testing'
import { isolatedEnv } from './testenv'
import { findCli } from './worker'

const CLI = findCli()
const skip = !existsSync(CLI)

/** A board file with `board` as its content, and the CLI run against it. */
function boardOf(board: object = { updated: null, cards: [] }) {
  const dir = mkdtempSync(join(tmpdir(), 'docket-phases-'))
  const file = join(dir, 'b.json')
  writeFileSync(file, JSON.stringify(board))
  const run = (...args: string[]): { out: string; err: string; code: number } => {
    try {
      return {
        out: execFileSync(CLI, args, {
          cwd: dir,
          env: isolatedEnv({ DOCKET_FILE: file }),
          encoding: 'utf8',
          stdio: 'pipe',
        }),
        err: '',
        code: 0,
      }
    } catch (e: any) {
      return { out: String(e.stdout), err: String(e.stderr), code: e.status as number }
    }
  }
  return { file, run, read: () => JSON.parse(readFileSync(file, 'utf8')) }
}

test(
  'phase adds numbered phases in order, renames one and sets the current one, by number or by name',
  { skip },
  () => {
    const b = boardOf()
    assert.equal(
      b.run('phase', 'web').out.trim(),
      'docket: project web has no phases (docket phase web add <name>)',
    )
    assert.equal(b.run('phase', 'web', 'add', 'Storefront', 'Rebuild').out.trim(), '1')
    assert.equal(b.run('phase', 'web', 'add', 'Switch Over').out.trim(), '2')
    assert.equal(b.run('phase', 'web', 'rename', '2', 'Switch Over and Retire').code, 0)
    assert.equal(b.run('phase', 'web', 'current', 'switch', 'over', 'and', 'retire').code, 0)
    assert.deepEqual(b.read().projects, {
      web: {
        phases: [
          { n: 1, name: 'Storefront Rebuild' },
          { n: 2, name: 'Switch Over and Retire' },
        ],
        current: 2,
      },
    })
    b.run('phase', 'web', 'current', '1')
    assert.equal(b.read().projects.web.current, 1)
  },
)

test(
  'phase refuses a duplicate name, a name that reads as a number, an unknown phase and a bad subcommand',
  { skip },
  () => {
    const b = boardOf()
    b.run('phase', 'web', 'add', 'One')
    const before = readFileSync(b.file, 'utf8')
    assert.match(b.run('phase', 'web', 'add', 'one').err, /already has a phase one/)
    assert.match(b.run('phase', 'web', 'add', '12').err, /a phase name has a letter/)
    assert.match(b.run('phase', 'web', 'current', '3').err, /no phase 3; its phases: 1 One/)
    assert.match(b.run('phase', 'web', 'drop', '1').err, /usage: docket phase/)
    assert.match(b.run('phase').err, /usage: docket phase/)
    assert.equal(readFileSync(b.file, 'utf8'), before)
  },
)

test(
  'the phase listing derives each state from the cards: current, done once every card is done or archived, else not started',
  { skip },
  () => {
    const b = boardOf({
      updated: null,
      projects: {
        web: {
          phases: [
            { n: 1, name: 'A' },
            { n: 2, name: 'B' },
            { n: 3, name: 'C' },
          ],
          current: 2,
        },
      },
      cards: [
        { id: 'web-1', project: 'web', title: 't', status: 'done', phase: 1 },
        { id: 'web-2', project: 'web', title: 't', status: 'archived', phase: 1 },
        { id: 'web-3', project: 'web', title: 't', status: 'done', phase: 2 },
        { id: 'web-4', project: 'web', title: 't', status: 'pending', phase: 3 },
        { id: 'orca-1', project: 'orca', title: 't', status: 'pending', phase: 1 },
      ],
    })
    assert.deepEqual(b.run('phase', 'web').out.trim().split('\n'), [
      '1  A  done  1/1 done',
      '2  B  current  1/1 done',
      '3  C  not started  0/1 done',
    ])
  },
)

test('a card without a phase counts in the current phase, else the first', { skip }, () => {
  const cards = [
    { id: 'web-1', project: 'web', title: 't', status: 'done' },
    { id: 'web-2', project: 'web', title: 't', status: 'pending', phase: 1 },
  ]
  const b = boardOf({
    updated: null,
    projects: {
      web: {
        phases: [
          { n: 1, name: 'A' },
          { n: 2, name: 'B' },
        ],
        current: 2,
      },
    },
    cards,
  })
  assert.deepEqual(b.run('phase', 'web').out.trim().split('\n'), [
    '1  A  not started  0/1 done',
    '2  B  current  1/1 done',
  ])
  const none = boardOf({
    updated: null,
    projects: {
      web: {
        phases: [
          { n: 1, name: 'A' },
          { n: 2, name: 'B' },
        ],
        current: null,
      },
    },
    cards,
  })
  assert.deepEqual(none.run('phase', 'web').out.trim().split('\n'), [
    '1  A  not started  1/2 done',
    '2  B  not started  0/0 done',
  ])
})

test(
  "set <id> phase and add --phase take a number or a name of the card's own project; an empty value clears it",
  { skip },
  () => {
    const b = boardOf({
      updated: null,
      projects: {
        web: {
          phases: [
            { n: 1, name: 'Rebuild' },
            { n: 2, name: 'Switch' },
          ],
          current: 2,
        },
      },
      cards: [],
    })
    assert.equal(b.run('add', 'web', 'First', '--phase', 'switch').out.trim(), 'web-1')
    assert.equal(b.run('add', 'web', 'Second').out.trim(), 'web-2')
    assert.equal(
      b.read().cards[1].phase,
      2,
      'a card added without --phase lands in the current phase',
    )
    assert.match(b.run('add', 'orca', 'X', '--phase', '1').err, /project orca has no phases/)
    assert.equal(b.run('set', 'web-2', 'phase', '1').code, 0)
    assert.match(b.run('set', 'web-2', 'phase', '9').err, /project web has no phase 9/)
    assert.deepEqual(
      b.read().cards.map((c: any) => [c.id, c.phase]),
      [
        ['web-1', 2],
        ['web-2', 1],
      ],
    )
    b.run('set', 'web-2', 'phase', '')
    assert.equal('phase' in b.read().cards[1], false)
  },
)

test('a card that moves to another project leaves its phase behind and says so', { skip }, () => {
  const b = boardOf({
    updated: null,
    projects: { web: { phases: [{ n: 1, name: 'A' }], current: 1 } },
    cards: [{ id: 'web-1', project: 'web', title: 't', status: 'pending', phase: 1 }],
  })
  assert.match(b.run('set', 'web-1', 'project', 'orca').out, /cleared the phase of web-1/)
  assert.equal('phase' in b.read().cards[0], false)
})

test(
  'list and show print the phase; list --json carries it and the phased projects',
  { skip },
  () => {
    const b = boardOf({
      updated: 'u',
      projects: {
        web: { phases: [{ n: 1, name: 'Rebuild' }], current: 1 },
        orca: { phases: [], current: null },
      },
      cards: [
        { id: 'web-1', project: 'web', title: 'T', status: 'pending', ref: 'ACME-1', phase: 1 },
        { id: 'orca-1', project: 'orca', title: 'O', status: 'pending' },
      ],
    })
    assert.match(b.run('list').out, /web-1 {2}pending {2}- {2}T {2}\(ACME-1 phase 1\)/)
    assert.match(b.run('show', 'web-1').out, /^status: pending\nphase: 1 Rebuild$/m)
    const json = JSON.parse(b.run('list', '--json', '-a').out)
    assert.deepEqual(json.projects, { web: { phases: [{ n: 1, name: 'Rebuild' }], current: 1 } })
    assert.deepEqual(
      json.cards.map((c: any) => c.phase),
      [1, undefined],
    )
    assert.equal(JSON.parse(b.run('show', 'web-1', '--json').out).phase, 1)
  },
)

test(
  'a board from before phases loads unchanged: no projects key in its JSON, its file untouched by reads',
  { skip },
  () => {
    const b = boardOf({
      updated: 'u',
      cards: [{ id: 'web-1', project: 'web', title: 'T', status: 'pending' }],
    })
    const before = readFileSync(b.file, 'utf8')
    const json = JSON.parse(b.run('list', '--json', '-a').out)
    assert.deepEqual(Object.keys(json), ['updated', 'cards'])
    assert.equal('phase' in json.cards[0], false)
    b.run('phase', 'web')
    b.run('show', 'web-1')
    assert.equal(readFileSync(b.file, 'utf8'), before)
    assert.equal(b.run('move', 'web-1', 'progress').code, 0)
    assert.equal('projects' in b.read(), false)
  },
)

test('a project named constructor takes phases like any other', { skip }, () => {
  const b = boardOf()
  assert.equal(b.run('add', 'constructor', 'X').out.trim(), 'constructor-1')
  assert.equal(b.run('phase', 'constructor', 'add', 'One').out.trim(), '1')
  assert.deepEqual(JSON.parse(b.run('list', '--json').out).projects, {
    constructor: { phases: [{ n: 1, name: 'One' }], current: null },
  })
})

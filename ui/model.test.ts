// The list logic both surfaces share: the done cap, dependencies, search, progress and dates.
import { assert, test } from 'orca/testing'
import {
  boardColumns,
  defaultPhase,
  projectForRepo,
  projectForWorkspace,
  familyOf,
  isPhaseChoices,
  type PhaseChoices,
  phaseChoice,
  phaseSteps,
  rememberPhase,
  stepBeside,
  toggleAllPhases,
  capped,
  collapsedOf,
  DONE_LIMIT,
  friendlyDate,
  isCollapsed,
  matches,
  neighbour,
  newest,
  progress,
  projectHue,
  STATUSES,
  toggleCollapsed,
  unmetDeps,
  type Card,
  type Collapsed,
  type Status,
  rootOfPlaceholder,
} from './model'

const card = (id: string, status: Status, extra: Partial<Card> = {}): Card => ({
  id,
  project: 'web',
  title: `Card ${id}`,
  status,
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
const noted = (id: string, at: string) =>
  card(id, 'done', {
    notes: [
      { at: '2026-01-01 00:00', text: 'old' },
      { at, text: 'last' },
    ],
  })

test('done shows the newest 20 by last-note date, then all on request', () => {
  const list = Array.from({ length: 25 }, (_, i) =>
    noted(`web-${i}`, `2026-12-${String(i + 1).padStart(2, '0')} 10:00`),
  )
  const { shown, hidden } = capped('done', list, false)
  assert.equal(shown.length, DONE_LIMIT)
  assert.equal(hidden, 5)
  assert.equal(shown[0].id, 'web-24')
  assert.equal(shown[19].id, 'web-5')
  assert.equal(capped('done', list, true).shown.length, 25)
  // Other statuses are never capped and keep file order.
  const pending = list.map((c) => ({ ...c, status: 'pending' as Status }))
  assert.equal(capped('pending', pending, false).shown[0].id, 'web-0')
})

test('equal last-note dates keep the newest file position first; no notes go last', () => {
  const ids = newest([
    noted('a', '2026-12-01 10:00'),
    card('b', 'done'),
    noted('c', '2026-12-01 10:00'),
  ]).map((c) => c.id)
  assert.deepEqual(ids, ['c', 'a', 'b'])
})

test('a dependency counts as met only when the board has it done', () => {
  const all = [
    card('a', 'done'),
    card('b', 'review'),
    card('c', 'pending', { deps: ['a', 'b', 'zz-1'] }),
  ]
  assert.deepEqual(unmetDeps(all, all[2]), ['b', 'zz-1'])
})

test('search matches id, title, ref, repo and model, ignoring case', () => {
  const c = card('web-7', 'pending', {
    title: 'Switch production',
    ref: 'ACME-2310',
    repo: 'site-compose',
    model: 'sonnet',
  })
  for (const q of ['WEB-7', 'production', 'acme-2310', 'compose', 'SONNET', '  '])
    assert.ok(matches(c, q), q)
  assert.equal(matches(c, 'nothing'), false)
})

test('search also matches the description', () => {
  const c = card('web-8', 'pending', { description: 'The lookup takes the **first** PR' })
  assert.ok(matches(c, 'LOOKUP'))
  assert.equal(matches(c, 'second'), false)
  assert.equal(matches(card('web-9', 'pending'), 'lookup'), false)
})

test('progress leaves archived cards out of both parts', () => {
  const p = progress([
    card('a', 'done'),
    card('b', 'done'),
    card('c', 'pending'),
    card('d', 'archived'),
    card('e', 'review'),
  ])
  assert.deepEqual([p.done, p.total, p.percent], [2, 4, 50])
  assert.equal(progress([]).percent, 0)
})

test('a project keeps its colour', () => {
  assert.equal(projectHue('web'), projectHue('web'))
  assert.ok(projectHue('orca') >= 0 && projectHue('orca') < 8)
})

test('note dates read as today, yesterday or a short date', () => {
  const now = new Date(2026, 11, 10, 18, 0)
  assert.equal(friendlyDate('2026-12-10 15:56', now), 'Today 15:56')
  assert.equal(friendlyDate('2026-12-09 09:05', now), 'Yesterday 09:05')
  assert.equal(friendlyDate('2026-11-30 09:05', now), 'Nov 30 09:05')
  assert.equal(friendlyDate('2025-11-30 09:05', now), 'Nov 30 2025 09:05')
  assert.equal(friendlyDate('soon', now), 'soon')
})

test("the tab shows the board's own columns; Shift+arrow walks to the one beside", () => {
  const roadmap: Status[] = ['pending', 'progress', 'review', 'done', 'archived']
  assert.deepEqual(boardColumns(roadmap, false), ['pending', 'progress', 'review', 'done'])
  assert.deepEqual(boardColumns(roadmap, true), roadmap)
  const studio = boardColumns(STATUSES, false)
  assert.equal(neighbour(studio, 'review', 1), 'blocked')
  assert.equal(neighbour(boardColumns(roadmap, false), 'review', 1), 'done')
  assert.equal(neighbour(studio, 'pending', -1), null)
  assert.equal(neighbour(studio, 'done', 1), null)
  assert.equal(neighbour(studio, 'archived', -1), null)
})

test('folded groups and columns are kept per board; a board with none folded drops out', () => {
  const studio = '/work/studio/.docket.json'
  const arcade = '/work/arcade/.docket.json'
  let map: Collapsed = {}
  map = toggleCollapsed(map, studio, 'done')
  map = toggleCollapsed(map, arcade, 'review')
  map = toggleCollapsed(map, studio, 'pending')
  assert.deepEqual(map, { [studio]: ['pending', 'done'], [arcade]: ['review'] })
  assert.deepEqual([...collapsedOf(map, studio)], ['pending', 'done'])
  assert.equal(collapsedOf(map, null).size, 0)
  map = toggleCollapsed(map, arcade, 'review')
  assert.deepEqual(map, { [studio]: ['pending', 'done'] })
  // What storage hands back is checked before use.
  assert.ok(isCollapsed(JSON.parse(JSON.stringify(map))))
  assert.equal(isCollapsed({ [studio]: ['nope'] }), false)
  assert.equal(isCollapsed(['done']), false)
})

const phs = [
  { n: 1, name: 'A' },
  { n: 2, name: 'B' },
  { n: 3, name: 'C' },
  { n: 4, name: 'D' },
]
const pc = (id: string, status: Status, phase: number) => ({ ...card(id, status), phase })

test('phase states: done when every card is done or archived, current beats done, the rest not started', () => {
  const cards = [
    pc('a', 'done', 1),
    pc('b', 'archived', 1),
    pc('c', 'done', 2),
    pc('d', 'pending', 2),
    pc('e', 'done', 3),
  ]
  assert.deepEqual(
    phaseSteps(phs, 3, cards).map((p) => p.state),
    ['done', 'todo', 'current', 'todo'],
  )
  const steps = phaseSteps(phs, 2, cards)
  assert.deepEqual(
    steps.map((p) => p.state),
    ['done', 'current', 'done', 'todo'],
  )
  assert.deepEqual([steps[0].done, steps[0].total, steps[0].percent], [1, 1, 100])
  assert.deepEqual([steps[1].done, steps[1].total, steps[1].percent], [1, 2, 50])
  // A phase with no cards is not done.
  assert.equal(steps[3].state, 'todo')
  assert.equal(
    phaseSteps(phs, null, cards).some((p) => p.state === 'current'),
    false,
  )
})

test('the phase on show defaults to the current one and follows the remembered choice', () => {
  assert.equal(defaultPhase(phs, 3), 3)
  assert.equal(defaultPhase(phs, null), 1)
  assert.equal(defaultPhase(phs, 9), 1)
  assert.equal(phaseChoice(phs, 3, undefined), 3)
  assert.equal(phaseChoice(phs, 3, 2), 2)
  assert.equal(phaseChoice(phs, 3, 'all'), 'all')
  // A remembered phase the board no longer has falls back to the default.
  assert.equal(phaseChoice(phs, 3, 9), 3)
  assert.equal(phaseChoice([], null, 2), null)
})

test('remembered choices are kept per board and read back only when well formed', () => {
  const a = rememberPhase({}, '/a/.docket.json', 2)
  const b = rememberPhase(a, '/b/.docket.json', 'all')
  assert.deepEqual<PhaseChoices>(b, { '/a/.docket.json': 2, '/b/.docket.json': 'all' })
  assert.equal(phaseChoice(phs, 3, b['/a/.docket.json']), 2)
  assert.equal(phaseChoice(phs, 3, b['/b/.docket.json']), 'all')
  assert.equal(phaseChoice(phs, 3, b['/c/.docket.json']), 3)
  assert.ok(isPhaseChoices(b) && isPhaseChoices({}))
  assert.equal(isPhaseChoices({ x: 'nope' }), false)
  assert.equal(isPhaseChoices({ x: 1.5 }), false)
  assert.equal(isPhaseChoices([1]), false)
})

test('the board name toggles the all-phases view and back to the default phase; arrows stop at the ends', () => {
  assert.equal(toggleAllPhases(2, phs, 3), 'all')
  assert.equal(toggleAllPhases('all', phs, 3), 3)
  assert.equal(toggleAllPhases('all', [], null), 'all')
  assert.equal(stepBeside(phs, 2, 'ArrowRight'), 3)
  assert.equal(stepBeside(phs, 2, 'ArrowLeft'), 1)
  assert.equal(stepBeside(phs, 1, 'ArrowLeft'), 1)
  assert.equal(stepBeside(phs, 4, 'ArrowRight'), 4)
  assert.equal(stepBeside(phs, 2, 'Home'), 1)
  assert.equal(stepBeside(phs, 2, 'End'), 4)
})

test('a tab placeholder names its root only as an absolute path in JSON', () => {
  assert.equal(
    rootOfPlaceholder('{\n  "root": "/home/me/projects",\n  "about": "x"\n}\n'),
    '/home/me/projects',
  )
  for (const text of [
    '',
    '# Opens in the Orca Docket tab',
    '{"root": "relative"}',
    '{"root": 3}',
    'null',
    '[]',
  ])
    assert.equal(rootOfPlaceholder(text), undefined)
})

test('a repo picks the project whose cards name it most often, comma-separated repos included', () => {
  const cards = [
    card('web-1', 'done', { repo: 'site-backend' }),
    card('web-2', 'pending', { repo: 'site-compose, site-backend' }),
    card('web-3', 'archived', { repo: 'SITE-Backend,acme-django' }),
    card('o-1', 'progress', { project: 'orca', repo: 'orca-docket' }),
    card('o-2', 'pending', { project: 'orca', repo: 'site-backend' }),
    card('t-1', 'pending', { project: 'pantry', repo: null }),
  ]
  assert.deepEqual(projectForRepo(cards, 'site-backend'), { project: 'web', tied: [] })
  assert.deepEqual(projectForRepo(cards, 'acme-django'), { project: 'web', tied: [] })
  assert.deepEqual(projectForRepo(cards, 'orca-docket'), { project: 'orca', tied: [] })
  // A repo named inside another one's name is not that repo.
  assert.deepEqual(projectForRepo(cards, 'site'), { project: null, tied: [] })
  assert.deepEqual(projectForRepo(cards, 'projects'), { project: null, tied: [] })
  assert.deepEqual(projectForRepo(cards, null), { project: null, tied: [] })
  assert.deepEqual(projectForRepo(cards, ''), { project: null, tied: [] })
})

test('a repo two projects name equally often picks neither and names both', () => {
  const cards = [
    card('web-1', 'pending', { repo: 'shared' }),
    card('o-1', 'pending', { project: 'orca', repo: 'shared,orca-docket' }),
    card('t-1', 'pending', { project: 'pantry', repo: 'other' }),
  ]
  assert.deepEqual(projectForRepo(cards, 'shared'), { project: null, tied: ['orca', 'web'] })
  // One more card breaks the tie.
  assert.deepEqual(
    projectForRepo([...cards, card('web-2', 'done', { repo: 'shared' })], 'shared'),
    {
      project: 'web',
      tied: [],
    },
  )
})

// A board's shape: pantry's cards name pantry-webapp-nextjs, web's the site and acme repos, orca's orca-docket.
const BOARD = [
  card('pantry-1', 'pending', { project: 'pantry', repo: 'pantry-webapp-nextjs' }),
  card('web-1', 'done', { repo: 'site-backend' }),
  card('web-2', 'done', { repo: 'site-backend, site-compose' }),
  card('web-3', 'done', { repo: 'acme-ansible,acme-django' }),
  card('orca-1', 'progress', { project: 'orca', repo: 'orca-docket' }),
  card('orca-2', 'done', { project: 'orca', repo: 'orca-board-plugin' }),
]

test("signal 1, the folder below the board's root: pantry/pantry-workspace picks pantry, though no card names its repo", () => {
  assert.deepEqual(projectForWorkspace(BOARD, { folder: 'pantry', repo: 'pantry-workspace' }), {
    project: 'pantry',
    tied: [],
    by: 'folder',
  })
  // A folder that names no project goes on to the next signal.
  assert.deepEqual(projectForWorkspace(BOARD, { folder: 'acme', repo: 'site-backend' }), {
    project: 'web',
    tied: [],
    by: 'repo',
  })
})

test('signal 2, the repo: a site-backend worktree picks web, the orca-docket folder picks orca', () => {
  assert.deepEqual(projectForWorkspace(BOARD, { folder: null, repo: 'site-backend' }), {
    project: 'web',
    tied: [],
    by: 'repo',
  })
  assert.deepEqual(projectForWorkspace(BOARD, { folder: null, repo: 'orca-docket' }), {
    project: 'orca',
    tied: [],
    by: 'repo',
  })
})

test("signal 3, the repo family: a new site-workspace no card names picks web from web's site-* repos", () => {
  assert.equal(familyOf('site-workspace'), 'site')
  assert.equal(familyOf('projects'), 'projects')
  assert.deepEqual(projectForWorkspace(BOARD, { folder: 'site', repo: 'site-workspace' }), {
    project: 'web',
    tied: [],
    by: 'family',
  })
  // A family that is a project's name picks it too.
  assert.deepEqual(projectForWorkspace(BOARD, { folder: null, repo: 'pantry-ansible' }), {
    project: 'pantry',
    tied: [],
    by: 'family',
  })
})

test('no signal names one project: studio/projects itself, and a repo two projects name equally whose family names both', () => {
  assert.deepEqual(projectForWorkspace(BOARD, { folder: null, repo: 'projects' }), {
    project: null,
    tied: [],
    by: null,
  })
  const tie = [
    ...BOARD,
    card('pantry-2', 'pending', { project: 'pantry', repo: 'shared-lib' }),
    card('web-9', 'pending', { repo: 'shared-lib' }),
  ]
  assert.deepEqual(projectForWorkspace(tie, { folder: null, repo: 'shared-lib' }), {
    project: null,
    tied: ['pantry', 'web'],
    by: null,
  })
  // A tie on the repo still lets a single-project family pick.
  const famTie = [...BOARD, card('orca-9', 'pending', { project: 'orca', repo: 'site-backend' })]
  assert.deepEqual(projectForRepo(famTie, 'site-backend'), { project: 'web', tied: [] })
})

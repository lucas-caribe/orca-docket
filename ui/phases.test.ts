// A docket board's phases on the pages: which phases are in view (ui/model.ts phasesInView), the
// store carrying them (ui/store.ts), and the same step row a roadmap draws (ui/view.ts).
import { assert, test } from 'orca/testing'
import {
  phaseChoice,
  phaseOf,
  phaseSteps,
  phasesInView,
  placed,
  rememberPhase,
  type Card,
  type Status,
} from './model'
import { createStore } from './store'
import { phasesHtml, titleHtml } from './view'

const card = (id: string, status: Status, extra: Partial<Card> = {}): Card => ({
  id,
  project: id.split('-')[0],
  title: id,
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
const WEB = {
  phases: [
    { n: 1, name: 'Rebuild' },
    { n: 2, name: 'Switch' },
  ],
  current: 2,
}
const docket = { phases: [], current: null, projects: { web: WEB } }
const cards = [
  card('web-1', 'done', { phase: 1 }),
  card('web-2', 'progress', { phase: 2 }),
  card('orca-1', 'pending'),
]

test('a docket board shows the phases of the picked project, kept by file and project', () => {
  assert.deepEqual(phasesInView(docket, '/s/projects.json', cards, 'web'), {
    ...WEB,
    key: '/s/projects.json#web',
    project: 'web',
  })
})

test('with every project of several in view, or a project without phases, there are none', () => {
  assert.deepEqual(phasesInView(docket, '/f', cards, '').phases, [])
  const orca = phasesInView(docket, '/f', cards, 'orca')
  assert.deepEqual([orca.phases, orca.current, orca.key], [[], null, '/f'])
  assert.equal(phaseChoice(orca.phases, orca.current, undefined), null)
})

test('a board with one project shows its phases without a pick', () => {
  const v = phasesInView(
    docket,
    '/f',
    cards.filter((c) => c.project === 'web'),
    '',
  )
  assert.equal(v.project, 'web')
  assert.equal(v.current, 2)
})

test('a roadmap board keeps its own phases and its file as the key, whatever projects says', () => {
  const roadmap = { phases: [{ n: 3, name: 'Single' }], current: 3, projects: { web: WEB } }
  assert.deepEqual(
    phasesInView(roadmap, '/r/roadmap/board.js', [card('m-1', 'pending', { phase: 3 })], ''),
    { phases: roadmap.phases, current: 3, key: '/r/roadmap/board.js', project: '' },
  )
})

test('the pick is remembered per project: another project on the same board keeps its own', () => {
  const two = {
    ...docket,
    projects: { web: WEB, orca: { phases: [{ n: 1, name: 'Plugin' }], current: 1 } },
  }
  const web = phasesInView(two, '/f', cards, 'web')
  const orca = phasesInView(two, '/f', cards, 'orca')
  const choices = rememberPhase({}, web.key, 1)
  assert.equal(phaseChoice(web.phases, web.current, choices[web.key]), 1)
  assert.equal(phaseChoice(orca.phases, orca.current, choices[orca.key]), 1)
  assert.equal(choices[orca.key], undefined)
})

test("the steps count only the project's own cards, so another project's phase 1 does not count", () => {
  const all = [...cards, card('orca-2', 'pending', { phase: 1 })]
  const v = phasesInView(docket, '/f', all, 'web')
  const steps = phaseSteps(
    v.phases,
    v.current,
    all.filter((c) => c.project === v.project),
  )
  assert.deepEqual(
    steps.map((s) => [s.n, s.state, s.done, s.total]),
    [
      [1, 'done', 1, 1],
      [2, 'current', 0, 1],
    ],
  )
})

test("a docket project draws the roadmap's phase row and bar, and the board name toggles all phases", () => {
  const v = phasesInView(docket, '/f', cards, 'web')
  const html = phasesHtml(
    cards.filter((c) => c.phase === 2),
    phaseSteps(
      v.phases,
      v.current,
      cards.filter((c) => c.project === 'web'),
    ),
    2,
    true,
  )
  assert.match(html, /class="ph-track is-wide" role="tablist"/)
  assert.match(html, /data-phase="1" data-state="done"/)
  assert.match(html, /data-phase="2" data-state="current" aria-selected="true"/)
  assert.match(html, /<span class="ph-tag">Current<\/span>/)
  const title = titleHtml({ name: 'projects', file: '/f' }, ['orca', 'web'], 'web', { all: false })
  assert.match(title, /data-action="all-phases" aria-pressed="false"/)
  assert.match(
    title,
    /<button class="picker" type="button" id="project" data-menu="project" aria-haspopup="listbox" aria-expanded="false"/,
  )
})

test("the store carries a docket board's project phases and drops them on a board without", async () => {
  let answer: any = {
    updated: 'u',
    mtime: 1,
    cards,
    board: { file: '/f', name: 'p', root: '/' },
    projects: { web: WEB },
  }
  const store = createStore({ request: async () => answer })
  await store.load()
  assert.deepEqual(store.state.projects, { web: WEB })
  assert.deepEqual(store.state.phases, [])
  answer = { ...answer, projects: undefined }
  await store.load()
  assert.deepEqual(store.state.projects, {})
})

test("an untagged card of the project in view counts in its current phase, else the first; other projects' cards stay untagged", () => {
  const all = [
    card('web-1', 'done', { phase: 1 }),
    card('web-3', 'pending'),
    card('orca-1', 'pending'),
  ]
  const v = phasesInView(docket, '/f', all, 'web')
  assert.deepEqual(
    all.map((c) => phaseOf(c, v)),
    [1, 2, undefined],
  )
  assert.deepEqual(
    phaseSteps(
      v.phases,
      v.current,
      placed(
        all.filter((c) => c.project === 'web'),
        v,
      ),
    ).map((s) => [s.n, s.state, s.total]),
    [
      [1, 'done', 1],
      [2, 'current', 1],
    ],
  )
  const noCurrent = phasesInView(
    { ...docket, projects: { web: { ...WEB, current: null } } },
    '/f',
    all,
    'web',
  )
  assert.equal(phaseOf(all[1], noCurrent), 1)
  const roadmap = phasesInView({ phases: WEB.phases, current: 2, projects: {} }, '/r', all, '')
  assert.equal(phaseOf(all[1], roadmap), undefined)
})

test('a project named like an Object.prototype member has no phases and does not throw', () => {
  const named = [card('constructor-1', 'pending'), card('toString-1', 'pending')]
  for (const p of ['constructor', 'toString']) {
    const v = phasesInView(docket, '/f', named, p)
    assert.deepEqual([v.phases, v.current, v.key, v.project], [[], null, '/f', ''])
  }
})

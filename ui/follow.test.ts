// The project each surface shows (ui/follow.ts): the panel follows the focused workspace's repo, a
// pick by hand holds until the workspace changes, and the tab never changes on focus.
import { assert, test } from 'orca/testing'
import { ALL, createPick, isFollow, type Seen } from './follow'
import type { Card, Status } from './model'

const card = (
  id: string,
  project: string,
  repo: string | null,
  status: Status = 'pending',
): Card => ({
  id,
  project,
  title: id,
  status,
  model: null,
  ref: null,
  repo,
  deps: [],
  check: null,
  parent: null,
  notes: [],
  verdict: null,
})
const CARDS = [
  card('web-1', 'web', 'site-backend'),
  card('web-2', 'web', 'site-compose,site-backend'),
  card('web-3', 'web', 'site-api-django', 'done'),
  card('orca-1', 'orca', 'orca-docket'),
  card('orca-2', 'orca', 'orca-board-plugin'),
  card('pantry-1', 'pantry', 'pantry-webapp-nextjs'),
]
const at = (
  root: string | null,
  repo: string | null,
  cards: readonly Card[] = CARDS,
  board = true,
): Seen => ({ root, repo, cards, board })

test("the panel picks the project whose cards name the focused workspace's repo, on each workspace change", () => {
  const p = createPick('sidebar')
  assert.equal(p.seen(at('/w/site-backend-wt', 'site-backend')), true)
  assert.equal(p.project(CARDS), 'web')
  assert.equal(p.seen(at('/w/orca-docket', 'orca-docket')), true)
  assert.equal(p.project(CARDS), 'orca')
  assert.equal(p.seen(at('/w/site-api-django', 'site-api-django')), true)
  assert.equal(p.project(CARDS), 'web')
  assert.equal(p.waiting(CARDS, true), false)
  // The same workspace again (a reload, a terminal opened) changes nothing.
  assert.equal(p.seen(at('/w/site-api-django', 'site-api-django')), false)
})

test('no project names the repo: no pick, the panel waits for one and says why', () => {
  const p = createPick('sidebar')
  p.seen(at('/w/orca-docket', 'orca-docket'))
  p.seen(at('/home/me/projects', 'projects'))
  assert.equal(p.project(CARDS), '')
  assert.equal(p.waiting(CARDS, true), true)
  assert.deepEqual(p.value, {
    root: '/home/me/projects',
    project: '',
    repo: 'projects',
    tied: [],
    by: null,
  })
  // A tie picks neither and names both.
  const tied = [...CARDS, card('pantry-2', 'pantry', 'shared'), card('web-9', 'web', 'shared')]
  p.seen(at('/w/shared', 'shared', tied))
  assert.equal(p.waiting(tied, true), true)
  assert.deepEqual(p.value.tied, ['pantry', 'web'])
  // The user picks from the menu: the wait is over.
  p.choose('pantry')
  assert.equal(p.waiting(tied, true), false)
  assert.equal(p.project(tied), 'pantry')
})

test('a pick by hand holds until the focused workspace changes, then the repo picks again', () => {
  const p = createPick('sidebar')
  p.seen(at('/w/site-backend', 'site-backend'))
  p.choose('pantry')
  // The board reloads (the cards moved, the poll answered): the pick holds.
  assert.equal(
    p.seen(at('/w/site-backend', 'site-backend', [...CARDS, card('web-4', 'web', 'site-backend')])),
    false,
  )
  assert.equal(p.project(CARDS), 'pantry')
  // "All projects" by hand holds the same way.
  p.choose('')
  assert.equal(p.value.project, ALL)
  assert.equal(p.project(CARDS), '')
  assert.equal(p.seen(at('/w/site-backend', 'site-backend')), false)
  assert.equal(p.value.project, ALL)
  // Another workspace: the repo picks again.
  assert.equal(p.seen(at('/w/orca-docket', 'orca-docket')), true)
  assert.equal(p.project(CARDS), 'orca')
  // Back on the first one, it is a change too: the hand pick is not restored.
  p.seen(at('/w/site-backend', 'site-backend'))
  assert.equal(p.project(CARDS), 'web')
})

test('the panel opened again on the workspace its kept pick was set for keeps it; on another, it follows', () => {
  const kept = { root: '/w/site-backend', project: 'pantry', repo: 'site-backend', tied: [] }
  const again = createPick('sidebar', kept)
  assert.equal(again.seen(at('/w/site-backend', 'site-backend')), false)
  assert.equal(again.project(CARDS), 'pantry')
  const moved = createPick('sidebar', kept)
  assert.equal(moved.seen(at('/w/orca-docket', 'orca-docket')), true)
  assert.equal(moved.project(CARDS), 'orca')
})

test('a board with one project, or a workspace with no board, shows everything and never waits', () => {
  const one = [card('a-1', 'solo', 'x'), card('a-2', 'solo', 'y')]
  const p = createPick('sidebar')
  p.seen(at('/w/solo', 'nothing-matches', one))
  assert.equal(p.waiting(one, true), false)
  assert.equal(p.project(one), '')
  p.seen(at('/w/bare', 'bare', [], false))
  assert.equal(p.waiting([], false), false)
  assert.equal(p.value.project, ALL)
})

test('the tab never changes its project on focus: only a pick by hand does', () => {
  const tab = createPick('tab', { root: null, project: 'pantry', repo: null, tied: [] })
  for (const [root, repo] of [
    ['/w/site-backend', 'site-backend'],
    ['/w/orca-docket', 'orca-docket'],
    ['/home/me/projects', 'projects'],
  ]) {
    assert.equal(tab.seen(at(root, repo)), false)
    assert.equal(tab.project(CARDS), 'pantry')
    assert.equal(tab.waiting(CARDS, true), false)
  }
  const fresh = createPick('tab')
  fresh.seen(at('/w/orca-docket', 'orca-docket'))
  assert.equal(fresh.project(CARDS), '')
  assert.equal(fresh.waiting(CARDS, true), false)
  tab.choose('orca')
  assert.equal(tab.project(CARDS), 'orca')
})

test('a kept pick is read back only in its own shape', () => {
  assert.equal(isFollow({ root: '/w', project: 'web', repo: 'r', tied: [] }), true)
  assert.equal(isFollow({ root: null, project: '', repo: null, tied: ['a'] }), true)
  assert.equal(isFollow('web'), false)
  assert.equal(isFollow({ root: '/w', project: 'web', repo: 'r', tied: [1] }), false)
  assert.equal(isFollow(null), false)
})

test("the panel picks by the folder below the board's root, then the repo, then its family, and keeps which one did", () => {
  const p = createPick('sidebar')
  p.seen({
    root: '/p/pantry/pantry-workspace',
    repo: 'pantry-workspace',
    folder: 'pantry',
    cards: CARDS,
    board: true,
  })
  assert.deepEqual([p.project(CARDS), p.value.by], ['pantry', 'folder'])
  p.seen({
    root: '/p/acme/acme-workspace/site-backend',
    repo: 'site-backend',
    folder: 'acme',
    cards: CARDS,
    board: true,
  })
  assert.deepEqual([p.project(CARDS), p.value.by], ['web', 'repo'])
  p.seen({
    root: '/p/site/site-workspace',
    repo: 'site-workspace',
    folder: 'site',
    cards: CARDS,
    board: true,
  })
  assert.deepEqual([p.project(CARDS), p.value.by], ['web', 'family'])
  p.seen({ root: '/p', repo: 'projects', folder: null, cards: CARDS, board: true })
  assert.deepEqual([p.project(CARDS), p.value.by, p.waiting(CARDS, true)], ['', null, true])
})

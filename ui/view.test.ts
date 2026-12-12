// The markup both surfaces draw, read as strings.
import { assert, test } from 'orca/testing'
import type { Card, Status } from './model'
import { phaseSteps } from './model'
import {
  cardHtml,
  columnHtml,
  detailHtml,
  esc,
  footFocus,
  footHtml,
  groupHtml,
  noBoardHtml,
  noFollowHtml,
  phaseBarHtml,
  phaseStepsHtml,
  phasesHtml,
  projectMenuGroups,
  rowHtml,
  summaryHtml,
  tabsHtml,
  titleHtml,
  type DetailState,
} from './view'
import { menuListHtml } from './menu'
import { markdownCache } from './markdown'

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
const detail: DetailState = {
  busy: false,
  pending: null,
  closing: false,
  noteDraft: '',
  verdictDraft: '',
  mod: 'Ctrl',
  surface: 'sidebar',
  statuses: ['pending', 'progress', 'review', 'blocked', 'done', 'archived'],
  canSend: true,
  sending: null,
  sent: null,
}

test('the title stays plain text; the check and notes render as Markdown, escaped first', () => {
  const c = card('web-1', 'review', {
    title: '**bold** <img src=x onerror=alert(1)>',
    check: '**bold** <b>x</b>',
    notes: [{ at: '2026-12-10 09:30', text: 'line one\n<script>no</script> *em*' }],
  })
  const html = detailHtml([c], c, detail)
  assert.equal(html.includes('<img'), false)
  assert.equal(html.includes('<script>'), false)
  assert.equal(html.includes('<b>'), false)
  assert.ok(html.includes('<h1 class="d-title">**bold** &lt;img src=x onerror=alert(1)&gt;</h1>'))
  assert.ok(
    html.includes(
      '<div class="d-check md"><p><strong>bold</strong> &lt;b&gt;x&lt;/b&gt;</p></div>',
    ),
  )
  assert.ok(
    html.includes(
      '<div class="note-text md"><p>line one<br>&lt;script&gt;no&lt;/script&gt; <em>em</em></p></div>',
    ),
  )
  assert.equal(esc(`"'&`), '&quot;&#39;&amp;')
})

test('each note and the check are cached under board, card and index: a redraw renders nothing again', () => {
  const c = card('web-1', 'pending', {
    check: 'all *green*',
    notes: [
      { at: '2026-12-01 10:00', text: 'one' },
      { at: '2026-12-02 10:00', text: '`two`' },
    ],
  })
  const before = markdownCache.size
  const a = detailHtml([c], c, { ...detail, board: '/a.json' })
  assert.equal(markdownCache.size, before + 3)
  assert.equal(detailHtml([c], c, { ...detail, board: '/a.json' }), a)
  assert.equal(markdownCache.size, before + 3)
  detailHtml([c], c, { ...detail, board: '/b.json' })
  assert.equal(markdownCache.size, before + 6)
  assert.ok(a.indexOf('<code>two</code>') < a.indexOf('<p>one</p>'))
})

test('notes run newest first', () => {
  const c = card('web-1', 'pending', {
    notes: [
      { at: '2026-12-01 10:00', text: 'first' },
      { at: '2026-12-02 10:00', text: 'second' },
    ],
  })
  const html = detailHtml([c], c, detail)
  assert.ok(html.indexOf('second') < html.indexOf('first'))
})

test('a row is one button that opens its card, with a red deps chip while a dep is open', () => {
  const all = [
    card('web-1', 'done'),
    card('web-2', 'pending'),
    card('web-3', 'progress', {
      deps: ['web-1', 'web-2'],
      model: 'you',
      ref: 'ACME-1',
      repo: 'site-backend',
    }),
  ]
  const html = rowHtml(all, all[2])
  assert.ok(html.startsWith('<button class="row" type="button" data-open="web-3"'))
  assert.ok(html.includes('deps 1/2'))
  assert.ok(html.includes('class="m-you"'))
  assert.ok(html.includes('ACME-1') && html.includes('site-backend'))
  const met = [card('web-1', 'done'), card('web-4', 'pending', { deps: ['web-1'] })]
  assert.equal(rowHtml(met, met[1]).includes('deps'), false)
  assert.equal(rowHtml(met, met[1], { project: false }).includes('m-project'), false)
})

test('done groups and columns show the newest 20 and offer the rest', () => {
  const list = Array.from({ length: 22 }, (_, i) =>
    card(`web-${i}`, 'done', {
      notes: [{ at: `2026-12-${String(i + 1).padStart(2, '0')} 10:00`, text: 'x' }],
    }),
  )
  const group = groupHtml(list, 'done', list, { showAll: false, project: true })
  assert.equal(group.split('<button class="row').length - 1, 20)
  assert.ok(group.includes('Show all 22'))
  const column = columnHtml(list, 'done', list, { showAll: true, project: true, openId: 'web-3' })
  assert.equal(column.split('data-open=').length - 1, 22)
  assert.ok(column.includes('Show newest 20'))
  assert.ok(column.includes('class="card is-done is-open"'))
})

test('the summary counts done of the non-archived cards', () => {
  const html = summaryHtml([
    card('a', 'done'),
    card('b', 'pending'),
    card('c', 'archived'),
    card('d', 'progress'),
  ])
  assert.ok(html.includes('1 of 3 done'))
  assert.ok(html.includes('33%'))
  assert.equal(html.includes('data-status="archived"'), false)
})

test('tabs carry their counts and the selected one', () => {
  const html = tabsHtml('next', { active: 3, next: 14, done: 82, all: 103 })
  assert.ok(html.includes('data-tab="next" aria-selected="true">Next<span class="n">14</span>'))
})

test('the detail offers every status as the move, deps that open their card, and the verdict when done', () => {
  const all = [
    card('web-1', 'done'),
    card('web-2', 'done', { deps: ['web-1'], verdict: 'held', parent: 'web-1' }),
  ]
  const html = detailHtml(all, all[1], detail)
  for (const s of ['pending', 'progress', 'review', 'blocked', 'done', 'archived'])
    assert.ok(html.includes(`data-move="${s}"`), s)
  assert.ok(html.includes('data-move="done" data-status="done" aria-checked="true"'))
  assert.ok(html.includes('<button class="dep" type="button" data-open="web-1"'))
  assert.ok(html.includes('class="verdict"') && html.includes('held'))
  assert.ok(
    html.includes('<div class="verdict-label">Completed</div><p class="verdict-text">held</p>'),
  )
  // A done card has nothing left to close.
  assert.equal(html.includes('data-action="start-close"'), false)
})

test('a done card shows Completed with no verdict text when it has none; the verdict is escaped', () => {
  const bare = card('web-1', 'done')
  const html = detailHtml([bare], bare, detail)
  assert.ok(html.includes('<div class="verdict-label">Completed</div>'))
  assert.equal(html.includes('verdict-text'), false)
  const evil = card('web-2', 'done', { verdict: '<b>x</b>' })
  const shown = detailHtml([evil], evil, detail)
  assert.ok(shown.includes('<p class="verdict-text">&lt;b&gt;x&lt;/b&gt;</p>'))
  assert.equal(shown.includes('<b>x</b>'), false)
  const open = card('web-3', 'review')
  assert.equal(detailHtml([open], open, detail).includes('class="verdict"'), false)
})

test('while a write runs every write control is disabled', () => {
  const c = card('web-1', 'pending')
  const html = detailHtml([c], c, { ...detail, busy: true, pending: 'note', noteDraft: 'x' })
  assert.ok(/data-action="note" disabled/.test(html))
  assert.ok(/data-move="review"[^>]* disabled/.test(html))
  assert.ok(/data-draft="note"[^>]* disabled/.test(html))
  assert.ok(/data-action="start-close" disabled/.test(html))
})

test('closing opens an optional verdict field; an empty verdict can be sent, a note cannot', () => {
  const c = card('web-1', 'review')
  const open = detailHtml([c], c, { ...detail, closing: true })
  assert.ok(open.includes('data-draft="verdict"'))
  assert.ok(open.includes('Verdict <span class="n">optional</span></label>'))
  assert.equal(/data-action="close" disabled/.test(open), false)
  const busy = detailHtml([c], c, { ...detail, closing: true, busy: true })
  assert.ok(/data-action="close" disabled/.test(busy))
  assert.ok(/data-action="note" disabled/.test(open))
  const ready = detailHtml([c], c, { ...detail, closing: true, verdictDraft: 'ok', noteDraft: 'n' })
  assert.equal(/data-action="close" disabled/.test(ready), false)
  assert.equal(/data-action="note" disabled/.test(ready), false)
})

test('the tab detail closes with a button, the sidebar one goes back', () => {
  const c = card('web-1', 'pending')
  assert.ok(detailHtml([c], c, detail).includes('class="back"'))
  assert.ok(detailHtml([c], c, { ...detail, surface: 'tab' }).includes('aria-label="Close detail"'))
  assert.ok(cardHtml([c], c).includes('data-open="web-1"'))
})

test('the header names the board; a workspace without one offers to create it', () => {
  const title = titleHtml(
    { name: 'arcade', file: '/p/arcade/.docket.json' },
    ['arcade', 'orca'],
    '',
  )
  assert.ok(title.includes('arcade') && title.includes('id="project"'))
  assert.equal(
    titleHtml({ name: 'x', file: '/x/.docket.json' }, [], '').includes('id="project"'),
    false,
  )
  const empty = noBoardHtml({ name: 'bare', root: '/home/someone/bare', local: true })
  assert.ok(empty.includes('data-action="init"') && empty.includes('~/bare'))
  assert.equal(noBoardHtml(null).includes('data-action="init"'), false)
})

test('a workspace on another host says boards are local only and offers no init', () => {
  const remote = noBoardHtml({ name: 'gpu-box', root: '/srv/app', local: false })
  assert.ok(
    remote.includes('gpu-box is on another host') && remote.includes('Boards are local only'),
  )
  assert.equal(remote.includes('data-action="init"'), false)
})

test('every card field reaches the page escaped, the status included', () => {
  const evil = '"><img src=x onerror=alert(1)>'
  const c = {
    id: 'web-1',
    project: evil,
    title: evil,
    status: evil as any,
    model: evil,
    ref: evil,
    repo: evil,
    deps: [evil],
    check: evil,
    parent: evil,
    notes: [{ at: evil, text: evil }],
    verdict: evil,
  }
  const state: DetailState = {
    busy: false,
    pending: null,
    closing: false,
    noteDraft: evil,
    verdictDraft: evil,
    mod: 'Ctrl',
    surface: 'tab',
    statuses: ['pending', 'done'],
    canSend: true,
    sending: null,
    sent: null,
  }
  for (const html of [rowHtml([c], c), cardHtml([c], c), detailHtml([c], c, state)])
    assert.equal(html.includes('<img'), false)
})

test('a group header folds its group: collapsed, only the header with its dot and count shows', () => {
  const list = [card('web-1', 'review'), card('web-2', 'review')]
  const open = groupHtml(list, 'review', list, { showAll: false, project: true })
  assert.ok(
    open.includes('data-group="review" aria-expanded="true"') && open.includes('class="row'),
  )
  const shut = groupHtml(list, 'review', list, { showAll: false, project: true, collapsed: true })
  assert.ok(
    shut.includes('aria-expanded="false"') &&
      shut.includes('<span class="n">2</span>') &&
      shut.includes('class="dot"'),
  )
  assert.equal(shut.includes('class="row'), false)
})

test('the column header folds it; folded, it keeps its header, hides its cards behind one box, and still takes drops', () => {
  const one = [card('web-1', 'done')]
  const three = [card('web-1', 'done'), card('web-2', 'done'), card('web-3', 'done')]
  const open = columnHtml(three, 'done', three, { showAll: false, project: true, openId: null })
  assert.ok(
    open.includes('class="column-head" type="button" data-fold="done" aria-expanded="true"') &&
      open.includes('class="chev"'),
  )
  const shut = columnHtml(three, 'done', three, {
    showAll: false,
    project: true,
    openId: null,
    collapsed: true,
  })
  // The drop code finds targets by `.column[data-status]`.
  assert.ok(shut.includes('class="column is-collapsed" data-status="done"'))
  assert.ok(
    shut.includes('data-fold="done" aria-expanded="false"') &&
      shut.includes('<span class="n">3</span>'),
  )
  assert.ok(
    shut.includes('class="column-empty column-folded" type="button" data-fold="done"') &&
      shut.includes('3 cards hidden'),
  )
  assert.equal(shut.includes('data-open'), false)
  assert.ok(
    columnHtml(one, 'done', one, {
      showAll: false,
      project: true,
      openId: null,
      collapsed: true,
    }).includes('>1 card hidden<'),
  )
})

test('a dropped card leads its new column: pending while it writes, or asking for the verdict on Done', () => {
  const cards = Array.from({ length: 25 }, (_, i) => card(`web-${i}`, 'done'))
  const pending = columnHtml(cards, 'done', cards, {
    showAll: false,
    project: true,
    openId: null,
    pendingId: 'web-24',
  })
  // First, even past the newest-20 cap of Done.
  assert.equal(pending.match(/data-open="([^"]+)"/)?.[1], 'web-24')
  assert.ok(pending.includes('is-pending') && pending.includes('aria-busy="true"'))
  const evil = { ...card('web-9', 'review'), title: '<img src=x onerror=alert(1)>' }
  const asking = columnHtml([evil], 'done', [evil], {
    showAll: false,
    project: true,
    openId: null,
    askingId: 'web-9',
  })
  assert.ok(
    asking.includes('data-asking="web-9"') &&
      asking.includes('id="drop-verdict"') &&
      asking.includes('data-action="drop-confirm"') &&
      asking.includes('Verdict to close the card <span class="n">optional</span>'),
  )
  assert.equal(asking.includes('<img'), false)
})

test("the status control offers only the board's own statuses: a roadmap shows no Blocked", () => {
  const c = card('x-1', 'review')
  const studio = detailHtml([c], c, detail)
  assert.ok(studio.includes('data-move="blocked"'))
  const roadmap = detailHtml([c], c, {
    ...detail,
    statuses: ['pending', 'progress', 'review', 'done', 'archived'],
  })
  assert.equal(roadmap.includes('data-move="blocked"'), false)
  assert.equal((roadmap.match(/data-move=/g) ?? []).length, 5)
})

const phases = [
  { n: 1, name: 'First' },
  { n: 2, name: 'Second' },
  { n: 3, name: 'Third' },
]
const phased = [
  card('a', 'done', { phase: 1 }),
  card('b', 'archived', { phase: 1 }),
  card('c', 'progress', { phase: 2 }),
  card('d', 'done', { phase: 2 }),
  card('e', 'pending', { phase: 3 }),
]

test('each phase step shows its state by icon and label, not by colour', () => {
  const steps = phaseSteps(phases, 2, phased)
  const html = phaseStepsHtml(steps, 2, false)
  const step = (n: number) => html.slice(html.indexOf(`data-phase="${n}"`)).split('</button>')[0]
  assert.ok(
    step(1).includes('data-state="done"') &&
      step(1).includes('data-status="done"') &&
      step(1).includes('Phase 1, First, done, 1 of 1 done'),
  )
  assert.ok(
    step(2).includes('data-state="current"') &&
      step(2).includes('data-status="progress"') &&
      step(2).includes('aria-selected="true"'),
  )
  assert.ok(
    step(3).includes('data-state="todo"') &&
      step(3).includes('data-status="pending"') &&
      step(3).includes('aria-selected="false"'),
  )
  assert.equal((html.match(/aria-selected="true"/g) ?? []).length, 1)
  assert.equal(html.includes('ph-name'), false)
  assert.ok(phaseStepsHtml(steps, 2, true).includes('<span class="ph-name">Second</span>'))
  assert.equal(html.includes('class="bar'), false)
})

test('the steps form a tablist with one tab stop: the selected step, or the current one in the all view', () => {
  const steps = phaseSteps(phases, 2, phased)
  const tabStops = (html: string) =>
    [...html.matchAll(/data-phase="(\d)"[^>]*tabindex="0"/g)].map((m) => m[1])
  const picked = phaseStepsHtml(steps, 3, false)
  assert.ok(picked.includes('role="tablist"') && picked.includes('role="tab"'))
  assert.deepEqual(tabStops(picked), ['3'])
  const all = phaseStepsHtml(steps, 'all', false)
  assert.deepEqual(tabStops(all), ['2'])
  assert.equal(all.includes('aria-selected="true"'), false)
})

test('the picked phase has a full-width bar with its name, a Current tag, the done count and the counts', () => {
  const steps = phaseSteps(phases, 2, phased)
  const bar = phaseBarHtml(
    phased.filter((c) => c.phase === 2),
    2,
    steps,
    false,
  )
  assert.ok(bar.includes('2 <span class="sep">·</span> Second') && bar.includes('ph-tag">Current'))
  assert.ok(bar.includes('1 of 2 done <span class="sep">·</span> 50%'))
  assert.ok(bar.includes('aria-label="Phase 2 Second, 1 of 2 done, 50%"'))
  assert.equal(
    phaseBarHtml(
      phased.filter((c) => c.phase === 3),
      3,
      steps,
      false,
    ).includes('ph-tag'),
    false,
  )
  assert.ok(
    phaseBarHtml(
      phased.filter((c) => c.phase === 2),
      2,
      steps,
      true,
    ).includes('ph-sel is-wide'),
  )
})

test('the all-phases view: the board name is pressed, no step is selected, the bar reads All phases, cards carry a phase tag', () => {
  const steps = phaseSteps(phases, 2, phased)
  const html = phasesHtml(phased, steps, 'all', false)
  assert.equal(html.includes('aria-selected="true"'), false)
  assert.ok(html.includes('aria-label="All phases, 2 of 4 done, 50%"'))
  const board = { name: 'arcade', file: '/p/.docket.json' }
  assert.ok(
    titleHtml(board, ['arcade'], '', { all: true }).includes(
      'data-action="all-phases" aria-pressed="true"',
    ),
  )
  assert.ok(titleHtml(board, ['arcade'], '', { all: false }).includes('aria-pressed="false"'))
  assert.ok(rowHtml(phased, phased[2], { project: false, phases }).includes('Phase 2'))
  assert.equal(rowHtml(phased, phased[2], { project: false }).includes('m-phase'), false)
  assert.ok(
    cardHtml(phased, phased[4], { project: false, phases }).includes('title="Phase 3, Third"'),
  )
})

test('the project picker hides on a one-project board and stays on the personal board; only phases bring a step row', () => {
  const board = { name: 'b', file: '/p/.docket.json' }
  const one = titleHtml(board, ['arcade'], '', { all: false })
  assert.equal(one.includes('id="project"'), false)
  assert.equal(one.includes('crumb-sep'), false)
  const personal = titleHtml(board, ['orca', 'web', 'studio'], '')
  assert.ok(personal.includes('id="project"') && personal.includes('crumb-sep'))
  assert.equal(personal.includes('data-action="all-phases"'), false)
  assert.equal(personal.includes('<button class="board-name'), false)
  // No phases: the summary draws, as before, with no step row.
  const cards = [card('x', 'done'), card('y', 'pending')]
  assert.equal(summaryHtml(cards).includes('data-phase'), false)
  assert.deepEqual(phaseSteps([], null, cards), [])
})

test("the detail names the card's phase by number and name, or the number alone when the board has no such phase", () => {
  const c = card('web-1', 'pending', { phase: 2 })
  const phases = [
    { n: 1, name: 'Rebuild' },
    { n: 2, name: 'Switch Over & Retire' },
  ]
  for (const surface of ['sidebar', 'tab'] as const) {
    assert.match(
      detailHtml([c], c, { ...detail, surface, phases }),
      /<dt>Phase<\/dt><dd><span class="m-text">2 · Switch Over &amp; Retire<\/span><\/dd>/,
    )
  }
  assert.match(
    detailHtml([c], c, detail),
    /<dt>Phase<\/dt><dd><span class="m-text">2<\/span><\/dd>/,
  )
})

test('the panel with no project for its workspace says why and points at the picker, which asks for a pick', () => {
  const none = noFollowHtml('projects', [])
  assert.match(
    none,
    /<p class="empty-title">No project matches this workspace<\/p><p class="empty-sub">Pick one from the menu above\.<\/p>/,
  )
  assert.ok(!none.includes('projects'))
  assert.ok(!none.includes('<button'))
  const tie = noFollowHtml('shared<x>', ['orca', 'pantry', 'web'])
  assert.match(
    tie,
    /<code>shared&lt;x&gt;<\/code> is named as often by orca, pantry and web\. Pick one from the menu above\./,
  )
  // Waiting for a pick, the picker shows even with one project, since the message points at it.
  assert.match(
    titleHtml({ name: 'b', file: '/b' }, ['solo'], '', undefined, true),
    /data-menu="project"/,
  )
  const picker = titleHtml(
    { name: 'projects', file: '/s/projects.json' },
    ['orca', 'web'],
    '',
    undefined,
    true,
  )
  assert.match(
    picker,
    /<button class="picker is-unpicked" type="button" id="project" data-menu="project" aria-haspopup="listbox" aria-expanded="false" aria-label="Project: Pick a project"/,
  )
  assert.match(picker, /<span class="picker-label">Pick a project<\/span>/)
  assert.ok(!picker.includes('class="sq"'))
  // A picked board reads as before: All projects, or the project with its mark.
  assert.match(
    titleHtml({ name: 'projects', file: '/s/projects.json' }, ['orca', 'web'], '', undefined),
    /<span class="picker-label">All projects<\/span>/,
  )
  assert.match(
    titleHtml({ name: 'projects', file: '/s/projects.json' }, ['orca', 'web'], 'web', undefined),
    /class="sq"[^>]*><\/i><span class="picker-label">web<\/span>/,
  )
  // Its menu: All projects, then each project with its mark; nothing is current while unpicked.
  const groups = projectMenuGroups(['orca', 'web'])
  assert.deepEqual(
    groups[0].items.map((i) => i.value),
    ['*', 'orca', 'web'],
  )
  assert.equal(groups[0].label, undefined)
  const list = menuListHtml('project', { label: 'Project', groups, current: null }, 0)
  assert.equal((list.match(/aria-selected="true"/g) ?? []).length, 0)
  assert.ok(!list.includes('menu-head'))
})

test('the panel footer says whether agents know about the boards, with Remove or Add, and nothing to press when something else is there', () => {
  const on = footHtml('Board updated today 14:02', true, { on: true, problem: null }, false, '')
  assert.match(on, /^<div class="foot-line">Board updated today 14:02<\/div>/)
  assert.match(
    on,
    />Agents know about your boards<\/span><button [^>]*data-action="agents-off"[^>]*>Remove<\/button>/,
  )
  const off = footHtml('', true, { on: false, problem: null }, true, 'EACCES: permission denied')
  assert.ok(!/Board updated/.test(off))
  assert.match(
    off,
    /Agents don't know about your boards<\/span><button [^>]*data-action="agents-on"[^>]*disabled>Add<\/button>/,
  )
  assert.match(off, /<p class="foot-error" role="alert">EACCES: permission denied<\/p>$/)
  const other = footHtml(
    '',
    true,
    { on: false, problem: 'something else is at ~/.claude/skills/orca-docket' },
    false,
    '',
  )
  assert.match(
    other,
    /Agents don't know about your boards: something else is at ~\/\.claude\/skills\/orca-docket<\/span>/,
  )
  assert.ok(!/<button/.test(other))
  // Until the worker answers there is no agents line.
  assert.equal(footHtml('', true, null, false, ''), '')
})

test('the panel footer says when the board was updated only while cards are listed, and keeps the agents line in every state', () => {
  for (const agents of [
    { on: true, problem: null },
    { on: false, problem: null },
  ]) {
    const empty = footHtml('Board updated today 14:02', false, agents, false, '')
    assert.ok(!/Board updated/.test(empty))
    assert.match(empty, /^<div class="foot-line foot-agents[^"]*">/)
    assert.match(
      empty,
      agents.on
        ? /data-action="agents-off"[^>]*>Remove<\/button>/
        : /data-action="agents-on"[^>]*>Add<\/button>/,
    )
    const listed = footHtml('Board updated today 14:02', true, agents, false, '')
    assert.match(
      listed,
      /^<div class="foot-line">Board updated today 14:02<\/div><div class="foot-line foot-agents/,
    )
  }
})

test('the footer button takes focus back after a press repaints it, until focus goes elsewhere', () => {
  // Pressed: the old button had focus, the new one is disabled while the write runs.
  assert.deepEqual(footFocus('button', false, false), { focus: false, pending: true })
  assert.deepEqual(footFocus('body', true, false), { focus: false, pending: true })
  assert.deepEqual(footFocus('body', true, true), { focus: true, pending: false })
  assert.deepEqual(footFocus('button', false, true), { focus: true, pending: false })
  // Focus moved to another control, or never was on the button: left alone.
  assert.deepEqual(footFocus('other', true, true), { focus: false, pending: false })
  assert.deepEqual(footFocus('body', false, true), { focus: false, pending: false })
})

test('the find bar is in the detail only while open, labelled, with its query escaped', () => {
  const c = card('web-1', 'pending')
  assert.ok(!detailHtml([c], c, detail).includes('find-input'))
  const h = detailHtml([c], c, { ...detail, find: { query: '"<b>' } })
  assert.ok(h.includes('value="&quot;&lt;b&gt;"'))
  assert.ok(h.includes('aria-label="Find in card"'))
  assert.ok(h.includes('id="find-count" class="find-count" aria-live="polite"'))
  assert.ok(h.includes('aria-label="Previous match"') && h.includes('(Shift+Enter)'))
  assert.ok(h.includes('aria-label="Next match"') && h.includes('title="Next match (Enter)"'))
  assert.ok(h.includes('aria-label="Close find"'))
})

test('the description is a section between the props and the check, rendered as Markdown', () => {
  const c = card('web-1', 'pending', {
    description: 'Why *it* matters.\n\n- `a`\n- b',
    check: 'Holds',
  })
  const html = detailHtml([c], c, detail)
  const at = html.indexOf('<h3 class="d-label">Description</h3>')
  assert.ok(at > html.indexOf('</dl>'))
  assert.ok(at < html.indexOf('<h3 class="d-label">Check</h3>'))
  assert.ok(
    html.includes('<div class="d-desc-body md" id="desc-body"><p>Why <em>it</em> matters.</p>'),
  )
  assert.ok(html.includes('<li><code>a</code></li>'))
  assert.equal(html.includes('desc-toggle'), false)
  assert.equal(html.includes('is-folded'), false)
})

test('a card without a description has no section and no heading', () => {
  for (const description of [undefined, null, '', '  \n']) {
    const c = card('web-1', 'pending', { description })
    const html = detailHtml([c], c, detail)
    assert.equal(html.includes('Description'), false)
    assert.equal(html.includes('d-desc'), false)
  }
})

test('a long description is folded with a Show more button, and Show less once open', () => {
  const c = card('web-1', 'pending', { description: 'Long text' })
  const folded = detailHtml([c], c, { ...detail, descLong: true })
  assert.ok(folded.includes('class="d-desc-body md is-folded" id="desc-body"'))
  assert.ok(
    folded.includes(
      '<button class="link-btn" type="button" data-action="desc-toggle" aria-expanded="false" aria-controls="desc-body">Show more</button>',
    ),
  )
  const open = detailHtml([c], c, { ...detail, descLong: true, descOpen: true })
  assert.equal(open.includes('is-folded'), false)
  assert.ok(open.includes('aria-expanded="true" aria-controls="desc-body">Show less</button>'))
})

// Every piece of markup both surfaces draw, as HTML strings: status icons, rows, cards, groups,
// columns, the progress summary, tabs and the card detail. Pure functions of the data, so the
// tests read them in Node; ui/app.ts puts them on the page. Card text always goes through `esc`,
// except the open card's check and notes: ui/markdown.ts renders those, escaping them first.
import {
  BAR_ORDER,
  byId,
  capped,
  DONE_LIMIT,
  friendlyDate,
  progress,
  PHASE_STATE_LABEL,
  progress as progressOf,
  projectHue,
  STATUS_LABEL,
  STATUS_SHORT,
  TABS,
  unmetDeps,
  type Card,
  type Phase,
  type PhaseChoice,
  type PhaseStep,
  type Status,
  type Tab,
} from './model'
import { markdownCache } from './markdown'
import type { Sending, Sent } from './store'
import type { MenuGroup, MenuItem } from './menu'
import type { AgentsState, SendTarget, Surface } from '../src/protocol'
import type { MenuFooter } from './menu'

const ESC: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
}
export const esc = (text: unknown): string =>
  String(text ?? '').replace(/[&<>"']/g, (ch) => ESC[ch])

const svg = (body: string, size = 16) =>
  `<svg class="i" viewBox="0 0 ${size} ${size}" aria-hidden="true">${body}</svg>`

/** Line icons, 16px grid, drawn with the current text colour. */
export const ICON = {
  back: svg('<path d="M10 3.5 5.5 8l4.5 4.5"/>'),
  chevron: svg('<path d="m4.5 6.25 3.5 3.5 3.5-3.5"/>'),
  chevronUp: svg('<path d="m4.5 9.75 3.5-3.5 3.5 3.5"/>'),
  chevronLeft: svg('<path d="M9.75 4.5 6.25 8l3.5 3.5"/>'),
  chevronRight: svg('<path d="m6.25 4.5 3.5 3.5-3.5 3.5"/>'),
  search: svg('<circle cx="7" cy="7" r="4.25"/><path d="m10.25 10.25 3.25 3.25"/>'),
  refresh: svg('<path d="M13 8a5 5 0 1 1-1.47-3.54"/><path d="M13 2.75v3h-3"/>'),
  openTab: svg('<rect x="2.5" y="3" width="11" height="10" rx="1.75"/><path d="M2.5 6h11M6 3v3"/>'),
  close: svg('<path d="m4.25 4.25 7.5 7.5m0-7.5-7.5 7.5"/>'),
  ticket: svg(
    '<path d="M2.5 5.25V4.5a1 1 0 0 1 1-1h9a1 1 0 0 1 1 1v.75a1.75 1.75 0 0 0 0 3.5v2.75a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1V8.75a1.75 1.75 0 0 0 0-3.5Z"/><path d="M9.5 3.5v9" stroke-dasharray="1.25 1.25"/>',
  ),
  file: svg('<path d="M4 2.5h5l3 3v8H4z"/><path d="M9 2.5v3h3"/>'),
  repo: svg(
    '<circle cx="4.5" cy="4" r="1.5"/><circle cx="4.5" cy="12" r="1.5"/><circle cx="11.5" cy="6" r="1.5"/><path d="M4.5 5.5v5M11.5 7.5c0 2-2 2.5-5.5 3.25"/>',
  ),
  you: svg(
    '<circle cx="8" cy="5.5" r="2.5"/><path d="M3.25 13.25c.6-2.4 2.5-3.75 4.75-3.75s4.15 1.35 4.75 3.75"/>',
  ),
  chat: svg(
    '<path d="M3 4.75A1.75 1.75 0 0 1 4.75 3h6.5A1.75 1.75 0 0 1 13 4.75v4.5A1.75 1.75 0 0 1 11.25 11H7.5L4.5 13.25V11h.25A1.75 1.75 0 0 1 3 9.25z"/>',
  ),
  agent: svg(
    '<rect x="3" y="5" width="10" height="7.5" rx="2"/><path d="M8 5V2.75M6 8.5v.5M10 8.5v.5"/>',
  ),
  link: svg(
    '<path d="M7 9a2.5 2.5 0 0 0 3.54 0l2-2a2.5 2.5 0 0 0-3.54-3.54l-.5.5"/><path d="M9 7a2.5 2.5 0 0 0-3.54 0l-2 2a2.5 2.5 0 0 0 3.54 3.54l.5-.5"/>',
  ),
  parent: svg('<path d="M4 2.75v5.5a2 2 0 0 0 2 2h6.5"/><path d="m10 7.75 2.5 2.5-2.5 2.5"/>'),
  check: svg('<path d="m3.5 8.25 3 3 6-6.5"/>'),
  send: svg('<path d="M13.25 2.75 2.75 7l4.5 1.75L9 13.25z"/><path d="m7.25 8.75 6-6"/>'),
  plus: svg('<path d="M8 3.5v9M3.5 8h9"/>'),
  checkCircle: svg('<circle cx="8" cy="8" r="5.75"/><path d="m5.6 8.1 1.7 1.7 3.2-3.5"/>'),
  inbox: svg(
    '<path d="M2.5 9.5 4.25 3.5h7.5l1.75 6v3h-11z"/><path d="M2.5 9.5h3.25l.75 1.5h3l.75-1.5h3.25"/>',
  ),
  terminal: svg(
    '<rect x="2.5" y="3.5" width="11" height="9" rx="2"/><path d="m5.5 7 1.75 1.5L5.5 10M8.75 10.25H10.5"/>',
  ),
  warn: svg('<path d="M8 2.75 14 13H2z"/><path d="M8 6.75v2.75M8 11.25v.25"/>'),
  board: svg(
    '<rect x="2.5" y="3" width="11" height="10" rx="1.75"/><path d="M6.25 3v10M10 3v6.5"/>',
  ),
}

/** One drawing per status: a dashed ring (pending), a half-filled ring (in progress), a ring with
 * a dot (in review), a ring with a bar (blocked), a filled disc with a tick (done, archived). */
const STATUS_SVG: Record<Status, string> = {
  pending:
    '<circle class="ring" cx="7" cy="7" r="5.75" pathLength="24" stroke-dasharray="1.7 1.3"/>',
  progress:
    '<circle class="ring" cx="7" cy="7" r="5.75"/><path class="fill" d="M7 3.5a3.5 3.5 0 0 1 0 7z"/>',
  review:
    '<circle class="ring" cx="7" cy="7" r="5.75"/><circle class="fill" cx="7" cy="7" r="2.6"/>',
  blocked: '<circle class="ring" cx="7" cy="7" r="5.75"/><path class="bar" d="M4.4 7h5.2"/>',
  done: '<circle class="fill" cx="7" cy="7" r="6.5"/><path class="tick" d="m4.5 7.2 1.75 1.7 3.3-3.6"/>',
  archived: '<circle class="fill" cx="7" cy="7" r="6.5"/><path class="tick" d="M4.25 7h5.5"/>',
}

// A card's status comes from the board file; escaped like any other card field.
export const statusIcon = (status: Status): string =>
  `<span class="status-icon" data-status="${esc(status)}" title="${esc(STATUS_LABEL[status])}"><svg viewBox="0 0 14 14" aria-hidden="true">${STATUS_SVG[status] ?? ''}</svg></span>`

export const dot = (status: Status): string =>
  `<i class="dot" data-status="${esc(status)}" aria-hidden="true"></i>`

export const projectTag = (name: string): string =>
  `<span class="m-project"><i class="sq" data-hue="${projectHue(name)}" aria-hidden="true"></i><span class="m-text">${esc(name)}</span></span>`

/** The phase a card belongs to, shown in the all-phases view. */
export const phaseTag = (n: number, phases: readonly Phase[]): string => {
  const name = phases.find((p) => p.n === n)?.name
  return `<span class="m-item m-phase" title="${esc(name ? `Phase ${n}, ${name}` : `Phase ${n}`)}"><span class="m-text">Phase ${n}</span></span>`
}

/** A ref is a Jira key or a file name; each gets its own mark. */
const refIcon = (ref: string) => (/^[A-Z][A-Z0-9]+-\d+$/.test(ref) ? ICON.ticket : ICON.file)

export function modelTag(model: string | null): string {
  if (!model) return ''
  if (model === 'you') return `<span class="m-you" title="Your own task">${ICON.you}you</span>`
  return `<span class="m-model" title="Agent model">${esc(model)}</span>`
}

export function depsChip(all: readonly Card[], c: Card): string {
  const open = unmetDeps(all, c)
  if (!open.length) return ''
  const done = c.deps.length - open.length
  return `<span class="m-deps" title="Waiting on ${esc(open.join(', '))}">${ICON.link}deps ${done}/${c.deps.length}</span>`
}

/** The line under a title: project, ref, model, a red deps chip while a dependency is not done, and the repo. */
export function metaHtml(
  all: readonly Card[],
  c: Card,
  opts: { project?: boolean; phases?: readonly Phase[] } = {},
): string {
  // The repo goes last: it is the one item that gives way (ellipsis) when the line is full.
  const items = [
    opts.project !== false ? projectTag(c.project) : '',
    opts.phases && c.phase != null ? phaseTag(c.phase, opts.phases) : '',
    c.ref
      ? `<span class="m-item m-ref" title="Ref">${refIcon(c.ref)}<span class="m-text">${esc(c.ref)}</span></span>`
      : '',
    modelTag(c.model),
    depsChip(all, c),
    c.repo
      ? `<span class="m-item m-repo" title="Repo ${esc(c.repo)}">${ICON.repo}<span class="m-text">${esc(c.repo)}</span></span>`
      : '',
  ].filter(Boolean)
  return items.length ? `<span class="meta">${items.join('')}</span>` : ''
}

const finished = (s: Status) => s === 'done' || s === 'archived'

/** A sidebar row: the whole row opens the card. */
export function rowHtml(
  all: readonly Card[],
  c: Card,
  opts: { project?: boolean; phases?: readonly Phase[] } = {},
): string {
  return `<button class="row${finished(c.status) ? ' is-done' : ''}" type="button" data-open="${esc(c.id)}" title="${esc(c.title)}">${statusIcon(c.status)}<span class="row-main"><span class="row-top"><span class="row-title">${esc(c.title)}</span><span class="row-id">${esc(c.id)}</span></span>${metaHtml(all, c, opts)}</span></button>`
}

/** A board card: the whole card opens it. */
export function cardHtml(
  all: readonly Card[],
  c: Card,
  opts: { project?: boolean; phases?: readonly Phase[]; open?: boolean; pending?: boolean } = {},
): string {
  const cls = [
    'card',
    finished(c.status) ? 'is-done' : '',
    opts.open ? 'is-open' : '',
    opts.pending ? 'is-pending' : '',
  ]
    .filter(Boolean)
    .join(' ')
  return `<button class="${cls}" type="button" data-open="${esc(c.id)}" title="${esc(c.title)}"${opts.open ? ' aria-current="true"' : ''}${opts.pending ? ' aria-busy="true"' : ''}><span class="card-head">${statusIcon(c.status)}<span class="card-title">${esc(c.title)}</span><span class="card-id">${esc(c.id)}</span></span>${metaHtml(all, c, opts)}</button>`
}

export function moreButton(
  status: Status,
  hidden: number,
  total: number,
  showAll: boolean,
): string {
  if (!showAll && hidden <= 0) return ''
  if (showAll && total <= DONE_LIMIT) return ''
  return `<button class="more" type="button" data-more="${status}">${showAll ? `Show newest ${DONE_LIMIT}` : `Show all ${total}`}</button>`
}

/** A status group of the sidebar list: a header that folds the group (chevron, dot, label and
 * count), then its rows while open. */
export function groupHtml(
  all: readonly Card[],
  status: Status,
  list: readonly Card[],
  opts: { showAll: boolean; project: boolean; phases?: readonly Phase[]; collapsed?: boolean },
): string {
  const open = !opts.collapsed
  const head = `<h3 class="group-title"><button class="group-head" type="button" data-group="${status}" aria-expanded="${open}"><span class="chev">${ICON.chevron}</span>${dot(status)}<span>${STATUS_LABEL[status]}</span><span class="n">${list.length}</span></button></h3>`
  if (!open) return `<section class="group is-collapsed" data-status="${status}">${head}</section>`
  const { shown, hidden } = capped(status, list, opts.showAll)
  return `<section class="group" data-status="${status}">${head}<div class="group-items">${shown.map((c) => rowHtml(all, c, opts)).join('')}</div>${moreButton(status, hidden, list.length, opts.showAll)}</section>`
}

/** A card dropped on Done, asking for the verdict that closes it. The input's text lives in the
 * page, not in this markup, so a redraw while typing does not reset it. */
export function askHtml(c: Card): string {
  return `<div class="card is-asking" data-asking="${esc(c.id)}"><span class="card-head">${statusIcon('done')}<span class="card-title">${esc(c.title)}</span><span class="card-id">${esc(c.id)}</span></span><label class="ask-label" for="drop-verdict">Verdict to close the card <span class="n">optional</span></label><input class="input ask-input" id="drop-verdict" type="text" autocomplete="off" spellcheck="true" maxlength="4000" placeholder="What was checked, and how"><div class="ask-foot"><span class="hint"><kbd>Enter</kbd> close<span class="sep" aria-hidden="true">·</span><kbd>Esc</kbd> cancel</span><span class="ask-actions"><button class="btn ghost" type="button" data-action="drop-cancel">Cancel</button><button class="btn success" type="button" data-action="drop-confirm">Close card</button></span></div></div>`
}

export type ColumnOpts = {
  showAll: boolean
  project: boolean
  /** Set in the all-phases view: each card shows its phase. */
  phases?: readonly Phase[]
  openId: string | null
  /** A dropped card whose write is running, shown first. */
  pendingId?: string | null
  /** A card dropped on Done, waiting for its verdict, shown first. */
  askingId?: string | null
  collapsed?: boolean
}

/** A kanban column: a header that folds it (chevron, dot, name and count), then its cards. Folded,
 * it keeps its width and header, its cards give way to one box that unfolds it, and it still takes
 * drops. */
export function columnHtml(
  all: readonly Card[],
  status: Status,
  list: readonly Card[],
  opts: ColumnOpts,
): string {
  const label = STATUS_LABEL[status]
  const open = !opts.collapsed
  const head = `<h2 class="column-title"><button class="column-head" type="button" data-fold="${status}" aria-expanded="${open}" title="${open ? 'Fold' : 'Unfold'} ${label}"><span class="chev">${ICON.chevron}</span>${dot(status)}<span>${label}</span><span class="n">${list.length}</span></button></h2>`
  if (!open) {
    const n = list.length
    return `<section class="column is-collapsed" data-status="${status}" aria-label="${label}, folded">${head}<div class="column-items"><button class="column-empty column-folded" type="button" data-fold="${status}" aria-label="Unfold ${label}">${n} ${n === 1 ? 'card' : 'cards'} hidden</button></div></section>`
  }
  const lead = list.filter((c) => c.id === opts.pendingId || c.id === opts.askingId)
  const { shown, hidden } = capped(
    status,
    list.filter((c) => !lead.includes(c)),
    opts.showAll,
  )
  const items = [
    ...lead.map((c) =>
      c.id === opts.askingId
        ? askHtml(c)
        : cardHtml(all, c, {
            project: opts.project,
            phases: opts.phases,
            open: c.id === opts.openId,
            pending: true,
          }),
    ),
    ...shown.map((c) =>
      cardHtml(all, c, { project: opts.project, phases: opts.phases, open: c.id === opts.openId }),
    ),
  ]
  return `<section class="column" data-status="${status}" aria-label="${label}">${head}<div class="column-items">${items.length ? items.join('') : '<p class="column-empty">No cards</p>'}</div>${moreButton(status, hidden, list.length - lead.length, opts.showAll)}</section>`
}

/** The progress bar split by status, `N of M done · P%`, and a legend with counts. */
export function summaryHtml(cards: readonly Card[]): string {
  const p = progress(cards)
  const present = BAR_ORDER.filter((s) => p.counts[s] > 0)
  const segs = present
    .map(
      (s) =>
        `<span class="seg" data-status="${s}" data-n="${p.counts[s]}" title="${STATUS_LABEL[s]}: ${p.counts[s]}"></span>`,
    )
    .join('')
  const legend = present
    .map((s) => `<span class="lg" title="${STATUS_LABEL[s]}">${dot(s)}${p.counts[s]}</span>`)
    .join('')
  if (!p.total)
    return `<div class="summary"><div class="bar"></div><div class="summary-line"><span class="summary-text">No cards yet. Ask an agent to add some.</span></div></div>`
  const label = `${p.done} of ${p.total} done, ${p.percent}%`
  return `<div class="summary"><div class="bar" role="img" aria-label="${label}">${segs}</div><div class="summary-line"><span class="summary-text">${p.done} of ${p.total} done <span class="sep">·</span> ${p.percent}%</span><span class="legend">${legend}</span></div></div>`
}

export function tabsHtml(active: Tab, counts: Record<Tab, number>): string {
  return `<div class="tabs" role="tablist" aria-label="Show">${TABS.map((t) => `<button class="tab" type="button" role="tab" data-tab="${t.id}" aria-selected="${t.id === active}">${t.label}<span class="n">${counts[t.id]}</span></button>`).join('')}</div>`
}

/** The project picker: a menu button (ui/menu.ts) whose list app.ts builds from `projectMenuGroups`.
 * `unpicked`: no project is chosen yet (the panel on a workspace that follows none), so it asks for one
 * instead of reading "All projects". */
export function projectPickerHtml(current: string, unpicked: boolean = false): string {
  const mark =
    current && !unpicked
      ? `<i class="sq" data-hue="${projectHue(current)}" aria-hidden="true"></i>`
      : ''
  const label = unpicked ? 'Pick a project' : current || 'All projects'
  return `<button class="picker${unpicked ? ' is-unpicked' : ''}" type="button" id="project" data-menu="project" aria-haspopup="listbox" aria-expanded="false" aria-label="Project: ${esc(label)}" title="Project">${mark}<span class="picker-label">${esc(label)}</span>${ICON.chevron}</button>`
}

/** The value the project menu gives "All projects". */
export const ALL_PROJECTS = '*'

/** The project menu: All projects, then each project with its mark. */
export function projectMenuGroups(projects: readonly string[]): MenuGroup[] {
  return [
    {
      items: [
        { value: ALL_PROJECTS, label: 'All projects', icon: ICON.board },
        ...projects.map((p) => ({
          value: p,
          label: p,
          icon: `<i class="sq" data-hue="${projectHue(p)}"></i>`,
        })),
      ],
    },
  ]
}

/** The header's title: the board's name, then the project picker while the board has more than one
 * project. On a board with phases the name is a button that shows every phase at once, pressed
 * while it does. */
export function titleHtml(
  board: { name: string; file: string } | null,
  projects: readonly string[],
  current: string,
  phases?: { all: boolean },
  unpicked: boolean = false,
): string {
  if (!board) return `<span class="board-name is-none">No board</span>`
  const inner = `${ICON.board}<span class="board-name-text">${esc(board.name)}</span>`
  const name = phases
    ? `<button class="board-name is-toggle" type="button" data-action="all-phases" aria-pressed="${phases.all}" title="${esc(board.file)}: show all phases">${inner}</button>`
    : `<span class="board-name" title="${esc(board.file)}">${inner}</span>`
  // Waiting for a pick, the picker shows whatever the count: the message points at it.
  return projects.length > 1 || unpicked
    ? `${name}<span class="crumb-sep" aria-hidden="true">/</span>${projectPickerHtml(current, unpicked)}`
    : name
}

/** The phase row: one step per phase, a status icon and its number (the name too in the tab). The
 * step's shape and its label carry the state; the selected one is marked and `aria-selected`. */
export function phaseStepsHtml(
  steps: readonly PhaseStep[],
  choice: PhaseChoice,
  wide: boolean,
): string {
  const tabbable =
    choice === 'all' ? (steps.find((p) => p.state === 'current') ?? steps[0])?.n : choice
  const icon = { done: 'done', current: 'progress', todo: 'pending' } as const
  const label = (p: PhaseStep) =>
    `Phase ${p.n}, ${p.name}, ${PHASE_STATE_LABEL[p.state].toLowerCase()}, ${p.done} of ${p.total} done`
  const items = steps.map(
    (p) =>
      `<button class="ph" type="button" role="tab" data-phase="${p.n}" data-state="${p.state}" aria-selected="${p.n === choice}" tabindex="${p.n === tabbable ? 0 : -1}" aria-label="${esc(label(p))}" title="${esc(label(p))}"><span class="ph-head">${statusIcon(icon[p.state])}<span class="ph-n">${p.n}</span>${wide ? `<span class="ph-name">${esc(p.name)}</span>` : ''}</span></button>`,
  )
  return `<div class="ph-track${wide ? ' is-wide' : ''}" role="tablist" aria-label="Phase">${items.join('')}</div>`
}

/** The picked phase's progress, full width under the steps: `n · name`, a Current tag, the done
 * count and the status counts. `all` reads "All phases". */
export function phaseBarHtml(
  cards: readonly Card[],
  choice: PhaseChoice,
  steps: readonly PhaseStep[],
  wide: boolean,
): string {
  const p = progressOf(cards)
  const present = BAR_ORDER.filter((s) => p.counts[s] > 0)
  const segs = present
    .map(
      (s) =>
        `<span class="seg" data-status="${s}" data-n="${p.counts[s]}" title="${STATUS_LABEL[s]}: ${p.counts[s]}"></span>`,
    )
    .join('')
  const legend = present
    .map((s) => `<span class="lg" title="${STATUS_LABEL[s]}">${dot(s)}${p.counts[s]}</span>`)
    .join('')
  const step = choice === 'all' ? null : steps.find((s) => s.n === choice)
  const name = step ? `${step.n} <span class="sep">·</span> ${esc(step.name)}` : 'All phases'
  const tag = step?.state === 'current' ? '<span class="ph-tag">Current</span>' : ''
  const aria = `${step ? `Phase ${step.n} ${step.name}` : 'All phases'}, ${p.done} of ${p.total} done, ${p.percent}%`
  const count = `<span class="summary-text">${p.done} of ${p.total} done <span class="sep">·</span> ${p.percent}%</span>`
  const title = `<span class="ph-caption-name">${name}</span>${tag}`
  const bar = `<div class="bar" role="img" aria-label="${esc(aria)}">${segs}</div>`
  const legendHtml = `<span class="legend">${legend}</span>`
  return wide
    ? `<div class="ph-sel is-wide"><div class="ph-sel-line"><span class="ph-sel-title">${title}</span>${count}${legendHtml}</div>${bar}</div>`
    : `<div class="ph-sel"><div class="ph-caption">${title}</div>${bar}<div class="summary-line">${count}${legendHtml}</div></div>`
}

/** Both parts of a phase header: the step row and the picked phase's bar. */
export const phasesHtml = (
  cards: readonly Card[],
  steps: readonly PhaseStep[],
  choice: PhaseChoice,
  wide: boolean,
): string => phaseStepsHtml(steps, choice, wide) + phaseBarHtml(cards, choice, steps, wide)

/** A workspace with no board at or above it: say where one would go, and offer to create it. */
export function noBoardHtml(
  workspace: { name: string; root: string; local: boolean } | null,
): string {
  if (!workspace)
    return `<div class="empty">${ICON.board}<p class="empty-title">No workspace in focus</p><p class="empty-sub">Open a workspace to see its board.</p></div>`
  if (!workspace.local)
    return `<div class="empty">${ICON.board}<p class="empty-title">${esc(workspace.name)} is on another host</p><p class="empty-sub">Boards are local only: open a workspace on this machine to see its board.</p></div>`
  return `<div class="empty">${ICON.board}<p class="empty-title">${esc(workspace.name)} has no board yet</p><p class="empty-sub">Create one for <span class="path">${esc(workspace.root.replace(/^\/home\/[^/]+/, '~'))}</span>. Then ask an agent to fill it, for example:</p><p class="empty-ask">“Make cards from docs/plan.md”</p><p class="empty-ask">“Add a card for the login bug”</p><button class="btn primary" type="button" data-action="init">Create board here</button></div>`
}

/** The panel on a workspace whose repo picks no project of the board: no card names it (`tied`
 * empty), or several projects name it equally often. The list waits for a pick from the menu. */
export function noFollowHtml(repo: string | null, tied: readonly string[]): string {
  const why =
    tied.length > 1 && repo
      ? `<code>${esc(repo)}</code> is named as often by ${tied.slice(0, -1).map(esc).join(', ')} and ${esc(tied[tied.length - 1])}. `
      : ''
  return `<div class="empty is-follow">${ICON.repo}<p class="empty-title">No project matches this workspace</p><p class="empty-sub">${why}Pick one from the menu above.</p></div>`
}

/** A failed load offers a retry; a failed write keeps its draft, so its message is only dismissed. */
/** The skill's folder, as the person would look for it. */
const SKILL_PATH = '~/.claude/skills/orca-docket'

/** The panel's footer: when the board was updated, only while cards are listed (`listed`), then
 * whether agents know about the boards (Orca Docket's Claude skill), with Remove or Add, in every
 * state. Nothing for the agents line until the worker answers. */
export function footHtml(
  updated: string,
  listed: boolean,
  agents: AgentsState | null,
  busy: boolean,
  error: string,
): string {
  const parts = updated && listed ? [`<div class="foot-line">${esc(updated)}</div>`] : []
  const failed = error ? `<p class="foot-error" role="alert">${esc(error)}</p>` : ''
  if (agents?.problem) {
    parts.push(
      `<div class="foot-line foot-agents is-off" title="Orca Docket writes its Claude skill only in ${SKILL_PATH}, inside your home folder, and never over something else">${ICON.agent}<span class="foot-agents-text">Agents don't know about your boards: ${esc(agents.problem)}</span></div>`,
    )
  } else if (agents) {
    const [text, label, action, tip] = agents.on
      ? [
          'Agents know about your boards',
          'Remove',
          'agents-off',
          `Removes the Claude skill in ${SKILL_PATH}; agents in Orca stop learning about your boards`,
        ]
      : [
          "Agents don't know about your boards",
          'Add',
          'agents-on',
          `Adds a Claude skill in ${SKILL_PATH}, so agents in Orca can keep your boards when you ask them to track work`,
        ]
    parts.push(
      `<div class="foot-line foot-agents${agents.on ? '' : ' is-off'}"><span class="foot-agents-text" title="A Claude skill in ${SKILL_PATH} tells agents in Orca how to read and update your boards">${ICON.agent}${text}</span><button class="link-btn foot-btn" type="button" data-action="${action}" title="${esc(tip)}"${busy ? ' disabled' : ''}>${label}</button></div>`,
    )
  }
  return parts.join('') + failed
}

/** Whether the footer's Remove or Add button gets focus after a repaint. A press repaints the
 * button (disabled while the write runs, then the opposite action), which drops its focus: the
 * wish to keep it (`pending`) lasts until the button can take it, and ends when focus is moved
 * to something else. */
export function footFocus(
  active: 'button' | 'body' | 'other',
  pending: boolean,
  enabled: boolean,
): { focus: boolean; pending: boolean } {
  const want = active === 'button' || (pending && active === 'body')
  return { focus: want && enabled, pending: want && !enabled }
}

export function errorHtml(message: string, action: 'retry' | 'dismiss'): string {
  const button =
    action === 'retry'
      ? '<button class="link-btn" type="button" data-action="retry">Retry</button>'
      : `<button class="icon-btn sm" type="button" data-action="dismiss" aria-label="Dismiss" title="Dismiss">${ICON.close}</button>`
  return `<div class="error" role="alert">${ICON.warn}<span class="error-text">${esc(message)}</span>${button}</div>`
}

export function skeletonHtml(kind: 'rows' | 'columns'): string {
  const row = (w: number) =>
    `<div class="sk-row"><span class="sk sk-icon"></span><span class="sk-lines"><span class="sk sk-line" data-w="${w}"></span><span class="sk sk-line sk-short"></span></span></div>`
  if (kind === 'rows')
    return `<div class="skeleton" aria-busy="true" aria-label="Loading board"><span class="sk sk-head"></span>${[92, 70, 84, 60, 88, 74].map(row).join('')}</div>`
  const card =
    '<div class="sk-card"><span class="sk sk-line"></span><span class="sk sk-line sk-mid"></span><span class="sk sk-line sk-short"></span></div>'
  return `<div class="columns skeleton" aria-busy="true" aria-label="Loading board">${[3, 2, 1, 1, 3].map((n) => `<div class="column"><span class="sk sk-head"></span>${card.repeat(n)}</div>`).join('')}</div>`
}

export function emptyHtml(tab: Tab | null, query: string): string {
  if (query.trim()) {
    return `<div class="empty">${ICON.search}<p class="empty-title">No cards match “${esc(query.trim())}”</p><button class="link-btn" type="button" data-action="clear-search">Clear search</button></div>`
  }
  const text: Record<Tab, [string, string]> = {
    active: ['Nothing in flight', 'Cards in progress, in review or blocked show here.'],
    next: ['Nothing waiting', 'Pending cards show here.'],
    done: ['Nothing done yet', 'Closed cards show here, newest first.'],
    all: ['No cards yet', 'Ask an agent to make some, for example:'],
  }
  const [title, sub] = text[tab ?? 'all']
  const ask =
    (tab ?? 'all') === 'all'
      ? '<p class="empty-ask">“Make cards from docs/plan.md”</p><p class="empty-ask">“Turn this ticket into cards”</p>'
      : ''
  return `<div class="empty">${ICON.inbox}<p class="empty-title">${title}</p><p class="empty-sub">${sub}</p>${ask}</div>`
}

export type DetailState = {
  busy: boolean
  /** The write in flight, so its button shows the spinner. */
  pending: 'move' | 'note' | 'close' | null
  closing: boolean
  noteDraft: string
  verdictDraft: string
  /** `Ctrl` or `⌘`, for the send hints. */
  mod: string
  surface: 'sidebar' | 'tab'
  /** The board's own statuses, in column order: the status control offers only these. */
  statuses: readonly Status[]
  /** The phases of the card's project (a roadmap's own), so the Phase row names the phase. */
  phases?: readonly Phase[]
  /** Send to agent: offered on a docket board (a roadmap card has no docket CLI to name). */
  canSend: boolean
  sending: Sending | null
  sent: Sent | null
  /** The board's file: with the card id and the note's index, the key of its rendered Markdown. */
  board?: string
  /** The find bar, when open: its query. The count is written by the page once the card is drawn. */
  find?: { query: string } | null
  /** The description is taller than DESC_FOLD_PX: measured by the page once it is drawn. */
  descLong?: boolean
  /** A long description shown in full, until the card's detail closes. */
  descOpen?: boolean
}

/** The height a long description folds to, in px (ui/app.css, .d-desc-body.is-folded). */
export const DESC_FOLD_PX = 120

const spinner = '<span class="spinner" aria-hidden="true"></span>'

function depHtml(all: readonly Card[], id: string): string {
  const d = byId(all, id)
  if (!d)
    return `<span class="dep is-missing" title="Not on the board">${statusIcon('pending')}<span class="dep-id">${esc(id)}</span><span class="dep-title">Not on the board</span></span>`
  return `<button class="dep" type="button" data-open="${esc(d.id)}" title="${esc(d.title)}">${statusIcon(d.status)}<span class="dep-id">${esc(d.id)}</span><span class="dep-title">${esc(d.title)}</span></button>`
}

/** Where a target is: the focused workspace. */
const placeOf = (t: SendTarget) => `in ${t.workspace}`

/** The send menu: the sessions in the focused workspace, then a new agent there, each under its
 * header. The items come from the targets alone, so the list can change without the menu. */
export function sendMenuGroups(
  targets: readonly SendTarget[],
  surface: Surface = 'chat',
): MenuGroup[] {
  const item = (t: SendTarget): MenuItem => ({
    value: t.key,
    label: t.label,
    detail: targetDetail(t, surface),
    icon: targetIcon(t),
    ...(t.kind === 'new'
      ? { describe: `Opens in ${surfaceName(surface)}. Left and Right switch it.` }
      : {}),
  })
  const sessions = targets.filter((t) => t.kind !== 'new')
  const fresh = targets.filter((t) => t.kind === 'new')
  return [
    ...(sessions.length ? [{ label: 'Sessions', items: sessions.map(item) }] : []),
    ...(fresh.length ? [{ label: 'New', items: fresh.map(item) }] : []),
  ]
}

const surfaceName = (s: Surface) => (s === 'terminal' ? 'Terminal' : 'Chat')
const surfaceIcon = (s: Surface) => (s === 'terminal' ? ICON.terminal : ICON.chat)

/** The footer of the send menu, when it holds a new agent: Open in, Chat | Terminal. It applies to
 * the new agent only, and Left and Right on that row step through it. */
export function sendMenuFooter(
  targets: readonly SendTarget[],
  surface: Surface,
  set: (s: Surface) => void,
  canChat = true,
): MenuFooter | undefined {
  const fresh = targets.find((t) => t.kind === 'new')
  if (!fresh) return undefined
  return {
    label: 'Open in',
    value: surface,
    forItem: fresh.key,
    options: [
      {
        value: 'chat',
        label: 'Chat',
        icon: ICON.chat,
        title: canChat
          ? 'Chat: start the agent as a chat in Orca'
          : "Orca's command-line tool was not found here, so a chat cannot start",
        disabled: !canChat,
      },
      {
        value: 'terminal',
        label: 'Terminal',
        icon: ICON.terminal,
        title: 'Terminal: start the agent in a terminal',
      },
    ],
    set: (v) => set(v === 'terminal' ? 'terminal' : 'chat'),
    said: (v) => `Opens in ${surfaceName(v === 'terminal' ? 'terminal' : 'chat')}`,
  }
}

/** A target's second line: how it takes the prompt, and where it is. A new agent names the surface
 * it opens in. */
export function targetDetail(t: SendTarget, surface: Surface = 'chat'): string {
  if (t.kind === 'chat')
    return t.state === 'idle'
      ? `Idle chat, ${placeOf(t)}`
      : `Working chat, the prompt queues, ${placeOf(t)}`
  return t.kind === 'agent'
    ? `Terminal agent at its prompt, ${placeOf(t)}`
    : `${surfaceName(surface)}, ${placeOf(t)}`
}
const targetIcon = (t: SendTarget): string =>
  t.kind === 'chat' ? ICON.chat : t.kind === 'agent' ? ICON.agent : ICON.plus

/** The send preview: the target picker, the prompt exactly as it goes, Cancel and Send. */
export function sendBoxHtml(s: Sending, mod: string): string {
  const t = s.targets.find((x) => x.key === s.choice)
  const field = s.loading
    ? `<div class="send-target is-loading"><span class="sk sk-line" data-w="60"></span></div>`
    : t
      ? // A new agent always opens the menu: its Open in row is the only place to pick Chat or Terminal.
        s.targets.length > 1 || t.kind === 'new'
        ? `<button class="send-target" type="button" id="send-target" data-menu="send-target" aria-haspopup="listbox" aria-expanded="false" aria-label="Send to: ${esc(t.label)}, ${esc(targetDetail(t, s.surface))}" title="Pick where the card goes"${s.pending ? ' disabled' : ''}>${targetIcon(t)}<span class="send-target-text"><span class="send-target-name">${esc(t.label)}</span><span class="send-target-place">${esc(targetDetail(t, s.surface))}</span></span>${t.kind === 'new' ? `<span class="send-surface" title="Opens in ${surfaceName(s.surface)}">${surfaceIcon(s.surface)}</span>` : ''}${ICON.chevron}</button>`
        : `<div class="send-target is-only" id="send-target" tabindex="-1">${targetIcon(t)}<span class="send-target-text"><span class="send-target-name">${esc(t.label)}</span><span class="send-target-place">${esc(targetDetail(t))}</span></span></div>`
      : `<div class="send-target is-empty">${ICON.warn}<span class="send-target-text"><span class="send-target-name">No agent to send to</span><span class="send-target-place">Focus a workspace on this machine in Orca, then open this again</span></span></div>`
  const prompt = s.loading
    ? '<div class="send-prompt"><span class="sk sk-line"></span><span class="sk sk-line sk-short"></span></div>'
    : `<p class="send-prompt" id="send-prompt">${esc(s.prompt)}</p>`
  const ready = !s.loading && !s.pending && !!t
  return `<div class="send-box" id="send-box" role="group" aria-label="Send to agent"><div class="d-label">Send to</div>${field}<div class="d-label send-prompt-label" id="send-prompt-label">Prompt</div>${prompt}<div class="composer-foot"><span class="hint"><kbd>${esc(mod)}</kbd><kbd>Enter</kbd> to send</span><button class="btn ghost" type="button" data-action="cancel-send"${s.pending ? ' disabled' : ''}>Cancel</button><button class="btn primary" type="button" data-action="send"${ready ? '' : ' disabled'}>${s.pending ? spinner : ICON.send}Send</button></div></div>`
}

/** After a send: where the card went, with a way to look at that terminal. A new agent says what
 * started; when Orca could not confirm the prompt arrived, or says it did not, the line is a warning
 * (it started, but sending again is the person's call). */
export function sentHtml(s: Sent): string {
  // A working chat queues the prompt behind its turn; a chat has no terminal to show.
  let verb = s.target.kind === 'chat' && s.target.state === 'working' ? 'Queued for' : 'Sent to'
  let what = s.target.label
  let after = ''
  let warn = false
  const st = s.started
  if (s.target.kind === 'new' && st) {
    const agent = s.target.label.replace(/^New /, '')
    const line = (t: string) => `<span class="sent-why">${t}</span>`
    what =
      st.surface === 'chat'
        ? `a new ${agent.replace(/ agent$/, ' chat')}`
        : `a new ${agent} (terminal)`
    if (st.delivery === 'pending') {
      // The host's terminal launch: the prompt is typed once the agent is ready, never confirmed.
      verb = 'Started'
      what = `a new ${agent} in a terminal`
      after = line('Orca types the prompt once it is ready.')
    } else if (st.delivery === 'unconfirmed') {
      verb = 'Started'
      warn = true
      after = line('Orca could not confirm the prompt arrived: look there before sending again.')
    } else if (st.delivery === 'not-delivered') {
      verb = 'Started'
      warn = true
      after = line('The prompt did not reach it.')
    }
    if (st.why) after += line(`Orca opened a terminal instead of a chat: ${esc(st.why)}`)
    if (st.warning) after += line(esc(st.warning))
  }
  const show = s.terminalId
    ? '<button class="link-btn" type="button" data-action="show-agent">Show</button>'
    : ''
  return `<div class="sent${warn ? ' is-warn' : ''}" role="status">${warn ? ICON.warn : ICON.checkCircle}<span class="sent-text">${verb} ${esc(what)} <span class="sent-place">${esc(`in ${s.target.workspace}`)}</span>${after}</span>${show}<button class="icon-btn sm" type="button" data-action="dismiss-sent" aria-label="Dismiss" title="Dismiss">${ICON.close}</button></div>`
}

/** `2 · Switch Over and Retire`, or the number alone when the board names no such phase. */
const phaseLabel = (n: number, phases: readonly Phase[]): string => {
  const name = phases.find((p) => p.n === n)?.name
  return name ? `${n} · ${name}` : String(n)
}

const prop = (name: string, value: string, top = false) =>
  `<div class="prop${top ? ' prop-top' : ''}"><dt>${name}</dt><dd>${value}</dd></div>`

/** The card detail: the same screen in the sidebar and in the tab's right-hand pane. */
/** Find in the open card: a field, the match count and the previous, next and close buttons. */
export function findBarHtml(query: string, mod: string): string {
  const btn = (action: string, label: string, key: string, icon: string) =>
    `<button class="icon-btn sm" type="button" data-action="${action}" title="${label} (${key})" aria-label="${label}">${icon}</button>`
  return `<div class="find-wrap"><div class="search find" role="search">${ICON.search}<input id="find-input" type="text" autocomplete="off" spellcheck="false" placeholder="Find in card" aria-label="Find in card" title="Find in card (${esc(mod)}+F)" value="${esc(query)}" /><span id="find-count" class="find-count" aria-live="polite"></span>${btn('find-prev', 'Previous match', 'Shift+Enter', ICON.chevronUp)}${btn('find-next', 'Next match', 'Enter', ICON.chevron)}${btn('find-close', 'Close find', 'Esc', ICON.close)}</div></div>`
}

export function detailHtml(all: readonly Card[], c: Card, s: DetailState): string {
  const writes = s.busy ? ' disabled' : ''
  const sending = s.canSend && s.sending?.id === c.id ? s.sending : null
  // Send to agent sits in the header, in reach however long the notes run; it opens the preview under it.
  const sendBtn =
    s.canSend && (sending || !finished(c.status))
      ? `<button class="d-act" type="button" data-action="${sending ? 'cancel-send' : 'start-send'}" aria-expanded="${!!sending}" aria-controls="send-box" title="${sending ? 'Close the preview (Esc)' : 'Preview the prompt and pick an agent'}"${sending?.pending ? ' disabled' : ''}>${ICON.send}Send to agent</button>`
      : ''
  const head =
    s.surface === 'sidebar'
      ? `<div class="d-bar"><button class="back" type="button" data-action="back" title="Back to the board (Esc)">${ICON.back}Board</button><span class="d-bar-end"><span class="d-id">${esc(c.id)}</span>${sendBtn}</span></div>`
      : `<div class="d-bar"><span class="d-id">${esc(c.id)}</span><span class="d-bar-end">${sendBtn}<button class="icon-btn" type="button" data-action="back" title="Close (Esc)" aria-label="Close detail">${ICON.close}</button></span></div>`
  const sent = s.sent && s.sent.id === c.id ? sentHtml(s.sent) : ''
  const sendArea = sending ? sendBoxHtml(sending, s.mod) : sent

  const status = `<div class="d-status" role="radiogroup" aria-label="Status">${s.statuses
    .map((st) => {
      const on = st === c.status
      return `<button class="choice" type="button" role="radio" data-move="${st}" data-status="${st}" aria-checked="${on}"${writes}${on ? ' tabindex="0"' : ''}>${s.pending === 'move' && on ? spinner : statusIcon(st)}<span>${STATUS_SHORT[st]}</span></button>`
    })
    .join('')}</div>`

  const parent = c.parent ? depHtml(all, c.parent) : ''
  const props = [
    prop('Project', projectTag(c.project)),
    c.phase != null
      ? prop('Phase', `<span class="m-text">${esc(phaseLabel(c.phase, s.phases ?? []))}</span>`)
      : '',
    c.model ? prop('Model', modelTag(c.model)) : '',
    c.area ? prop('Area', `<span class="m-text">${esc(c.area)}</span>`) : '',
    c.size ? prop('Size', `<span class="m-text">${esc(c.size)}</span>`) : '',
    c.specs?.length ? prop('Specs', `<span class="m-text">${esc(c.specs.join(', '))}</span>`) : '',
    c.ref
      ? prop(
          'Ref',
          `<span class="m-item">${refIcon(c.ref)}<span class="m-text">${esc(c.ref)}</span></span>`,
        )
      : '',
    c.repo
      ? prop(
          'Repo',
          `<span class="m-item">${ICON.repo}<span class="m-text">${esc(c.repo)}</span></span>`,
        )
      : '',
    parent ? prop('Parent', `<div class="deps">${parent}</div>`, true) : '',
    c.deps.length
      ? prop(
          `Deps <span class="n">${c.deps.length - unmetDeps(all, c).length}/${c.deps.length}</span>`,
          `<div class="deps">${c.deps.map((d) => depHtml(all, d)).join('')}</div>`,
          true,
        )
      : '',
  ].join('')

  const what = c.what
    ? `<section class="d-section"><h3 class="d-label">What</h3><p class="d-check">${esc(c.what)}</p></section>`
    : ''
  const md = (part: string | number, text: string) =>
    markdownCache.html(`${s.board ?? ''}\n${c.id}\n${part}`, text)
  const folded = !!s.descLong && !s.descOpen
  const description = c.description?.trim()
    ? `<section class="d-section"><h3 class="d-label">Description</h3><div class="d-desc"><div class="d-desc-body md${folded ? ' is-folded' : ''}" id="desc-body">${md('description', c.description)}</div>${s.descLong ? `<button class="link-btn" type="button" data-action="desc-toggle" aria-expanded="${!folded}" aria-controls="desc-body">${folded ? 'Show more' : 'Show less'}</button>` : ''}</div></section>`
    : ''
  const check = c.check
    ? `<section class="d-section"><h3 class="d-label">Check</h3><div class="d-check md">${md('check', c.check)}</div></section>`
    : ''
  const verdict =
    c.status === 'done'
      ? `<div class="verdict">${ICON.checkCircle}<div><div class="verdict-label">Completed</div>${c.verdict ? `<p class="verdict-text">${esc(c.verdict)}</p>` : ''}</div></div>`
      : ''

  const composer = `<div class="composer"><textarea class="input" id="note-draft" data-draft="note" rows="2" placeholder="Add a note" aria-label="Note"${writes}>${esc(s.noteDraft)}</textarea><div class="composer-foot"><span class="hint"><kbd>${esc(s.mod)}</kbd><kbd>Enter</kbd> to add</span><button class="btn primary" type="button" data-action="note"${s.busy || !s.noteDraft.trim() ? ' disabled' : ''}>${s.pending === 'note' ? spinner : ''}Add note</button></div></div>`
  const notes = c.notes.length
    ? `<ol class="timeline">${c.notes
        .map(
          (n, i) =>
            `<li class="note"><time class="note-at" title="${esc(n.at)}">${esc(friendlyDate(n.at))}</time><div class="note-text md">${md(i, n.text)}</div></li>`,
        )
        .reverse()
        .join('')}</ol>`
    : '<p class="muted-line">No notes yet.</p>'

  let closeArea = ''
  if (!finished(c.status)) {
    closeArea = s.closing
      ? `<div class="close-box"><label class="d-label" for="verdict-draft">Verdict <span class="n">optional</span></label><textarea class="input" id="verdict-draft" data-draft="verdict" rows="2" placeholder="What was checked, and how it held" aria-label="Verdict"${writes}>${esc(s.verdictDraft)}</textarea><div class="composer-foot"><button class="btn ghost" type="button" data-action="cancel-close"${writes}>Cancel</button><button class="btn success" type="button" data-action="close"${s.busy ? ' disabled' : ''}>${s.pending === 'close' ? spinner : ICON.check}Close card</button></div></div>`
      : `<button class="btn outline close-card" type="button" data-action="start-close"${writes}>${ICON.checkCircle}Close card</button>`
  }

  return `<article class="detail" data-id="${esc(c.id)}" aria-label="Card ${esc(c.id)}">${head}${s.find ? findBarHtml(s.find.query, s.mod) : ''}${sendArea}<h1 class="d-title">${esc(c.title)}</h1>${status}<dl class="props">${props}</dl>${verdict}${what}${description}${check}<section class="d-section"><h3 class="d-label">Notes <span class="n">${c.notes.length}</span></h3>${composer}${notes}</section>${closeArea ? `<div class="d-foot">${closeArea}</div>` : ''}</article>`
}

/** The detail while its card loads: same frame, placeholder lines. */
export function detailSkeletonHtml(id: string, surface: 'sidebar' | 'tab'): string {
  const head =
    surface === 'sidebar'
      ? `<div class="d-bar"><button class="back" type="button" data-action="back">${ICON.back}Board</button><span class="d-id">${esc(id)}</span></div>`
      : `<div class="d-bar"><span class="d-id">${esc(id)}</span><button class="icon-btn" type="button" data-action="back" aria-label="Close detail">${ICON.close}</button></div>`
  return `<article class="detail" aria-busy="true">${head}<div class="skeleton"><span class="sk sk-title"></span><span class="sk sk-title sk-mid"></span><span class="sk sk-status"></span>${'<span class="sk sk-line"></span>'.repeat(4)}</div></article>`
}

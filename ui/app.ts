// The page glue both surfaces run: the sidebar list (ui/sidebar.html) and the kanban tab
// (ui/docket.html). It owns the DOM, the person's choices (project, search, tab) and the
// keyboard; ui/store.ts owns the data and the writes, ui/view.ts the markup.
import {
  boardColumns,
  byId,
  friendlyDate,
  inProject,
  isPhaseChoices,
  isTab,
  matches,
  neighbour,
  phaseChoice,
  phaseOf,
  phaseSteps,
  phasesInView,
  placed,
  projectsOf,
  rememberPhase,
  stepBeside,
  TABS,
  toggleAllPhases,
  type Card,
  type PhaseChoice,
  type PhaseChoices,
  type PhasesInView,
  type Status,
  type Tab,
} from './model'
import { createFolds } from './folds'
import { createMenus } from './menu'
import { createPick, isFollow, type Follow } from './follow'
import { attachHScroll } from './hscroll'
import { externalUrl } from './markdown'
import { clearFind, findLabel, findRanges, findStep, paintFind, scrollToRange } from './find'
import { createStore, type Api } from './store'
import {
  columnHtml,
  DESC_FOLD_PX,
  detailHtml,
  detailSkeletonHtml,
  emptyHtml,
  errorHtml,
  footFocus,
  footHtml,
  groupHtml,
  ICON,
  noBoardHtml,
  noFollowHtml,
  projectMenuGroups,
  sendMenuFooter,
  sendMenuGroups,
  ALL_PROJECTS,
  phasesHtml,
  titleHtml,
  skeletonHtml,
  summaryHtml,
  tabsHtml,
} from './view'

export type Surface = 'sidebar' | 'tab'

const POLL_MS = 5000
/** A press on a card that moves less than this many pixels is a click: it opens the card. */
const DRAG_START = 5
/** How near the board's edges a drag scrolls it, and how fast at the very edge, in px per frame. */
const EDGE = 48
const EDGE_SPEED = 16
const $ = <T extends HTMLElement = HTMLElement>(id: string) =>
  document.getElementById(id) as T | null
const message = (e: unknown) =>
  e instanceof Error ? e.message : String((e as { message?: unknown } | null)?.message ?? e)

async function stored<T>(key: string, ok: (v: unknown) => v is T, fallback: T): Promise<T> {
  try {
    const v = await orca.storage.get(key)
    return ok(v) ? v : fallback
  } catch {
    return fallback
  }
}
const save = (key: string, value: string | boolean | Open | PhaseChoices | Follow | null) => {
  orca.storage.set(key, value).catch(() => {})
}
const isString = (v: unknown): v is string => typeof v === 'string'
const isBool = (v: unknown): v is boolean => typeof v === 'boolean'
type Open = { board: string; id: string }
/** Storage key of the panel's pick and the workspace it was set for; the tab keeps its pick under `project`. */
const FOLLOW_KEY = 'sidebar.project'
const isOpen = (v: unknown): v is Open =>
  !!v && typeof (v as Open).board === 'string' && typeof (v as Open).id === 'string'

/** `bound`: the tab's placeholder names a root, and the tab shows that root's board only. */
export async function startApp(surface: Surface, bound: { root?: string } = {}): Promise<void> {
  const ui = {
    /** The phase each board last showed, by board file (by file and project on a docket board, see phasesInView). */
    phases: {} as PhaseChoices,
    query: '',
    tab: 'active' as Tab,
    archived: false,
    searchOpen: false,
    showAll: new Set<Status>(),
    listScroll: 0,
  }
  const folds = createFolds(orca.storage, surface)
  const folded = () => folds.of(state.board?.file)
  function toggleFold(status: Status) {
    if (!state.board) return
    folds.toggle(state.board.file, status)
    render()
  }
  const mod = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl'
  const openKey = `${surface}.open`

  let scheduled = false
  const store = createStore(
    orca.plugin as Api,
    () => {
      if (scheduled) return
      scheduled = true
      queueMicrotask(() => {
        scheduled = false
        render()
      })
    },
    // Another board is in focus: what was open or expanded belonged to the last one.
    () => {
      ui.showAll.clear()
      save(openKey, null)
    },
    bound,
  )
  const { state } = store
  /** A field to focus once it is enabled again (after a write, or when the verdict box opens). */
  let wantFocus: string | null = null
  /** A control of the send flow to focus once it draws (`#id` or `[data-action=…]`). */
  let wantControl: string | null = null

  // Drag and drop on the tab: the card pressed, where the pointer is, and the column under it.
  type Drag = {
    id: string
    from: Status
    card: HTMLElement
    x0: number
    y0: number
    x: number
    y: number
    dx: number
    dy: number
    ghost: HTMLElement | null
    over: HTMLElement | null
    raf: number
  }
  let drag: Drag | null = null
  /** The board needs a redraw that waited for a drag to end. */
  let boardDirty = false
  /** Focus the Done verdict once it shows; give focus back to this card after a keyboard move. */
  let askFocus = false
  let refocus: string | null = null
  /** The click that ends a drag lands on the card; it must not open it. */
  let swallowUntil = 0

  // Static icons in the page skeleton.
  for (const el of document.querySelectorAll<HTMLElement>('[data-icon]'))
    el.innerHTML = ICON[el.dataset.icon as keyof typeof ICON] ?? ''

  /** Replaces a container's markup only when it changed, so focus and hover survive a reload. */
  const last = new Map<HTMLElement, string>()
  function paint(el: HTMLElement | null, html: string): boolean {
    if (!el || last.get(el) === html) return false
    last.set(el, html)
    el.innerHTML = html
    for (const seg of el.querySelectorAll<HTMLElement>('.seg[data-n]'))
      seg.style.flexGrow = seg.dataset.n ?? '1'
    return true
  }

  /** The project in view (ui/follow.ts): the panel's follows the focused workspace, the tab's holds. */
  let pick = createPick(surface)
  /** After each answer: the panel picks again when the focused workspace changed. */
  function followFocus() {
    if (!state.cards) return
    const w = state.workspace
    if (
      pick.seen({
        root: w?.root ?? null,
        repo: w?.repo ?? null,
        folder: w?.folder ?? null,
        cards: state.cards,
        board: !!state.board,
      })
    )
      save(FOLLOW_KEY, pick.value)
  }
  const unpicked = () => pick.waiting(state.cards, !!state.board)
  /** The picked project, while this board has it; else everything. */
  const project = () => pick.project(state.cards)

  // The two menus (ui/menu.ts): each reads what it holds when it opens and after each render.
  const menus = createMenus()
  menus.define('project', () => {
    const projects = projectsOf(state.cards ?? [])
    if (projects.length < 2 && !unpicked()) return null
    return {
      label: 'Project',
      groups: projectMenuGroups(projects),
      current: unpicked() ? null : project() || ALL_PROJECTS,
      pick(value) {
        pick.choose(value === ALL_PROJECTS ? '' : value)
        save(
          surface === 'sidebar' ? FOLLOW_KEY : 'project',
          surface === 'sidebar' ? pick.value : pick.value.project,
        )
        render()
      },
    }
  })
  menus.define('send-target', () => {
    const s = state.sending
    if (!s || s.loading || s.pending) return null
    if (s.targets.length < 2 && !s.targets.some((t) => t.kind === 'new')) return null
    return {
      label: 'Send to',
      groups: sendMenuGroups(s.targets, s.surface),
      current: s.choice,
      pick: (value) => store.pickTarget(value),
      footer: sendMenuFooter(s.targets, s.surface, (v) => store.pickSurface(v), s.canChat),
    }
  })
  /** The phases on show: the roadmap's, or those of the docket project in view (see phasesInView). */
  const inView = (): PhasesInView =>
    phasesInView(state, state.board?.file ?? '', state.cards ?? [], project())
  /** The phase on show: the remembered one, else the current phase; null without phases in view. */
  const phase = (): PhaseChoice | null => {
    const v = inView()
    return phaseChoice(v.phases, v.current, state.board ? ui.phases[v.key] : undefined)
  }
  const scoped = (): Card[] => {
    const choice = phase()
    const v = inView()
    return inProject(state.cards ?? [], project()).filter(
      (c) => typeof choice !== 'number' || phaseOf(c, v) === choice,
    )
  }
  const visible = (): Card[] => scoped().filter((c) => matches(c, ui.query))
  /** Opts every list and column shares: the project tag only while more than one project is in view,
   * the phase tag only in the all-phases view. */
  const tags = () => ({
    project: projectsOf(state.cards ?? []).length > 1 && !project(),
    phases: phase() === 'all' ? inView().phases : undefined,
  })
  function pickPhase(choice: PhaseChoice) {
    if (!state.board) return
    ui.phases = rememberPhase(ui.phases, inView().key, choice)
    save('phases', ui.phases)
    render()
  }

  function renderHeader(cards: Card[]) {
    const projects = projectsOf(cards)
    const choice = phase()
    paint(
      $('picker'),
      state.cards
        ? titleHtml(
            state.board,
            projects,
            project(),
            choice === null ? undefined : { all: choice === 'all' },
            unpicked(),
          )
        : '<span class="sk sk-name"></span>',
    )
    const noBoard = !!state.cards && !state.board
    const waiting = unpicked()
    // A board with phases draws the step row and the picked phase's bar: in the sidebar where the
    // summary sits, in the tab under the header.
    const v = inView()
    const steps =
      choice !== null && state.cards
        ? phasesHtml(
            scoped(),
            phaseSteps(v.phases, v.current, placed(inProject(state.cards, v.project), v)),
            choice,
            surface === 'tab',
          )
        : ''
    paint(
      $('summary'),
      noBoard || waiting || (steps && surface === 'tab')
        ? ''
        : steps ||
            (state.cards
              ? summaryHtml(scoped())
              : '<div class="summary"><div class="bar"></div><div class="summary-line"><span class="sk sk-text"></span></div></div>'),
    )
    paint($('phases'), surface === 'tab' ? steps : '')
    // With no board, Open creates one in a local workspace.
    const openTab = $<HTMLButtonElement>('open-tab')
    if (openTab) openTab.disabled = noBoard && !state.workspace?.local
    const searchToggle = $<HTMLButtonElement>('search-toggle')
    if (searchToggle) searchToggle.disabled = noBoard || waiting
    const search = $<HTMLInputElement>('search')
    if (search) search.disabled = noBoard || waiting
    const updated = $('updated')
    if (updated) {
      const when = state.updated
        ? friendlyDate(state.updated).replace(/^(Today|Yesterday)/, (w) => w.toLowerCase())
        : ''
      updated.textContent = when ? `Updated ${when}` : ''
      updated.title = state.updated ? `Board updated ${state.updated}` : ''
    }
    $('refresh')?.classList.toggle('is-spinning', state.loading)
    const err = $('error-slot')
    // With no cards yet the error takes the list's place instead.
    paint(err, state.error && state.cards ? errorHtml(state.error, 'dismiss') : '')
  }

  /** Whether the list shows cards, rather than an empty state: the footer's update line follows it. */
  let listed = false

  function renderList() {
    const list = $('list')
    listed = false
    if (!state.cards) {
      paint(list, state.error ? errorHtml(state.error, 'retry') : skeletonHtml('rows'))
      paint($('tabs'), '')
      return
    }
    if (!state.board) {
      paint($('tabs'), '')
      paint(list, noBoardHtml(state.workspace))
      return
    }
    if (unpicked()) {
      paint($('tabs'), '')
      paint(list, noFollowHtml(pick.value.repo, pick.value.tied))
      return
    }
    const cards = visible()
    const counts = Object.fromEntries(
      TABS.map((t) => [t.id, cards.filter((c) => t.statuses.includes(c.status)).length]),
    ) as Record<Tab, number>
    paint($('tabs'), tabsHtml(ui.tab, counts))
    const statuses = TABS.find((t) => t.id === ui.tab)!.statuses
    const groups = statuses
      .map((s) => [s, cards.filter((c) => c.status === s)] as const)
      .filter(([, l]) => l.length)
      .map(([s, l]) =>
        groupHtml(state.cards!, s, l, {
          showAll: ui.showAll.has(s),
          ...tags(),
          collapsed: folded().has(s),
        }),
      )
    listed = groups.length > 0
    paint(list, listed ? groups.join('') : emptyHtml(state.cards.length ? ui.tab : null, ui.query))
  }

  function renderBoard() {
    const board = $('board')
    if (!state.cards) {
      paint(
        board,
        state.error
          ? `<div class="board-message">${errorHtml(state.error, 'retry')}</div>`
          : skeletonHtml('columns'),
      )
      return
    }
    if (!state.board) {
      paint(board, `<div class="board-message">${noBoardHtml(state.workspace)}</div>`)
      return
    }
    // A drag holds the card it started on: the board waits for the drop to redraw.
    if (drag?.ghost) {
      boardDirty = true
      return
    }
    // A dropped card shows in its new column while its write runs, or on Done while it asks for the verdict.
    const { moving, asking } = state
    const placed = (c: Card): Status =>
      moving?.id === c.id ? moving.to : asking?.id === c.id ? 'done' : c.status
    const cards = visible()
    // A folded Done opens while it asks for a dropped card's verdict, without storing that.
    const shut = folded()
    if (asking) shut.delete('done')
    const scroll = board?.scrollLeft ?? 0
    const changed = paint(
      board,
      `<div class="columns">${columns()
        .map((s) =>
          columnHtml(
            state.cards!,
            s,
            cards.filter((c) => placed(c) === s),
            {
              showAll: ui.showAll.has(s),
              ...tags(),
              openId: state.openId,
              pendingId: moving?.id,
              askingId: asking?.id,
              collapsed: shut.has(s),
            },
          ),
        )
        .join(
          '',
        )}</div>${!cards.length && ui.query ? `<div class="board-message">${emptyHtml(null, ui.query)}</div>` : ''}`,
    )
    if (changed && board) board.scrollLeft = scroll
    const ask = $<HTMLInputElement>('drop-verdict')
    if (ask) {
      if (changed) ask.value = state.dropVerdict
      syncConfirm()
      if (changed && askFocus) ask.focus()
    }
    if (refocus && !asking)
      document
        .querySelector<HTMLElement>(`#board .card[data-open="${CSS.escape(refocus)}"]`)
        ?.focus()
  }
  /** The tab's columns: this board's statuses, archived while the toggle shows it. */
  const columns = () => boardColumns(state.statuses, ui.archived)
  const syncConfirm = () => {
    const button = document.querySelector<HTMLButtonElement>('[data-action="drop-confirm"]')
    if (button) button.disabled = store.busy
  }

  /** The open card's description: whether it is taller than the fold, measured once drawn, and
   * whether it is shown in full. Neither is saved: both reset when the detail closes. */
  const desc = { id: '', long: false, open: false }

  /** Re-measures the drawn description; redraws when it changed whether the card needs the fold. */
  function fitDesc(): boolean {
    const body = document.querySelector<HTMLElement>('#detail-view #desc-body')
    const long = !!body && body.scrollHeight > DESC_FOLD_PX
    if (long === desc.long) return false
    desc.long = long
    render()
    return true
  }

  function renderDetail() {
    const view = $('detail-view')
    if (!view) return
    const open = !!state.openId
    view.hidden = !open
    document.body.classList.toggle('has-detail', open)
    if (surface === 'sidebar') $('list-view')!.hidden = open
    if (find && (!open || find.id !== state.openId)) {
      find = null
      clearFind()
    }
    if (!open || desc.id !== state.openId) {
      Object.assign(desc, { id: state.openId ?? '', long: false, open: false })
    }
    if (!open) {
      paint(view, '')
      return
    }
    // Keep the caret where it was across a redraw.
    const active = document.activeElement as HTMLTextAreaElement | null
    const draft = active?.dataset?.draft
    const finding = active?.id === 'find-input'
    const sel = draft || finding ? [active!.selectionStart, active!.selectionEnd] : null
    // A focused select or button of the detail keeps focus across the redraw too.
    const held =
      !draft && active && view.contains(active)
        ? active.id
          ? `#${CSS.escape(active.id)}`
          : active.dataset?.action
            ? `[data-action="${active.dataset.action}"]`
            : null
        : null
    const html = state.detail
      ? detailHtml(state.cards ?? [], state.detail, {
          busy: store.busy,
          pending: state.pending,
          closing: state.closing,
          noteDraft: state.noteDraft,
          verdictDraft: state.verdictDraft,
          mod,
          surface,
          statuses: state.statuses,
          phases: phasesInView(
            state,
            state.board?.file ?? '',
            state.cards ?? [],
            state.detail.project,
          ).phases,
          canSend: state.board?.kind === 'docket',
          sending: state.sending,
          sent: state.sent,
          board: state.board?.file,
          find: find ? { query: find.query } : null,
          descLong: desc.long,
          descOpen: desc.open,
        })
      : detailSkeletonHtml(state.openId!, surface)
    if (paint(view, html)) {
      for (const t of view.querySelectorAll<HTMLTextAreaElement>('textarea')) grow(t)
      const target =
        (draft && view.querySelector<HTMLTextAreaElement>(`[data-draft="${draft}"]`)) ||
        (wantFocus && view.querySelector<HTMLTextAreaElement>(`[data-draft="${wantFocus}"]`))
      if (target && !target.disabled) {
        target.focus({ preventScroll: true })
        if (sel && draft === target.dataset.draft) target.setSelectionRange(sel[0], sel[1])
        wantFocus = null
      }
      const control = !target && !wantControl && held && view.querySelector<HTMLElement>(held)
      if (control && !(control as HTMLButtonElement).disabled) {
        control.focus({ preventScroll: true })
        if (sel && finding) (control as HTMLInputElement).setSelectionRange(sel[0], sel[1])
      }
    }
    if (state.detail && fitDesc()) return
    runFind(false)
    // A control asked for by the send flow, whether or not this render changed the markup (the
    // markup a send leaves may already be on screen when the request comes).
    const wanted = wantControl && view.querySelector<HTMLElement>(wantControl)
    if (wanted && !(wanted as HTMLButtonElement).disabled) {
      wanted.focus({ preventScroll: true })
      wantControl = null
    }
  }
  let footFocusPending = false

  /** Find in the open card: the card it belongs to, the query, the current match and the element
   * that had focus when the bar opened. */
  let find: {
    id: string
    query: string
    index: number
    count: number
    from: Element | null
  } | null = null

  /** Marks the matches of the query in the drawn detail and writes the count. */
  function runFind(scroll: boolean) {
    const view = $('detail-view')
    if (!find || !view || !state.detail) return
    const ranges = findRanges(view, find.query)
    find.count = ranges.length
    if (find.index >= ranges.length) find.index = 0
    paintFind(ranges, find.index)
    const count = $('find-count')
    if (count) count.textContent = findLabel(ranges.length, find.index, find.query)
    for (const b of view.querySelectorAll<HTMLButtonElement>(
      '[data-action="find-prev"], [data-action="find-next"]',
    ))
      b.disabled = !ranges.length
    if (scroll && ranges.length) {
      // A match under the fold shows the whole description first.
      const at = ranges[find.index].startContainer.parentElement
      if (desc.long && !desc.open && at?.closest('.d-desc-body')) {
        desc.open = true
        render()
        return runFind(true)
      }
      scrollToRange(ranges[find.index], view.querySelector('.find-wrap'))
    }
  }

  function openFind() {
    if (!state.openId || !state.detail) return
    if (!find || find.id !== state.openId) {
      find = { id: state.openId, query: '', index: 0, count: 0, from: document.activeElement }
      renderDetail()
    }
    const input = $<HTMLInputElement>('find-input')
    input?.focus()
    input?.select()
  }

  function stepFind(by: 1 | -1) {
    if (!find?.count) return
    find.index = findStep(find.count, find.index, by)
    runFind(true)
  }

  /** Closes the bar. Focus goes back to where it was, or to the detail's own button. */
  function closeFind(refocus = true) {
    if (!find) return
    const from = find.from
    find = null
    clearFind()
    renderDetail()
    if (!refocus) return
    const back = from?.isConnected
      ? from
      : document.querySelector('#detail-view [data-action="back"]')
    ;(back as HTMLElement | null)?.focus({ preventScroll: true })
  }
  function render() {
    followFocus()
    renderHeader(state.cards ?? [])
    if (surface === 'sidebar') renderList()
    else renderBoard()
    renderDetail()
    menus.sync()
    const foot = $('foot')
    if (foot) {
      const updated = state.updated
        ? `Board updated ${friendlyDate(state.updated).replace(/^(Today|Yesterday)/, (w) => w.toLowerCase())}`
        : ''
      const html = footHtml(updated, listed, state.agents, state.agentsBusy, state.agentsError)
      const a = document.activeElement
      const active = a?.closest('.foot-btn')
        ? 'button'
        : !a || a === document.body
          ? 'body'
          : 'other'
      if (foot.dataset.html !== html) {
        foot.innerHTML = html
        foot.dataset.html = html
      }
      // A press on Remove or Add repaints the button; focus goes to its replacement.
      const btn = foot.querySelector<HTMLButtonElement>('.foot-btn')
      const keep = footFocus(btn ? active : 'other', footFocusPending, !!btn && !btn.disabled)
      footFocusPending = keep.pending
      if (keep.focus) btn?.focus({ preventScroll: true })
    }
  }

  function grow(t: HTMLTextAreaElement) {
    t.style.height = 'auto'
    t.style.height = `${Math.min(t.scrollHeight + 2, 320)}px`
  }

  async function openCard(id: string) {
    if (surface === 'sidebar' && !state.openId) ui.listScroll = window.scrollY
    save(openKey, state.board ? { board: state.board.file, id } : null)
    const view = $('detail-view')
    await Promise.all([store.open(id), Promise.resolve().then(() => view?.scrollTo?.(0, 0))])
    if (surface === 'sidebar') window.scrollTo(0, 0)
  }

  function closeCard() {
    const id = state.openId
    find = null
    clearFind()
    store.closeDetail()
    save(openKey, null)
    render()
    if (surface === 'sidebar') window.scrollTo(0, ui.listScroll)
    // Back to the row or card that was open, for the keyboard.
    if (id)
      document
        .querySelector<HTMLElement>(`[data-open="${CSS.escape(id)}"]:not(.dep)`)
        ?.focus({ preventScroll: surface === 'tab' })
  }

  function setSearchOpen(open: boolean) {
    const row = $('search-row')
    if (!row) return
    ui.searchOpen = open
    row.hidden = !open
    $('search-toggle')?.setAttribute('aria-pressed', String(open))
  }

  function focusSearch() {
    setSearchOpen(true)
    const input = $<HTMLInputElement>('search')
    input?.focus()
    input?.select()
  }

  async function writeAndRefocus(kind: 'note' | 'close') {
    wantFocus = kind === 'note' ? 'note' : null
    const ok = kind === 'note' ? await store.note() : await store.close()
    if (!ok) wantFocus = null
  }

  /** Send to agent: Cancel or Esc puts focus back on the button that opened it. */
  function cancelSend() {
    if (state.sending?.pending) return
    wantControl = '[data-action="start-send"]'
    store.cancelSend()
  }
  async function sendCard() {
    // Focus goes to Show, or for a chat (no terminal to show) to the dismiss button.
    if (await store.send())
      wantControl = state.sent?.terminalId
        ? '[data-action="show-agent"]'
        : '[data-action="dismiss-sent"]'
    render()
  }

  // A link in a check or note opens in the default browser through Orca, which asks first for a
  // host it has not seen; the frame itself never navigates.
  const mdLink = (e: Event) =>
    (e.target as Element).closest?.<HTMLAnchorElement>('.md a[href]') ?? null
  document.addEventListener('auxclick', (e) => {
    if (mdLink(e)) e.preventDefault()
  })

  // Clicks: one listener, by data attribute.
  // A narrower or wider panel reflows the description: the fold follows its height.
  window.addEventListener('resize', () => {
    if (state.detail) fitDesc()
  })
  document.addEventListener('click', (e) => {
    const link = mdLink(e)
    if (link) {
      e.preventDefault()
      const url = externalUrl(link.getAttribute('href'))
      if (!url) return
      if (!orca.shell) {
        state.error = `Orca opens links only in its desktop app: ${url}`
        return render()
      }
      orca.shell.openExternal(url).catch((err: unknown) => {
        state.error = message(err)
        render()
      })
      return
    }
    const t = (e.target as HTMLElement).closest<HTMLElement>(
      '[data-open],[data-phase],[data-tab],[data-more],[data-move],[data-group],[data-fold],[data-action],#open-tab,#search-toggle,#refresh',
    )
    if (!t) return
    if (t.dataset.open) return void openCard(t.dataset.open)
    const fold = t.dataset.group ?? t.dataset.fold
    if (fold) return toggleFold(fold as Status)
    if (t.dataset.tab && isTab(t.dataset.tab)) {
      ui.tab = t.dataset.tab
      save(`${surface}.tab`, ui.tab)
      return render()
    }
    if (t.dataset.more) {
      const s = t.dataset.more as Status
      if (ui.showAll.has(s)) ui.showAll.delete(s)
      else ui.showAll.add(s)
      return render()
    }
    if (t.dataset.phase) return pickPhase(Number(t.dataset.phase))
    if (t.dataset.move) return void store.move(t.dataset.move as Status)
    switch (t.dataset.action ?? t.id) {
      case 'back':
        return closeCard()
      case 'desc-toggle':
        desc.open = !desc.open
        return render()
      case 'all-phases': {
        const now = phase()
        const v = inView()
        return now === null ? undefined : pickPhase(toggleAllPhases(now, v.phases, v.current))
      }
      case 'dismiss':
        state.error = ''
        return render()
      case 'init':
        return void store.init()
      case 'agents-off':
      case 'agents-on':
        return void store.setAgents(t.dataset.action === 'agents-on')
      case 'retry':
      case 'refresh':
        return void store.load()
      case 'clear-search': {
        ui.query = ''
        const input = $<HTMLInputElement>('search')
        if (input) input.value = ''
        return render()
      }
      case 'note':
        return void writeAndRefocus('note')
      case 'start-close':
        state.closing = true
        wantFocus = 'verdict'
        return render()
      case 'cancel-close':
        state.closing = false
        state.verdictDraft = ''
        return render()
      case 'close':
        return void writeAndRefocus('close')
      case 'start-send':
        wantControl = '#send-target'
        return void store.startSend().then(() => {
          if (!state.sending) wantControl = null
        })
      case 'cancel-send':
        return cancelSend()
      case 'find-prev':
      case 'find-next':
        return stepFind(t.dataset.action === 'find-next' ? 1 : -1)
      case 'find-close':
        return closeFind()
      case 'send':
        return void sendCard()
      case 'show-agent':
        return void store.showAgent()
      case 'dismiss-sent':
        wantControl = '[data-action="start-send"]'
        return store.dismissSent()
      case 'drop-confirm':
        return void confirmDrop()
      case 'drop-cancel':
        return cancelDrop()
      case 'open-tab':
        orca.plugin.request('docket.openTab').catch((err: unknown) => {
          state.error = message(err)
          render()
        })
        return
      case 'search-toggle':
        if (ui.searchOpen && !ui.query) return setSearchOpen(false)
        return focusSearch()
    }
  })

  document.addEventListener('input', (e) => {
    const t = e.target as HTMLInputElement | HTMLTextAreaElement
    if (t.id === 'search') {
      ui.query = t.value
      return render()
    }
    if (t.id === 'find-input' && find) {
      find.query = t.value
      find.index = 0
      return runFind(true)
    }
    if (t.id === 'drop-verdict') {
      state.dropVerdict = t.value
      return syncConfirm()
    }
    const draft = (t as HTMLElement).dataset?.draft
    if (draft) {
      if (draft === 'note') state.noteDraft = t.value
      else state.verdictDraft = t.value
      grow(t as HTMLTextAreaElement)
      // Only the send button depends on the draft; a full redraw per key is not needed.
      const send = document.querySelector<HTMLButtonElement>(
        `[data-action="${draft === 'note' ? 'note' : 'close'}"]`,
      )
      if (send) send.disabled = store.busy || (draft === 'note' && !t.value.trim())
    }
  })

  document.addEventListener('change', (e) => {
    const t = e.target as HTMLInputElement
    if (t.id === 'archived') {
      ui.archived = t.checked
      save('showArchived', ui.archived)
      render()
    }
  })

  const typing = (el: Element | null) =>
    !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT')

  document.addEventListener('keydown', (e) => {
    const t = e.target as HTMLElement
    if (drag?.ghost && e.key === 'Escape') {
      e.preventDefault()
      return endDrag(false)
    }
    if (t.id === 'drop-verdict') {
      if (e.key === 'Enter') {
        e.preventDefault()
        return void confirmDrop()
      }
      if (e.key === 'Escape') {
        e.preventDefault()
        return cancelDrop()
      }
      return
    }
    // Ctrl+F (Cmd+F) finds in the open card; with none open it goes to the board search, like `/`.
    if (e.key.toLowerCase() === 'f' && (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey) {
      e.preventDefault()
      return state.openId ? openFind() : focusSearch()
    }
    // In the find bar, Enter and Shift+Enter step through the matches; Esc closes only the bar.
    if (t.closest?.('.find')) {
      if (e.key === 'Escape') {
        e.preventDefault()
        return closeFind()
      }
      if (e.key === 'Enter' && t.id === 'find-input') {
        e.preventDefault()
        return stepFind(e.shiftKey ? -1 : 1)
      }
    }
    // Shift+Left and Shift+Right move the focused card to the column beside it, like a drop.
    if (
      surface === 'tab' &&
      e.shiftKey &&
      (e.key === 'ArrowLeft' || e.key === 'ArrowRight') &&
      t.matches?.('#board .card[data-open]')
    ) {
      e.preventDefault()
      const c = state.cards && byId(state.cards, t.dataset.open!)
      const to = c && neighbour(columns(), c.status, e.key === 'ArrowLeft' ? -1 : 1)
      if (c && to) void dropCard(c.id, to)
      return
    }
    // In the send preview, Ctrl+Enter (Cmd+Enter) sends; Esc closes the preview before the detail.
    if (t.closest?.('.send-box') && e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault()
      return void sendCard()
    }
    if (
      e.key === 'Escape' &&
      state.sending &&
      !state.sending.pending &&
      (t === document.body || t.closest?.('#detail-view'))
    ) {
      e.preventDefault()
      return cancelSend()
    }
    const draft = t.dataset?.draft
    if (draft && e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault()
      return void writeAndRefocus(draft === 'note' ? 'note' : 'close')
    }
    if (e.key === 'Escape') {
      if (draft === 'verdict') {
        state.closing = false
        state.verdictDraft = ''
        return render()
      }
      if (state.openId) return closeCard()
      if (t.id === 'search') {
        if (ui.query) {
          ui.query = ''
          ;(t as HTMLInputElement).value = ''
          render()
        } else if (surface === 'sidebar') {
          setSearchOpen(false)
          $('search-toggle')?.focus()
        } else t.blur()
      }
      return
    }
    if (e.key === '/' && !typing(t) && !e.metaKey && !e.ctrlKey && !e.altKey) {
      e.preventDefault()
      if (state.openId && surface === 'sidebar') closeCard()
      return focusSearch()
    }
    // Arrow keys move between the phase steps, and select the one they land on.
    if (t.matches?.('.ph') && ['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) {
      e.preventDefault()
      const to = stepBeside(inView().phases, Number(t.dataset.phase), e.key as 'ArrowLeft')
      pickPhase(to)
      document.querySelector<HTMLElement>(`.ph[data-phase="${to}"]`)?.focus()
      return
    }
    // Arrow keys walk the rows (sidebar) or the cards of a column (tab).
    if (
      !typing(t) &&
      t.matches?.('.row, .card') &&
      ['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight'].includes(e.key)
    ) {
      const scope = surface === 'tab' ? t.closest('.column') : $('list')
      if (surface === 'tab' && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
        const cols = [...document.querySelectorAll<HTMLElement>('#board .column')]
        const ci = cols.indexOf(scope as HTMLElement)
        const ri = [...(scope?.querySelectorAll('.card') ?? [])].indexOf(t)
        const next = cols[ci + (e.key === 'ArrowRight' ? 1 : -1)]
        const cards = next ? [...next.querySelectorAll<HTMLElement>('.card')] : []
        if (cards.length) {
          e.preventDefault()
          cards[Math.min(ri, cards.length - 1)].focus()
        }
        return
      }
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
      const items = [
        ...(scope?.querySelectorAll<HTMLElement>(surface === 'tab' ? '.card' : '.row') ?? []),
      ]
      const i = items.indexOf(t) + (e.key === 'ArrowDown' ? 1 : -1)
      if (items[i]) {
        e.preventDefault()
        items[i].focus()
      }
    }
  })

  /** A card let go over column `to` (or moved there from the keyboard). */
  async function dropCard(id: string, to: Status) {
    refocus = id
    const result = await store.drop(id, to, columns())
    if (result === 'ask') {
      askFocus = true
      return render()
    }
    render()
    refocus = null
  }
  async function confirmDrop() {
    const id = state.asking?.id ?? null
    askFocus = false
    refocus = id
    await store.confirmDrop()
    render()
    refocus = null
  }
  function cancelDrop() {
    const id = state.asking?.id ?? null
    askFocus = false
    store.cancelDrop()
    refocus = id
    render()
    refocus = null
  }

  const columnAt = (x: number, y: number) =>
    document.elementFromPoint(x, y)?.closest<HTMLElement>('#board .column') ?? null
  function target(x: number, y: number) {
    if (!drag) return
    const col = columnAt(x, y)
    const over = col && col.dataset.status !== drag.from ? col : null
    if (over === drag.over) return
    drag.over?.classList.remove('is-drop-target')
    over?.classList.add('is-drop-target')
    drag.over = over
  }
  /** Scrolls the board while the pointer is near its edges, faster the nearer it is. */
  function autoScroll() {
    const board = $('board')
    if (!drag?.ghost || !board) return
    const r = board.getBoundingClientRect()
    const step = (d: number) => Math.ceil((Math.min(EDGE, Math.max(0, d)) / EDGE) * EDGE_SPEED)
    const dx =
      drag.x < r.left + EDGE
        ? -step(r.left + EDGE - drag.x)
        : drag.x > r.right - EDGE
          ? step(drag.x - (r.right - EDGE))
          : 0
    const dy =
      drag.y < r.top + EDGE
        ? -step(r.top + EDGE - drag.y)
        : drag.y > r.bottom - EDGE
          ? step(drag.y - (r.bottom - EDGE))
          : 0
    if (dx || dy) {
      board.scrollBy(dx, dy)
      target(drag.x, drag.y)
    }
    drag.raf = requestAnimationFrame(autoScroll)
  }
  function startDrag(e: PointerEvent) {
    const d = drag!
    const r = d.card.getBoundingClientRect()
    const ghost = d.card.cloneNode(true) as HTMLElement
    ghost.removeAttribute('data-open')
    ghost.classList.add('drag-ghost')
    ghost.setAttribute('aria-hidden', 'true')
    ghost.style.width = `${r.width}px`
    d.dx = d.x0 - r.left
    d.dy = d.y0 - r.top
    d.ghost = ghost
    document.body.append(ghost)
    document.body.classList.add('is-dragging')
    d.card.classList.add('is-dragging')
    try {
      d.card.setPointerCapture(e.pointerId)
    } catch {}
    d.raf = requestAnimationFrame(autoScroll)
  }
  function endDrag(dropIt: boolean) {
    const d = drag
    drag = null
    if (!d) return
    if (d.ghost) {
      cancelAnimationFrame(d.raf)
      d.ghost.remove()
      d.card.classList.remove('is-dragging')
      d.over?.classList.remove('is-drop-target')
      document.body.classList.remove('is-dragging')
      swallowUntil = performance.now() + 400
    }
    const to = dropIt && d.ghost ? (d.over?.dataset.status as Status | undefined) : undefined
    if (to) void dropCard(d.id, to)
    else if (boardDirty) render()
    boardDirty = false
  }

  if (surface === 'tab') {
    const frame = $('board-frame')
    const board = $('board')
    const toStart = $('scroll-start')
    const toEnd = $('scroll-end')
    if (frame && board && toStart && toEnd) attachHScroll(frame, board, toStart, toEnd)
    document.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || drag || store.busy || state.moving || state.asking) return
      const card = (e.target as HTMLElement).closest<HTMLElement>('#board .card[data-open]')
      const c = card && state.cards ? byId(state.cards, card.dataset.open!) : undefined
      if (!card || !c) return
      drag = {
        id: c.id,
        from: c.status,
        card,
        x0: e.clientX,
        y0: e.clientY,
        x: e.clientX,
        y: e.clientY,
        dx: 0,
        dy: 0,
        ghost: null,
        over: null,
        raf: 0,
      }
    })
    document.addEventListener('pointermove', (e) => {
      if (!drag) return
      drag.x = e.clientX
      drag.y = e.clientY
      if (!drag.ghost) {
        if (Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) < DRAG_START) return
        startDrag(e)
      }
      drag.ghost!.style.transform = `translate(${e.clientX - drag.dx}px, ${e.clientY - drag.dy}px)`
      target(e.clientX, e.clientY)
    })
    document.addEventListener('pointerup', () => endDrag(true))
    document.addEventListener('pointercancel', () => endDrag(false))
    // The click a drag ends with is not a click on the card.
    document.addEventListener(
      'click',
      (e) => {
        if (performance.now() < swallowUntil) {
          swallowUntil = 0
          e.preventDefault()
          e.stopPropagation()
        }
      },
      true,
    )
  }

  // The person's choices, kept for the next time the page opens.
  pick =
    surface === 'sidebar'
      ? createPick(surface, await stored<Follow | undefined>(FOLLOW_KEY, isFollow, undefined))
      : createPick(surface, {
          root: null,
          project: await stored('project', isString, ''),
          repo: null,
          tied: [],
        })
  ui.phases = await stored('phases', isPhaseChoices, {})
  ui.archived = await stored('showArchived', isBool, false)
  ui.tab = await stored(`${surface}.tab`, isTab, 'active')
  await folds.load()
  const archivedBox = $<HTMLInputElement>('archived')
  if (archivedBox) archivedBox.checked = ui.archived
  try {
    orca.storage.onDidChange(async ({ key }) => {
      if (key === 'project' && surface === 'tab')
        pick.replace({
          root: null,
          project: await stored('project', isString, ''),
          repo: null,
          tied: [],
        })
      else if (key === 'phases') ui.phases = await stored('phases', isPhaseChoices, {})
      else if (key === folds.key) await folds.load()
      else if (key === 'showArchived') {
        ui.archived = await stored('showArchived', isBool, false)
        if (archivedBox) archivedBox.checked = ui.archived
      } else return
      render()
    })
  } catch {}

  orca.plugin.on('docket.changed', (e) => void store.changed(e.mtime, e.board))
  // Another workspace in focus may show another board; a bound tab keeps its own.
  let workspaceId: string | undefined
  try {
    if (!store.bound)
      orca.on('workspace.changed', (e) => {
        const id = e.context?.workspaceId
        if (id === workspaceId) return
        workspaceId = id
        void store.changed(-1)
      })
  } catch {}
  // The request also keeps the worker alive; it stops when idle.
  setInterval(() => {
    if (document.hidden) return
    orca.plugin
      .request('docket.mtime', store.bound ? { root: store.bound } : undefined)
      .then((a) => store.changed(a.mtime, a.board, true))
      .catch(() => {})
  }, POLL_MS)

  // The card that was open comes back with the first paint of the board, not after it, when the
  // same board is still in focus.
  const reopen = await stored(openKey, isOpen, null)
  if (reopen) state.openId = reopen.id
  render()
  // Only the panel has the footer that says whether agents know about the boards.
  if ($('foot')) void store.loadAgents()
  await store.load()
  if (reopen && state.cards && (!state.detail || state.board?.file !== reopen.board)) {
    store.closeDetail()
    save(openKey, null)
  }
}

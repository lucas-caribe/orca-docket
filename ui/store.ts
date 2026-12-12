// The state both surfaces share and every call they make to the worker (src/worker.ts): load,
// open a card, the move, note and close writes, and a card dropped on another column of the tab.
// No DOM here, so the tests drive it in Node.
import { oneAtATime } from './gate'
import { byId, STATUSES, type Card, type Phase, type ProjectPhases, type Status } from './model'
import type {
  AgentsState,
  BoardRef,
  Bound,
  SendChoice,
  SendTarget,
  Started,
  Surface,
  Where,
  WriteResult,
} from '../src/protocol'

/** The worker bridge, `orca.plugin.request` on a page. The replies are the worker's JSON, read by
 * their callers as the types they expect. */
export type Api = {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  request(name: string, input?: unknown, options?: { timeoutMs?: number }): Promise<any>
}

/** How long the page waits for `docket.send` (Orca allows at most 120 s; its default is 30 s). It
 * must exceed the worker's longest path: the CLI read of the card (CLI_TIMEOUT_MS, 45 s), the target
 * recheck (the chat list, ORCA_TIMEOUTS.listMs 15 s, and agents.list) and the chat launch
 * (ORCA_TIMEOUTS.launchMs, 45 s). That is 105 s plus the host call, so the cap is used. A page that
 * gave up sooner would show a timeout while the worker went on, and a resend would start a second agent. */
export const SEND_TIMEOUT_MS = 120_000

export type WriteKind = 'move' | 'note' | 'close'

/** What a drop did: nothing (`same` column, or `refused`: no such card or column, or a write already
 * running), asked for the verdict first (`ask`, a drop on Done), or wrote (`moved`, `failed`). */
export type DropResult = 'same' | 'refused' | 'ask' | 'moved' | 'failed'

export type State = {
  /** The board on screen; null with `cards` set means the workspace has none. */
  board: BoardRef | null
  workspace: Where['workspace']
  cards: Card[] | null
  /** The board's own `updated` stamp, as `docket list --json` prints it. */
  updated: string
  /** A roadmap's phases in order, and the current one; none on the personal board. */
  phases: Phase[]
  current: number | null
  /** A docket board's phases, for each project that has them; none on a roadmap. */
  projects: Record<string, ProjectPhases>
  mtime: number
  loading: boolean
  error: string
  openId: string | null
  detail: Card | null
  pending: WriteKind | null
  closing: boolean
  noteDraft: string
  verdictDraft: string
  /** The statuses this board takes, in column order (a roadmap has no blocked). */
  statuses: Status[]
  /** A dropped card shown in its new column while the write runs. */
  moving: { id: string; to: Status } | null
  /** A card dropped on Done, waiting for its verdict. */
  asking: { id: string; from: Status } | null
  dropVerdict: string
  sending: Sending | null
  sent: Sent | null
  /** Whether agents know about the boards (Orca Docket's Claude skill); null until the worker answers. */
  agents: AgentsState | null
  /** Add or Remove is out. */
  agentsBusy: boolean
  /** Why the last Add or Remove, or the read of the state, failed. */
  agentsError: string
}

/** Send to agent on the open card: the prompt the worker built, its targets in order and the one
 * picked (`choice`, a target's key); `loading` until the preview answers, `pending` while it sends.
 * `surface` is what a new agent starts as (the Chat | CLI switch): the worker's remembered pick, then
 * the person's. */
export type Sending = {
  id: string
  loading: boolean
  pending: boolean
  prompt: string
  targets: SendTarget[]
  choice: string
  surface: Surface
  /** False when Orca's command-line tool was not found: a chat cannot start, so Terminal is used. */
  canChat: boolean
}
/** The last card sent from this detail, and where it went. */
export type Sent = {
  id: string
  target: SendTarget
  terminalId: string | null
  /** What a new agent became, and Orca's reason when a chat fell back to a terminal. */
  started?: Started
}

/** What the page sends for a target: only its id, never its label or the prompt as the target. */
export const choiceOf = (t: SendTarget): SendChoice =>
  t.kind === 'chat'
    ? { kind: 'chat', sessionId: t.sessionId }
    : t.kind === 'agent'
      ? { kind: 'agent', terminalId: t.terminalId }
      : { kind: 'new', workspaceId: t.workspaceId }

export type Store = ReturnType<typeof createStore>

const message = (e: unknown) =>
  e instanceof Error ? e.message : String((e as { message?: unknown } | null)?.message ?? e)

/** `bound`: a tab bound to one board, the root its placeholder holds; it keeps that board whichever
 * workspace has focus. Without it the store follows the focused workspace (the sidebar). */
export function createStore(
  api: Api,
  onChange: () => void = () => {},
  onSwitch: () => void = () => {},
  bound: Bound = {},
) {
  /** Counts Add and Remove presses, so a slower read of the state started before one is dropped. */
  let agentsSeq = 0
  const where: Bound | undefined = bound.root ? { root: bound.root } : undefined
  const state: State = {
    board: null,
    workspace: null,
    cards: null,
    updated: '',
    phases: [],
    current: null,
    projects: {},
    mtime: 0,
    loading: false,
    error: '',
    openId: null,
    detail: null,
    pending: null,
    closing: false,
    noteDraft: '',
    verdictDraft: '',
    statuses: STATUSES,
    moving: null,
    asking: null,
    dropVerdict: '',
    sending: null,
    sent: null,
    agents: null,
    agentsBusy: false,
    agentsError: '',
  }
  const emit = () => onChange()
  /** Sends still out, by board and card: they outlive the preview that started them. */
  const inFlight = new Set<string>()
  const sendKey = (board: string, id: string) => `${board}\n${id}`

  /** The open card whose last full read failed: the next poll reads it again, moved board or not. */
  let staleId: string | null = null

  const resetDetail = () => {
    staleId = null
    reads++
    reading = false
    state.openId = null
    state.detail = null
    state.closing = false
    state.noteDraft = ''
    state.verdictDraft = ''
    state.sending = null
    state.sent = null
  }

  const resetDrop = () => {
    state.asking = null
    state.dropVerdict = ''
  }

  let loads = 0
  /** `docket list`; the open card is taken from the same answer. A slower, older answer is dropped. */
  async function load(opts: { quiet?: boolean } = {}): Promise<void> {
    const seq = ++loads
    if (!opts.quiet) {
      state.loading = true
      emit()
    }
    try {
      const answer = await api.request('docket.list', where)
      if (seq !== loads) return
      const file = answer.board?.file ?? null
      // The focused workspace now shows another board: the open card belonged to the last one.
      if (state.cards && file !== (state.board?.file ?? null)) {
        resetDetail()
        resetDrop()
        onSwitch()
      }
      state.board = answer.board ?? null
      state.workspace = answer.workspace ?? null
      state.cards = answer.cards
      state.statuses = answer.statuses?.length ? answer.statuses : STATUSES
      state.updated = String(answer.updated ?? '')
      state.phases = answer.phases ?? []
      state.current = answer.current ?? null
      state.projects = answer.projects ?? {}
      state.mtime = answer.mtime
      const fresh = state.openId ? byId(answer.cards, state.openId) : undefined
      if (fresh) {
        // A list card may leave out the long fields (a roadmap's what and check, a docket card's check and description): keep the open
        // card's until its own answer comes back.
        const prev = state.detail?.id === fresh.id ? state.detail : null
        state.detail = {
          ...fresh,
          what: fresh.what ?? prev?.what,
          check: fresh.check ?? prev?.check ?? null,
          description: fresh.description ?? prev?.description ?? null,
        }
        void refresh(fresh.id)
      }
    } catch (e) {
      if (seq === loads) await dropIfSwitched(seq)
      throw e
    } finally {
      if (seq === loads) state.loading = false
      emit()
    }
  }

  /** A failed list after the focused workspace moved to another board: the cards on screen belong
   * to the last board, so they go, rather than stay on screen and writable. */
  async function dropIfSwitched(seq: number): Promise<void> {
    const w: Where | null = await api.request('docket.where', where).catch(() => null)
    if (seq !== loads || (w && (w.board?.file ?? null) === (state.board?.file ?? null))) return
    if (state.cards) onSwitch()
    resetDetail()
    resetDrop()
    state.board = w?.board ?? null
    state.workspace = w?.workspace ?? null
    state.cards = null
    state.updated = ''
    state.phases = []
    state.current = null
    state.projects = {}
    state.mtime = 0
  }

  /** Every full read of the open card (`docket.show`) has a number, and a new one supersedes the
   * older ones: closing the detail does too. `reading`: the latest read has not answered yet. */
  let reads = 0
  let reading = false

  /** One full read of card `id` on `board`: its card or its error, or null when the answer no
   * longer applies (a newer read began, the card closed or changed, or the board did). */
  async function readCard(
    id: string,
    board: string | undefined,
  ): Promise<{ card?: Card; error?: unknown } | null> {
    const mine = ++reads
    reading = true
    let out: { card?: Card; error?: unknown }
    try {
      const answer = await api.request('docket.show', board ? { id, board } : { id })
      out = { card: answer?.card as Card | undefined }
    } catch (error) {
      out = { error }
    }
    if (mine !== reads) return null
    reading = false
    return state.openId === id && state.board?.file === board ? out : null
  }

  /** The open card again, in full, after a reload; a failure keeps what shows and marks it stale. */
  async function refresh(id: string): Promise<void> {
    const board = state.board?.file
    if (!board) return
    const r = await readCard(id, board)
    if (!r) return
    if (r.error) {
      staleId = id
      return
    }
    if (!r.card) return
    staleId = null
    state.detail = r.card
    emit()
  }

  /** Runs a read and shows its error; a failed read leaves what is on screen. */
  async function guard(fn: () => Promise<void>): Promise<void> {
    state.error = ''
    try {
      await fn()
    } catch (e) {
      state.error = message(e)
      emit()
    }
  }

  async function open(id: string): Promise<void> {
    if (state.openId !== id) {
      state.noteDraft = ''
      state.verdictDraft = ''
      state.closing = false
      state.sending = null
      state.sent = null
    }
    if (staleId !== id) staleId = null
    state.openId = id
    state.detail = (state.cards && byId(state.cards, id)) ?? null
    emit()
    // A slow answer for a card the person has since left, or from a board no longer shown, is dropped.
    const r = await readCard(id, state.board?.file)
    if (!r) return
    if (r.error) {
      state.error = message(r.error)
      staleId = id
    } else if (r.card) {
      state.detail = r.card
      staleId = null
    }
    emit()
  }

  function closeDetail(): void {
    resetDetail()
    emit()
  }

  type Input = { id: string; board: string; [key: string]: unknown }
  const gate = oneAtATime(
    async (
      kind: WriteKind,
      name: string,
      input: Input,
      done: { wrote: boolean },
      after: () => void,
    ) => {
      state.pending = kind
      state.error = ''
      try {
        const answer = (await api.request(name, input)) as WriteResult
        done.wrote = true
        // A null card means only the read-back failed: the reload below fills it in. A card from a
        // board no longer shown is dropped.
        if (answer.card && state.openId === answer.card.id && state.board?.file === input.board)
          state.detail = answer.card
        after()
      } catch (e) {
        state.error = message(e)
        return
      } finally {
        state.pending = null
      }
      // The write has happened. A failed reload must not read as a failed write, or a retry would
      // send the note twice.
      try {
        await load({ quiet: true })
      } catch (e) {
        state.error = `Saved. Reloading the board failed: ${message(e)}`
      }
    },
    emit,
  )

  /** One write through the worker; resolves true when the CLI took it. A second call while one
   * runs is dropped. */
  async function write(
    kind: WriteKind,
    name: string,
    input: Input,
    after: () => void = () => {},
  ): Promise<boolean> {
    const done = { wrote: false }
    await gate.call(kind, name, input, done, after)
    emit()
    return done.wrote
  }

  /** A dropped card shows in its new column while the write runs, through the same gate as the
   * detail's writes; a failed write puts it back, with the error. */
  async function settle(
    c: Card,
    to: Status,
    kind: 'move' | 'close',
    input: Input,
  ): Promise<DropResult> {
    state.moving = { id: c.id, to }
    emit()
    const ok = await write(kind, kind === 'move' ? 'docket.move' : 'docket.close', input)
    state.moving = null
    // Saved, but the reload after it failed: show the card where the write put it.
    if (ok && state.cards && state.board?.file === input.board)
      state.cards = state.cards.map((x) =>
        x.id === c.id && x.status === c.status ? { ...x, status: to } : x,
      )
    emit()
    return ok ? 'moved' : 'failed'
  }

  /** A card dropped on column `to`; `columns` are the ones on screen. A drop on Done first asks
   * for a verdict, which may be left blank. */
  function drop(id: string, to: Status, columns: readonly Status[]): Promise<DropResult> {
    const c = state.cards ? byId(state.cards, id) : undefined
    const board = state.board?.file
    if (!c || !board) return Promise.resolve('refused')
    if (c.status === to) return Promise.resolve('same')
    if (
      !columns.includes(to) ||
      !state.statuses.includes(to) ||
      gate.busy ||
      state.moving ||
      state.asking
    )
      return Promise.resolve('refused')
    if (to === 'done') {
      state.asking = { id, from: c.status }
      state.dropVerdict = ''
      emit()
      return Promise.resolve('ask')
    }
    return settle(c, to, 'move', { id, status: to, board })
  }

  return {
    state,
    get busy() {
      return gate.busy
    },
    load: (opts?: { quiet?: boolean }) => guard(() => load(opts)),
    open,
    closeDetail,
    /** The root a bound tab shows, or null when the store follows the focused workspace. */
    bound: where?.root ?? null,
    /** Reload when the board file moved since the last load, or the focused workspace shows
     * another board; the event and the poll both come here. `own`: the answer to this store's own
     * poll, which for a bound tab names its root's board now. A bound tab ignores broadcasts about
     * other boards, but follows its own poll onto the board its root has now. */
    changed(mtime: number, board?: string | null, own: boolean = false): Promise<void> {
      if (where && !own && state.board && board !== undefined && board !== state.board.file)
        return Promise.resolve()
      const moved =
        mtime !== state.mtime || (board !== undefined && board !== (state.board?.file ?? null))
      if (moved) return guard(() => load({ quiet: true }))
      return staleId && staleId === state.openId && !reading ? refresh(staleId) : Promise.resolve()
    },
    /** Whether agents know about the boards, from the worker. */
    async loadAgents(): Promise<void> {
      const seq = agentsSeq
      try {
        const got = (await api.request('docket.agents')) as AgentsState
        // An Add or Remove that started since this read began has the newer answer.
        if (seq !== agentsSeq) return
        state.agents = got
        state.agentsError = ''
      } catch (e) {
        if (seq !== agentsSeq) return
        state.agentsError = message(e)
      }
      emit()
    },
    /** Add (`on`) or Remove the skill that tells agents about the boards; one at a time. */
    async setAgents(on: boolean): Promise<void> {
      if (state.agentsBusy) return
      agentsSeq++
      state.agentsBusy = true
      state.agentsError = ''
      emit()
      try {
        state.agents = (await api.request('docket.setAgents', { on })) as AgentsState
      } catch (e) {
        state.agentsError = message(e)
      } finally {
        state.agentsBusy = false
        emit()
      }
    },
    /** Create board here: `docket init` in the focused workspace's folder, then show it. */
    init(): Promise<void> {
      return guard(async () => {
        state.loading = true
        emit()
        try {
          await api.request('docket.init')
        } finally {
          state.loading = false
        }
        await load({ quiet: true })
      })
    },
    move(status: Status): Promise<boolean> {
      const c = state.detail
      const b = state.board?.file
      if (!c || !b || c.status === status || !state.statuses.includes(status) || gate.busy)
        return Promise.resolve(false)
      return write('move', 'docket.move', { id: c.id, status, board: b })
    },
    note(): Promise<boolean> {
      const c = state.detail
      const b = state.board?.file
      if (!c || !b || !state.noteDraft.trim() || gate.busy) return Promise.resolve(false)
      return write(
        'note',
        'docket.note',
        { id: c.id, text: state.noteDraft, board: b },
        () => (state.noteDraft = ''),
      )
    },
    close(): Promise<boolean> {
      const c = state.detail
      const b = state.board?.file
      if (!c || !b || gate.busy) return Promise.resolve(false)
      return write(
        'close',
        'docket.close',
        { id: c.id, verdict: state.verdictDraft, board: b },
        () => {
          state.verdictDraft = ''
          state.closing = false
        },
      )
    },
    drop,
    /** Send to agent: opens the preview of the open card (the worker's prompt and targets). A card
     * whose send is still out opens it pending, so it cannot go out twice. */
    async startSend(): Promise<void> {
      const c = state.detail
      const board = state.board?.file
      if (!c || !board || state.sending) return
      state.closing = false
      state.error = ''
      const sending: Sending = {
        id: c.id,
        loading: true,
        pending: inFlight.has(sendKey(board, c.id)),
        prompt: '',
        targets: [],
        choice: '',
        surface: 'chat',
        canChat: true,
      }
      state.sending = sending
      emit()
      try {
        const answer = await api.request('docket.sendPreview', { id: c.id, board })
        if (state.sending !== sending) return
        sending.prompt = String(answer.prompt ?? '')
        sending.targets = answer.targets ?? []
        sending.choice = sending.targets[0]?.key ?? ''
        // Without Orca's command line a chat cannot start: the preview uses Terminal, unsaved.
        sending.canChat = answer.canChat !== false
        sending.surface = !sending.canChat || answer.surface === 'terminal' ? 'terminal' : 'chat'
      } catch (e) {
        if (state.sending !== sending) return
        state.sending = null
        state.error = message(e)
      } finally {
        sending.loading = false
        // The send that was out may have settled while the preview loaded.
        sending.pending = inFlight.has(sendKey(board, c.id))
        emit()
      }
    },
    pickTarget(key: string): void {
      if (state.sending?.targets.some((t) => t.key === key)) state.sending.choice = key
      emit()
    },
    /** The Chat | CLI switch: applies to this send at once and asks the worker to remember it. A failed
     * save is not shown: the pick still goes with this send. */
    pickSurface(surface: Surface): void {
      const s = state.sending
      if (!s || s.pending || (surface !== 'chat' && surface !== 'terminal')) return
      if (surface === 'chat' && !s.canChat) return
      s.surface = surface
      emit()
      api.request('docket.setSurface', { surface }).catch(() => {})
    },
    /** Closes the preview; not while its send is in flight, so the card cannot go out twice. */
    cancelSend(): boolean {
      if (state.sending?.pending) return false
      state.sending = null
      emit()
      return true
    },
    /** Sends the open card to the picked target; resolves true once the worker sent it. The card
     * itself does not change: the agent that takes it moves it and notes on it. */
    async send(): Promise<boolean> {
      const s = state.sending
      const board = state.board?.file
      const target = s?.targets.find((t) => t.key === s.choice)
      if (!s || !board || !target || s.loading || s.pending) return false
      // Kept apart from the preview: closing the detail and opening the card again does not let a
      // second send of it out while the first is.
      const key = sendKey(board, s.id)
      if (inFlight.has(key)) return false
      inFlight.add(key)
      s.pending = true
      state.error = ''
      emit()
      try {
        const answer = await api.request(
          'docket.send',
          {
            id: s.id,
            board,
            target: choiceOf(target),
            prompt: s.prompt,
            ...(target.kind === 'new' ? { surface: s.surface } : {}),
          },
          { timeoutMs: SEND_TIMEOUT_MS },
        )
        if (state.sending === s) {
          state.sending = null
          state.sent = {
            id: s.id,
            target: answer.target ?? target,
            terminalId: answer.terminalId ?? null,
            ...(answer.started ? { started: answer.started } : {}),
          }
        }
        return true
      } catch (e) {
        // Only the detail that sent shows its error; one opened since has its own.
        // The page gave up waiting, but the worker may have gone on: never Orca's bare timeout text.
        const lost =
          (e as { code?: unknown } | null)?.code === 'timeout' || /timed? ?out/i.test(message(e))
        const said = lost
          ? 'Orca did not hear back in time: the card may have been sent. Look at the target before sending it again.'
          : message(e)
        if (state.sending === s) state.error = said
        // The worker refused or failed: show the targets as Orca lists them now, and the prompt as
        // the card reads now, for the person to pick again.
        try {
          const fresh = await api.request('docket.sendPreview', { id: s.id, board })
          if (state.sending === s) {
            s.prompt = String(fresh.prompt ?? '')
            s.targets = fresh.targets ?? []
            if (!s.targets.some((t) => t.key === s.choice)) s.choice = s.targets[0]?.key ?? ''
            // Availability follows Orca now. Without a chat the screen shows Terminal (unsaved);
            // otherwise the pick on screen stays, never the stored one.
            s.canChat = fresh.canChat !== false
            if (!s.canChat && s.surface === 'chat') s.surface = 'terminal'
          }
        } catch {}
        return false
      } finally {
        inFlight.delete(key)
        s.pending = false
        // A preview of the same card opened while this one was out can send again now.
        if (
          state.sending &&
          state.sending !== s &&
          state.sending.id === s.id &&
          state.board?.file === board
        )
          state.sending.pending = false
        emit()
      }
    },
    /** Shows the terminal the last card went to. */
    showAgent(): Promise<void> {
      const t = state.sent?.terminalId
      return t ? guard(() => api.request('docket.showAgent', { terminalId: t })) : Promise.resolve()
    },
    dismissSent(): void {
      state.sent = null
      emit()
    },
    /** Closes the card waiting on Done with the verdict typed for it, if any. */
    confirmDrop(): Promise<DropResult> {
      const a = state.asking
      const board = state.board?.file
      const c = a && state.cards ? byId(state.cards, a.id) : undefined
      if (!a || !board || gate.busy) return Promise.resolve('refused')
      const verdict = state.dropVerdict
      resetDrop()
      if (!c || c.status === 'done') return Promise.resolve('refused')
      return settle(c, 'done', 'close', { id: c.id, verdict, board })
    },
    /** Esc on the verdict: the card stays where it was. */
    cancelDrop(): void {
      resetDrop()
      emit()
    },
  }
}

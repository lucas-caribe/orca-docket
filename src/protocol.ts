// The page <-> worker contract, declared once: ui/ (the sidebar and the tab) and src/worker.ts both read it.
export {}

export type Status = 'pending' | 'progress' | 'review' | 'blocked' | 'done' | 'archived'

export interface Note {
  at: string
  text: string
}

/** One card, as `docket list --json` and `docket show --json` print it. */
export interface Card {
  id: string
  project: string
  title: string
  /** Markdown: what the work is and why. Absent on a card without one. */
  description?: string | null
  status: Status
  model: string | null
  ref: string | null
  repo: string | null
  deps: string[]
  check: string | null
  parent: string | null
  notes: Note[]
  verdict: string | null
  /** Set only by a roadmap board (src/roadmap.ts): the card's description, area, size and specs. */
  what?: string | null
  area?: string | null
  size?: string | null
  specs?: string[]
  /** The number of the phase the card belongs to (see `Phase`): a roadmap card always has one, a
   * docket card only when its project has phases and the card is tagged. */
  phase?: number
}

/** One phase of a roadmap, or of a project on a docket board, in order. A board or project
 * without phases has none. */
export interface Phase {
  n: number
  name: string
}

/** A project's phases on a docket board, in the shape a roadmap board carries its own. */
export interface ProjectPhases {
  phases: Phase[]
  current: number | null
}

/** A board the worker resolved. `file` names it in every later request: the board's file in the
 * store, or a roadmap's roadmap/board.js. `root` is the registered folder or the roadmap repo;
 * `name` the registry's name for it, or the roadmap repo's folder name. */
export interface BoardRef {
  file: string
  name: string
  root: string
  /** A docket board (the CLI's) or a roadmap repo's; only a docket card goes to an agent. */
  kind: 'docket' | 'roadmap'
}

/** What a tab bound to one board sends: the root its placeholder holds. The worker accepts only a
 * registered folder, or a roadmap repo that is one of Orca's local workspaces. */
export interface Bound {
  root?: string
}

/** Which board the pages show: the bound one, else the one of the focused workspace. A workspace on
 * another host (`local` false) has none: boards are local files. `repo` is the name of the repo the
 * focused workspace's folder belongs to (a worktree names the repo it was made from, a folder outside
 * git its own name); `folder` the workspace's first folder below its board's root (none at the root
 * itself). The panel picks a project from both (ui/model.ts projectForWorkspace). Null for a bound
 * tab and for a workspace on another host. */
export interface Where {
  board: BoardRef | null
  workspace: {
    name: string
    root: string
    local: boolean
    repo: string | null
    folder?: string | null
  } | null
}

/** What a write answers. `card` is null when the write went through but reading it back failed: reload. */
export interface WriteResult {
  card: Card | null
  mtime: number | null
}

/** Where Send to agent can put a card, always in the focused workspace: an Orca chat there, idle or
 * working (`chat`: a working one queues the prompt behind its turn), a terminal agent there at its
 * prompt (`agent`), or a new agent started there (`new`). */
export type SendTarget =
  | {
      kind: 'chat'
      key: string
      sessionId: string
      state: 'idle' | 'working'
      workspaceId: string
      workspace: string
      label: string
    }
  | {
      kind: 'agent'
      key: string
      terminalId: string
      workspaceId: string
      workspace: string
      label: string
    }
  | { kind: 'new'; key: string; workspaceId: string; workspace: string; label: string }

/** The target a page picks: only its id; the worker checks it against what Orca lists now. */
export type SendChoice =
  | { kind: 'chat'; sessionId: string }
  | { kind: 'agent'; terminalId: string }
  | { kind: 'new'; workspaceId: string }

/** What a new agent starts as: an Orca chat, or Claude in a terminal (Orca's Chat | CLI choice). */
export type Surface = 'chat' | 'terminal'

/** What a new agent became: the surface it started on, Orca's reason when a chat was asked for and a
 * terminal started (`why`), and whether the prompt reached it: `delivered`, `pending` (a terminal the
 * host launched: Orca types the prompt once the agent is ready, and never confirms it), `unconfirmed`
 * (Orca could not confirm it arrived) or `not-delivered`. `warning` is Orca's own note, if any. */
export type Started = {
  surface: Surface
  why: string | null
  delivery: 'delivered' | 'pending' | 'unconfirmed' | 'not-delivered'
  warning: string | null
}

/** Whether agents know about the boards (`docket.agents`). */
export type AgentsState = { on: boolean; problem: string | null }

declare module 'orca' {
  interface PluginRequests {
    /** The board of `root` (a bound tab), else of the focused workspace, without reading it. */
    'docket.where': { input: Bound | undefined; output: Where }
    /** Every card of the board of `root` or of the focused workspace, archived included (`docket list
     * --json -a`), with the board file's mtime; no cards and `board: null` when the workspace has no board.
     * `phases` and `current` belong to a roadmap board; `projects` to a docket board, for each project with phases. */
    'docket.list': {
      input: Bound | undefined
      output: {
        updated: string
        phases?: Phase[]
        current?: number | null
        projects?: Record<string, ProjectPhases>
        cards: Card[]
        mtime: number
        board: BoardRef | null
        workspace: Where['workspace']
        statuses: Status[]
      }
    }
    /** One card (`docket show <id> --json`) of `board`, or of the focused workspace's board. */
    'docket.show': { input: { id: string; board?: string }; output: { card: Card } }
    // The writes name the board they target (a `file` the worker gave); any other path is refused.
    /** `docket move <id> <status>`; answers the card as it is after the write. */
    'docket.move': { input: { id: string; status: Status; board: string }; output: WriteResult }
    /** `docket note <id> <text>`. The text reaches the CLI verbatim. */
    'docket.note': { input: { id: string; text: string; board: string }; output: WriteResult }
    /** `docket close <id> [<verdict>]`: appends the verdict, if any (it may be blank), and moves the card to done. */
    'docket.close': { input: { id: string; verdict: string; board: string }; output: WriteResult }
    /** `docket init` in the focused workspace's folder, when no registered folder holds it. */
    'docket.init': { output: { board: BoardRef } }
    /** Opens the board in a tab on the placeholder in the focused workspace's own folder, creating the board first when none exists (the panel's open-tab button). */
    'docket.openTab': { input: undefined; output: { opened: true; workspaceId: string } }
    /** Send to agent, before sending: the prompt the worker builds from card `id` of `board` (a board it
     * resolved), and the targets in the focused workspace as Orca lists them now. `surface` is the
     * remembered pick; `canChat` is false when Orca's command-line tool was not found, so no chat can start. */
    'docket.sendPreview': {
      input: { id: string; board: string }
      output: { prompt: string; targets: SendTarget[]; surface: Surface; canChat: boolean }
    }
    /** Remembers what a new agent starts as, for the next preview; anything but a surface is refused. */
    'docket.setSurface': { input: { surface: Surface }; output: { surface: Surface } }
    /** Sends card `id` to `target`. The worker builds the prompt again and sends it only when it is the
     * `prompt` the page previewed; the page's text itself never reaches a terminal. No card changes.
     * `surface` is what a `new` target starts as (the one the page showed; required for `new`, ignored
     * otherwise). `terminalId` names the terminal it went to; null for a chat, which has none.
     * `started` says what a `new` target became: `terminal` also when a chat was asked for and Orca
     * fell back to a terminal, then `why` holds Orca's reason (else null); `delivery` says whether the
     * prompt is known to have arrived. */
    'docket.send': {
      input: { id: string; board: string; target: SendChoice; prompt: string; surface?: Surface }
      output: {
        target: SendTarget
        terminalId: string | null
        started?: Started
      }
    }
    /** Shows the terminal of an agent this worker sent a card to. */
    'docket.showAgent': { input: { terminalId: string }; output: { focused: boolean } }
    /** Whether agents know about the boards: Orca Docket's Claude skill is in place. `problem`: what
     * stands at the skill's path instead, which Orca Docket never writes over or removes. */
    'docket.agents': { input: undefined; output: AgentsState }
    /** Add (`on: true`) or Remove the Claude skill; Remove is kept, so a restart does not add it back. */
    'docket.setAgents': { input: { on: boolean }; output: AgentsState }
    /** The board file's mtime in ms and which board that is; also keeps the worker running while a page is open. */
    'docket.mtime': { input: Bound | undefined; output: { mtime: number; board: string | null } }
  }
  interface PluginPanelEvents {
    /** Posted when the board file's mtime moves or the focused workspace's board changes. */
    'docket.changed': { mtime: number; board: string | null }
  }
}

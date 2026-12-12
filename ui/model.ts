// What both surfaces compute from the cards: filters, tabs, groups, the done cap, dependencies and
// progress. Pure functions, so the tests run them in Node.
import type { Card, Phase, ProjectPhases, Status } from '../src/protocol'

export type { Card, Note, Phase, ProjectPhases, Status } from '../src/protocol'

/** Board order: the kanban's columns, then archived. */
export const STATUSES: Status[] = ['pending', 'progress', 'review', 'blocked', 'done', 'archived']
export const COLUMNS: Status[] = ['pending', 'progress', 'review', 'blocked', 'done']

export const STATUS_LABEL: Record<Status, string> = {
  pending: 'Pending',
  progress: 'In progress',
  review: 'In review',
  blocked: 'Blocked',
  done: 'Done',
  archived: 'Archived',
}

/** Short names for the detail's status control, where six choices share a narrow row. */
export const STATUS_SHORT: Record<Status, string> = {
  pending: 'Pending',
  progress: 'Progress',
  review: 'Review',
  blocked: 'Blocked',
  done: 'Done',
  archived: 'Archived',
}

/** Done and archived are long; a group or column shows this many until "show all". */
export const DONE_LIMIT = 20

export type Tab = 'active' | 'next' | 'done' | 'all'
export const TABS: { id: Tab; label: string; statuses: Status[] }[] = [
  { id: 'active', label: 'Active', statuses: ['progress', 'review', 'blocked'] },
  { id: 'next', label: 'Next', statuses: ['pending'] },
  { id: 'done', label: 'Done', statuses: ['done'] },
  { id: 'all', label: 'All', statuses: STATUSES },
]
export const isTab = (value: unknown): value is Tab => TABS.some((t) => t.id === value)

/** The date of a card's newest note, `YYYY-MM-DD HH:MM`, or '' without notes. */
export const lastAt = (c: Card): string => c.notes[c.notes.length - 1]?.at ?? ''

/** Newest last-note date first; cards with equal dates keep the newest file position first. */
export function newest(list: readonly Card[]): Card[] {
  return [...list]
    .reverse()
    .sort((a, b) => (lastAt(a) < lastAt(b) ? 1 : lastAt(a) > lastAt(b) ? -1 : 0))
}

/** What a done or archived group shows: the newest `DONE_LIMIT` by last-note date, or all of them. */
export function capped(
  status: Status,
  list: readonly Card[],
  showAll: boolean,
): { shown: Card[]; hidden: number } {
  if (status !== 'done' && status !== 'archived') return { shown: [...list], hidden: 0 }
  const ordered = newest(list)
  const shown = showAll ? ordered : ordered.slice(0, DONE_LIMIT)
  return { shown, hidden: ordered.length - shown.length }
}

export const byId = (all: readonly Card[], id: string): Card | undefined =>
  all.find((c) => c.id === id)

/** Dependencies not done yet; an id the board does not know counts as not done. */
export const unmetDeps = (all: readonly Card[], c: Card): string[] =>
  c.deps.filter((d) => byId(all, d)?.status !== 'done')

export function matches(c: Card, query: string): boolean {
  const q = query.trim().toLowerCase()
  if (!q) return true
  return [c.id, c.title, c.description, c.ref, c.repo, c.model, c.project].some((v) =>
    v?.toLowerCase().includes(q),
  )
}

export const inProject = (cards: readonly Card[], project: string): Card[] =>
  cards.filter((c) => !project || c.project === project)

export const projectsOf = (cards: readonly Card[]): string[] =>
  [...new Set(cards.map((c) => c.project))].sort()

/** The repos a card names: its `repo` field, comma separated, compared without case. */
export const reposOf = (c: Card): string[] =>
  (c.repo ?? '')
    .split(',')
    .map((r) => r.trim().toLowerCase())
    .filter(Boolean)

/** The project a workspace follows: the one whose cards name `repo` most often. `tied` lists the
 * projects that share the top count when no single one has it; no card naming the repo leaves both
 * empty. Every card counts, done and archived ones too. */
export function projectForRepo(
  cards: readonly Card[],
  repo: string | null | undefined,
): { project: string | null; tied: string[] } {
  const want = repo?.trim().toLowerCase()
  if (!want) return { project: null, tied: [] }
  const counts = new Map<string, number>()
  for (const c of cards)
    if (reposOf(c).includes(want)) counts.set(c.project, (counts.get(c.project) ?? 0) + 1)
  const top = Math.max(0, ...counts.values())
  const best = [...counts]
    .filter(([, n]) => n === top && n > 0)
    .map(([p]) => p)
    .sort()
  return best.length === 1 ? { project: best[0], tied: [] } : { project: null, tied: best }
}

/** The family a repo name belongs to: the part before its first dash (`site` of site-backend). */
export const familyOf = (repo: string): string => repo.trim().toLowerCase().split('-')[0]

/** Which signal picked a workspace's project: the folder below the board's root, the repo the
 * workspace belongs to, or that repo's family. */
export type FollowSignal = 'folder' | 'repo' | 'family'

/** The project a focused workspace follows, from these signals, strongest first; the first that
 * names exactly one project picks it:
 * 1. `folder`: the workspace's first folder below the board's root (studio/projects/<pantry>/pantry-workspace)
 *    is the name of a project;
 * 2. `repo`: the project whose cards name the workspace's repo most often (a tie names none);
 * 3. `family`: the repo's family (`pantry` of pantry-workspace) is a project's name, or the family of
 *    repos that project's cards name (web's site-backend makes site-workspace web's).
 * None: no pick, with `tied` naming the projects the repo named equally often. */
export function projectForWorkspace(
  cards: readonly Card[],
  ws: { folder: string | null; repo: string | null },
): { project: string | null; tied: string[]; by: FollowSignal | null } {
  const projects = projectsOf(cards)
  const folder = ws.folder?.trim().toLowerCase()
  const named = folder ? projects.filter((p) => p.toLowerCase() === folder) : []
  if (named.length === 1) return { project: named[0], tied: [], by: 'folder' }
  const byRepo = projectForRepo(cards, ws.repo)
  if (byRepo.project) return { ...byRepo, by: 'repo' }
  const family = ws.repo ? familyOf(ws.repo) : ''
  if (family) {
    const kin = new Set(projects.filter((p) => p.toLowerCase() === family))
    for (const c of cards) if (reposOf(c).some((r) => familyOf(r) === family)) kin.add(c.project)
    if (kin.size === 1) return { project: [...kin][0], tied: [], by: 'family' }
  }
  return { project: null, tied: byRepo.tied, by: null }
}

export function countBy(cards: readonly Card[]): Record<Status, number> {
  const n = { pending: 0, progress: 0, review: 0, blocked: 0, done: 0, archived: 0 }
  for (const c of cards) n[c.status]++
  return n
}

/** Progress of the cards in scope: archived ones are shelved, so they count in neither part. */
export function progress(cards: readonly Card[]): {
  done: number
  total: number
  percent: number
  counts: Record<Status, number>
} {
  const counts = countBy(cards)
  const total = cards.length - counts.archived
  const done = counts.done
  return { done, total, percent: total ? Math.round((done / total) * 100) : 0, counts }
}

/** The status order of the progress bar and its legend: finished work first, waiting work last. */
export const BAR_ORDER: Status[] = ['done', 'review', 'progress', 'blocked', 'pending']

/** One of eight project colours, stable for a name. */
export function projectHue(name: string): number {
  let h = 0
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0
  return h % 8
}

/** A note date as people read it: `Today 15:56`, `Yesterday 09:10`, `Dec 9 15:56`, `Dec 9 2025 15:56`. */
export function friendlyDate(at: string, now = new Date()): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?: (\d{2}:\d{2}))?/.exec(at)
  if (!m) return at
  const [, y, mo, d, time = ''] = m
  const date = new Date(Number(y), Number(mo) - 1, Number(d))
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const days = Math.round((today.getTime() - date.getTime()) / 86_400_000)
  const month = date.toLocaleString('en-US', { month: 'short' })
  const day =
    days === 0
      ? 'Today'
      : days === 1
        ? 'Yesterday'
        : `${month} ${Number(d)}${date.getFullYear() === now.getFullYear() ? '' : ` ${y}`}`
  return time ? `${day} ${time}` : day
}

/** The tab's columns: the board's own statuses in order, archived only while the toggle shows it. */
export const boardColumns = (statuses: readonly Status[], archived: boolean): Status[] =>
  statuses.filter((s) => s !== 'archived' || archived)

/** The column beside `from`, for Shift+Left and Shift+Right; null at either end or off the board. */
export function neighbour(columns: readonly Status[], from: Status, step: -1 | 1): Status | null {
  const i = columns.indexOf(from)
  return i < 0 ? null : (columns[i + step] ?? null)
}

/** The collapsed groups (sidebar) or columns (tab) of each board, by board file: what storage keeps
 * per surface. */
export type Collapsed = Record<string, Status[]>

export const isCollapsed = (value: unknown): value is Collapsed =>
  !!value &&
  typeof value === 'object' &&
  !Array.isArray(value) &&
  Object.values(value).every((v) => Array.isArray(v) && v.every((s) => STATUSES.includes(s)))

export const collapsedOf = (map: Collapsed, board: string | null | undefined): Set<Status> =>
  new Set(board ? (map[board] ?? []) : [])

/** `map` with `status` of `board` flipped; a board with nothing collapsed drops out. */
export function toggleCollapsed(map: Collapsed, board: string, status: Status): Collapsed {
  const now = collapsedOf(map, board)
  if (now.has(status)) now.delete(status)
  else now.add(status)
  const next = { ...map }
  if (now.size) next[board] = STATUSES.filter((s) => now.has(s))
  else delete next[board]
  return next
}

/** A phase step's state: every card done or archived, the roadmap's current phase, or not started. */
export type PhaseState = 'done' | 'current' | 'todo'
export interface PhaseStep extends Phase {
  state: PhaseState
  done: number
  total: number
  percent: number
}

export const PHASE_STATE_LABEL: Record<PhaseState, string> = {
  done: 'Done',
  current: 'Current',
  todo: 'Not started',
}

export const inPhase = (cards: readonly Card[], n: number): Card[] =>
  cards.filter((c) => c.phase === n)

/** The steps of the phase row, in the roadmap's order. The current phase is current even when its
 * cards are all done; any other phase is done once it has cards and each is done or archived. */
export function phaseSteps(
  phases: readonly Phase[],
  current: number | null,
  cards: readonly Card[],
): PhaseStep[] {
  return phases.map((p) => {
    const mine = inPhase(cards, p.n)
    const { done, total, percent } = progress(mine)
    const finished =
      mine.length > 0 && mine.every((c) => c.status === 'done' || c.status === 'archived')
    return {
      ...p,
      state: p.n === current ? 'current' : finished ? 'done' : 'todo',
      done,
      total,
      percent,
    }
  })
}

/** What a board shows: one phase (its number) or every phase. */
export type PhaseChoice = number | 'all'

/** The remembered choices, by board file. */
export type PhaseChoices = Record<string, PhaseChoice>

export const isPhaseChoices = (v: unknown): v is PhaseChoices =>
  !!v &&
  typeof v === 'object' &&
  !Array.isArray(v) &&
  Object.values(v).every((x) => x === 'all' || (typeof x === 'number' && Number.isInteger(x)))

/** The phase a board opens on: the current one, else the first; null when the board has no phases. */
export const defaultPhase = (phases: readonly Phase[], current: number | null): number | null =>
  phases.some((p) => p.n === current) ? current : (phases[0]?.n ?? null)

/** The choice in force: the remembered one while the board still has that phase, else the default.
 * Null when the board has no phases (the personal board: no step row, no filter). */
export function phaseChoice(
  phases: readonly Phase[],
  current: number | null,
  remembered: PhaseChoice | undefined,
): PhaseChoice | null {
  if (!phases.length) return null
  if (remembered === 'all') return 'all'
  if (remembered !== undefined && phases.some((p) => p.n === remembered)) return remembered
  return defaultPhase(phases, current)
}

/** The board name's toggle: from a phase to every phase, from every phase back to the default. */
export const toggleAllPhases = (
  choice: PhaseChoice,
  phases: readonly Phase[],
  current: number | null,
): PhaseChoice => (choice === 'all' ? (defaultPhase(phases, current) ?? 'all') : 'all')

/** The step beside `from` for the arrow keys; stays at either end. */
export function stepBeside(
  phases: readonly Phase[],
  from: number,
  key: 'ArrowLeft' | 'ArrowRight' | 'Home' | 'End',
): number {
  const i = phases.findIndex((p) => p.n === from)
  const to =
    key === 'Home' ? 0 : key === 'End' ? phases.length - 1 : i + (key === 'ArrowLeft' ? -1 : 1)
  return phases[Math.max(0, Math.min(phases.length - 1, to))]?.n ?? from
}

/** The phases on show and the key their choice is remembered under. A roadmap board is one project:
 * its own phases, kept by its file. On a docket board they are the phases of the project in view (the
 * picked one, or the board's only project), kept by file and project; with every project of several
 * in view, or a project without phases, there are none. `project` names whose cards the steps count. */
export interface PhasesInView {
  phases: Phase[]
  current: number | null
  key: string
  project: string
}
export function phasesInView(
  board: {
    phases: readonly Phase[]
    current: number | null
    projects: Readonly<Record<string, ProjectPhases>>
  },
  file: string,
  cards: readonly Card[],
  picked: string,
): PhasesInView {
  if (board.phases.length)
    return { phases: [...board.phases], current: board.current, key: file, project: '' }
  const all = projectsOf(cards)
  const project = picked || (all.length === 1 ? all[0] : '')
  // Own keys only: a project named like an Object.prototype member (constructor) has no phases.
  const own =
    project && Object.hasOwn(board.projects, project) ? board.projects[project] : undefined
  if (!own?.phases.length) return { phases: [], current: null, key: file, project: '' }
  return { phases: [...own.phases], current: own.current, key: `${file}#${project}`, project }
}

/** The phase a card counts in: its own. On a docket project with phases a card without one counts in
 * the phase the project opens on (the current one, else the first), so no card drops out of view. */
export const phaseOf = (c: Card, v: PhasesInView): number | undefined =>
  c.phase ??
  (v.project && c.project === v.project
    ? (defaultPhase(v.phases, v.current) ?? undefined)
    : undefined)

/** `cards` with each one's phase as it counts (see phaseOf), for the steps' states and counts. */
export const placed = (cards: readonly Card[], v: PhasesInView): Card[] =>
  cards.map((c) => (c.phase != null ? c : { ...c, phase: phaseOf(c, v) }))

/** `choices` with `choice` remembered for `board`. */
export const rememberPhase = (
  choices: PhaseChoices,
  board: string,
  choice: PhaseChoice,
): PhaseChoices => ({ ...choices, [board]: choice })

/** The root a tab placeholder names (`{ "root": "/abs/path" }`), or undefined for any other text. */
export function rootOfPlaceholder(text: string): string | undefined {
  try {
    const root = JSON.parse(text)?.root
    return typeof root === 'string' && root.startsWith('/') ? root : undefined
  } catch {
    return undefined
  }
}

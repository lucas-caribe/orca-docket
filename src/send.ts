// Send to agent: the prompt the worker builds from a card it read itself, and the targets it offers
// in the focused workspace. Pure functions of what Orca and the CLI answered, so the tests drive them directly.
import { accessSync, constants, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, isAbsolute, join } from 'node:path'
import type { SendTarget, Started, Surface } from './protocol'
/** The agent a new target starts. Orca's host API names no default agent, so the label says which. */
export const NEW_AGENT = { id: 'claude', name: 'Claude' }
/** One line: a terminal takes a newline as Enter, and a control character as a key. */
const oneLine = (s: string): string =>
  s
    .replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, ' ')
    .replace(/ {2,}/g, ' ')
    .trim()

const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/
/** A path a shell reads as one plain word: no space, quote, `$`, backtick or other metacharacter. */
const PLAIN_PATH = /^~?[A-Za-z0-9._/+@-]+$/

/** The CLI path as the prompt shows it: the home folder as `~`. */
export function shownPath(cli: string, home: string = homedir()): string {
  const h = home.replace(/\/+$/, '')
  return h && cli.startsWith(`${h}/`) ? `~${cli.slice(h.length)}` : cli
}

/** One line: `Board card <id>:`, the guide to run (`<cli> prime`), the command that shows the card,
 * and the workflow (progress when starting, notes, review when reporting). Only values the worker
 * resolved go in (the card id it found on the board, the board's registry name, the CLI it runs),
 * never card text: a session that dropped to a shell while Orca still lists it as an agent runs
 * nothing of the card's. */
export function buildPrompt(id: string, board: string, cli: string, store?: string): string {
  if (!NAME.test(id)) throw new Error(`Invalid card id: ${id}`)
  if (!NAME.test(board)) throw new Error(`Invalid board name: ${board}`)
  if (!PLAIN_PATH.test(cli))
    throw new Error(`The docket CLI path ${cli} has characters a prompt cannot carry as one word`)
  // A store other than the default (DOCKET_HOME) is named in the command, as an absolute path.
  if (store !== undefined && (!isAbsolute(store) || !PLAIN_PATH.test(store)))
    throw new Error(
      `The board store ${store} must be an absolute path a prompt can carry as one word`,
    )
  const env = store === undefined ? '' : `DOCKET_HOME=${store} `
  return `Board card ${id}: first run ${env}${cli} prime and follow it, then ${env}${cli} --board ${board} show ${id} for the details. Move the card to progress when you start, note what you do as you go, and move it to review when you report back.`
}

export type Ws = { id: string; name: string; path: string }
/** An agent `agents.list` answers, in workspace `ws`. */
export type Running = {
  ws: Ws
  terminalId: string | null
  title: string | null
  agent: string | null
  state: string
}

/** Only an agent at its prompt takes a message: one that is working may be mid-turn, and a blocked
 * or waiting one may be showing a permission question that a typed line would answer. */
export const takesPrompt = (a: Running): a is Running & { terminalId: string } =>
  a.state === 'done' && !!a.terminalId

const folderOf = (ws: Ws) => basename(ws.path.replace(/\/+$/, ''))
/** A workspace as a person tells it apart: its folder, and Orca's name for it when that differs
 * (many worktrees are named after their branch, such as master). */
export const wsLabel = (ws: Ws): string =>
  ws.name && ws.name !== folderOf(ws) ? `${folderOf(ws)} · ${oneLine(ws.name)}` : folderOf(ws)

/** An agent as `orca agent list --json` lists it: a chat (`kind: 'chat'`) or a terminal agent. */
export type CliAgent = {
  orcaSessionId: string | null
  kind: string
  state: string
  worktreeId: string | null
  hostId: string | null
  title: string | null
  agent: string | null
  updatedAt: number | null
}

/** An Orca session id: a UUID, or `claude_<hex>_…` and the like. It goes to the CLI after the
 * `orca_session_id:` prefix, so it never reads as an option; it is still kept to plain characters. */
const SESSION = /^[A-Za-z0-9][A-Za-z0-9_-]{0,199}$/
const text = (v: unknown): string | null => (typeof v === 'string' ? v : null)

/** The agents of `orca agent list --json` (`{ ok, result: { agents } }`); anything else is an error. */
export function parseAgentList(stdout: string): CliAgent[] {
  let data: { ok?: boolean; error?: unknown; result?: { agents?: unknown } } | null
  try {
    data = JSON.parse(stdout)
  } catch {
    throw new Error('orca agent list did not answer JSON')
  }
  if (data?.ok === false) throw new Error(cliError(data) ?? 'orca agent list failed')
  const agents = data?.result?.agents
  if (!Array.isArray(agents)) throw new Error('orca agent list answered no agents list')
  return agents
    .filter((a: unknown): a is Record<string, unknown> => !!a && typeof a === 'object')
    .map((a) => ({
      orcaSessionId: text(a.orcaSessionId),
      kind: String(a.kind),
      state: String(a.state),
      worktreeId: text(a.worktreeId),
      hostId: text(a.hostId),
      title: text(a.title),
      agent: text(a.agent),
      updatedAt: typeof a.updatedAt === 'number' ? a.updatedAt : null,
    }))
}

/** The message of an `{ ok: false, error }` answer of the Orca CLI, when it has one. */
export function cliError(data: unknown): string | null {
  const e = (data as { error?: unknown } | null)?.error as
    string | { message?: unknown } | undefined
  return typeof e === 'string' ? e : typeof e?.message === 'string' ? e.message : null
}

/** A chat takes a prompt when it is idle (`done`), or working: the Orca CLI queues the prompt behind
 * its turn. One that is blocked or waiting is asking the person something. On this machine only. */
export const chatTakes = (a: CliAgent): boolean =>
  a.kind === 'chat' &&
  (a.state === 'done' || a.state === 'working') &&
  SESSION.test(a.orcaSessionId ?? '') &&
  (a.hostId === 'local' || a.hostId === null)

/** Whether the CLI's `worktreeId` is workspace `ws` of the host API: the same id (`folder:<uuid>`,
 * `<repo-uuid>::<path>`), or a `<repo-uuid>::<path>` whose path is the workspace's. */
export function inWorkspace(worktreeId: string | null, ws: Ws): boolean {
  if (!worktreeId) return false
  if (worktreeId === ws.id) return true
  const at = worktreeId.indexOf('::')
  const trim = (p: string) => p.replace(/\/+$/, '') || '/'
  return at > 0 && trim(worktreeId.slice(at + 2)) === trim(ws.path)
}

/** The chats of the focused workspace `ws` that take a prompt, the most recently active first. */
export function chatTargetsIn(ws: Ws, chats: readonly CliAgent[]): SendTarget[] {
  return chats
    .filter((a) => inWorkspace(a.worktreeId, ws) && chatTakes(a))
    .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))
    .map((a) => ({
      kind: 'chat',
      key: `chat:${a.orcaSessionId}`,
      sessionId: a.orcaSessionId!,
      state: a.state === 'done' ? 'idle' : 'working',
      workspaceId: ws.id,
      workspace: wsLabel(ws),
      label: oneLine(a.title || a.agent || 'Chat') || 'Chat',
    }))
}

/** Orca's command-line tool, the only way to prompt a chat (the host API has no call for it). Found
 * where Orca installs it, never on the PATH: on Linux `/usr/bin/orca` is the GNOME screen reader. */
export function findOrcaCli(
  env: Record<string, string | undefined> = process.env,
  home: string = homedir(),
  platform: string = process.platform,
  usable: (p: string) => boolean = executable,
): string | null {
  const candidates = [
    env.ORCA_CLI_COMMAND,
    env.ORCA_CLI_BIN_DIR && join(env.ORCA_CLI_BIN_DIR, 'orca'),
    platform === 'linux' &&
      env.ORCA_USER_DATA_PATH &&
      join(env.ORCA_USER_DATA_PATH, 'linux-orca-cli-shim', 'orca'),
    platform === 'linux' && join(home, '.config', 'orca', 'linux-orca-cli-shim', 'orca'),
  ]
  for (const c of candidates)
    if (c && isAbsolute(c) && !SCREEN_READERS.includes(c) && usable(c)) return c
  return null
}
const SCREEN_READERS = ['/usr/bin/orca', '/bin/orca']
function executable(p: string): boolean {
  try {
    accessSync(p, constants.X_OK)
    return statSync(p).isFile()
  } catch {
    return false
  }
}

/** The targets in the focused workspace `ws`: its chats (idle or working), its terminal agents at
 * their prompt, then a new agent there. */
export function targetsIn(
  ws: Ws,
  running: readonly Running[],
  launch: boolean,
  chats: readonly CliAgent[] = [],
): SendTarget[] {
  const out: SendTarget[] = [...chatTargetsIn(ws, chats)]
  out.push(
    ...running
      .filter((a) => a.ws.id === ws.id && takesPrompt(a))
      .map((a): SendTarget => ({
        kind: 'agent',
        key: `agent:${a.terminalId}`,
        terminalId: a.terminalId!,
        workspaceId: ws.id,
        workspace: wsLabel(ws),
        label: oneLine(a.title || a.agent || 'Agent'),
      })),
  )
  if (launch)
    out.push({
      kind: 'new',
      key: `new:${ws.id}`,
      workspaceId: ws.id,
      workspace: wsLabel(ws),
      label: `New ${NEW_AGENT.name} agent`,
    })
  return out
}

/** The surface a request names, or null for anything else. */
export const parseSurface = (v: unknown): Surface | null =>
  v === 'chat' || v === 'terminal' ? v : null

/** What a new agent starts as when nothing valid is remembered. */
export const DEFAULT_SURFACE: Surface = 'chat'

/** The `--worktree` selector that names workspace `id` of the host API exactly (checked against
 * `orca worktree show`): a git worktree's id (`identity:<key>`) and a folder workspace's (`folder:<id>`)
 * are selectors as they are; a `<repo-uuid>::<path>` id goes after `id:`. Any other form is refused:
 * Orca would answer `selector_not_found` or take the wrong workspace. Never `active`, `current` or a
 * bare path: focus can move, and a path can match two registrations. */
export function worktreeSelector(id: string): string {
  const refuse = () =>
    new Error(
      `Orca's command line cannot name workspace ${oneLine(id)}, so it cannot start a chat there. Nothing was sent.`,
    )
  if (!id || /[\p{Cc}]/u.test(id) || id !== id.trim()) throw refuse()
  if (/^(identity|folder):\S+$/.test(id)) return id
  if (/^[A-Za-z0-9-]+::\/\S.*$/.test(id)) return `id:${id}`
  throw refuse()
}

/** The arguments that start a new Claude agent in workspace `workspaceId` as a chat, with `prompt`.
 * No `--focus`: the tab opens without taking focus from what the person is doing. */
export const chatLaunchArgs = (workspaceId: string, prompt: string): string[] => [
  'agent',
  'launch',
  '--agent',
  NEW_AGENT.id,
  '--worktree',
  worktreeSelector(workspaceId),
  '--surface',
  'chat',
  '--prompt',
  prompt,
  '--json',
]

/** What `orca agent launch --json` answered (`{ ok, result: { outcome: { kind }, receipt: { detail },
 * prompt: { outcome }, warning } }`, Orca's CLI `agents/agent-launch-request.js` and the host's launch
 * code): a `structured` outcome is a chat, a `terminal` one a terminal. `why` is Orca's reason when a
 * chat was asked for and a terminal started. The prompt outcome `journaled` (chat) or
 * `handed-to-terminal` is delivered; `unconfirmed` and `not-delivered` are Orca's own words; a missing
 * or unknown one counts as unconfirmed.
 *
 * The CLI ran, so the launch may have started: an answer that is not JSON, has no known outcome or
 * says `ok: false` without an error code throws with `unknownOutcome` set, and the caller tells the
 * person to look before sending again. Only `ok: false` with an error code Orca raises before it
 * starts anything is a plain failure. */
export function parseLaunch(stdout: string): Started {
  let data: {
    ok?: boolean
    result?: {
      outcome?: { kind?: unknown }
      receipt?: { detail?: unknown }
      prompt?: { outcome?: unknown }
      warning?: unknown
    }
  } | null
  try {
    data = JSON.parse(stdout)
  } catch {
    throw unknownLaunch('orca agent launch did not answer JSON')
  }
  if (!data || typeof data !== 'object') throw unknownLaunch('orca agent launch answered nothing')
  if (data.ok !== true) throw launchFailure(data)
  const r = data.result
  const kind = r?.outcome?.kind
  if (kind !== 'structured' && kind !== 'terminal')
    throw unknownLaunch('orca agent launch answered no known outcome')
  const said = r?.prompt?.outcome
  const delivery =
    said === 'journaled' || said === 'handed-to-terminal'
      ? 'delivered'
      : said === 'not-delivered'
        ? 'not-delivered'
        : 'unconfirmed'
  const note = typeof r?.warning === 'string' ? oneLine(r.warning) : ''
  const detail = typeof r?.receipt?.detail === 'string' ? oneLine(r.receipt.detail) : ''
  return {
    surface: kind === 'structured' ? 'chat' : 'terminal',
    why: kind === 'structured' ? null : detail || 'Orca started it in a terminal',
    delivery,
    warning: note || null,
  }
}

const unknownLaunch = (message: string): Error =>
  Object.assign(new Error(message), { unknownOutcome: true })

/** The error of an answer that is `ok: false`: plain when it names an error code and no operation
 * (Orca refused before starting), else of unknown outcome. */
function launchFailure(data: unknown): Error {
  const e = (data as { error?: { code?: unknown; data?: { operationId?: unknown } } } | null)?.error
  const code = typeof e?.code === 'string' ? e.code : undefined
  const operationId = typeof e?.data?.operationId === 'string' ? e.data.operationId : undefined
  const message = cliError(data) ?? 'orca agent launch did not say it started an agent'
  const unknown = !code || !!operationId || code === 'agent_session_operation_unknown'
  return Object.assign(new Error(message), {
    ...(code ? { orcaCode: code } : {}),
    ...(operationId ? { operationId } : {}),
    ...(unknown ? { unknownOutcome: true } : {}),
  })
}

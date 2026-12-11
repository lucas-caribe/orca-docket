// Send to agent: the prompt the worker builds from a card it read itself, and the targets it offers
// in the focused workspace. Pure functions of what Orca and the CLI answered, so the tests drive them directly.
import { accessSync, constants, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, isAbsolute, join } from 'node:path'
import type { SendTarget } from './protocol'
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

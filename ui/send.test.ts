// Send to agent on the page: the store's preview and send against a stand-in worker, and the
// detail's markup for each step (the button, the preview, the sent line).
import { assert, test } from 'orca/testing'
import type { Card } from './model'
import type { SendTarget, Started, Surface } from '../src/protocol'
import { choiceOf, createStore, SEND_TIMEOUT_MS, type Api } from './store'
import { CLI_TIMEOUT_MS, ORCA_TIMEOUTS } from '../src/worker'
import { detailHtml, esc, sendMenuFooter, sendMenuGroups, type DetailState } from './view'
import { menuFooterHtml, menuListHtml } from './menu'

const card = (id: string, extra: Partial<Card> = {}): Card => ({
  id,
  project: 'web',
  title: `Card ${id}`,
  status: 'pending',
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
const B = { file: '/store/projects.json', name: 'projects', root: '/work', kind: 'docket' as const }
const NEW: SendTarget = {
  kind: 'new',
  key: 'new:w1',
  workspaceId: 'w1',
  workspace: 'projects',
  label: 'New Claude agent',
}
const IDLE: SendTarget = {
  kind: 'agent',
  key: 'agent:t9',
  terminalId: 't9',
  workspaceId: 'w1',
  workspace: 'projects',
  label: 'Reviewing <b>',
}
const PROMPT =
  'Board card web-1: Card web-1. Details: ~/Documents/orca-docket/cli/docket --board projects show web-1'

function worker(
  log: [string, unknown][],
  fail: Record<string, string> = {},
  previews: SendTarget[][] = [],
): Api {
  return {
    request: async (name, input) => {
      log.push([name, input])
      if (fail[name]) throw new Error(fail[name])
      if (name === 'docket.list')
        return { updated: 'u', mtime: 1, cards: [card('web-1'), card('web-2')], board: B }
      if (name === 'docket.show') return { card: card((input as any).id) }
      if (name === 'docket.sendPreview')
        return { prompt: PROMPT, targets: previews.shift() ?? [IDLE, NEW] }
      if (name === 'docket.send')
        return { target: (input as any).target.kind === 'new' ? NEW : IDLE, terminalId: 't-new' }
      if (name === 'docket.showAgent') return { focused: true }
      throw new Error(`unexpected ${name}`)
    },
  }
}

test('the preview asks the worker for the open card, picks the first target, and send names only the target and the previewed prompt', async () => {
  const log: [string, unknown][] = []
  const store = createStore(worker(log))
  await store.load()
  await store.open('web-1')
  await store.startSend()
  const s = store.state.sending!
  assert.equal(s.loading, false)
  assert.equal(s.prompt, PROMPT)
  assert.equal(s.choice, 'agent:t9')
  store.pickTarget('new:w1')
  assert.equal(store.state.sending!.choice, 'new:w1')
  store.pickTarget('agent:forged')
  assert.equal(store.state.sending!.choice, 'new:w1')
  store.pickTarget('agent:t9')
  assert.equal(await store.send(), true)
  assert.deepEqual(
    log.filter(([n]) => n.startsWith('docket.send')),
    [
      ['docket.sendPreview', { id: 'web-1', board: B.file }],
      [
        'docket.send',
        { id: 'web-1', board: B.file, target: { kind: 'agent', terminalId: 't9' }, prompt: PROMPT },
      ],
    ],
  )
  assert.equal(store.state.sending, null)
  assert.deepEqual(store.state.sent, { id: 'web-1', target: IDLE, terminalId: 't-new' })
  // No write: the card is not moved or noted.
  assert.equal(
    log.some(([n]) => ['docket.move', 'docket.note', 'docket.close'].includes(n)),
    false,
  )
  await store.showAgent()
  assert.deepEqual(log[log.length - 1], ['docket.showAgent', { terminalId: 't-new' }])
})

test('a refused send keeps the preview open with the error and the refreshed list; another card or Cancel drops it', async () => {
  const log: [string, unknown][] = []
  const refused =
    'That session is not an agent waiting at its prompt in projects now. Nothing was sent: pick again from the refreshed list.'
  // The first preview lists the idle agent; by the refusal Orca lists only a new agent.
  const store = createStore(worker(log, { 'docket.send': refused }, [[IDLE, NEW], [NEW]]))
  await store.load()
  await store.open('web-1')
  await store.startSend()
  assert.equal(store.state.sending?.choice, 'agent:t9')
  assert.equal(await store.send(), false)
  assert.equal(store.state.error, refused)
  assert.deepEqual(store.state.sending?.targets, [NEW])
  assert.equal(store.state.sending?.choice, 'new:w1')
  assert.equal(store.state.sending?.pending, false)
  assert.deepEqual(log.filter(([n]) => n === 'docket.sendPreview').length, 2)
  assert.equal(store.state.sent, null)
  await store.open('web-2')
  assert.equal(store.state.sending, null)
  await store.startSend()
  store.cancelSend()
  assert.equal(store.state.sending, null)
})

test('a failed preview shows the error and opens nothing', async () => {
  const store = createStore(
    worker([], { 'docket.sendPreview': 'Only a docket board card goes to an agent' }),
  )
  await store.load()
  await store.open('web-1')
  await store.startSend()
  assert.equal(store.state.sending, null)
  assert.match(store.state.error, /docket board/)
})

test('choiceOf sends ids only', () => {
  assert.deepEqual(choiceOf(NEW), { kind: 'new', workspaceId: 'w1' })
  assert.deepEqual(choiceOf(IDLE), { kind: 'agent', terminalId: 't9' })
})

const ds: DetailState = {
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

test('the detail header offers Send to agent, on a docket board and an open card only; open, it closes the preview', () => {
  const c = card('web-1')
  assert.match(
    detailHtml([c], c, ds),
    /<div class="d-bar">.*<span class="d-id">web-1<\/span><button class="d-act" type="button" data-action="start-send" aria-expanded="false" aria-controls="send-box"[^>]*>.*Send to agent<\/button><\/span><\/div>/,
  )
  assert.match(
    detailHtml([c], c, { ...ds, surface: 'tab' }),
    /<span class="d-bar-end"><button class="d-act" type="button" data-action="start-send"[^>]*>.*Send to agent<\/button><button class="icon-btn"[^>]*data-action="back"/,
  )
  const open = detailHtml([c], c, {
    ...ds,
    sending: {
      id: 'web-1',
      loading: true,
      pending: false,
      prompt: '',
      targets: [],
      choice: '',
      surface: 'chat',
      canChat: true,
    },
  })
  assert.match(open, /data-action="cancel-send" aria-expanded="true" aria-controls="send-box"/)
  assert.match(open, /<\/div><div class="send-box" id="send-box"[^>]*>.*<h1 class="d-title">/)
  assert.equal(detailHtml([c], c, { ...ds, canSend: false }).includes('start-send'), false)
  const done = card('web-1', { status: 'done' })
  assert.equal(detailHtml([done], done, ds).includes('start-send'), false)
})

test('the preview shows the target with its workspace, every target grouped by workspace, and the prompt as text', () => {
  const c = card('web-1')
  const html = detailHtml([c], c, {
    ...ds,
    sending: {
      id: 'web-1',
      loading: false,
      pending: false,
      prompt: `${PROMPT} <i>`,
      targets: [IDLE, NEW],
      choice: 'new:w1',
      surface: 'chat',
      canChat: true,
    },
  })
  assert.match(
    html,
    /<span class="send-target-name">New Claude agent<\/span><span class="send-target-place">Chat, in projects<\/span>/,
  )
  assert.match(
    html,
    /<button class="send-target" type="button" id="send-target" data-menu="send-target" aria-haspopup="listbox" aria-expanded="false" aria-label="Send to: New Claude agent, Chat, in projects"/,
  )
  assert.ok(!html.includes('<select'))
  // The menu lists the sessions, then the new agent, each under its header; the current one is marked.
  const groups = sendMenuGroups([IDLE, NEW])
  assert.deepEqual(
    groups.map((g) => [g.label, g.items.map((i) => [i.value, i.label, i.detail])]),
    [
      ['Sessions', [['agent:t9', 'Reviewing <b>', 'Terminal agent at its prompt, in projects']]],
      ['New', [['new:w1', 'New Claude agent', 'Chat, in projects']]],
    ],
  )
  const list = menuListHtml('send-target', { label: 'Send to', groups, current: 'new:w1' }, 1)
  assert.match(
    list,
    /role="listbox"[^>]*aria-label="Send to" aria-activedescendant="send-target-opt-1"/,
  )
  assert.match(
    list,
    /<div class="menu-head" id="send-target-group-0" role="presentation">Sessions<\/div><div class="menu-item" role="option" id="send-target-opt-0" data-index="0" aria-selected="false">.*Reviewing &lt;b&gt;/,
  )
  assert.match(
    list,
    /<div class="menu-item is-active is-current" role="option" id="send-target-opt-1" data-index="1" aria-selected="true" aria-describedby="send-target-opt-1-desc">.*New Claude agent.*<span class="menu-check"><svg/,
  )
  assert.ok(html.includes(`<p class="send-prompt" id="send-prompt">${esc(`${PROMPT} <i>`)}</p>`))
  assert.match(html, /data-action="send">.*Send<\/button>/)
  assert.equal(/data-action="send" disabled/.test(html), false)
  // The Close card button stays where it was.
  assert.ok(html.includes('data-action="start-close"'))
})

test('Send waits for the preview and for a target, and shows the spinner while it sends', () => {
  const c = card('web-1')
  const base = {
    id: 'web-1',
    loading: false,
    pending: false,
    prompt: PROMPT,
    targets: [NEW],
    choice: 'new:w1',
    surface: 'chat' as const,
    canChat: true,
  }
  assert.match(
    detailHtml([c], c, { ...ds, sending: { ...base, loading: true, targets: [], choice: '' } }),
    /data-action="send" disabled/,
  )
  const none = detailHtml([c], c, { ...ds, sending: { ...base, targets: [], choice: '' } })
  assert.match(none, /No agent to send to/)
  assert.match(none, /data-action="send" disabled/)
  const busy = detailHtml([c], c, { ...ds, sending: { ...base, pending: true } })
  assert.match(busy, /data-action="send" disabled><span class="spinner"/)
  // One target is not a choice: a plain row, no menu.
  const only = detailHtml([c], c, {
    ...ds,
    sending: { ...base, targets: [IDLE], choice: 'agent:t9' },
  })
  assert.match(only, /<div class="send-target is-only" id="send-target" tabindex="-1">/)
  assert.ok(!only.includes('data-menu') && !only.includes('aria-haspopup'))
  const two = detailHtml([c], c, {
    ...ds,
    sending: { ...base, targets: [IDLE, NEW], pending: true },
  })
  assert.match(
    two,
    /<button class="send-target" type="button" id="send-target" data-menu="send-target"[^>]* disabled>/,
  )
})

test('after a send the detail says where the card went and offers to show it', () => {
  const c = card('web-1')
  const html = detailHtml([c], c, { ...ds, sent: { id: 'web-1', target: IDLE, terminalId: 't9' } })
  assert.match(
    html,
    /role="status">.*Sent to Reviewing &lt;b&gt; <span class="sent-place">in projects<\/span>.*data-action="show-agent">Show</,
  )
  assert.equal(
    detailHtml([c], c, { ...ds, sent: { id: 'web-2', target: IDLE, terminalId: 't9' } }).includes(
      'Sent to',
    ),
    false,
  )
})

test('while a send is in flight the preview cannot be closed, from the header or by cancelSend', async () => {
  let release!: () => void
  const gate = new Promise<void>((r) => (release = r))
  const log: [string, unknown][] = []
  const base = worker(log)
  const store = createStore({
    request: async (name, input) =>
      name === 'docket.send' ? (await gate, base.request(name, input)) : base.request(name, input),
  })
  await store.load()
  await store.open('web-1')
  await store.startSend()
  const sending = store.send()
  assert.equal(store.state.sending?.pending, true)
  assert.equal(store.cancelSend(), false)
  assert.ok(store.state.sending)
  const c = card('web-1')
  assert.match(
    detailHtml([c], c, { ...ds, sending: store.state.sending }),
    /data-action="cancel-send" aria-expanded="true" aria-controls="send-box" title="[^"]*" disabled>/,
  )
  // A second send while the first is out is not sent either.
  assert.equal(await store.send(), false)
  release()
  assert.equal(await sending, true)
  assert.equal(log.filter(([n]) => n === 'docket.send').length, 1)
  assert.equal(store.cancelSend(), true)
})

test('the send menu lists chats first, saying whether each is idle or working, then terminal agents, then a new agent', () => {
  const w = { workspaceId: 'w1', workspace: 'projects' }
  const idle: SendTarget = {
    kind: 'chat',
    key: 'chat:s1',
    sessionId: 's1',
    state: 'idle',
    label: 'SITE prod switch',
    ...w,
  }
  const busy: SendTarget = {
    kind: 'chat',
    key: 'chat:s2',
    sessionId: 's2',
    state: 'working',
    label: 'Plugin plan',
    ...w,
  }
  const groups = sendMenuGroups([idle, busy, IDLE, NEW])
  assert.deepEqual(
    groups.map((g) => [g.label, g.items.map((i) => [i.value, i.detail])]),
    [
      [
        'Sessions',
        [
          ['chat:s1', 'Idle chat, in projects'],
          ['chat:s2', 'Working chat, the prompt queues, in projects'],
          ['agent:t9', 'Terminal agent at its prompt, in projects'],
        ],
      ],
      ['New', [['new:w1', 'Chat, in projects']]],
    ],
  )
  assert.deepEqual(choiceOf(busy), { kind: 'chat', sessionId: 's2' })
  // A chat has no terminal: the sent line has no Show, and a working chat reads as queued.
  const c = card('web-1')
  const sentIdle = detailHtml([c], c, {
    ...ds,
    sent: { id: 'web-1', target: idle, terminalId: null },
  })
  assert.match(sentIdle, /Sent to SITE prod switch <span class="sent-place">in projects<\/span>/)
  assert.ok(!sentIdle.includes('show-agent'))
  assert.match(
    detailHtml([c], c, { ...ds, sent: { id: 'web-1', target: busy, terminalId: null } }),
    /Queued for Plugin plan/,
  )
})

test('a send still out holds the card when its detail is closed and opened again; a late failure stays with the detail that sent', async () => {
  let settle!: (ok: boolean) => void
  const gate = new Promise<boolean>((r) => (settle = r))
  const log: [string, unknown][] = []
  const base = worker(log)
  let sends = 0
  const store = createStore({
    request: async (name, input) => {
      if (name === 'docket.send' && sends++ === 0 && !(await gate)) {
        log.push([name, input])
        throw new Error('That target is gone. Nothing was sent')
      }
      return base.request(name, input)
    },
  })
  await store.load()
  await store.open('web-1')
  await store.startSend()
  const first = store.send()
  // Leave the card and come back: the preview is new, but the send is still out.
  store.closeDetail()
  await store.open('web-1')
  await store.startSend()
  assert.equal(store.state.sending?.pending, true)
  assert.equal(await store.send(), false)
  // Another card is not held up by it.
  store.closeDetail()
  await store.open('web-2')
  await store.startSend()
  assert.equal(store.state.sending?.pending, false)
  store.closeDetail()
  await store.open('web-1')
  await store.startSend()
  // The first send fails after its detail was left: its error is not put on this one.
  settle(false)
  assert.equal(await first, false)
  assert.equal(store.state.error, '')
  assert.equal(store.state.sending?.pending, false)
  assert.equal(log.filter(([n]) => n === 'docket.send').length, 1)
  // Now the card can go.
  assert.equal(await store.send(), true)
  assert.equal(log.filter(([n]) => n === 'docket.send').length, 2)
})

// Chat | Terminal: what a new agent opens in, picked in the footer of the send menu.
const newSending = (extra: Partial<NonNullable<DetailState['sending']>> = {}) => ({
  id: 'web-1',
  loading: false,
  pending: false,
  prompt: PROMPT,
  targets: [IDLE, NEW],
  choice: 'new:w1',
  surface: 'chat' as const,
  canChat: true,
  ...extra,
})

test('the send preview has no switch: the closed field names the surface of a new agent, with its icon', () => {
  const c = card('web-1')
  const html = (s: ReturnType<typeof newSending>) => detailHtml([c], c, { ...ds, sending: s })
  const chat = html(newSending())
  assert.ok(!chat.includes('start-as') && !chat.includes('data-surface'))
  assert.match(
    chat,
    /<span class="send-target-place">Chat, in projects<\/span><\/span><span class="send-surface" title="Opens in Chat"><svg/,
  )
  assert.match(chat, /aria-label="Send to: New Claude agent, Chat, in projects"/)
  const term = html(newSending({ surface: 'terminal' }))
  assert.match(term, /Terminal, in projects<\/span>.*title="Opens in Terminal"/)
  // A session has no surface; the new agent alone still opens the menu, which holds the footer.
  assert.ok(!html(newSending({ choice: 'agent:t9' })).includes('send-surface'))
  const only = html(newSending({ targets: [NEW] }))
  assert.match(only, /<button class="send-target"[^>]*data-menu="send-target"/)
})

test('the send menu has an Open in footer only with a new agent, applying to it alone', () => {
  const picked: Surface[] = []
  const f = sendMenuFooter([IDLE, NEW], 'terminal', (s) => picked.push(s))!
  assert.equal(f.label, 'Open in')
  assert.equal(f.value, 'terminal')
  assert.equal(f.forItem, 'new:w1')
  assert.deepEqual(
    f.options.map((o) => [o.value, o.label]),
    [
      ['chat', 'Chat'],
      ['terminal', 'Terminal'],
    ],
  )
  f.set('chat')
  f.set('bogus')
  assert.deepEqual(picked, ['chat', 'chat'])
  assert.equal(
    sendMenuFooter([IDLE], 'chat', () => {}),
    undefined,
  )
  // The new row names the surface in its detail, and says in words that Left and Right switch it.
  const row = (surface: Surface) =>
    sendMenuGroups([IDLE, NEW], surface)
      .flatMap((g) => g.items)
      .find((i) => i.value === 'new:w1')!
  assert.equal(row('chat').detail, 'Chat, in projects')
  assert.equal(row('terminal').detail, 'Terminal, in projects')
  assert.equal(row('terminal').describe, 'Opens in Terminal. Left and Right switch it.')
  assert.equal(sendMenuGroups([IDLE, NEW], 'chat')[0].items[0].describe, undefined)
})

test('the sent line says what a new agent started as, and warns when the prompt is not known to have arrived', () => {
  const c = card('web-1')
  const started = (extra: Partial<Started>): Started => ({
    surface: 'chat',
    why: null,
    delivery: 'delivered',
    warning: null,
    ...extra,
  })
  const sent = (st: Started, terminalId = null as string | null) =>
    detailHtml([c], c, { ...ds, sent: { id: 'web-1', target: NEW, terminalId, started: st } })
  const chat = sent(started({}))
  assert.match(chat, /Sent to a new Claude chat <span class="sent-place">in projects<\/span>/)
  assert.ok(!chat.includes('show-agent') && !chat.includes('sent-why') && !chat.includes('is-warn'))
  const cli = sent(started({ surface: 'terminal' }), 't-new')
  assert.match(cli, /Sent to a new Claude agent \(terminal\) <span class="sent-place">in projects/)
  assert.ok(cli.includes('data-action="show-agent"'))
  const unsure = sent(started({ delivery: 'unconfirmed' }))
  assert.match(
    unsure,
    /<div class="sent is-warn" role="status"><svg[^>]*>.*Started a new Claude chat /,
  )
  assert.match(
    unsure,
    /Orca could not confirm the prompt arrived: look there before sending again\./,
  )
  assert.ok(!unsure.includes('Sent to'))
  const lost = sent(started({ delivery: 'not-delivered', warning: 'The <chat> closed.' }))
  assert.match(
    lost,
    /Started a new Claude chat .*<span class="sent-why">The prompt did not reach it\.<\/span><span class="sent-why">The &lt;chat&gt; closed\.<\/span>/,
  )
  assert.match(sent(started({ delivery: 'not-delivered' })), /The prompt did not reach it\./)
  // The host's terminal: started, the prompt typed later and never confirmed. A check, not a warning.
  const pending = sent(started({ surface: 'terminal', delivery: 'pending' }), 't-new')
  assert.match(
    pending,
    /<div class="sent" role="status">.*Started a new Claude agent in a terminal <span class="sent-place">in projects<\/span><span class="sent-why">Orca types the prompt once it is ready\.<\/span>/,
  )
  assert.ok(pending.includes('data-action="show-agent"') && !pending.includes('is-warn'))
  // Orca's own warning shows on a delivered launch as a second muted line.
  const warned = sent(started({ warning: 'Setup <scripts> still run.' }))
  assert.match(
    warned,
    /Sent to a new Claude chat .*<span class="sent-why">Setup &lt;scripts&gt; still run\.<\/span>/,
  )
  assert.ok(!warned.includes('is-warn'))
  const fell = sent(started({ surface: 'terminal', why: 'No chat for <Claude> here' }))
  assert.match(
    fell,
    /Orca opened a terminal instead of a chat: No chat for &lt;Claude&gt; here<\/span>/,
  )
  assert.ok(!fell.includes('show-agent'))
  // Without `started` the line reads as it always did.
  assert.match(
    detailHtml([c], c, { ...ds, sent: { id: 'web-1', target: NEW, terminalId: 't-new' } }),
    /Sent to New Claude agent <span class="sent-place">/,
  )
})

test('the store takes the remembered surface from the preview, saves a pick, and sends the surface shown', async () => {
  const log: [string, unknown][] = []
  const base = worker(log)
  let remembered: unknown = 'terminal'
  const store = createStore({
    request: async (name, input) => {
      if (name === 'docket.sendPreview')
        return { ...(await base.request(name, input)), surface: remembered }
      if (name === 'docket.setSurface') {
        log.push([name, input])
        return input
      }
      if (name === 'docket.send') {
        await base.request(name, input)
        return {
          target: NEW,
          terminalId: null,
          started: {
            surface: 'terminal',
            why: 'No chat here',
            delivery: 'delivered',
            warning: null,
          },
        }
      }
      return base.request(name, input)
    },
  })
  await store.load()
  await store.open('web-1')
  await store.startSend()
  assert.equal(store.state.sending!.surface, 'terminal')
  store.pickTarget('new:w1')
  store.pickSurface('chat')
  assert.equal(store.state.sending!.surface, 'chat')
  store.pickSurface('tab' as never)
  assert.equal(store.state.sending!.surface, 'chat')
  assert.deepEqual(
    log.filter(([n]) => n === 'docket.setSurface'),
    [['docket.setSurface', { surface: 'chat' }]],
  )
  assert.equal(await store.send(), true)
  const sent = log.find(([n]) => n === 'docket.send')![1] as any
  assert.deepEqual(sent.target, { kind: 'new', workspaceId: 'w1' })
  assert.equal(sent.surface, 'chat')
  assert.deepEqual(store.state.sent?.started, {
    surface: 'terminal',
    why: 'No chat here',
    delivery: 'delivered',
    warning: null,
  })
  // A preview answer without a known surface reads as chat.
  remembered = 'tab'
  store.dismissSent()
  await store.startSend()
  assert.equal(store.state.sending!.surface, 'chat')
})

test('a failed save keeps the pick for this send, and the switch does nothing while a send is out', async () => {
  const log: [string, unknown][] = []
  const store = createStore(worker(log, { 'docket.setSurface': 'storage is down' }))
  await store.load()
  await store.open('web-1')
  await store.startSend()
  store.pickTarget('new:w1')
  store.pickSurface('terminal')
  await new Promise((r) => setTimeout(r, 0))
  assert.equal(store.state.sending!.surface, 'terminal')
  assert.equal(store.state.error, '')
  assert.equal(await store.send(), true)
  assert.equal((log.find(([n]) => n === 'docket.send')![1] as any).surface, 'terminal')
  const other = createStore(worker([]))
  await other.load()
  await other.open('web-1')
  await other.startSend()
  other.state.sending!.pending = true
  other.pickSurface('terminal')
  assert.equal(other.state.sending!.surface, 'chat')
})

test('a preview reloaded after a refusal keeps the surface on screen; a fresh preview takes the stored one', async () => {
  let stored: 'chat' | 'terminal' = 'chat'
  const log: [string, unknown][] = []
  const base = worker(log, {}, [[IDLE, NEW], [NEW]])
  const store = createStore({
    request: async (name, input) => {
      if (name === 'docket.sendPreview')
        return { ...(await base.request(name, input)), surface: stored }
      if (name === 'docket.setSurface') return input
      if (name === 'docket.send') throw new Error('That target is gone. Nothing was sent')
      return base.request(name, input)
    },
  })
  await store.load()
  await store.open('web-1')
  await store.startSend()
  store.pickTarget('new:w1')
  store.pickSurface('terminal')
  // The worker still holds the old pick, and the send is refused: the refreshed preview keeps what was shown.
  assert.equal(await store.send(), false)
  assert.equal(store.state.sending!.surface, 'terminal')
  assert.equal(store.state.sending!.choice, 'new:w1')
  // Closing and opening the preview again reads the stored pick.
  store.cancelSend()
  stored = 'chat'
  await store.startSend()
  assert.equal(store.state.sending!.surface, 'chat')
  store.cancelSend()
  stored = 'terminal'
  await store.startSend()
  assert.equal(store.state.sending!.surface, 'terminal')
})

test("the page waits longer for docket.send than the worker's longest path, and within Orca's 120 s cap", () => {
  // The card read, the target recheck (chat list) and the chat launch, in the worker.
  const path = CLI_TIMEOUT_MS + ORCA_TIMEOUTS.listMs + ORCA_TIMEOUTS.launchMs
  assert.ok(SEND_TIMEOUT_MS > path, `${SEND_TIMEOUT_MS} must exceed ${path}`)
  assert.ok(SEND_TIMEOUT_MS <= 120_000)
})

test('docket.send is asked with that timeout, and a page timeout says the card may have been sent', async () => {
  const log: [string, unknown, unknown][] = []
  const base = worker([])
  let lose = true
  const store = createStore({
    request: async (name, input, options) => {
      if (name === 'docket.send') {
        log.push([name, input, options])
        if (lose) throw Object.assign(new Error('Request timed out'), { code: 'timeout' })
      }
      return base.request(name, input)
    },
  })
  await store.load()
  await store.open('web-1')
  await store.startSend()
  assert.equal(await store.send(), false)
  assert.deepEqual(log[0][2], { timeoutMs: SEND_TIMEOUT_MS })
  assert.match(
    store.state.error,
    /the card may have been sent\. Look at the target before sending it again\./,
  )
  assert.ok(!/timed out/i.test(store.state.error))
  // Another failure keeps its own message.
  lose = false
  assert.equal(await store.send(), true)
})

test('without a chat available the preview uses Terminal unsaved, and Chat cannot be picked', async () => {
  const log: [string, unknown][] = []
  const base = worker(log)
  const store = createStore({
    request: async (name, input) =>
      name === 'docket.sendPreview'
        ? { ...(await base.request(name, input)), surface: 'chat', canChat: false }
        : base.request(name, input),
  })
  await store.load()
  await store.open('web-1')
  await store.startSend()
  assert.equal(store.state.sending!.canChat, false)
  assert.equal(store.state.sending!.surface, 'terminal')
  store.pickSurface('chat')
  assert.equal(store.state.sending!.surface, 'terminal')
  assert.equal(
    log.some(([n]) => n === 'docket.setSurface'),
    false,
  )
  store.pickTarget('new:w1')
  assert.equal(await store.send(), true)
  assert.equal((log.find(([n]) => n === 'docket.send')![1] as any).surface, 'terminal')
})

test('the footer disables Chat, with the reason, when no chat can start', () => {
  const f = sendMenuFooter([IDLE, NEW], 'terminal', () => {}, false)!
  assert.equal(f.options[0].disabled, true)
  assert.equal(
    f.options[0].title,
    "Orca's command-line tool was not found here, so a chat cannot start",
  )
  assert.equal(f.options[1].disabled, undefined)
  assert.equal(menuFooterHtml(f).match(/<button[^>]* disabled>/g)?.length, 1)
  assert.equal(sendMenuFooter([IDLE, NEW], 'chat', () => {})!.options[0].disabled, false)
})

test('a preview refreshed after a refusal follows chat availability and keeps the surface on screen', async () => {
  // Each refresh answers what Orca says then; the stored surface is always the other one.
  const answers = [
    { canChat: false, surface: 'terminal' },
    { canChat: true, surface: 'chat' },
  ]
  for (const [onScreen, fresh, expected, canChat] of [
    // Chat on screen, then no chat available: Terminal, unsaved.
    ['chat', answers[0], 'terminal', false],
    // Chat on screen and still available: stays Chat, though the stored pick says Terminal.
    ['chat', { canChat: true, surface: 'terminal' }, 'chat', true],
    // Terminal on screen, chat available again: stays Terminal, though the stored pick says Chat.
    ['terminal', answers[1], 'terminal', true],
  ] as const) {
    const log: [string, unknown][] = []
    const base = worker(log)
    let previews = 0
    const store = createStore({
      request: async (name, input) => {
        if (name === 'docket.sendPreview')
          return {
            ...(await base.request(name, input)),
            ...(previews++ === 0 ? { canChat: true, surface: onScreen } : fresh),
          }
        if (name === 'docket.send') throw new Error('That target is gone. Nothing was sent')
        return base.request(name, input)
      },
    })
    await store.load()
    await store.open('web-1')
    await store.startSend()
    store.pickTarget('new:w1')
    store.pickSurface(onScreen)
    assert.equal(await store.send(), false)
    assert.equal(store.state.sending!.canChat, canChat)
    assert.equal(store.state.sending!.surface, expected)
    // Only the person's own pick was saved; the refresh saved nothing.
    assert.deepEqual(
      log.filter(([n]) => n === 'docket.setSurface'),
      [['docket.setSurface', { surface: onScreen }]],
    )
  }
})

// Send to agent on the page: the store's preview and send against a stand-in worker, and the
// detail's markup for each step (the button, the preview, the sent line).
import { assert, test } from 'orca/testing'
import type { Card } from './model'
import type { SendTarget } from '../src/protocol'
import { choiceOf, createStore, type Api } from './store'
import { detailHtml, esc, sendMenuGroups, type DetailState } from './view'
import { menuListHtml } from './menu'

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
    sending: { id: 'web-1', loading: true, pending: false, prompt: '', targets: [], choice: '' },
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
    },
  })
  assert.match(
    html,
    /<span class="send-target-name">New Claude agent<\/span><span class="send-target-place">in projects<\/span>/,
  )
  assert.match(
    html,
    /<button class="send-target" type="button" id="send-target" data-menu="send-target" aria-haspopup="listbox" aria-expanded="false" aria-label="Send to: New Claude agent, in projects"/,
  )
  assert.ok(!html.includes('<select'))
  // The menu lists the sessions, then the new agent, each under its header; the current one is marked.
  const groups = sendMenuGroups([IDLE, NEW])
  assert.deepEqual(
    groups.map((g) => [g.label, g.items.map((i) => [i.value, i.label, i.detail])]),
    [
      ['Sessions', [['agent:t9', 'Reviewing <b>', 'Terminal agent at its prompt, in projects']]],
      ['New', [['new:w1', 'New Claude agent', 'in projects']]],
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
    /<div class="menu-item is-active is-current" role="option" id="send-target-opt-1" data-index="1" aria-selected="true">.*New Claude agent.*<span class="menu-check"><svg/,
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
  const only = detailHtml([c], c, { ...ds, sending: base })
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
      ['New', [['new:w1', 'in projects']]],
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

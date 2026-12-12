// The shared state and writes (ui/store.ts) against a stand-in worker.
import { assert, test } from 'orca/testing'
import { neighbour, type Card, type Status } from './model'
import { createStore, type Api } from './store'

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
const B = { file: '/work/studio/.docket.json', name: 'studio' }
const deferred = <T>() => {
  let resolve!: (v: T) => void
  const promise = new Promise<T>((r) => (resolve = r))
  return { promise, resolve }
}

test("load reads cards, mtime and the board's updated stamp", async () => {
  const api: Api = {
    request: async () => ({
      updated: '2026-12-10 15:33',
      mtime: 7,
      cards: [card('web-1', 'pending')],
    }),
  }
  const store = createStore(api)
  await store.load()
  assert.equal(store.state.updated, '2026-12-10 15:33')
  assert.equal(store.state.mtime, 7)
  assert.equal(store.state.cards?.length, 1)
})

test('a slow show reply for a card no longer open is dropped', async () => {
  const replies = new Map<string, ReturnType<typeof deferred<{ card: Card }>>>()
  const api: Api = {
    request: (name, input: any) => {
      if (name === 'docket.list')
        return Promise.resolve({
          updated: 'u',
          mtime: 1,
          cards: [card('web-1', 'pending'), card('web-2', 'pending')],
        })
      const d = deferred<{ card: Card }>()
      replies.set(input.id, d)
      return d.promise
    },
  }
  const store = createStore(api)
  await store.load()
  const first = store.open('web-1')
  const second = store.open('web-2')
  replies.get('web-2')!.resolve({ card: card('web-2', 'review') })
  await second
  replies.get('web-1')!.resolve({ card: card('web-1', 'blocked') })
  await first
  assert.equal(store.state.openId, 'web-2')
  assert.equal(store.state.detail?.id, 'web-2')
  assert.equal(store.state.detail?.status, 'review')
})

test('one write at a time: a second note while one runs is not sent', async () => {
  const sent: unknown[] = []
  const gate = deferred<void>()
  let c = card('web-1', 'pending')
  const api: Api = {
    request: async (name, input: any) => {
      if (name === 'docket.list') return { updated: 'u', mtime: 1, cards: [c], board: B }
      if (name === 'docket.show') return { card: c }
      sent.push([name, input])
      await gate.promise
      c = { ...c, notes: [{ at: 'a', text: input.text }] }
      return { card: c, mtime: 2 }
    },
  }
  const store = createStore(api)
  await store.load()
  await store.open('web-1')
  store.state.noteDraft = 'once'
  const first = store.note()
  assert.equal(store.busy, true)
  assert.equal(await store.note(), false)
  assert.equal(await store.move('review'), false)
  gate.resolve()
  assert.equal(await first, true)
  assert.deepEqual(sent, [['docket.note', { id: 'web-1', text: 'once', board: B.file }]])
  assert.equal(store.state.noteDraft, '')
  assert.equal(store.busy, false)
})

test('close sends a blank draft', async () => {
  const sent: any[] = []
  const api: Api = {
    request: async (name, input) => {
      if (name === 'docket.list')
        return { updated: 'u', mtime: 1, cards: [card('web-1', 'review')], board: B }
      if (name === 'docket.show') return { card: card('web-1', 'review') }
      if (name === 'docket.where') return { board: B, workspace: null }
      sent.push({ name, input })
      return { card: null, mtime: null }
    },
  }
  const store = createStore(api)
  await store.load()
  await store.open('web-1')
  store.state.closing = true
  assert.equal(await store.close(), true)
  assert.deepEqual(sent, [
    { name: 'docket.close', input: { id: 'web-1', verdict: '', board: B.file } },
  ])
})

test('a write that went through stays done when the reload after it fails', async () => {
  let lists = 0
  const sent: string[] = []
  const api: Api = {
    request: async (name) => {
      if (name === 'docket.list') {
        if (++lists > 1) throw new Error('board is locked')
        return { updated: 'u', mtime: 1, cards: [card('web-1', 'review')], board: B }
      }
      if (name === 'docket.show') return { card: card('web-1', 'review') }
      if (name === 'docket.where') return { board: B, workspace: null }
      sent.push(name)
      // The worker could not read the card back either.
      return { card: null, mtime: null }
    },
  }
  const store = createStore(api)
  await store.load()
  await store.open('web-1')
  store.state.closing = true
  store.state.verdictDraft = 'held'
  assert.equal(await store.close(), true)
  assert.deepEqual(sent, ['docket.close'])
  assert.equal(store.state.verdictDraft, '')
  assert.equal(store.state.closing, false)
  assert.match(store.state.error, /^Saved\. Reloading the board failed: board is locked/)
})

test('a refused write keeps the draft and shows why', async () => {
  const api: Api = {
    request: async (name) => {
      if (name === 'docket.list')
        return { updated: 'u', mtime: 1, cards: [card('web-1', 'review')], board: B }
      if (name === 'docket.show') return { card: card('web-1', 'review') }
      throw new Error('Note is longer than 4000 characters')
    },
  }
  const store = createStore(api)
  await store.load()
  await store.open('web-1')
  store.state.noteDraft = 'long'
  assert.equal(await store.note(), false)
  assert.equal(store.state.noteDraft, 'long')
  assert.match(store.state.error, /4000/)
})

test('a change event reloads only when the mtime moved', async () => {
  let lists = 0
  const api: Api = { request: async () => (lists++, { updated: 'u', mtime: 5, cards: [] }) }
  const store = createStore(api)
  await store.load()
  await store.changed(5)
  assert.equal(lists, 1)
  await store.changed(6)
  assert.equal(lists, 2)
})

test('another board in focus closes the open card and reports the switch', async () => {
  let answer = {
    updated: 'u',
    mtime: 1,
    cards: [card('web-1', 'pending')],
    board: B as typeof B | null,
    workspace: null,
  }
  let switches = 0
  const store = createStore(
    {
      request: async (name) =>
        name === 'docket.list' ? answer : { card: card('web-1', 'pending') },
    },
    () => {},
    () => switches++,
  )
  await store.load()
  await store.open('web-1')
  store.state.noteDraft = 'draft'
  answer = {
    updated: 'm',
    mtime: 2,
    cards: [card('arcade-1', 'pending')],
    board: { file: '/work/arcade/.docket.json', name: 'arcade' },
    workspace: null,
  }
  await store.changed(1, '/work/arcade/.docket.json')
  assert.equal(switches, 1)
  assert.equal(store.state.openId, null)
  assert.equal(store.state.noteDraft, '')
  assert.deepEqual(
    store.state.cards?.map((c) => c.id),
    ['arcade-1'],
  )
  // A workspace with no board: no cards, no board.
  answer = { updated: '', mtime: 0, cards: [], board: null, workspace: null }
  await store.changed(0, null)
  assert.equal(store.state.board, null)
  assert.deepEqual(store.state.cards, [])
})

test('an older list answer that arrives last is dropped', async () => {
  const replies: ReturnType<typeof deferred<any>>[] = []
  const store = createStore({
    request: () => {
      const d = deferred<any>()
      replies.push(d)
      return d.promise
    },
  })
  const first = store.load()
  const second = store.load()
  replies[1].resolve({ updated: 'new', mtime: 2, cards: [], board: B })
  await second
  replies[0].resolve({ updated: 'old', mtime: 1, cards: [], board: B })
  await first
  assert.equal(store.state.updated, 'new')
})

test('Create board here runs init, then shows the new board', async () => {
  const sent: string[] = []
  let made = false
  const store = createStore({
    request: async (name) => {
      sent.push(name)
      if (name === 'docket.init') {
        made = true
        return { board: B }
      }
      return made
        ? { updated: 'i', mtime: 3, cards: [], board: B }
        : {
            updated: '',
            mtime: 0,
            cards: [],
            board: null,
            workspace: { name: 'bare', root: '/work/bare', local: true },
          }
    },
  })
  await store.load()
  assert.equal(store.state.board, null)
  await store.init()
  assert.deepEqual(sent, ['docket.list', 'docket.init', 'docket.list'])
  assert.equal((store.state.board as { file: string } | null)?.file, B.file)
})

const M = { file: '/work/arcade/.docket.json', name: 'arcade' }

test('a show reply from a board no longer shown is dropped, even for the same card id', async () => {
  let answer: any = { updated: 'u', mtime: 1, cards: [card('web-1', 'pending')], board: B }
  const shows: ReturnType<typeof deferred<{ card: Card }>>[] = []
  const store = createStore({
    request: (name) => {
      if (name === 'docket.list') return Promise.resolve(answer)
      const d = deferred<{ card: Card }>()
      shows.push(d)
      return d.promise
    },
  })
  await store.load()
  const slow = store.open('web-1')
  answer = {
    updated: 'm',
    mtime: 2,
    cards: [card('web-1', 'review', { title: 'Other board' })],
    board: M,
  }
  await store.changed(2, M.file)
  void store.open('web-1')
  shows[0].resolve({ card: card('web-1', 'pending', { title: 'Studio card' }) })
  await slow
  assert.equal(store.state.detail?.title, 'Other board')
})

test('a write answer from a board no longer shown does not replace the open card', async () => {
  let answer: any = { updated: 'u', mtime: 1, cards: [card('web-1', 'pending')], board: B }
  const note = deferred<any>()
  const store = createStore({
    request: (name) => {
      if (name === 'docket.list') return Promise.resolve(answer)
      if (name === 'docket.show') return Promise.resolve({ card: answer.cards[0] })
      return note.promise
    },
  })
  await store.load()
  await store.open('web-1')
  store.state.noteDraft = 'hello'
  const writing = store.note()
  answer = {
    updated: 'm',
    mtime: 2,
    cards: [card('web-1', 'review', { title: 'Other board' })],
    board: M,
  }
  await store.changed(2, M.file)
  await store.open('web-1')
  note.resolve({
    card: card('web-1', 'pending', { title: 'Studio card', notes: [{ at: 'x', text: 'hello' }] }),
    mtime: 3,
  })
  assert.equal(await writing, true)
  assert.equal(store.state.detail?.title, 'Other board')
})

test("a failed list after a board switch clears the last board's cards and open card", async () => {
  let fail = false
  let switches = 0
  const store = createStore(
    {
      request: async (name) => {
        if (name === 'docket.where')
          return {
            board: M,
            workspace: { name: 'arcade', root: '/work/arcade', local: true },
          }
        if (name === 'docket.list') {
          if (fail) throw new Error('list failed')
          return { updated: 'u', mtime: 1, cards: [card('web-1', 'pending')], board: B }
        }
        return { card: card('web-1', 'pending') }
      },
    },
    () => {},
    () => switches++,
  )
  await store.load()
  await store.open('web-1')
  fail = true
  await store.changed(-1)
  assert.equal(store.state.error, 'list failed')
  assert.equal(store.state.cards, null)
  assert.equal(store.state.board?.file, M.file)
  assert.equal(store.state.openId, null)
  assert.equal(switches, 1)
  // Nothing left to write to: the last board's card is gone.
  assert.equal(await store.move('review'), false)
})

test('a failed list on the same board keeps the cards on screen', async () => {
  let fail = false
  const store = createStore({
    request: async (name) => {
      if (name === 'docket.where') return { board: B, workspace: null }
      if (fail) throw new Error('list failed')
      return { updated: 'u', mtime: 1, cards: [card('web-1', 'pending')], board: B }
    },
  })
  await store.load()
  fail = true
  await store.changed(-1)
  assert.equal(store.state.error, 'list failed')
  assert.equal(store.state.cards?.length, 1)
})

// Drag and drop on the tab (ui/app.ts turns a drop or Shift+arrow into store.drop).
const STUDIO_COLUMNS: Status[] = ['pending', 'progress', 'review', 'blocked', 'done']
function dropStore(
  write: (name: string, input: any) => Promise<any> = async () => ({ card: null, mtime: 2 }),
) {
  const sent: { name: string; input: any }[] = []
  let cards = [card('web-1', 'pending'), card('web-2', 'review')]
  const store = createStore({
    request: async (name, input: any) => {
      if (name === 'docket.list')
        return {
          updated: 'u',
          mtime: 1,
          cards,
          board: B,
          statuses: ['pending', 'progress', 'review', 'blocked', 'done', 'archived'],
        }
      if (name === 'docket.where') return { board: B, workspace: null }
      if (name === 'docket.show') return { card: cards.find((c) => c.id === input.id) }
      sent.push({ name, input })
      const answer = await write(name, input)
      cards = cards.map((c) =>
        c.id === input.id ? { ...c, status: name === 'docket.close' ? 'done' : input.status } : c,
      )
      return answer
    },
  })
  return { store, sent }
}

test('a drop on another column moves the card there, shown in its new column while the write runs', async () => {
  const reply = deferred<any>()
  const { store, sent } = dropStore(() => reply.promise)
  await store.load()
  const dropped = store.drop('web-1', 'progress', STUDIO_COLUMNS)
  assert.deepEqual(store.state.moving, { id: 'web-1', to: 'progress' })
  reply.resolve({ card: null, mtime: 2 })
  assert.equal(await dropped, 'moved')
  assert.deepEqual(sent, [
    { name: 'docket.move', input: { id: 'web-1', status: 'progress', board: B.file } },
  ])
  assert.equal(store.state.moving, null)
  assert.equal(store.state.cards?.find((c) => c.id === 'web-1')?.status, 'progress')
})

test('a drop on its own column, or on a column not on screen, does nothing', async () => {
  const { store, sent } = dropStore()
  await store.load()
  assert.equal(await store.drop('web-1', 'pending', STUDIO_COLUMNS), 'same')
  // Archived is a target only while the toggle shows its column.
  assert.equal(await store.drop('web-1', 'archived', STUDIO_COLUMNS), 'refused')
  assert.equal(await store.drop('nope-1', 'review', STUDIO_COLUMNS), 'refused')
  assert.deepEqual(sent, [])
  assert.equal(store.state.moving, null)
})

test('a roadmap board takes no drop on blocked', async () => {
  const store = createStore({
    request: async () => ({
      updated: 'u',
      mtime: 1,
      cards: [card('x-1', 'pending')],
      board: B,
      statuses: ['pending', 'progress', 'review', 'done', 'archived'],
    }),
  })
  await store.load()
  assert.deepEqual(store.state.statuses, ['pending', 'progress', 'review', 'done', 'archived'])
  assert.equal(await store.drop('x-1', 'blocked', STUDIO_COLUMNS), 'refused')
})

test('a drop on Done asks for the verdict first; Enter closes the card with it', async () => {
  const { store, sent } = dropStore()
  await store.load()
  assert.equal(await store.drop('web-2', 'done', STUDIO_COLUMNS), 'ask')
  assert.deepEqual(store.state.asking, { id: 'web-2', from: 'review' })
  assert.deepEqual(sent, [])
  store.state.dropVerdict = 'Checked on staging.'
  assert.equal(await store.confirmDrop(), 'moved')
  assert.deepEqual(sent, [
    { name: 'docket.close', input: { id: 'web-2', verdict: 'Checked on staging.', board: B.file } },
  ])
  assert.equal(store.state.asking, null)
  assert.equal(store.state.cards?.find((c) => c.id === 'web-2')?.status, 'done')
})

test('a drop on Done closes the card with a blank verdict too', async () => {
  const { store, sent } = dropStore()
  await store.load()
  assert.equal(await store.drop('web-2', 'done', STUDIO_COLUMNS), 'ask')
  assert.equal(await store.confirmDrop(), 'moved')
  assert.deepEqual(sent, [
    { name: 'docket.close', input: { id: 'web-2', verdict: '', board: B.file } },
  ])
  assert.equal(store.state.cards?.find((c) => c.id === 'web-2')?.status, 'done')
})

test('Esc on the Done verdict cancels: the card stays and nothing is written', async () => {
  const { store, sent } = dropStore()
  await store.load()
  await store.drop('web-2', 'done', STUDIO_COLUMNS)
  store.state.dropVerdict = 'half typed'
  store.cancelDrop()
  assert.equal(store.state.asking, null)
  assert.equal(store.state.dropVerdict, '')
  assert.equal(store.state.cards?.find((c) => c.id === 'web-2')?.status, 'review')
  assert.deepEqual(sent, [])
})

test('a failed drop puts the card back with the error', async () => {
  const { store } = dropStore(async () => {
    throw new Error('board: card web-1 is locked')
  })
  await store.load()
  assert.equal(await store.drop('web-1', 'review', STUDIO_COLUMNS), 'failed')
  assert.equal(store.state.moving, null)
  assert.equal(store.state.cards?.find((c) => c.id === 'web-1')?.status, 'pending')
  assert.equal(store.state.error, 'board: card web-1 is locked')
})

test('a second drop while one is writing is dropped, as is one during a detail write', async () => {
  const reply = deferred<any>()
  const { store, sent } = dropStore(() => reply.promise)
  await store.load()
  const first = store.drop('web-1', 'progress', STUDIO_COLUMNS)
  assert.equal(await store.drop('web-2', 'pending', STUDIO_COLUMNS), 'refused')
  assert.equal(await store.drop('web-2', 'done', STUDIO_COLUMNS), 'refused')
  reply.resolve({ card: null, mtime: 2 })
  await first
  assert.deepEqual(
    sent.map((s) => s.input.id),
    ['web-1'],
  )
  // And no drop while the Done verdict is still open.
  await store.drop('web-2', 'done', STUDIO_COLUMNS)
  assert.equal(await store.drop('web-1', 'pending', STUDIO_COLUMNS), 'refused')
})

test('the open card keeps its check across a reload whose list leaves it out, then takes the full card', async () => {
  const full = card('web-1', 'pending', { check: 'Tests pass.', what: 'Why it matters' })
  let shows = 0
  const store = createStore({
    request: async (name) => {
      if (name === 'docket.list')
        return {
          updated: 'u',
          mtime: 1,
          cards: [{ ...full, check: null, what: undefined }],
          board: B,
        }
      shows++
      return { card: full }
    },
  })
  await store.load()
  await store.open('web-1')
  assert.equal(store.state.detail?.check, 'Tests pass.')
  await store.changed(9)
  assert.equal(store.state.detail?.check, 'Tests pass.')
  await new Promise((r) => setTimeout(r, 0))
  assert.equal(shows, 2)
  assert.equal(store.state.detail?.what, 'Why it matters')
})

test('Shift+Right and Shift+Left move through the same drop path; into Done they still ask', async () => {
  const { store, sent } = dropStore()
  await store.load()
  // What ui/app.ts does for the focused card: the column beside it, then a drop there.
  const key = (id: string, step: -1 | 1) => {
    const c = store.state.cards!.find((x) => x.id === id)!
    const to = neighbour(STUDIO_COLUMNS, c.status, step)
    return to ? store.drop(id, to, STUDIO_COLUMNS) : Promise.resolve('refused')
  }
  assert.equal(await key('web-1', 1), 'moved')
  assert.equal(await key('web-1', -1), 'moved')
  assert.equal(await key('web-1', -1), 'refused')
  assert.deepEqual(
    sent.map((s) => s.input.status),
    ['progress', 'pending'],
  )
  // web-2 is in review; right of it is blocked, then Done, which asks.
  assert.equal(await key('web-2', 1), 'moved')
  assert.equal(await key('web-2', 1), 'ask')
  assert.equal(sent.length, 3)
})

test('a roadmap list carries its phases and current one; the personal board has none', async () => {
  const phases = [
    { n: 1, name: 'A' },
    { n: 2, name: 'B' },
  ]
  const roadmap = createStore({
    request: async () => ({
      updated: 'u',
      mtime: 1,
      cards: [card('web-1', 'pending', { phase: 2 })],
      board: B,
      phases,
      current: 2,
    }),
  })
  await roadmap.load()
  assert.deepEqual(roadmap.state.phases, phases)
  assert.equal(roadmap.state.current, 2)
  const personal = createStore({
    request: async () => ({ updated: 'u', mtime: 1, cards: [card('web-1', 'pending')], board: B }),
  })
  await personal.load()
  assert.deepEqual(personal.state.phases, [])
  assert.equal(personal.state.current, null)
})

test('a bound store asks for its root on every read and hears only its own board', async () => {
  const asked: [string, unknown][] = []
  const A = { file: '/store/a.json', name: 'a', root: '/work/a' }
  let mtime = 1
  const api: Api = {
    request: async (name, input) => {
      asked.push([name, input])
      return {
        updated: 'u',
        mtime,
        cards: [card('a-1', 'pending')],
        board: A,
        workspace: null,
        statuses: [],
      }
    },
  }
  const store = createStore(
    api,
    () => {},
    () => {},
    { root: '/work/a' },
  )
  assert.equal(store.bound, '/work/a')
  await store.load()
  assert.deepEqual(asked, [['docket.list', { root: '/work/a' }]])
  // Another board's change, or a focus change (no board named), from the focused workspace: ignored.
  mtime = 2
  await store.changed(9, '/store/b.json')
  assert.equal(asked.length, 1)
  await store.changed(9, A.file)
  assert.deepEqual(asked[1], ['docket.list', { root: '/work/a' }])
  assert.equal(store.state.mtime, 2)
  // Unbound, the store follows the focus and names no root.
  const free = createStore(api)
  assert.equal(free.bound, null)
  await free.load()
  assert.deepEqual(asked[2], ['docket.list', undefined])
})

test('a bound store follows its own poll onto the board its root has now, and still ignores broadcasts', async () => {
  let board = { file: '/store/a.json', name: 'a', root: '/work/a' }
  let reads = 0
  const api: Api = {
    request: async () => {
      reads++
      return {
        updated: 'u',
        mtime: 1,
        cards: [card('a-1', 'pending')],
        board,
        workspace: null,
        statuses: [],
      }
    },
  }
  const store = createStore(
    api,
    () => {},
    () => {},
    { root: '/work/a' },
  )
  await store.load()
  // The root is registered again under another name: its board file changes.
  board = { file: '/store/a2.json', name: 'a2', root: '/work/a' }
  await store.changed(1, '/store/a2.json')
  assert.equal(reads, 1)
  await store.changed(1, '/store/a2.json', true)
  assert.equal(reads, 2)
  assert.equal(store.state.board?.file, '/store/a2.json')
  await store.changed(1, '/store/a.json')
  assert.equal(reads, 2)
})

test('agents: the state comes from the worker; Remove and Add go one at a time and a failure is kept for the footer', async () => {
  const calls: unknown[] = []
  let fail = false
  const api: Api = {
    request: async (name: string, input?: unknown) => {
      calls.push([name, input])
      if (fail) throw new Error('EACCES')
      return name === 'docket.agents'
        ? { on: true, problem: null }
        : { on: (input as { on: boolean }).on, problem: null }
    },
  }
  const store = createStore(api)
  await store.loadAgents()
  assert.deepEqual(store.state.agents, { on: true, problem: null })
  const first = store.setAgents(false)
  assert.equal(store.state.agentsBusy, true)
  await store.setAgents(true) // refused while the first is out
  await first
  assert.deepEqual(store.state.agents, { on: false, problem: null })
  assert.deepEqual(calls, [
    ['docket.agents', undefined],
    ['docket.setAgents', { on: false }],
  ])
  fail = true
  await store.setAgents(true)
  assert.equal(store.state.agentsError, 'EACCES')
  assert.equal(store.state.agentsBusy, false)
  assert.deepEqual(store.state.agents, { on: false, problem: null })
})

test('agents: a slow read started before an Add or Remove does not undo its answer', async () => {
  const read = deferred<{ on: boolean; problem: null }>()
  const api: Api = {
    request: (name: string, input?: unknown) =>
      name === 'docket.agents'
        ? read.promise
        : Promise.resolve({ on: (input as { on: boolean }).on, problem: null }),
  }
  const store = createStore(api)
  const slow = store.loadAgents()
  await store.setAgents(false)
  read.resolve({ on: true, problem: null })
  await slow
  assert.deepEqual(store.state.agents, { on: false, problem: null })
})

test('a failed full read of the open card is retried by the next poll, even with the board unchanged', async () => {
  let mtime = 1
  let shows = 0
  let failing = false
  const api: Api = {
    request: async (name) => {
      if (name === 'docket.list')
        return { updated: 'u', mtime, cards: [card('web-1', 'review')], board: B }
      if (name === 'docket.show') {
        shows++
        if (failing) throw new Error('busy')
        return { card: card('web-1', 'review', { description: `read ${shows}` }) }
      }
      throw new Error(name)
    },
  }
  const store = createStore(api)
  await store.load()
  await store.open('web-1')
  assert.equal(store.state.detail?.description, 'read 1')
  // The board moves and the full read behind that reload fails.
  failing = true
  mtime = 2
  await store.changed(2)
  await new Promise((r) => setTimeout(r, 0))
  assert.equal(shows, 2)
  assert.equal(store.state.detail?.description, 'read 1')
  // Same mtime: the poll reads the card again, and a success clears the mark.
  failing = false
  await store.changed(2)
  assert.equal(shows, 3)
  assert.equal(store.state.detail?.description, 'read 3')
  await store.changed(2)
  assert.equal(shows, 3)
  // A mark does not outlive the card.
  failing = true
  mtime = 3
  await store.changed(3)
  await new Promise((r) => setTimeout(r, 0))
  store.closeDetail()
  failing = false
  await store.changed(3)
  assert.equal(shows, 4)
})

test('an older full read of the open card arriving last does not overwrite the newer one', async () => {
  let mtime = 1
  const replies: ReturnType<typeof deferred<any>>[] = []
  let shows = 0
  const api: Api = {
    request: async (name) => {
      if (name === 'docket.list')
        return { updated: 'u', mtime, cards: [card('web-1', 'review')], board: B }
      if (name === 'docket.show') {
        if (++shows === 1) return { card: card('web-1', 'review', { description: 'first' }) }
        const d = deferred<any>()
        replies.push(d)
        return d.promise
      }
      throw new Error(name)
    },
  }
  const store = createStore(api)
  await store.load()
  await store.open('web-1')
  mtime = 2
  await store.changed(2)
  await new Promise((r) => setTimeout(r, 0))
  mtime = 3
  await store.changed(3)
  await new Promise((r) => setTimeout(r, 0))
  assert.equal(replies.length, 2)
  replies[1].resolve({ card: card('web-1', 'review', { description: 'newer' }) })
  await new Promise((r) => setTimeout(r, 0))
  replies[0].resolve({ card: card('web-1', 'review', { description: 'older' }) })
  await new Promise((r) => setTimeout(r, 0))
  assert.equal(store.state.detail?.description, 'newer')
})

test('an older full read that fails last does not mark the card stale after a newer one succeeded', async () => {
  let mtime = 1
  const replies: { resolve: (v: any) => void; reject: (e: Error) => void }[] = []
  let shows = 0
  const api: Api = {
    request: async (name) => {
      if (name === 'docket.list')
        return { updated: 'u', mtime, cards: [card('web-1', 'review')], board: B }
      if (name === 'docket.show') {
        if (++shows === 1) return { card: card('web-1', 'review') }
        return new Promise((resolve, reject) => replies.push({ resolve, reject }))
      }
      throw new Error(name)
    },
  }
  const store = createStore(api)
  await store.load()
  await store.open('web-1')
  mtime = 2
  await store.changed(2)
  await new Promise((r) => setTimeout(r, 0))
  mtime = 3
  await store.changed(3)
  await new Promise((r) => setTimeout(r, 0))
  replies[1].resolve({ card: card('web-1', 'review') })
  await new Promise((r) => setTimeout(r, 0))
  replies[0].reject(new Error('busy'))
  await new Promise((r) => setTimeout(r, 0))
  await store.changed(3)
  assert.equal(shows, 3)
})

test('an older refresh reply arriving after a newer open read is dropped', async () => {
  let mtime = 1
  const pending: ((c: Card) => void)[] = []
  let shows = 0
  const api: Api = {
    request: async (name) => {
      if (name === 'docket.list')
        return { updated: 'u', mtime, cards: [card('web-1', 'review')], board: B }
      if (name === 'docket.show') {
        if (++shows === 1) return { card: card('web-1', 'review', { description: 'first' }) }
        return new Promise((resolve) => pending.push((c) => resolve({ card: c })))
      }
      throw new Error(name)
    },
  }
  const store = createStore(api)
  await store.load()
  await store.open('web-1')
  // A reload starts a refresh; then the card is opened again, a newer read.
  mtime = 2
  await store.changed(2)
  await new Promise((r) => setTimeout(r, 0))
  const reopened = store.open('web-1')
  assert.equal(pending.length, 2)
  pending[1](card('web-1', 'review', { description: 'newer' }))
  await reopened
  pending[0](card('web-1', 'review', { description: 'older' }))
  await new Promise((r) => setTimeout(r, 0))
  assert.equal(store.state.detail?.description, 'newer')
})

test('polls while a stale retry is in flight start no second read', async () => {
  let mtime = 1
  let shows = 0
  let failing = false
  const pending: ((c: Card) => void)[] = []
  const api: Api = {
    request: async (name) => {
      if (name === 'docket.list')
        return { updated: 'u', mtime, cards: [card('web-1', 'review')], board: B }
      if (name === 'docket.show') {
        shows++
        if (failing) throw new Error('busy')
        if (shows === 1) return { card: card('web-1', 'review') }
        return new Promise((resolve) => pending.push((c) => resolve({ card: c })))
      }
      throw new Error(name)
    },
  }
  const store = createStore(api)
  await store.load()
  await store.open('web-1')
  failing = true
  mtime = 2
  await store.changed(2)
  await new Promise((r) => setTimeout(r, 0))
  assert.equal(shows, 2)
  // The retry is slow: polls meanwhile start nothing else, and its answer applies.
  failing = false
  const retry = store.changed(2)
  await store.changed(2)
  await store.changed(2)
  assert.equal(shows, 3)
  pending[0](card('web-1', 'review', { description: 'back' }))
  await retry
  assert.equal(store.state.detail?.description, 'back')
  await store.changed(2)
  assert.equal(shows, 3)
})

test('a failed open read is retried by the next poll on an unchanged board, and a success clears the mark', async () => {
  let shows = 0
  let failing = true
  const api: Api = {
    request: async (name) => {
      if (name === 'docket.list')
        return { updated: 'u', mtime: 1, cards: [card('web-1', 'review')], board: B }
      if (name === 'docket.show') {
        shows++
        if (failing) throw new Error('busy')
        return { card: card('web-1', 'review', { description: 'full' }) }
      }
      throw new Error(name)
    },
  }
  const store = createStore(api)
  await store.load()
  await store.open('web-1')
  assert.equal(store.state.error, 'busy')
  assert.equal(shows, 1)
  failing = false
  await store.changed(1)
  assert.equal(shows, 2)
  assert.equal(store.state.detail?.description, 'full')
  await store.changed(1)
  assert.equal(shows, 2)
})

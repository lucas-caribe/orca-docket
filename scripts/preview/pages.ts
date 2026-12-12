// Every state of the plugin's pages, built as static HTML from the real render functions in
// ui/view.ts and the real shells in ui/*.html. `npm run preview` photographs them; the test
// renders them without a browser, so a markup change the fixtures no longer match fails CI.
import { readFileSync } from 'node:fs'
import { TABS, matches, type Card, type Status, type Tab } from '../../ui/model'
import { menuFooterHtml, menuListHtml } from '../../ui/menu'
import * as v from '../../ui/view'

export type Page = {
  name: string
  width: number
  height: number
  /** A string the page's markup must contain: the element the state exists to show. */
  key: string
  html: string
}

const ui = (file: string) => readFileSync(new URL(`../../ui/${file}`, import.meta.url), 'utf8')

// Orca's dark theme variables. Orca passes these to a plugin's frames; the stand-in values are
// the `.dark` block of Orca's renderer stylesheet (--background, --foreground,
// --muted-foreground, --border, --ring, --primary, --primary-foreground). Compare them with
// that block when Orca's theme changes.
const THEME =
  '<style>html.dark{--orca-background:#0a0a0a;--orca-foreground:#f0f0f0;--orca-muted-foreground:#acacac;--orca-border:#ffffff12;--orca-ring:#737373;--orca-primary:#e5e5e5;--orca-primary-foreground:#171717}</style>'

const card = (id: string, status: Status, extra: Partial<Card> = {}): Card => ({
  id,
  project: 'web',
  title: `Card ${id}`,
  status,
  model: 'sonnet',
  ref: null,
  repo: 'web-app',
  deps: [],
  check: null,
  parent: null,
  notes: [],
  verdict: null,
  ...extra,
})

const verdictText =
  'Checked the Set-Cookie header in the browser: Secure, HttpOnly and SameSite=Lax.'
const cards = [
  card('web-1', 'progress', { title: 'Sign-in page', ref: 'docs/auth.md', model: 'you' }),
  card('web-2', 'review', { title: 'Password reset email', deps: ['web-1'] }),
  card('web-3', 'blocked', { title: 'Rate limit the login endpoint', deps: ['web-1', 'web-2'] }),
  card('web-4', 'pending', {
    title: 'Settings page with a long title that wraps onto a second line and then some more',
    ref: 'https://example.com/issues/42',
  }),
  card('web-5', 'pending', { title: 'Profile avatar upload' }),
  card('web-6', 'pending', { title: 'Audit log export', model: null, repo: null }),
  card('web-7', 'done', { title: 'Session cookie flags', verdict: verdictText }),
  card('web-8', 'done', { title: 'Remove the old login form' }),
]
const detailCard = card('web-4', 'pending', {
  title: 'Settings page',
  ref: 'https://example.com/issues/42',
  deps: ['web-1', 'web-9'],
  check:
    'Open **/settings**, change the name, reload: the new name shows.\n\n- Works signed out too\n- `npm test` passes',
  notes: [
    { at: '2026-12-10 11:18', text: 'Started on the form; the API call is next.' },
    { at: '2026-12-09 16:02', text: 'Picked up from the plan.' },
  ],
})
const descTitle = 'Stale PR label on build alerts'
const descShort =
  'Build alerts for `master` say *PR: Release master to production* because the PR lookup takes the first PR for the branch, merged or not.\n\n- Lookup: `getPrForBranch` queries by source branch with no state filter\n- Fix: add `state = OPEN`, or skip the lookup when `CHANGE_ID` is unset\n- Then `master` falls back to *Branch: master*'
const descLong =
  'Build alerts for `master` say *PR: Release master to production* because the PR lookup takes the first PR for the branch, merged or not. Anyone reading the alert thinks a release is still waiting, so the channel keeps asking who forgot to ship it.\n\nThe lookup lives in the shared build library and is called from the alert step on every build, including builds that have no pull request at all (branch builds on `master`, nightly runs).\n\n- Lookup: `getPrForBranch` queries by source branch with no state filter\n- Fix: add `state = OPEN`, or skip the lookup when `CHANGE_ID` is unset\n- Then `master` falls back to *Branch: master*\n- Keep the alert text for real pull requests as it is\n\nThe query after the fix:\n\n```\nGET /pullrequests?q=source.branch.name="master"&state=OPEN\n```'
const descCard: Card = { ...detailCard, title: descTitle, description: descShort }
const descLongCard: Card = { ...detailCard, title: descTitle, description: descLong }
const noDescCard: Card = { ...detailCard, title: descTitle }
const all = [...cards.filter((c) => c.id !== 'web-4'), detailCard]
const findCard: Card = {
  ...detailCard,
  notes: [
    { at: '2026-12-10 11:18', text: 'The **settings** form saves; the Settings API call is next.' },
    { at: '2026-12-09 16:02', text: 'Picked up from the plan.' },
    { at: '2026-12-08 09:40', text: 'Read how the old `settings` form validates names.' },
  ],
}

const codeCard: Card = {
  ...detailCard,
  notes: [
    {
      at: '2026-12-10 11:18',
      text: 'Run it with:\n\n```\nnpm run test -- --reporter=spec --timeout=30000 --bail --retries=3 ui/find.test.ts\n```',
    },
  ],
}

const base: v.DetailState = {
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
const targets = [
  {
    kind: 'agent',
    key: 'a1',
    terminalId: 't1',
    workspaceId: 'w',
    workspace: 'web',
    label: 'Claude 1',
  },
  { kind: 'new', key: 'n', workspaceId: 'w', workspace: 'web', label: 'New Claude agent' },
] as const
const sending: NonNullable<v.DetailState['sending']> = {
  id: 'web-4',
  loading: false,
  pending: false,
  prompt: 'Board card web-4: Settings page. Run `docket show web-4` and work on it.',
  targets: [...targets],
  choice: 'a1',
  surface: 'chat',
  canChat: true,
}
const newAgent: NonNullable<v.DetailState['sending']> = { ...sending, choice: 'n' }

const boardInfo = { name: 'web-app', file: '/demo/web-app/.orca-docket/board.json' }
const agents = { on: true, problem: null }
const opts = { showAll: false, project: false }

/** Fills the element `#id` of a page shell: the markup goes right after its opening tag. */
function fill(html: string, id: string, inner: string): string {
  const re = new RegExp(`(<[a-z]+ id="${id}"[^>]*>)`)
  if (!re.test(html)) throw new Error(`the page has no #${id}`)
  return html.replace(re, `$1${inner}`)
}

/** Replaces one piece of a shell, failing when the shell no longer has it. */
function swap(html: string, from: string, to: string): string {
  if (!html.includes(from)) throw new Error(`the page has no ${from}`)
  return html.replace(from, () => to)
}

/** A field to focus once the page has loaded, with the text typed into it and whether to scroll down. */
type Focus = {
  id: string
  value?: string
  scroll?: boolean
  /** Runs the find for this query over the open card, with the match at `findAt` (0-based) current. */
  find?: string
  findAt?: number
}

/** The one script every page carries: it reads the body's data attributes, so no page-specific
 * text ever reaches script code. */
const FOCUS_SCRIPT = `<script>addEventListener('load',()=>{const d=document.body.dataset;if(d.find!==undefined){const q=d.find.toLowerCase(),r=[];for(const p of document.querySelectorAll('.d-title,.d-desc-body,.d-check,.note-text')){const w=document.createTreeWalker(p,NodeFilter.SHOW_TEXT),gs=new Map;for(let n=w.nextNode();n;n=w.nextNode()){let b=n.parentElement.closest('p,li,td,th,h1,h2,h3,h4,h5,h6,pre,blockquote');if(!b||!p.contains(b))b=p;gs.set(b,[...(gs.get(b)||[]),n])}for(const ns of gs.values()){const t=ns.map(n=>n.data).join('').toLowerCase();for(let i=q?t.indexOf(q):-1;i>=0;i=t.indexOf(q,i+q.length)){let o=0,g=document.createRange();for(const n of ns){const l=n.data.length;if(i>=o&&i<o+l)g.setStart(n,i-o);if(i+q.length>o&&i+q.length<=o+l){g.setEnd(n,i+q.length-o);break}o+=l}r.push(g)}}}const k=Math.min(Number(d.findAt||0),Math.max(r.length-1,0));if(r.length){CSS.highlights.set('find-match',new Highlight(...r));CSS.highlights.set('find-current',new Highlight(r[k]))}for(let e=r.length?r[k].startContainer.parentElement:null;e;e=e.parentElement)if(e.scrollWidth>e.clientWidth&&/auto|scroll/.test(getComputedStyle(e).overflowX)){const a=r[k].getBoundingClientRect();e.scrollLeft+=a.right-e.getBoundingClientRect().right+8}document.getElementById('find-count').textContent=r.length?k+1+' of '+r.length:'No matches'}if(!d.focus)return;const e=document.getElementById(d.focus);if(d.value!==undefined)e.value=d.value;e.focus();e.setSelectionRange?.(e.value.length,e.value.length);if(d.scroll!==undefined)scrollTo(0,document.body.scrollHeight)})</script>`

/** Marks the field to focus on the body (HTML-escaped) and adds the script. */
function finish(html: string, f?: Focus): string {
  const attrs = f
    ? ` data-focus="${v.esc(f.id)}"${f.value !== undefined ? ` data-value="${v.esc(f.value)}"` : ''}${f.scroll ? ' data-scroll' : ''}${f.find !== undefined ? ` data-find="${v.esc(f.find)}" data-find-at="${f.findAt ?? 0}"` : ''}`
    : ''
  const body = /<body class="[^"]*"/.exec(html)
  if (!body) throw new Error('the page has no body')
  return swap(html, body[0], body[0] + attrs).replace('</body>', () => `${FOCUS_SCRIPT}</body>`)
}

export function renderPages(cssUrl: string): Page[] {
  const shell = (name: string) =>
    ui(`${name}.html`)
      .replace('<html lang="en">', '<html lang="en" class="dark">')
      .replace('href="./app.css" />', () => `href="${cssUrl}" />${THEME}`)
      .replace(/<script type="module"[^>]*><\/script>/, '')
      .replace(/<span data-icon="(\w+)"><\/span>/g, (_, k: keyof typeof v.ICON) => v.ICON[k])

  /** What the app draws from its state (see render in ui/app.ts): `cards` is null until the first
   * read finishes, `board` is false in a folder with no board, `loading` spins Refresh. */
  type Load = { cards?: Card[] | null; board?: boolean; error?: string; loading?: boolean }
  const skeletonSummary =
    '<div class="summary"><div class="bar"></div><div class="summary-line"><span class="sk sk-text"></span></div></div>'

  /** The header both surfaces share: board name, summary and the Refresh button. */
  function header(h: string, { cards: all = cards, board = true, loading = false }: Load) {
    const loaded = all !== null
    h = fill(
      h,
      'picker',
      loaded
        ? v.titleHtml(board ? boardInfo : null, ['web', 'api'], 'web')
        : '<span class="sk sk-name"></span>',
    )
    h = fill(h, 'summary', !loaded ? skeletonSummary : board ? v.summaryHtml(all) : '')
    if (loading) {
      const refresh = /id="refresh"\s+class="icon-btn/.exec(h)
      if (!refresh) throw new Error('the page has no Refresh button')
      h = swap(h, refresh[0], `${refresh[0]} is-spinning`)
    }
    return h
  }

  const sidebar = ({
    tab = 'next' as Tab,
    query = '',
    search = false,
    detail = '',
    focus,
    ...load
  }: Load & { tab?: Tab; query?: string; search?: boolean; detail?: string; focus?: Focus }) => {
    const { cards: all = cards, board = true } = load
    const noBoard = all !== null && !board
    let h = header(shell('sidebar'), load)
    if (noBoard) {
      h = swap(h, 'id="search-toggle"', 'id="search-toggle" disabled')
      h = swap(h, 'id="search"', 'id="search" disabled')
    }
    if (search || query) {
      h = swap(h, 'class="search" hidden', 'class="search"')
      h = swap(h, 'aria-pressed="false"', 'aria-pressed="true"')
    }
    let list: string
    let listed = false
    if (all === null) {
      list = load.error ? v.errorHtml(load.error, 'retry') : v.skeletonHtml('rows')
    } else if (!board) {
      list = v.noBoardHtml({ name: 'web-app', root: '/demo/web-app', local: true })
    } else {
      const shown = all.filter((c) => matches(c, query))
      const shownCounts = Object.fromEntries(
        TABS.map((t) => [t.id, shown.filter((c) => t.statuses.includes(c.status)).length]),
      ) as Record<Tab, number>
      h = fill(h, 'tabs', v.tabsHtml(tab, shownCounts))
      const groups = TABS.find((t) => t.id === tab)!
        .statuses.map((s) => [s, shown.filter((c) => c.status === s)] as const)
        .filter(([, l]) => l.length)
        .map(([s, l]) => v.groupHtml(all, s, l, opts))
      listed = groups.length > 0
      list = listed ? groups.join('') : v.emptyHtml(all.length ? tab : null, query)
      h = fill(h, 'error-slot', load.error ? v.errorHtml(load.error, 'dismiss') : '')
    }
    h = fill(h, 'list', list)
    h = fill(
      h,
      'foot',
      v.footHtml(board && all ? 'Board updated today 11:18' : '', listed, agents, false, ''),
    )
    if (detail) {
      h = swap(h, '<section id="list-view">', '<section id="list-view" hidden>')
      h = swap(h, '<section id="detail-view" hidden>', `<section id="detail-view">${detail}`)
    }
    return finish(h, focus)
  }

  const tab = ({
    asking = '',
    folded = [] as Status[],
    open = '',
    detail = '',
    focus,
    ...load
  }: Load & {
    asking?: string
    folded?: Status[]
    open?: string
    detail?: string
    focus?: Focus
  }) => {
    const all = load.cards === undefined ? cards : load.cards
    let h = header(shell('docket'), load)
    h = fill(h, 'updated', all ? 'Updated today 11:18' : '')
    let board: string
    if (all === null) {
      board = load.error
        ? `<div class="board-message">${v.errorHtml(load.error, 'retry')}</div>`
        : v.skeletonHtml('columns')
    } else {
      const columns = (['pending', 'progress', 'review', 'blocked', 'done'] as const)
        .map((s) =>
          v.columnHtml(
            all,
            s,
            all.filter((c) => (c.id === asking ? s === 'done' : c.status === s)),
            {
              ...opts,
              openId: open || null,
              askingId: asking || null,
              collapsed: folded.includes(s),
            },
          ),
        )
        .join('')
      board = `<div class="columns">${columns}</div>`
    }
    h = fill(h, 'board', board)
    if (detail) {
      h = swap(h, '<body class="surface-tab">', '<body class="surface-tab has-detail">')
      h = swap(
        h,
        'class="pane" aria-label="Card detail" hidden>',
        `class="pane" aria-label="Card detail">${detail}`,
      )
    }
    return finish(h, focus)
  }

  const d = (c: Card, s: Partial<v.DetailState> = {}) => v.detailHtml(all, c, { ...base, ...s })
  const doneCard = (verdict: string | null) =>
    card('web-7', 'done', { title: 'Session cookie flags', verdict })

  const SIDE = { left: 21, top: 136, width: 318 }
  const TABAT = { left: 862, top: 190, width: 396 }
  /** The send menu drawn open under its field, as ui/menu.ts draws it: the list and the footer in a
   * popover at a fixed spot (the field's own position on that page). */
  const menuOpen = (
    html: string,
    sending: NonNullable<v.DetailState['sending']>,
    at: { left: number; top: number; width: number },
  ) => {
    const groups = v.sendMenuGroups(sending.targets, sending.surface)
    const footer = v.sendMenuFooter(sending.targets, sending.surface, () => {}, sending.canChat)
    const active = sending.targets.findIndex((t) => t.key === sending.choice)
    const spec = { label: 'Send to', groups, current: sending.choice }
    const list = menuListHtml('send-target', spec, active)
    const pop = `<div class="menu-pop" style="left:${at.left}px;top:${at.top}px;min-width:${at.width}px;max-width:${at.width}px">${list}${footer ? menuFooterHtml(footer) : ''}</div>`
    return swap(html, '</body>', `${pop}</body>`)
  }
  const page = (name: string, width: number, height: number, key: string, html: string): Page => ({
    name,
    width,
    height,
    key,
    html,
  })
  return [
    // Sidebar list and search.
    page('sidebar-list', 360, 900, 'class="group', sidebar({})),
    page(
      'sidebar-search-focus',
      360,
      900,
      'id="search"',
      sidebar({ search: true, focus: { id: 'search' } }),
    ),
    page(
      'sidebar-search-typed',
      360,
      900,
      'id="search"',
      sidebar({ query: 'sign', focus: { id: 'search', value: 'sign' } }),
    ),
    page(
      'sidebar-error',
      360,
      900,
      'class="error"',
      sidebar({ error: 'Could not move web-5: the board file is locked by another write.' }),
    ),
    page(
      'sidebar-error-retry',
      360,
      500,
      'class="error"',
      sidebar({
        cards: null,
        error: 'Could not read the board: docket exited with 1.',
        tab: 'all',
      }),
    ),
    page('sidebar-loading', 360, 600, 'aria-busy="true"', sidebar({ cards: null, loading: true })),
    page(
      'sidebar-empty-next',
      360,
      600,
      'class="empty"',
      sidebar({ cards: cards.filter((c) => c.status === 'done') }),
    ),
    page('sidebar-empty-all', 360, 600, 'empty-ask', sidebar({ cards: [], tab: 'all' })),
    page(
      'sidebar-empty-search',
      360,
      600,
      'class="empty"',
      sidebar({ query: 'zzz', focus: { id: 'search', value: 'zzz' } }),
    ),
    page('sidebar-no-board', 360, 600, 'class="empty', sidebar({ board: false })),
    // Sidebar detail.
    page('detail-composer-rest', 360, 1300, 'class="detail', sidebar({ detail: d(detailCard) })),
    page(
      'detail-composer-focus',
      360,
      1300,
      'id="note-draft"',
      sidebar({ detail: d(detailCard), focus: { id: 'note-draft' } }),
    ),
    page(
      'detail-composer-typed',
      360,
      1300,
      'The form saves now.',
      sidebar({
        detail: d(detailCard, { noteDraft: 'The form saves now.' }),
        focus: { id: 'note-draft' },
      }),
    ),
    page(
      'detail-close-focus',
      360,
      1400,
      'class="close-box',
      sidebar({
        detail: d(detailCard, { closing: true }),
        focus: { id: 'verdict-draft', scroll: true },
      }),
    ),
    page(
      'detail-close-typed',
      360,
      1400,
      'Changed the name and reloaded',
      sidebar({
        detail: d(detailCard, {
          closing: true,
          verdictDraft: 'Changed the name and reloaded: it shows.',
        }),
        focus: { id: 'verdict-draft', scroll: true },
      }),
    ),
    page(
      'detail-send',
      360,
      1500,
      'class="send-box"',
      sidebar({ detail: d(detailCard, { sending }) }),
    ),
    page(
      'detail-send-focus',
      360,
      1500,
      'id="send-target"',
      sidebar({ detail: d(detailCard, { sending }), focus: { id: 'send-target' } }),
    ),
    page(
      'detail-send-new-chat',
      360,
      700,
      'title="Opens in Chat"',
      sidebar({ detail: d(detailCard, { sending: newAgent }) }),
    ),
    page(
      'detail-send-new-terminal',
      360,
      700,
      'title="Opens in Terminal"',
      sidebar({ detail: d(detailCard, { sending: { ...newAgent, surface: 'terminal' } }) }),
    ),
    page(
      'detail-send-menu-chat',
      360,
      700,
      'class="menu-foot"',
      menuOpen(sidebar({ detail: d(detailCard, { sending: newAgent }) }), newAgent, SIDE),
    ),
    page(
      'detail-send-menu-terminal',
      360,
      700,
      'class="menu-foot"',
      menuOpen(
        sidebar({ detail: d(detailCard, { sending: { ...newAgent, surface: 'terminal' } }) }),
        { ...newAgent, surface: 'terminal' },
        SIDE,
      ),
    ),
    page(
      'detail-send-menu-no-chat',
      360,
      700,
      'class="menu-foot"',
      menuOpen(
        sidebar({
          detail: d(detailCard, { sending: { ...newAgent, surface: 'terminal', canChat: false } }),
        }),
        { ...newAgent, surface: 'terminal', canChat: false },
        SIDE,
      ),
    ),
    page(
      'detail-send-menu-session',
      360,
      700,
      'class="menu-foot"',
      menuOpen(sidebar({ detail: d(detailCard, { sending }) }), sending, SIDE),
    ),
    page(
      'detail-sent-new-chat',
      360,
      1300,
      'class="sent',
      sidebar({
        detail: d(detailCard, {
          sent: {
            id: 'web-4',
            target: targets[1],
            terminalId: null,
            started: { surface: 'chat', why: null, delivery: 'delivered', warning: null },
          },
        }),
      }),
    ),
    page(
      'detail-sent-new-fallback',
      360,
      1300,
      'class="sent',
      sidebar({
        detail: d(detailCard, {
          sent: {
            id: 'web-4',
            target: targets[1],
            terminalId: null,
            started: {
              surface: 'terminal',
              why: 'Claude cannot open as a chat on this host',
              delivery: 'unconfirmed',
              warning: null,
            },
          },
        }),
      }),
    ),
    page(
      'detail-sent-new-terminal',
      360,
      1300,
      'class="sent',
      sidebar({
        detail: d(detailCard, {
          sent: {
            id: 'web-4',
            target: targets[1],
            terminalId: 't1',
            started: { surface: 'terminal', why: null, delivery: 'pending', warning: null },
          },
        }),
      }),
    ),
    page(
      'detail-sent-new-warning',
      360,
      1300,
      'class="sent',
      sidebar({
        detail: d(detailCard, {
          sent: {
            id: 'web-4',
            target: targets[1],
            terminalId: null,
            started: {
              surface: 'chat',
              why: null,
              delivery: 'delivered',
              warning: 'Setup scripts are still running.',
            },
          },
        }),
      }),
    ),
    page(
      'detail-sent-new-unconfirmed',
      360,
      1300,
      'class="sent',
      sidebar({
        detail: d(detailCard, {
          sent: {
            id: 'web-4',
            target: targets[1],
            terminalId: null,
            started: { surface: 'chat', why: null, delivery: 'unconfirmed', warning: null },
          },
        }),
      }),
    ),
    page(
      'detail-sent-new-not-delivered',
      360,
      1300,
      'class="sent',
      sidebar({
        detail: d(detailCard, {
          sent: {
            id: 'web-4',
            target: targets[1],
            terminalId: null,
            started: {
              surface: 'chat',
              why: null,
              delivery: 'not-delivered',
              warning: 'The chat closed before it took the prompt.',
            },
          },
        }),
      }),
    ),
    page(
      'detail-sent',
      360,
      1300,
      'class="sent"',
      sidebar({
        detail: d(detailCard, { sent: { id: 'web-4', target: targets[0], terminalId: 't1' } }),
      }),
    ),
    page(
      'detail-find',
      360,
      1300,
      'id="find-input"',
      sidebar({
        detail: d(findCard, { find: { query: 'settings' } }),
        focus: { id: 'find-input', find: 'settings', findAt: 2 },
      }),
    ),
    page(
      'detail-find-spanning',
      360,
      1300,
      'id="find-input"',
      sidebar({
        detail: d(findCard, { find: { query: 'settings form' } }),
        focus: { id: 'find-input', find: 'settings form', findAt: 1 },
      }),
    ),
    page(
      'detail-find-code',
      360,
      900,
      'id="find-input"',
      sidebar({
        detail: d(codeCard, { find: { query: 'retries' } }),
        focus: { id: 'find-input', find: 'retries', findAt: 0 },
      }),
    ),
    page(
      'detail-find-none',
      360,
      900,
      'id="find-input"',
      sidebar({
        detail: d(findCard, { find: { query: 'zzz' } }),
        focus: { id: 'find-input', find: 'zzz' },
      }),
    ),
    page(
      'detail-done-verdict',
      360,
      900,
      'class="verdict"',
      sidebar({ detail: d(doneCard(verdictText)) }),
    ),
    page(
      'detail-done-no-verdict',
      360,
      900,
      'class="detail',
      sidebar({ detail: d(doneCard(null)) }),
    ),
    // Description.
    page('desc-section', 360, 900, 'Description</h3>', sidebar({ detail: d(descCard) })),
    page(
      'desc-section-long',
      360,
      900,
      'is-folded',
      sidebar({ detail: d(descLongCard, { descLong: true }) }),
    ),
    page(
      'desc-section-long-open',
      360,
      1100,
      'Show less',
      sidebar({ detail: d(descLongCard, { descLong: true, descOpen: true }) }),
    ),
    page('desc-none', 360, 900, 'class="detail', sidebar({ detail: d(noDescCard) })),
    // Kanban tab.
    page('tab-board', 1280, 800, 'class="columns"', tab({})),
    page('tab-folded', 1280, 800, 'class="columns"', tab({ folded: ['review', 'done'] })),
    page(
      'tab-ask-focus',
      1280,
      800,
      'is-asking',
      tab({ asking: 'web-5', focus: { id: 'drop-verdict' } }),
    ),
    page(
      'tab-ask-typed',
      1280,
      800,
      'is-asking',
      tab({ asking: 'web-5', focus: { id: 'drop-verdict', value: 'Uploaded a photo: it shows.' } }),
    ),
    page(
      'tab-detail-focus',
      1280,
      1000,
      'class="detail',
      tab({
        open: 'web-4',
        detail: d(detailCard, { surface: 'tab' }),
        focus: { id: 'note-draft' },
      }),
    ),
    page(
      'tab-detail-find',
      1280,
      1000,
      'id="find-input"',
      tab({
        open: 'web-4',
        detail: d(findCard, { surface: 'tab', find: { query: 'settings' } }),
        focus: { id: 'find-input', find: 'settings', findAt: 0 },
      }),
    ),
    page(
      'tab-detail-send-new-chat',
      1280,
      800,
      'title="Opens in Chat"',
      tab({ open: 'web-4', detail: d(detailCard, { surface: 'tab', sending: newAgent }) }),
    ),
    page(
      'tab-detail-send-new-terminal',
      1280,
      800,
      'title="Opens in Terminal"',
      tab({
        open: 'web-4',
        detail: d(detailCard, { surface: 'tab', sending: { ...newAgent, surface: 'terminal' } }),
      }),
    ),
    page(
      'tab-detail-send-menu-chat',
      1280,
      800,
      'class="menu-foot"',
      menuOpen(
        tab({ open: 'web-4', detail: d(detailCard, { surface: 'tab', sending: newAgent }) }),
        newAgent,
        TABAT,
      ),
    ),
    page(
      'tab-detail-send-menu-terminal',
      1280,
      800,
      'class="menu-foot"',
      menuOpen(
        tab({
          open: 'web-4',
          detail: d(detailCard, { surface: 'tab', sending: { ...newAgent, surface: 'terminal' } }),
        }),
        { ...newAgent, surface: 'terminal' },
        TABAT,
      ),
    ),
    page(
      'tab-detail-sent-new-chat',
      1280,
      800,
      'class="sent"',
      tab({
        open: 'web-4',
        detail: d(detailCard, {
          surface: 'tab',
          sent: {
            id: 'web-4',
            target: targets[1],
            terminalId: null,
            started: { surface: 'chat', why: null, delivery: 'delivered', warning: null },
          },
        }),
      }),
    ),
    page(
      'tab-detail-done',
      1280,
      800,
      'class="detail',
      tab({
        open: 'web-8',
        detail: d(card('web-8', 'done', { title: 'Remove the old login form' }), {
          surface: 'tab',
        }),
      }),
    ),
    page('tab-loading', 1280, 500, 'aria-busy="true"', tab({ cards: null, loading: true })),
    page(
      'tab-error',
      1280,
      500,
      'class="error"',
      tab({ cards: null, error: 'Could not read the board: docket exited with 1.' }),
    ),
  ]
}

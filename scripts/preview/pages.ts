// Every state of the plugin's pages, built as static HTML from the real render functions in
// ui/view.ts and the real shells in ui/*.html. `npm run preview` photographs them; the test
// renders them without a browser, so a markup change the fixtures no longer match fails CI.
import { readFileSync } from 'node:fs'
import { TABS, type Card, type Status, type Tab } from '../../ui/model'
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
const all = [...cards.filter((c) => c.id !== 'web-4'), detailCard]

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
}

const counts = Object.fromEntries(
  TABS.map((t) => [t.id, cards.filter((c) => t.statuses.includes(c.status)).length]),
) as Record<Tab, number>
const title = v.titleHtml(
  { name: 'web-app', file: '/demo/web-app/.orca-docket/board.json' },
  ['web', 'api'],
  'web',
)
const foot = v.footHtml('Board updated today 11:18', true, { on: true, problem: null }, false, '')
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

/** Focuses a field once the page has loaded, optionally typing into it, caret at the end. */
const focus = (id: string, value?: string) =>
  `const e=document.getElementById('${id}');${value != null ? `e.value=${JSON.stringify(value)};` : ''}e.focus();e.setSelectionRange?.(e.value.length,e.value.length)`
const script = (js: string) => (js ? `<script>addEventListener('load',()=>{${js}})</script>` : '')

export function renderPages(cssUrl: string): Page[] {
  const shell = (name: string) =>
    ui(`${name}.html`)
      .replace('<html lang="en">', '<html lang="en" class="dark">')
      .replace('href="./app.css" />', () => `href="${cssUrl}" />${THEME}`)
      .replace(/<script type="module"[^>]*><\/script>/, '')
      .replace(/<span data-icon="(\w+)"><\/span>/g, (_, k: keyof typeof v.ICON) => v.ICON[k])

  const sidebar = ({
    tab = 'next' as Tab,
    list = '',
    search = false,
    error = '',
    detail = '',
    js = '',
    withFoot = true,
  }) => {
    let h = shell('sidebar')
    h = fill(h, 'picker', title)
    h = fill(h, 'summary', v.summaryHtml(cards))
    if (search) h = swap(h, 'class="search" hidden', 'class="search"')
    h = fill(h, 'tabs', v.tabsHtml(tab, counts))
    h = fill(h, 'error-slot', error)
    const groups = TABS.find((t) => t.id === tab)!
      .statuses.map((s) => [s, cards.filter((c) => c.status === s)] as const)
      .filter(([, l]) => l.length)
      .map(([s, l]) => v.groupHtml(cards, s, l, opts))
      .join('')
    h = fill(h, 'list', list || groups)
    if (withFoot) h = fill(h, 'foot', foot)
    if (detail) {
      h = swap(h, '<section id="list-view">', '<section id="list-view" hidden>')
      h = swap(h, '<section id="detail-view" hidden>', `<section id="detail-view">${detail}`)
    }
    return swap(h, '</body>', `${script(js)}</body>`)
  }

  const tab = ({ asking = '', folded = [] as Status[], detail = '', js = '', board = '' }) => {
    let h = shell('docket')
    h = fill(h, 'picker', title)
    h = fill(h, 'summary', v.summaryHtml(cards))
    h = fill(h, 'updated', 'Updated today 11:18')
    const columns = (['pending', 'progress', 'review', 'blocked', 'done'] as const)
      .map((s) =>
        v.columnHtml(
          cards,
          s,
          cards.filter((c) => (c.id === asking ? s === 'done' : c.status === s)),
          {
            ...opts,
            openId: detail ? 'web-4' : null,
            askingId: asking || null,
            collapsed: folded.includes(s),
          },
        ),
      )
      .join('')
    h = fill(h, 'board', board || `<div class="columns">${columns}</div>`)
    if (detail) {
      h = swap(h, '<body class="surface-tab">', '<body class="surface-tab has-detail">')
      h = swap(
        h,
        'class="pane" aria-label="Card detail" hidden>',
        `class="pane" aria-label="Card detail">${detail}`,
      )
    }
    return swap(h, '</body>', `${script(js)}</body>`)
  }

  const d = (c: Card, s: Partial<v.DetailState> = {}) => v.detailHtml(all, c, { ...base, ...s })
  const doneCard = (verdict: string | null) =>
    card('web-7', 'done', { title: 'Session cookie flags', verdict })
  const err = (message: string, action: 'retry' | 'dismiss') => v.errorHtml(message, action)
  const scrollEnd = ';scrollTo(0,9999)'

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
      sidebar({ search: true, js: focus('search') }),
    ),
    page(
      'sidebar-search-typed',
      360,
      900,
      'id="search"',
      sidebar({ search: true, js: focus('search', 'sign') }),
    ),
    page(
      'sidebar-error',
      360,
      900,
      'class="error"',
      sidebar({
        error: err('Could not move web-5: the board file is locked by another write.', 'dismiss'),
      }),
    ),
    page(
      'sidebar-error-retry',
      360,
      500,
      'class="error"',
      sidebar({
        list: err('Could not read the board: docket exited with 1.', 'retry'),
        tab: 'all',
        withFoot: false,
      }),
    ),
    page(
      'sidebar-empty-next',
      360,
      600,
      'class="empty"',
      sidebar({ list: v.emptyHtml('next', '') }),
    ),
    page('sidebar-empty-all', 360, 600, 'empty-ask', sidebar({ list: v.emptyHtml(null, '') })),
    page(
      'sidebar-empty-search',
      360,
      600,
      'class="empty"',
      sidebar({ search: true, list: v.emptyHtml('next', 'zzz'), js: focus('search', 'zzz') }),
    ),
    page(
      'sidebar-no-board',
      360,
      600,
      'class="empty',
      sidebar({
        list: v.noBoardHtml({ name: 'web-app', root: '/demo/web-app', local: true }),
        withFoot: false,
      }),
    ),
    // Sidebar detail.
    page('detail-composer-rest', 360, 1300, 'class="detail', sidebar({ detail: d(detailCard) })),
    page(
      'detail-composer-focus',
      360,
      1300,
      'id="note-draft"',
      sidebar({ detail: d(detailCard), js: focus('note-draft') }),
    ),
    page(
      'detail-composer-typed',
      360,
      1300,
      'The form saves now.',
      sidebar({
        detail: d(detailCard, { noteDraft: 'The form saves now.' }),
        js: focus('note-draft'),
      }),
    ),
    page(
      'detail-close-focus',
      360,
      1400,
      'class="close-box',
      sidebar({ detail: d(detailCard, { closing: true }), js: focus('verdict-draft') + scrollEnd }),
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
        js: focus('verdict-draft') + scrollEnd,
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
      sidebar({ detail: d(detailCard, { sending }), js: focus('send-target') }),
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
    // Kanban tab.
    page('tab-board', 1280, 800, 'class="columns"', tab({})),
    page('tab-folded', 1280, 800, 'class="columns"', tab({ folded: ['review', 'done'] })),
    page(
      'tab-ask-focus',
      1280,
      800,
      'is-asking',
      tab({ asking: 'web-5', js: focus('drop-verdict') }),
    ),
    page(
      'tab-ask-typed',
      1280,
      800,
      'is-asking',
      tab({ asking: 'web-5', js: focus('drop-verdict', 'Uploaded a photo: it shows.') }),
    ),
    page(
      'tab-detail-focus',
      1280,
      1000,
      'class="detail',
      tab({ detail: d(detailCard, { surface: 'tab' }), js: focus('note-draft') }),
    ),
    page(
      'tab-detail-done',
      1280,
      800,
      'class="detail',
      tab({
        detail: d(card('web-8', 'done', { title: 'Remove the old login form' }), {
          surface: 'tab',
        }),
      }),
    ),
    page(
      'tab-error',
      1280,
      500,
      'class="error"',
      tab({
        board: `<div class="board-message">${err('Could not read the board: docket exited with 1.', 'retry')}</div>`,
      }),
    ),
  ]
}

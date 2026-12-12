// Every preview state renders without a browser and shows the element it exists for. When
// ui/view.ts or a page shell changes shape, this fails until scripts/preview/pages.ts follows.
import { assert, test } from 'orca/testing'
import { renderPages } from './pages'

const pages = renderPages('file:///app.css')
// Tolerant of case, attributes and whitespace in the tags.
const scripts = (h: string) =>
  [...h.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script\b[^>]*>/gi)].map((m) => m[1])
const scriptTags = (h: string) => h.match(/<script\b[^>]*>/gi) ?? []

test('the preview has a page for each state, with distinct names', () => {
  assert.ok(pages.length >= 30)
  assert.equal(new Set(pages.map((p) => p.name)).size, pages.length)
})

for (const p of pages) {
  test(`preview page ${p.name} renders and shows ${p.key}`, () => {
    assert.ok(p.html.includes(p.key), `${p.name} lacks ${p.key}`)
    assert.deepEqual(scriptTags(p.html).slice(1), [], 'only the one inline script')
    assert.ok(
      scriptTags(p.html).every((t) => t === '<script>'),
      'no module or external script',
    )
    assert.ok(!/data-icon=/.test(p.html), 'every icon placeholder is filled')
  })
}

const html = (name: string) => pages.find((p) => p.name === name)!.html
const count = (h: string, tab: string) =>
  new RegExp(`data-tab="${tab}"[^>]*>[\\s\\S]*?<span class="n">(\\d+)`).exec(h)?.[1]

test('no page-specific text reaches a script: every page carries the same one', () => {
  const bodies = new Set(pages.flatMap((p) => scripts(p.html)))
  assert.equal(bodies.size, 1)
  for (const p of pages) assert.equal(scripts(p.html).length, 1, p.name)
  const typed = html('detail-composer-typed')
  assert.ok(typed.includes('data-focus="note-draft"'))
  assert.ok(typed.includes('The form saves now.'))
  assert.ok(!scripts(typed).join().includes('saves'))
  assert.ok(html('sidebar-search-typed').includes('data-value="sign"'))
})

test('the no-board page has no summary and no tabs, as the app draws it', () => {
  const h = html('sidebar-no-board')
  assert.ok(h.includes('No board'))
  assert.ok(!h.includes('class="summary"'))
  assert.ok(!h.includes('data-tab='))
})

test('the empty Next page counts 0 beside its empty list', () => {
  const h = html('sidebar-empty-next')
  assert.equal(count(h, 'next'), '0')
  assert.ok(h.includes('class="empty"'))
  assert.ok(!h.includes('class="card'))
})

test('each tab detail page marks the card its detail shows', () => {
  for (const [name, id] of [
    ['tab-detail-focus', 'web-4'],
    ['tab-detail-done', 'web-8'],
  ]) {
    const h = html(name)
    const open = [...h.matchAll(/class="card[^"]*is-open[^"]*"[^>]*data-open="([^"]+)"/g)]
    assert.deepEqual(
      open.map((m) => m[1]),
      [id],
      name,
    )
  }
})

test('the typed-search page shows what the app filter yields', () => {
  const h = html('sidebar-search-typed')
  assert.ok(h.includes('data-value="sign"'))
  // "sign" matches only web-1, which is in progress: Next has no match, Active has one.
  assert.equal(count(h, 'next'), '0')
  assert.equal(count(h, 'active'), '1')
  assert.ok(h.includes('class="empty'))
  assert.ok(!h.includes('data-open="web-5"'))
})

test('before the cards load, both surfaces show the skeleton header, and the error replaces the list', () => {
  for (const name of ['sidebar-error-retry', 'tab-error', 'sidebar-loading', 'tab-loading']) {
    const h = html(name)
    assert.ok(h.includes('sk sk-name'), `${name}: skeleton title`)
    assert.ok(h.includes('sk sk-text'), `${name}: skeleton summary`)
    assert.ok(!h.includes('summary-text'), name)
    assert.ok(!h.includes('data-tab='), `${name}: no tabs`)
    assert.ok(!h.includes('Updated today'), `${name}: nothing updated yet`)
    assert.ok(!h.includes('Board updated'), `${name}: nothing updated yet`)
  }
  for (const name of ['sidebar-error-retry', 'tab-error']) {
    const h = html(name)
    assert.ok(h.includes('data-action="retry"'), `${name}: Retry`)
    assert.ok(!h.includes('class="columns"') && !h.includes('class="card'), name)
  }
  for (const name of ['sidebar-loading', 'tab-loading']) {
    assert.ok(html(name).includes('is-spinning'), `${name}: Refresh spins`)
    assert.ok(!html(name).includes('data-action="retry"'), name)
  }
})

test('the no-board page disables what needs a board, but not Open, which creates one', () => {
  const h = html('sidebar-no-board')
  for (const id of ['search-toggle', 'search']) assert.ok(h.includes(`id="${id}" disabled`), id)
  assert.ok(!h.includes('id="open-tab" disabled'))
  assert.ok(!h.includes('Board updated'))
})

test('the footer names the update only while cards are listed', () => {
  assert.ok(html('sidebar-list').includes('Board updated today'))
  for (const name of [
    'sidebar-empty-next',
    'sidebar-empty-all',
    'sidebar-empty-search',
    'sidebar-search-typed',
    'sidebar-no-board',
  ])
    assert.ok(!html(name).includes('Board updated'), name)
  assert.ok(html('sidebar-empty-next').includes('Agents know about your boards'))
})

test('the Search button is pressed while the search row is open', () => {
  for (const name of ['sidebar-search-focus', 'sidebar-search-typed', 'sidebar-empty-search'])
    assert.ok(html(name).includes('aria-pressed="true"'), name)
  assert.ok(html('sidebar-list').includes('aria-pressed="false"'))
})

test('the find states carry the query as a data attribute, never in the script', () => {
  for (const name of [
    'detail-find',
    'detail-find-spanning',
    'detail-find-code',
    'detail-find-none',
    'tab-detail-find',
  ]) {
    const h = html(name)
    assert.ok(/data-find="(settings|settings form|retries|zzz)"/.test(h), name)
    assert.ok(h.includes('id="find-count"'), name)
    assert.ok(!/settings|zzz/.test(scripts(h).join()), name)
  }
})

test('the new-agent states show the surface on the closed field and the Open in footer in the open menu', () => {
  const pressed = (name: string, surface: string) =>
    new RegExp(`data-foot="${surface}" aria-pressed="true"`).test(html(name))
  for (const name of ['detail-send-menu-chat', 'tab-detail-send-menu-chat'])
    assert.ok(pressed(name, 'chat'), name)
  for (const name of ['detail-send-menu-terminal', 'tab-detail-send-menu-terminal'])
    assert.ok(pressed(name, 'terminal'), name)
  assert.ok(html('detail-send-menu-chat').includes('Chat, in web'))
  assert.ok(html('detail-send-menu-terminal').includes('Terminal, in web'))
  // With no Orca command line, Chat is disabled and Terminal is the pick.
  assert.match(
    html('detail-send-menu-no-chat'),
    /data-foot="chat" aria-pressed="false"[^>]* disabled>/,
  )
  assert.ok(html('detail-send-menu-no-chat').includes('data-foot="terminal" aria-pressed="true"'))
  assert.ok(html('detail-send-menu-session').includes('Sessions'))
  assert.ok(html('detail-send-menu-session').includes('>New<'))
  for (const name of ['detail-send-new-chat', 'tab-detail-send-new-chat'])
    assert.ok(html(name).includes('class="send-surface"'), name)
  assert.ok(!html('detail-send').includes('send-surface'))
  assert.ok(!html('detail-send-new-chat').includes('menu-foot'))
  assert.ok(html('detail-sent-new-chat').includes('Sent to a new Claude chat'))
  assert.ok(html('detail-sent-new-fallback').includes('Orca opened a terminal instead of a chat'))
  assert.ok(html('detail-sent-new-unconfirmed').includes('could not confirm the prompt arrived'))
  assert.ok(html('detail-sent-new-unconfirmed').includes('class="sent is-warn"'))
  assert.ok(html('detail-sent-new-terminal').includes('Orca types the prompt once it is ready.'))
  assert.ok(!html('detail-sent-new-terminal').includes('is-warn'))
  assert.ok(html('detail-sent-new-warning').includes('Setup scripts are still running.'))
  assert.ok(html('detail-sent-new-not-delivered').includes('The prompt did not reach it'))
  assert.ok(html('tab-detail-sent-new-chat').includes('Sent to a new Claude chat'))
})

test('the description pages draw the section, the fold and the toggle the app does', () => {
  const some = html('desc-section')
  assert.ok(some.includes('<h3 class="d-label">Description</h3>'))
  assert.ok(some.includes('<code>getPrForBranch</code>'))
  assert.ok(!some.includes('desc-toggle'))
  const folded = html('desc-section-long')
  assert.ok(folded.includes('is-folded'))
  assert.ok(folded.includes('aria-expanded="false" aria-controls="desc-body">Show more'))
  const open = html('desc-section-long-open')
  assert.ok(!open.includes('is-folded'))
  assert.ok(open.includes('aria-expanded="true" aria-controls="desc-body">Show less'))
  const none = html('desc-none')
  assert.ok(!none.includes('Description'))
  assert.ok(none.includes('Stale PR label on build alerts'))
})

// Every preview state renders without a browser and shows the element it exists for. When
// ui/view.ts or a page shell changes shape, this fails until scripts/preview/pages.ts follows.
import { assert, test } from 'orca/testing'
import { renderPages } from './pages'

const pages = renderPages('file:///app.css')

test('the preview has a page for each state, with distinct names', () => {
  assert.ok(pages.length >= 26)
  assert.equal(new Set(pages.map((p) => p.name)).size, pages.length)
})

for (const p of pages) {
  test(`preview page ${p.name} renders and shows ${p.key}`, () => {
    assert.ok(p.html.includes(p.key), `${p.name} lacks ${p.key}`)
    assert.ok(!p.html.includes('<script type="module"'), 'the page script is removed')
    assert.ok(!/data-icon=/.test(p.html), 'every icon placeholder is filled')
  })
}

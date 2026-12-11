// The stylesheet's spacing (ui/app.css) stays on a 4px grid: every margin, padding, gap and inset
// in px is 0, 2 (a hairline) or a multiple of 4, sign ignored, inside calc() too.
import { readFileSync } from 'node:fs'
import { assert, test } from 'orca/testing'

const SPACING = /^(margin|padding|inset)(-[a-z-]+)?$|^((row|column)-)?gap$/

/** Each off-grid declaration as `selector { property: value }`. */
function offGrid(css: string): string[] {
  const found: string[] = []
  const plain = css.replace(/\/\*[\s\S]*?\*\//g, '')
  // Innermost blocks only: a rule inside @media starts after the @media's own brace.
  for (const [, selector, body] of plain.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    for (const declaration of body.split(';')) {
      const [property, ...rest] = declaration.split(':')
      const value = rest.join(':').trim()
      if (!SPACING.test(property.trim())) continue
      const numbers = [...value.matchAll(/(\d*\.?\d+)px/g)].map((m) => Number(m[1]))
      if (numbers.some((n) => n !== 2 && n % 4 !== 0)) {
        found.push(`${selector.trim().replace(/\s+/g, ' ')} { ${property.trim()}: ${value} }`)
      }
    }
  }
  return found
}

test('every margin, padding, gap and inset in app.css is 0, 2 or a multiple of 4 px', () => {
  const css = readFileSync(new URL('./app.css', import.meta.url), 'utf8')
  assert.deepEqual(offGrid(css), [])
})

test('the check names the selector and the declaration, calc() included', () => {
  const css =
    '.a { margin: 4px -8px; gap: 2px }\n@media (x) { .b, .c { padding: calc(100% - 6px) } }'
  assert.deepEqual(offGrid(css), ['.b, .c { padding: calc(100% - 6px) }'])
  assert.deepEqual(offGrid('.d { inset: 0 3px; column-gap: 1.5px; width: 7px }'), [
    '.d { inset: 0 3px }',
    '.d { column-gap: 1.5px }',
  ])
})

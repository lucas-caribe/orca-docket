import { assert, test } from 'orca/testing'
import {
  findLabel,
  findMatches,
  findInBlocks,
  findStep,
  locateMatch,
  scrollToMatch,
  scrollToMatchX,
} from './find'

test('findMatches ignores case and returns every offset', () => {
  assert.deepEqual(findMatches('Sign in, sign OUT, SIGN', 'sign'), [0, 9, 19])
})

test('findMatches does not overlap and finds nothing for an empty query', () => {
  assert.deepEqual(findMatches('aaaaa', 'aa'), [0, 2])
  assert.deepEqual(findMatches('abc', ''), [])
  assert.deepEqual(findMatches('abc', 'x'), [])
  assert.deepEqual(findMatches('', 'x'), [])
})

test('findMatches reads the query as text, not as a pattern', () => {
  assert.deepEqual(findMatches('a.c abc a.c', 'a.c'), [0, 8])
  assert.deepEqual(findMatches('(x) [y]', '(x)'), [0])
})

test('findMatches keeps offsets when a lowercase form changes length', () => {
  // U+0130 lowercases to two units; offsets still point into the original text.
  assert.deepEqual(findMatches('İ ab İ AB', 'ab'), [2, 7])
})

test('findLabel reads 2 of 7, No matches, or nothing without a query', () => {
  assert.equal(findLabel(7, 1, 'x'), '2 of 7')
  assert.equal(findLabel(0, 0, 'x'), 'No matches')
  assert.equal(findLabel(0, 0, ''), '')
})

test('findStep wraps in both directions', () => {
  assert.equal(findStep(3, 2, 1), 0)
  assert.equal(findStep(3, 0, -1), 2)
  assert.equal(findStep(3, 1, 1), 2)
  assert.equal(findStep(0, 0, 1), 0)
  assert.equal(findStep(1, 0, -1), 0)
})

test('locateMatch places a match inside one node', () => {
  assert.deepEqual(locateMatch([10, 5], 3, 4), { from: 0, fromAt: 3, to: 0, toAt: 7 })
  assert.deepEqual(locateMatch([10, 5], 12, 2), { from: 1, fromAt: 2, to: 1, toAt: 4 })
})

test('locateMatch spans two and three nodes', () => {
  // "The " + "settings" + " form saves": "settings form" starts at 4 and is 13 long.
  assert.deepEqual(locateMatch([4, 8, 11], 4, 13), { from: 1, fromAt: 0, to: 2, toAt: 5 })
  assert.deepEqual(locateMatch([4, 8, 11], 2, 14), { from: 0, fromAt: 2, to: 2, toAt: 4 })
  assert.deepEqual(locateMatch([3, 2, 3], 2, 5), { from: 0, fromAt: 2, to: 2, toAt: 2 })
})

test('locateMatch starts a boundary match in the later node and ends it in the earlier', () => {
  assert.deepEqual(locateMatch([4, 4], 4, 2), { from: 1, fromAt: 0, to: 1, toAt: 2 })
  assert.deepEqual(locateMatch([4, 4], 2, 2), { from: 0, fromAt: 2, to: 0, toAt: 4 })
  assert.deepEqual(locateMatch([4, 4], 0, 8), { from: 0, fromAt: 0, to: 1, toAt: 4 })
})

test('locateMatch skips empty nodes and gives nothing past the end', () => {
  assert.deepEqual(locateMatch([3, 0, 3], 2, 2), { from: 0, fromAt: 2, to: 2, toAt: 1 })
  assert.equal(locateMatch([3], 2, 5), null)
})

test('findInBlocks matches across inline nodes of one block but not across blocks', () => {
  // <li>Works signed</li><li>out <strong>too</strong> fast</li>: nodes 0 | 1, 2, 3
  const texts = ['Works signed', 'out ', 'too', ' fast']
  const blocks = ['li1', 'li2', 'li2', 'li2']
  assert.deepEqual(findInBlocks(texts, blocks, 'signedout'), [])
  assert.deepEqual(findInBlocks(texts, blocks, 'signed out'), [])
  assert.deepEqual(findInBlocks(texts, blocks, 'out too fast'), [
    { from: 1, fromAt: 0, to: 3, toAt: 5 },
  ])
  assert.deepEqual(findInBlocks(texts, blocks, 'signed'), [{ from: 0, fromAt: 6, to: 0, toAt: 12 }])
})

test('findInBlocks finds a match bold text splits inside a paragraph', () => {
  const texts = ['The ', 'settings', ' form saves']
  assert.deepEqual(findInBlocks(texts, ['p', 'p', 'p'], 'settings form'), [
    { from: 1, fromAt: 0, to: 2, toAt: 5 },
  ])
  assert.deepEqual(findInBlocks(texts, ['p', 'p', 'q'], 'settings form'), [])
})

// A 400px container at viewport top 100, 60px of it under sticky bars, 2000px of content, 300 scrolled.
const box = { boxTop: 100, boxHeight: 400, scrollTop: 300, scrollHeight: 2000, topOffset: 60 }

test('scrollToMatch leaves a match that is fully in view', () => {
  assert.equal(scrollToMatch({ ...box, matchTop: 200, matchHeight: 20 }), null)
  assert.equal(scrollToMatch({ ...box, matchTop: 160, matchHeight: 20 }), null)
  assert.equal(scrollToMatch({ ...box, matchTop: 480, matchHeight: 20 }), null)
})

test('scrollToMatch centers a match above or below the visible part, or under a sticky bar', () => {
  // The visible part is 340 tall: the match centre lands 170 under the bars.
  assert.equal(scrollToMatch({ ...box, matchTop: 120, matchHeight: 20 }), 100)
  assert.equal(scrollToMatch({ ...box, matchTop: 700, matchHeight: 20 }), 680)
  assert.equal(scrollToMatch({ ...box, matchTop: 150, matchHeight: 20 }), 130)
  assert.equal(scrollToMatch({ ...box, matchTop: 490, matchHeight: 20 }), 470)
})

test('scrollToMatch clamps to the scroll range', () => {
  assert.equal(scrollToMatch({ ...box, scrollTop: 40, matchTop: 90, matchHeight: 20 }), 0)
  assert.equal(scrollToMatch({ ...box, scrollTop: 1500, matchTop: 700, matchHeight: 20 }), 1600)
  assert.equal(
    scrollToMatch({ ...box, scrollHeight: 300, scrollTop: 0, matchTop: 900, matchHeight: 20 }),
    0,
  )
})

test('scrollToMatch lines a match taller than the visible part up with its top', () => {
  assert.equal(scrollToMatch({ ...box, matchTop: 700, matchHeight: 500 }), 840)
  assert.equal(scrollToMatch({ ...box, matchTop: 110, matchHeight: 500 }), 250)
})

// A 300px box at viewport left 50, 900px of content, 100 scrolled, 8px margin.
const wide = { boxLeft: 50, boxWidth: 300, scrollLeft: 100, scrollWidth: 900, margin: 8 }

test('scrollToMatchX leaves a match that is inside the box', () => {
  assert.equal(scrollToMatchX({ ...wide, matchLeft: 100, matchWidth: 40 }), null)
  assert.equal(scrollToMatchX({ ...wide, matchLeft: 58, matchWidth: 40 }), null)
  assert.equal(scrollToMatchX({ ...wide, matchLeft: 302, matchWidth: 40 }), null)
})

test('scrollToMatchX moves only as far as needed, with the margin', () => {
  // Clipped right: the match ends 20 past the box edge (350); it should end 8 inside it.
  assert.equal(scrollToMatchX({ ...wide, matchLeft: 330, matchWidth: 40 }), 100 + 28)
  // Clipped left: the match starts 10 left of the box edge; it should start 8 inside it.
  assert.equal(scrollToMatchX({ ...wide, matchLeft: 40, matchWidth: 40 }), 100 - 18)
})

test('scrollToMatchX lines a match wider than the box up with its left edge', () => {
  assert.equal(scrollToMatchX({ ...wide, matchLeft: 200, matchWidth: 400 }), 100 + 142)
  assert.equal(scrollToMatchX({ ...wide, matchLeft: 20, matchWidth: 400 }), 100 - 38)
})

test('scrollToMatchX clamps to the scroll range, and gives null when nothing would move', () => {
  assert.equal(scrollToMatchX({ ...wide, scrollLeft: 10, matchLeft: 40, matchWidth: 40 }), 0)
  assert.equal(scrollToMatchX({ ...wide, scrollLeft: 590, matchLeft: 340, matchWidth: 40 }), 600)
  assert.equal(scrollToMatchX({ ...wide, scrollLeft: 0, matchLeft: 40, matchWidth: 40 }), null)
  assert.equal(scrollToMatchX({ ...wide, scrollLeft: 600, matchLeft: 340, matchWidth: 40 }), null)
})

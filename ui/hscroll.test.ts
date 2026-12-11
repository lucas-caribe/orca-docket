// The tab's sideways scroll cue (ui/hscroll.ts): which sides hide columns.
import { assert, test } from 'orca/testing'
import { hiddenSides } from './hscroll'

test('a board that fits hides nothing on either side', () => {
  assert.deepEqual(hiddenSides(0, 1200, 1200), { start: false, end: false })
  assert.deepEqual(hiddenSides(0, 1200, 900), { start: false, end: false })
})

test('at the start of a wide board only the end hides columns', () => {
  assert.deepEqual(hiddenSides(0, 800, 1400), { start: false, end: true })
})

test('at the end of a wide board only the start hides columns', () => {
  assert.deepEqual(hiddenSides(600, 800, 1400), { start: true, end: false })
})

test('in the middle both sides hide columns', () => {
  assert.deepEqual(hiddenSides(300, 800, 1400), { start: true, end: true })
})

test('a sub-pixel scroll position counts as reaching an end', () => {
  // Zoom and fractional widths leave the end a fraction of a pixel short, or the start just past 0.
  assert.deepEqual(hiddenSides(599.5, 800, 1400), { start: true, end: false })
  assert.deepEqual(hiddenSides(0.5, 800, 1400), { start: false, end: true })
  assert.deepEqual(hiddenSides(1, 800, 1400), { start: false, end: true })
  // Two pixels short is still something hidden.
  assert.deepEqual(hiddenSides(598, 800, 1400), { start: true, end: true })
  assert.deepEqual(hiddenSides(2, 800, 1400), { start: true, end: true })
})

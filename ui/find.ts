// Find in the open card: the match offsets (pure), and the DOM part that turns them into Ranges and
// paints them with the CSS Custom Highlight API, so the rendered markup is never rewritten.

/** Lowercases one UTF-16 unit at a time, keeping a unit whose lowercase form has another length,
 * so an offset in the folded text is an offset in the original. */
function fold(text: string): string {
  let out = ''
  for (const ch of text) {
    const low = ch.toLowerCase()
    out += low.length === ch.length ? low : ch
  }
  return out
}

/** The offsets where `query` occurs in `text`, ignoring case, without overlaps. Each match is
 * `query.length` long. An empty query matches nothing. */
export function findMatches(text: string, query: string): number[] {
  if (!query) return []
  const hay = fold(text)
  const needle = fold(query)
  const found: number[] = []
  for (let at = hay.indexOf(needle); at !== -1; at = hay.indexOf(needle, at + needle.length))
    found.push(at)
  return found
}

/** `2 of 7`, `No matches`, or nothing before a query is typed. `index` is 0-based. */
export function findLabel(count: number, index: number, query: string): string {
  if (!query) return ''
  return count ? `${index + 1} of ${count}` : 'No matches'
}

/** The next index after `index` among `count` matches, wrapping around either way. */
export function findStep(count: number, index: number, by: 1 | -1): number {
  return count ? (((index + by) % count) + count) % count : 0
}

/** The parts of the open card that are searched: its title, its description, its check
 * and its notes. */
export const FIND_SCOPE = '.d-title, .d-desc-body, .d-check, .note-text'

/** Where a match of `length` units starting at `start` in the joined text of consecutive text
 * nodes sits: the node and offset it starts in and the node and offset it ends in. `lengths` are the
 * nodes' text lengths. A match starting on a boundary starts in the later node and one ending on a
 * boundary ends in the earlier node. */
export function locateMatch(
  lengths: readonly number[],
  start: number,
  length: number,
): { from: number; fromAt: number; to: number; toAt: number } | null {
  const end = start + length
  let from = -1
  let before = 0
  for (let i = 0; i < lengths.length; i++) {
    const after = before + lengths[i]
    if (from < 0 && start < after) from = i
    if (from >= 0 && end <= after) {
      let first = 0
      for (let j = 0; j < from; j++) first += lengths[j]
      return { from, fromAt: start - first, to: i, toAt: end - before }
    }
    before = after
  }
  return null
}

/** Block-level elements a match never runs across: inline markup (strong, em, code, a) joins
 * with its neighbors, these do not. */
const BLOCK = 'p, li, td, th, h1, h2, h3, h4, h5, h6, pre, blockquote'

/** The matches of `query` over text nodes `texts`, found within each run of consecutive nodes that
 * share a `blocks` entry, as node indexes and offsets. */
export function findInBlocks(
  texts: readonly string[],
  blocks: readonly unknown[],
  query: string,
): { from: number; fromAt: number; to: number; toAt: number }[] {
  const found: { from: number; fromAt: number; to: number; toAt: number }[] = []
  for (let start = 0; start < texts.length;) {
    let end = start + 1
    while (end < texts.length && blocks[end] === blocks[start]) end++
    const group = texts.slice(start, end)
    const lengths = group.map((t) => t.length)
    for (const at of findMatches(group.join(''), query)) {
      const m = locateMatch(lengths, at, query.length)
      if (m) found.push({ from: start + m.from, fromAt: m.fromAt, to: start + m.to, toAt: m.toAt })
    }
    start = end
  }
  return found
}

/** A Range for each match in the searched parts under `root`, in document order. A match may run
 * across inline markup, never across blocks (paragraphs, list items, cells, headings, code blocks)
 * or across parts (the title, the check, one note). */
export function findRanges(root: ParentNode, query: string): Range[] {
  const ranges: Range[] = []
  if (!query) return ranges
  for (const part of root.querySelectorAll(FIND_SCOPE)) {
    const walker = document.createTreeWalker(part, NodeFilter.SHOW_TEXT)
    const nodes: Text[] = []
    for (let node = walker.nextNode(); node; node = walker.nextNode()) nodes.push(node as Text)
    const blocks = nodes.map((n) => {
      const b = n.parentElement?.closest(BLOCK)
      return b && part.contains(b) ? b : part
    })
    for (const m of findInBlocks(
      nodes.map((n) => n.data),
      blocks,
      query,
    )) {
      const range = document.createRange()
      range.setStart(nodes[m.from], m.fromAt)
      range.setEnd(nodes[m.to], m.toAt)
      ranges.push(range)
    }
  }
  return ranges
}

/** The scrollTop that puts a match in the middle of the visible part of a scroll container, or null
 * when it is already fully in view. `matchTop` and `boxTop` are viewport coordinates; `topOffset`
 * is how far the container's top is covered by sticky bars. A match taller than the visible part
 * lines its top up with the visible top. The result is clamped to the scroll range. */
export function scrollToMatch(m: {
  matchTop: number
  matchHeight: number
  boxTop: number
  boxHeight: number
  scrollTop: number
  scrollHeight: number
  topOffset: number
}): number | null {
  const visible = m.boxHeight - m.topOffset
  const rel = m.matchTop - m.boxTop
  if (rel >= m.topOffset && rel + m.matchHeight <= m.boxHeight) return null
  const content = rel + m.scrollTop
  const wanted =
    m.matchHeight > visible
      ? content - m.topOffset
      : content + m.matchHeight / 2 - m.topOffset - visible / 2
  const next = Math.min(Math.max(wanted, 0), Math.max(m.scrollHeight - m.boxHeight, 0))
  return Math.round(next)
}

/** The scrollLeft that brings a match inside a box that scrolls sideways (a code block, a wide
 * table), with `margin` to spare, or null when it is already inside. A match wider than the box
 * lines its left edge up with the box's. The result is clamped to the scroll range. */
export function scrollToMatchX(m: {
  matchLeft: number
  matchWidth: number
  boxLeft: number
  boxWidth: number
  scrollLeft: number
  scrollWidth: number
  margin: number
}): number | null {
  const rel = m.matchLeft - m.boxLeft
  const right = rel + m.matchWidth
  if (rel >= m.margin && right <= m.boxWidth - m.margin) return null
  const delta =
    rel < m.margin || m.matchWidth > m.boxWidth - 2 * m.margin
      ? rel - m.margin
      : right - (m.boxWidth - m.margin)
  const next = Math.min(Math.max(m.scrollLeft + delta, 0), Math.max(m.scrollWidth - m.boxWidth, 0))
  return next === m.scrollLeft ? null : Math.round(next)
}

/** Scrolls the nearest scrolling ancestor of `range` (the page itself when none) so the range is in
 * view below the find bar. */
export function scrollToRange(range: Range, bar: Element | null): void {
  let box: Element | null = range.startContainer.parentElement
  while (box && box !== document.body) {
    const overflow = getComputedStyle(box).overflowY
    if ((overflow === 'auto' || overflow === 'scroll') && box.scrollHeight > box.clientHeight) break
    box = box.parentElement
  }
  const el: Element =
    box && box !== document.body ? box : (document.scrollingElement ?? document.documentElement)
  const boxTop = el === box ? el.getBoundingClientRect().top : 0
  // Boxes inside the card that scroll sideways first bring the match into their own view.
  for (let h = range.startContainer.parentElement; h && h !== el && h !== document.body;) {
    if (getComputedStyle(h).overflowX.match(/auto|scroll/) && h.scrollWidth > h.clientWidth) {
      const at = range.getBoundingClientRect()
      const left = scrollToMatchX({
        matchLeft: at.left,
        matchWidth: at.width,
        boxLeft: h.getBoundingClientRect().left + h.clientLeft,
        boxWidth: h.clientWidth,
        scrollLeft: h.scrollLeft,
        scrollWidth: h.scrollWidth,
        margin: 8,
      })
      if (left !== null) h.scrollLeft = left
    }
    h = h.parentElement
  }
  const rect = range.getBoundingClientRect()
  const next = scrollToMatch({
    matchTop: rect.top,
    matchHeight: rect.height,
    boxTop,
    boxHeight: el.clientHeight,
    scrollTop: el.scrollTop,
    scrollHeight: el.scrollHeight,
    topOffset: bar ? Math.max(bar.getBoundingClientRect().bottom - boxTop, 0) : 0,
  })
  if (next !== null) el.scrollTop = next
}

const MATCH = 'find-match'
const CURRENT = 'find-current'

/** Paints every match, and the current one on top. Without the Custom Highlight API nothing is drawn. */
export function paintFind(ranges: Range[], current: number): void {
  if (typeof Highlight === 'undefined' || !CSS.highlights) return
  clearFind()
  if (!ranges.length) return
  CSS.highlights.set(MATCH, new Highlight(...ranges))
  CSS.highlights.set(CURRENT, new Highlight(ranges[current]))
}

export function clearFind(): void {
  if (typeof Highlight === 'undefined' || !CSS.highlights) return
  CSS.highlights.delete(MATCH)
  CSS.highlights.delete(CURRENT)
}

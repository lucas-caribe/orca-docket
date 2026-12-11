// The tab's sideways scroll cue: a fade and a round button on each edge of the board that has
// columns hidden past it. The button scrolls all the way to that end.

/** Sub-pixel scroll positions and rounded widths leave up to this much at an end that is reached. */
const SLACK = 1

/** Which sides of a horizontal scroller have content hidden past them. */
export function hiddenSides(
  scrollLeft: number,
  clientWidth: number,
  scrollWidth: number,
): { start: boolean; end: boolean } {
  return {
    start: scrollLeft > SLACK,
    end: scrollLeft + clientWidth < scrollWidth - SLACK,
  }
}

/** Keeps `frame`'s `more-start` and `more-end` classes in step with what `board` hides, and wires
 *  the two buttons. The board's children are replaced on every redraw, so each new one is observed. */
export function attachHScroll(
  frame: HTMLElement,
  board: HTMLElement,
  toStart: HTMLElement,
  toEnd: HTMLElement,
): void {
  let queued = 0
  const update = () => {
    queued = 0
    const { start, end } = hiddenSides(board.scrollLeft, board.clientWidth, board.scrollWidth)
    frame.classList.toggle('more-start', start)
    frame.classList.toggle('more-end', end)
  }
  const schedule = () => {
    if (!queued) queued = requestAnimationFrame(update)
  }
  const resized = new ResizeObserver(schedule)
  const observe = () => {
    resized.disconnect()
    resized.observe(board)
    for (const child of board.children) resized.observe(child)
    schedule()
  }
  new MutationObserver(observe).observe(board, { childList: true })
  board.addEventListener('scroll', schedule, { passive: true })
  window.addEventListener('resize', schedule)
  observe()

  const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)')
  const go = (left: number) =>
    board.scrollTo({ left, behavior: reduced?.matches ? 'auto' : 'smooth' })
  toStart.addEventListener('click', () => go(0))
  toEnd.addEventListener('click', () => go(board.scrollWidth))
}

// One write at a time: a second submit while one is in flight is dropped, so a double Enter or
// double click cannot send a note twice.
export type Gate<A extends unknown[]> = {
  readonly busy: boolean
  /** Runs `run(...args)` unless a call is in flight; resolves true when it ran. */
  call(...args: A): Promise<boolean>
}

export function oneAtATime<A extends unknown[]>(
  run: (...args: A) => Promise<unknown>,
  onChange: () => void = () => {},
): Gate<A> {
  let busy = false
  return {
    get busy() {
      return busy
    },
    async call(...args: A) {
      if (busy) return false
      busy = true
      onChange()
      try {
        await run(...args)
      } finally {
        busy = false
        onChange()
      }
      return true
    },
  }
}

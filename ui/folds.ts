// Folded groups (sidebar) and columns (tab), kept in the plugin's storage per surface and per
// board, so each board opens the way it was left. Everything starts unfolded.
import { collapsedOf, isCollapsed, toggleCollapsed, type Collapsed, type Status } from './model'

/** The part of `orca.storage` this needs. */
export type Storage = {
  get(key: string): Promise<unknown>
  set(key: string, value: Collapsed): Promise<unknown>
}

export function createFolds(storage: Storage, surface: 'sidebar' | 'tab') {
  const key = `${surface}.collapsed`
  let map: Collapsed = {}
  return {
    key,
    /** Reads what storage holds; anything unreadable counts as nothing folded. */
    async load(): Promise<void> {
      try {
        const v = await storage.get(key)
        map = isCollapsed(v) ? v : {}
      } catch {
        map = {}
      }
    },
    of: (board: string | null | undefined): Set<Status> => collapsedOf(map, board),
    toggle(board: string, status: Status): void {
      map = toggleCollapsed(map, board, status)
      storage.set(key, map).catch(() => {})
    },
  }
}

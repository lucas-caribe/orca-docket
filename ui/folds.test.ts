// Folded groups and columns, kept per surface and per board (ui/folds.ts).
import { assert, test } from 'orca/testing'
import { createFolds, type Storage } from './folds'

const memory = (): Storage & { data: Map<string, unknown> } => {
  const data = new Map<string, unknown>()
  return {
    data,
    get: async (k) => structuredClone(data.get(k)),
    set: async (k, v) => void data.set(k, structuredClone(v)),
  }
}
const STUDIO = '/work/studio/.docket.json'
const ROADMAP = '/work/arcade/.docket.json'

test('a toggle folds and unfolds one status of one board', async () => {
  const folds = createFolds(memory(), 'sidebar')
  await folds.load()
  assert.equal(folds.of(STUDIO).size, 0)
  folds.toggle(STUDIO, 'review')
  assert.deepEqual([...folds.of(STUDIO)], ['review'])
  folds.toggle(STUDIO, 'review')
  assert.equal(folds.of(STUDIO).size, 0)
})

test('folds survive a reload, per board and per surface', async () => {
  const storage = memory()
  const tab = createFolds(storage, 'tab')
  await tab.load()
  tab.toggle(STUDIO, 'done')
  tab.toggle(ROADMAP, 'pending')
  await new Promise((r) => setTimeout(r, 0))
  const again = createFolds(storage, 'tab')
  await again.load()
  assert.deepEqual([...again.of(STUDIO)], ['done'])
  assert.deepEqual([...again.of(ROADMAP)], ['pending'])
  // The sidebar keeps its own.
  const sidebar = createFolds(storage, 'sidebar')
  await sidebar.load()
  assert.equal(sidebar.of(STUDIO).size, 0)
  // Something unreadable in storage counts as nothing folded.
  storage.data.set('tab.collapsed', { [STUDIO]: ['nope'] })
  await again.load()
  assert.equal(again.of(STUDIO).size, 0)
})

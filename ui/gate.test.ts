// The write gate (ui/gate.ts), which keeps a double Enter or double click to one write.
import { assert, test } from 'orca/testing'
import { oneAtATime, type Gate } from './gate'

test('a second submit while one is in flight is dropped', async () => {
  let writes = 0
  let release: () => void = () => {}
  const changes: boolean[] = []
  const gate: Gate<[]> = oneAtATime(
    (): Promise<void> => {
      writes++
      return new Promise<void>((r) => {
        release = r
      })
    },
    () => changes.push(gate.busy),
  )
  const first = gate.call()
  const second = gate.call()
  assert.equal(await second, false)
  assert.equal(writes, 1)
  assert.equal(gate.busy, true)
  release()
  assert.equal(await first, true)
  assert.equal(gate.busy, false)
  assert.deepEqual(changes, [true, false])
})

test('a failed write frees the gate', async () => {
  const gate = oneAtATime(async () => {
    throw new Error('x')
  })
  await assert.rejects(() => gate.call())
  assert.equal(gate.busy, false)
})

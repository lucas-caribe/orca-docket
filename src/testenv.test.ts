// The test environment (src/testenv.ts): no test reads or writes the user's own HOME or store.
import './testenv'
import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, statSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { assert } from 'orca/testing'
import { isolatedEnv, REAL_HOME, TEST_HOME, TEST_STORE } from './testenv'
import { findCli } from './worker'

const CLI = findCli()
const skip = !existsSync(CLI)

/** Every file under dir with its mtime, as lines; empty when dir is missing. */
function mtimes(dir: string): string[] {
  if (!existsSync(dir)) return []
  const out: string[] = []
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name)
    out.push(`${p} ${statSync(p).mtimeMs}`)
    if (e.isDirectory()) out.push(...mtimes(p))
  }
  return out.sort()
}

test('the test process has a temporary HOME, store and XDG folders, and no DOCKET_FILE', () => {
  assert.notEqual(TEST_HOME, REAL_HOME)
  assert.equal(process.env.HOME, TEST_HOME)
  assert.equal(homedir(), TEST_HOME)
  assert.equal(process.env.DOCKET_HOME, TEST_STORE)
  assert.ok(TEST_HOME.startsWith(tmpdir()) && TEST_STORE.startsWith(tmpdir()))
  assert.ok(process.env.XDG_CONFIG_HOME!.startsWith(TEST_HOME))
  assert.ok(process.env.XDG_DATA_HOME!.startsWith(TEST_HOME))
  assert.equal(process.env.DOCKET_FILE, undefined)
})

test('isolatedEnv replaces an inherited HOME, DOCKET_HOME and DOCKET_FILE, then applies the extras', () => {
  const saved = { ...process.env }
  try {
    process.env.HOME = '/real/home'
    process.env.DOCKET_HOME = '/real/store'
    process.env.DOCKET_FILE = '/real/board.json'
    const env = isolatedEnv()
    assert.equal(env.HOME, TEST_HOME)
    assert.equal(env.DOCKET_HOME, TEST_STORE)
    assert.equal(env.DOCKET_FILE, undefined)
    const own = isolatedEnv({ DOCKET_HOME: '/mine', DOCKET_FILE: '/mine/b.json', PATH: undefined })
    assert.equal(own.DOCKET_HOME, '/mine')
    assert.equal(own.DOCKET_FILE, '/mine/b.json')
    assert.equal(own.PATH, undefined)
    assert.equal(own.HOME, TEST_HOME)
  } finally {
    process.env.HOME = saved.HOME
    process.env.DOCKET_HOME = saved.DOCKET_HOME
    delete process.env.DOCKET_FILE
  }
})

test(
  'the CLI, run with the test environment, never names or touches the real store',
  { skip },
  () => {
    const realStore = join(REAL_HOME ?? '/nonexistent', '.local', 'share', 'orca-docket')
    const realSkills = join(REAL_HOME ?? '/nonexistent', '.claude', 'skills')
    const before = [...mtimes(realStore), ...mtimes(realSkills)]
    const env = isolatedEnv()
    const run = (...args: string[]) =>
      execFileSync(CLI, args, { cwd: TEST_HOME, env, encoding: 'utf8', stdio: 'pipe' })
    const prime = run('prime')
    assert.ok(!prime.includes('.local/share/orca-docket/bin/docket'), 'the real launcher is named')
    assert.ok(prime.includes(`DOCKET_HOME=${TEST_STORE} `), prime)
    assert.match(run('init'), /registered/)
    assert.ok(existsSync(join(TEST_STORE, 'registry.json')))
    assert.deepEqual([...mtimes(realStore), ...mtimes(realSkills)], before)
  },
)

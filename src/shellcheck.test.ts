// The launcher that src/agents.ts writes is a shell script: shellcheck reads both of its forms.
import './testenv'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { assert } from 'orca/testing'
import { launcherText } from './agents'
import { isolatedEnv } from './testenv'

const skip = spawnSync('shellcheck', ['--version'], { env: isolatedEnv() }).error
  ? 'shellcheck is not installed: skipping the launcher check'
  : false

test('the launcher passes shellcheck, with and without a store of its own', { skip }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'docket-shellcheck-'))
  try {
    for (const [name, text] of [
      ['default', launcherText('/plugin dir/cli/docket')],
      ['store', launcherText('/plugin dir/cli/docket', '/store dir')],
    ]) {
      const file = join(dir, name)
      writeFileSync(file, text)
      const r = spawnSync('shellcheck', [file], { encoding: 'utf8', env: isolatedEnv() })
      assert.equal(r.status, 0, r.stdout + r.stderr)
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

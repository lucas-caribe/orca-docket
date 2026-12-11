// Keeps tests away from the user's own files. Importing this module, before anything else in a
// test file, points HOME, the XDG folders and DOCKET_HOME at fresh temporary folders for the whole
// test process and drops DOCKET_FILE, so no test, and no program a test starts, reads or writes
// ~/.local/share/orca-docket, ~/.claude, ~/.gitconfig or a personal tool config.
import { mkdtempSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/** The HOME the test process was started with, kept to check nothing under it is used. */
export const REAL_HOME = process.env.HOME

const fresh = (prefix: string): string => realpathSync(mkdtempSync(join(tmpdir(), prefix)))

export const TEST_HOME = fresh('docket-test-home-')
export const TEST_STORE = fresh('docket-test-store-')

function apply(env: Record<string, string | undefined>): void {
  env.HOME = TEST_HOME
  env.XDG_CONFIG_HOME = join(TEST_HOME, '.config')
  env.XDG_DATA_HOME = join(TEST_HOME, '.local', 'share')
  env.DOCKET_HOME = TEST_STORE
  delete env.DOCKET_FILE
}

apply(process.env)

/** The environment for a child process: the isolated one, then `extra` on top (a value of
 * undefined removes the variable). */
export function isolatedEnv(
  extra: Record<string, string | undefined> = {},
): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = { ...process.env }
  apply(env)
  for (const [k, v] of Object.entries(extra)) {
    if (v === undefined) delete env[k]
    else env[k] = v
  }
  return env
}

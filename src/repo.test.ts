// The repo name of a workspace folder (src/repo.ts), over real git repositories in a temp folder.
import './testenv'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assert, test } from 'orca/testing'
import { folderBelow, gitCommonDir, MAX_POINTER, readPointer, repoNameOf } from './repo'

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
    cwd,
    stdio: 'pipe',
  })
const top = () => realpathSync(mkdtempSync(join(tmpdir(), 'docket-repo-')))

test("a repo, a folder inside it and each of its worktrees go by the repo folder's name", () => {
  const t = top()
  const repo = join(t, 'site-backend')
  mkdirSync(join(repo, 'apps', 'clients'), { recursive: true })
  git(t, 'init', '-q', repo)
  git(repo, 'commit', '-q', '--allow-empty', '-m', 'first')
  git(repo, 'worktree', 'add', '-q', '-b', 'feature', join(t, 'site-backend-feature-wt'))
  git(repo, 'worktree', 'add', '-q', '-b', 'other', join(t, 'elsewhere', 'ACME-1-fix'))
  assert.equal(repoNameOf(repo), 'site-backend')
  assert.equal(repoNameOf(join(repo, 'apps', 'clients')), 'site-backend')
  assert.equal(repoNameOf(join(t, 'site-backend-feature-wt')), 'site-backend')
  assert.equal(repoNameOf(join(t, 'elsewhere', 'ACME-1-fix')), 'site-backend')
  assert.equal(gitCommonDir(join(t, 'elsewhere', 'ACME-1-fix')), join(repo, '.git'))
})

test("a worktree of a bare repository goes by the bare repo's name without .git", () => {
  const t = top()
  git(t, 'init', '-q', '--bare', 'site-compose.git')
  const bare = join(t, 'site-compose.git')
  git(bare, 'worktree', 'add', '-q', '--orphan', '-b', 'main', join(t, 'main'))
  assert.equal(repoNameOf(join(t, 'main')), 'site-compose')
})

test('a folder outside git goes by its own name; a .git file without gitdir names no repo above', () => {
  const t = top()
  const folder = join(t, 'projects')
  mkdirSync(folder)
  assert.equal(gitCommonDir(folder), null)
  assert.equal(repoNameOf(folder), 'projects')
  const odd = join(t, 'odd')
  mkdirSync(odd)
  writeFileSync(join(odd, '.git'), 'not a pointer\n')
  assert.equal(gitCommonDir(odd), null)
  assert.equal(repoNameOf(odd), 'odd')
})

test('the first folder below a root: the project group folder of a workspace; none at the root or outside it', () => {
  assert.equal(folderBelow('/w/projects', '/w/projects/pantry/pantry-workspace'), 'pantry')
  assert.equal(folderBelow('/w/projects/', '/w/projects/site'), 'site')
  assert.equal(folderBelow('/w/projects', '/w/projects'), null)
  assert.equal(folderBelow('/w/projects', '/w/projects-old/pantry'), null)
  assert.equal(folderBelow('/w/projects', '/elsewhere/pantry'), null)
})

test('a commondir or .git that is a FIFO, a device or a large file names no repo, and nothing hangs', () => {
  const t = top()
  const repo = join(t, 'site-backend')
  git(t, 'init', '-q', repo)
  git(repo, 'commit', '-q', '--allow-empty', '-m', 'first')
  const wt = join(t, 'wt')
  git(repo, 'worktree', 'add', '-q', '-b', 'wt', wt)
  assert.equal(repoNameOf(wt), 'site-backend')
  const commondir = join(repo, '.git', 'worktrees', 'wt', 'commondir')
  // A FIFO: opening it to read would wait for a writer forever.
  rmSync(commondir)
  execFileSync('mkfifo', [commondir])
  const started = Date.now()
  assert.equal(gitCommonDir(wt), null)
  assert.ok(Date.now() - started < 1000)
  // A symlink to /dev/zero, and a file far bigger than a pointer.
  rmSync(commondir)
  symlinkSync('/dev/zero', commondir)
  assert.equal(gitCommonDir(wt), null)
  rmSync(commondir)
  writeFileSync(commondir, '../..\n'.padEnd(MAX_POINTER + 10, ' '))
  assert.equal(gitCommonDir(wt), null)
  assert.equal(readPointer('/dev/zero'), null)
  // A .git file that is a FIFO is not read either: the walk goes on above it.
  const odd = join(t, 'odd')
  mkdirSync(odd)
  execFileSync('mkfifo', [join(odd, '.git')])
  assert.equal(gitCommonDir(odd), null)
})

test("a git directory counts only when it holds HEAD; a symlinked workspace goes by its target's repo", () => {
  const t = top()
  const fake = join(t, 'fake')
  mkdirSync(join(fake, '.git'), { recursive: true })
  assert.equal(gitCommonDir(fake), null)
  assert.equal(repoNameOf(fake), 'fake')
  const pointed = join(t, 'pointed')
  mkdirSync(join(t, 'empty-gitdir'))
  mkdirSync(pointed)
  writeFileSync(join(pointed, '.git'), `gitdir: ${join(t, 'empty-gitdir')}\n`)
  assert.equal(gitCommonDir(pointed), null)
  const repo = join(t, 'orca-docket')
  git(t, 'init', '-q', repo)
  const link = join(t, 'elsewhere')
  symlinkSync(repo, link)
  assert.equal(gitCommonDir(link), join(repo, '.git'))
  assert.equal(repoNameOf(link), 'orca-docket')
})

// The repo a workspace folder belongs to, by name, read from git's own files: the folder's `.git`
// (at or above it) leads to the repository's common git directory, which every worktree of a repo
// shares, so a worktree names the repo it was made from. Nothing is run: no git process, no hooks.
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  readSync,
  realpathSync,
} from 'node:fs'
import { basename, dirname, isAbsolute, resolve } from 'node:path'

const kind = (p: string): 'dir' | 'file' | null => {
  try {
    const s = lstatSync(p)
    return s.isDirectory() ? 'dir' : s.isFile() ? 'file' : null
  } catch {
    return null
  }
}
/** Git's pointer files (`.git`, `commondir`) are a line long; anything bigger is not one. */
export const MAX_POINTER = 4096
/** A small regular file's text. Opened without following a symlink and without blocking, then
 * checked on the open file: a FIFO, a device such as /dev/zero or a large file reads as nothing,
 * so a planted `.git` or `commondir` cannot hang the worker. */
export function readPointer(p: string): string | null {
  let fd: number
  try {
    fd = openSync(p, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  } catch {
    return null
  }
  try {
    const st = fstatSync(fd)
    if (!st.isFile() || st.size > MAX_POINTER) return null
    const buf = Buffer.alloc(MAX_POINTER)
    const n = readSync(fd, buf, 0, MAX_POINTER, 0)
    return buf.subarray(0, n).toString('utf8').trim()
  } catch {
    return null
  } finally {
    closeSync(fd)
  }
}
const lstatOrNull = (p: string) => {
  try {
    return lstatSync(p)
  } catch {
    return null
  }
}
/** A git directory holds HEAD (a regular file); a folder without one is not a repository. */
const isGitDir = (d: string): boolean => {
  try {
    return lstatSync(resolve(d, 'HEAD')).isFile()
  } catch {
    return false
  }
}

/** The common git directory of the repo holding `dir`, or null outside git. A `.git` folder is it;
 * a `.git` file (a linked worktree, a submodule) names the worktree's git directory, whose
 * `commondir` file, when there is one, leads to the repo's own. */
export function gitCommonDir(dir: string): string | null {
  // From the folder's real path, as git walks it: a symlinked workspace finds its target's repo.
  let d = real(dir)
  while (true) {
    const dotGit = resolve(d, '.git')
    const k = kind(dotGit)
    if (k === 'dir' && isGitDir(dotGit)) return dotGit
    if (k === 'file') {
      const line = readPointer(dotGit)
        ?.match(/^gitdir:\s*(.+)$/m)?.[1]
        ?.trim()
      if (!line) return null
      const gitdir = isAbsolute(line) ? line : resolve(d, line)
      if (!isGitDir(gitdir)) return null
      const commondir = resolve(gitdir, 'commondir')
      const pointer = readPointer(commondir)
      // A commondir that is there but is no small regular file (a FIFO, a device, a symlink) names nothing.
      if (!pointer && lstatOrNull(commondir)) return null
      const common = pointer ? resolve(gitdir, pointer) : gitdir
      return isGitDir(common) ? common : null
    }
    const up = dirname(d)
    if (up === d) return null
    d = up
  }
}

/** The first folder of `dir` below `root` (`pantry` for <root>/pantry/pantry-workspace); null at the root or
 * outside it. Both are compared with symlinks resolved. */
export function folderBelow(root: string, dir: string): string | null {
  const r = real(root).replace(/\/+$/, '')
  const d = real(dir)
  if (!d.startsWith(`${r}/`)) return null
  return d.slice(r.length + 1).split('/')[0] || null
}
const real = (p: string): string => {
  try {
    return realpathSync(p)
  } catch {
    return resolve(p)
  }
}

/** The repo's name for a workspace folder: the folder that holds the common git directory
 * (`<repo>/.git`), or a bare repository's own name without `.git`; a folder outside git goes by
 * its own name. */
export function repoNameOf(dir: string): string {
  const common = gitCommonDir(dir)
  if (!common) return basename(resolve(dir))
  const name = basename(common)
  // `<repo>/.git`, and the dot-folder layouts (`<repo>/.bare`) that keep a bare repo inside the repo's folder.
  if (name.startsWith('.')) return basename(dirname(common))
  return name.replace(/\.git$/, '') || basename(dirname(common))
}

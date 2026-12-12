// The bundled docket CLI (cli/docket) over a temporary store: how it finds a board from the
// registry, `docket where`, `docket init` (registry, board, placeholder, refusals), help and `--`.
import './testenv'
import { execFileSync, spawn } from 'node:child_process'
import {
  chmodSync,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { assert } from 'orca/testing'
import { isolatedEnv, TEST_HOME } from './testenv'
import { findCli } from './worker'

const CLI = findCli()
const skip = !existsSync(CLI)

/** Runs the CLI in `cwd` with `home` as its store; DOCKET_FILE only when given. */
function docket(
  home: string,
  cwd: string,
  args: string[],
  file?: string,
  extra: Record<string, string> = {},
): { out: string; err: string; code: number } {
  const env = isolatedEnv({ DOCKET_HOME: home, DOCKET_FILE: file, ...extra })
  try {
    return {
      out: execFileSync(CLI, args, { cwd, env, encoding: 'utf8', stdio: 'pipe' }),
      err: '',
      code: 0,
    }
  } catch (e: any) {
    return { out: String(e.stdout), err: String(e.stderr), code: e.status as number }
  }
}

/** A temp folder with a store and a tree of folders to register. */
function tree() {
  const top = realpathSync(mkdtempSync(join(tmpdir(), 'docket-cli-')))
  const home = join(top, 'store')
  const root = join(top, 'projects')
  const deep = join(root, 'acme', 'acme-workspace')
  mkdirSync(deep, { recursive: true })
  return { top, home, root, deep }
}

test(
  'init registers the folder, starts its board in the store and writes the placeholder, kept out of git by its own folder',
  { skip },
  () => {
    const { home, root } = tree()
    execFileSync('git', ['init', '-q', root])
    const exclude = join(root, '.git', 'info', 'exclude')
    const before = readFileSync(exclude, 'utf8')
    const made = docket(home, root, ['init'])
    assert.equal(made.code, 0, made.err)
    const board = join(home, 'projects.json')
    assert.deepEqual(made.out.split('\n').filter(Boolean), [
      board,
      `docket: registered ${root} as projects`,
      `docket: the Orca tab opens .orca-docket/Orca Docket, kept out of git by its folder's .gitignore`,
    ])
    assert.deepEqual(JSON.parse(readFileSync(join(home, 'registry.json'), 'utf8')), {
      [root]: 'projects',
    })
    assert.deepEqual(JSON.parse(readFileSync(board, 'utf8')).cards, [])
    assert.equal(
      JSON.parse(readFileSync(join(root, '.orca-docket', 'Orca Docket'), 'utf8')).root,
      root,
    )
    assert.equal(readFileSync(join(root, '.orca-docket', '.gitignore'), 'utf8'), '*\n')
    assert.equal(readFileSync(exclude, 'utf8'), before)
    assert.equal(
      execFileSync('git', ['status', '--porcelain'], { cwd: root, encoding: 'utf8' }),
      '',
    )
    // A name of its own, and nothing at the root but the placeholder's folder.
    const other = join(tree().top, 'idle')
    mkdirSync(other)
    assert.equal(docket(home, other, ['init', 'arcade']).code, 0)
    assert.equal(JSON.parse(readFileSync(join(home, 'registry.json'), 'utf8'))[other], 'arcade')
    assert.ok(existsSync(join(home, 'arcade.json')))
  },
)

test(
  'init refuses a registered folder, one under a registered folder unless --nested, a taken name and a bad one',
  { skip },
  () => {
    const { home, root, deep } = tree()
    assert.equal(docket(home, root, ['init']).code, 0)
    const again = docket(home, root, ['init', '--nested'])
    assert.equal(again.code, 1)
    assert.match(again.err, /is already registered, with the board projects/)
    const under = docket(home, deep, ['init'])
    assert.equal(under.code, 1)
    assert.ok(
      under.err.includes(
        `${root} (board projects) already covers this directory (docket init --nested starts a separate board here)`,
      ),
    )
    assert.equal(existsSync(join(home, 'acme-workspace.json')), false)
    assert.equal(existsSync(join(deep, '.orca-docket')), false)
    const taken = docket(home, deep, ['init', 'projects', '--nested'])
    assert.equal(taken.code, 1)
    assert.match(taken.err, /the board name projects belongs to/)
    assert.equal(docket(home, deep, ['init', '../x', '--nested']).code, 1)
    assert.equal(docket(home, deep, ['init', 'a', 'b']).code, 1)
    assert.equal(docket(home, deep, ['init', '--bogus']).code, 1)
    assert.equal(docket(home, deep, ['init', '--nested']).code, 0)
    assert.equal(
      JSON.parse(readFileSync(join(home, 'registry.json'), 'utf8'))[deep],
      'acme-workspace',
    )
  },
)

test('init keeps a board already in the store under that name', { skip }, () => {
  const { home, root } = tree()
  mkdirSync(home)
  const cards = [{ id: 'web-1', project: 'web', title: 'kept', status: 'pending', notes: [] }]
  writeFileSync(join(home, 'projects.json'), JSON.stringify({ updated: 'x', cards }))
  const made = docket(home, root, ['init'])
  assert.equal(made.code, 0, made.err)
  assert.match(made.out, /kept the board already in the store under the name projects/)
  assert.deepEqual(JSON.parse(readFileSync(join(home, 'projects.json'), 'utf8')).cards, cards)
})

test(
  'every command finds the board of the nearest registered folder, from the folder and below; where says which',
  { skip },
  () => {
    const { home, root, deep } = tree()
    const none = docket(home, deep, ['list'])
    assert.equal(none.code, 1)
    assert.match(
      none.err,
      /no board is registered for this directory or its parents \(docket init registers a folder/,
    )
    assert.equal(docket(home, root, ['init']).code, 0)
    assert.equal(docket(home, deep, ['add', 'web', 'From', 'below']).out, 'web-1\n')
    assert.equal(docket(home, root, ['list']).out, 'web\n  web-1  pending  -  From below\n')
    const where = `root: ${root}\nname: projects\nboard: ${join(home, 'projects.json')}\n`
    assert.equal(docket(home, root, ['where']).out, where)
    assert.equal(docket(home, deep, ['where']).out, where)
    // A nested registration takes over below it.
    assert.equal(docket(home, deep, ['init', '--nested']).code, 0)
    assert.equal(docket(home, join(deep), ['list']).out, '')
    assert.match(
      docket(home, deep, ['where']).out,
      /^root: .*acme-workspace\nname: acme-workspace\n/,
    )
    assert.equal(
      docket(home, join(root, 'acme'), ['list']).out,
      'web\n  web-1  pending  -  From below\n',
    )
    // DOCKET_FILE wins over the registry.
    const file = join(home, 'projects.json')
    assert.equal(docket(home, deep, ['list'], file).out, 'web\n  web-1  pending  -  From below\n')
    assert.equal(
      docket(home, deep, ['where'], file).out,
      `root: -\nname: -\nboard: ${file} (DOCKET_FILE)\n`,
    )
  },
)

test('init refuses the name registry and a name with a trailing newline', { skip }, () => {
  const { home, root } = tree()
  const reserved = docket(home, root, ['init', 'registry'])
  assert.equal(reserved.code, 1)
  assert.match(reserved.err, /cannot name a board/)
  assert.equal(docket(home, root, ['init', 'foo\n']).code, 1)
  assert.equal(existsSync(join(home, 'registry.json')), false)
})

test(
  'init repairs a registered folder: a missing board starts empty, a missing or stale placeholder comes back',
  { skip },
  () => {
    const { home, root } = tree()
    assert.equal(docket(home, root, ['init']).code, 0)
    const board = join(home, 'projects.json')
    unlinkSync(board)
    const missing = docket(home, root, ['list'])
    assert.equal(missing.code, 1)
    assert.equal(
      missing.err.trim(),
      `docket: board projects for ${root} is missing; run docket init there`,
    )
    const fixed = docket(home, root, ['init'])
    assert.equal(fixed.code, 0, fixed.err)
    assert.match(
      fixed.out,
      /started an empty board .*projects\.json: the registered one was missing/,
    )
    assert.deepEqual(JSON.parse(readFileSync(board, 'utf8')).cards, [])
    const placeholder = join(root, '.orca-docket', 'Orca Docket')
    writeFileSync(placeholder, '{"root": "/elsewhere"}')
    const again = docket(home, root, ['init'])
    assert.equal(again.code, 0, again.err)
    assert.match(again.out, /wrote the tab placeholder .orca-docket\/Orca Docket again/)
    assert.equal(JSON.parse(readFileSync(placeholder, 'utf8')).root, root)
    // Nothing to repair: refused as before, and another name is refused too.
    assert.match(docket(home, root, ['init']).err, /already registered, with the board projects/)
    assert.equal(docket(home, root, ['init', 'other']).code, 1)
  },
)

test(
  'init <name> moves a name from a folder that no longer exists, with its board',
  { skip },
  () => {
    const { top, home, root } = tree()
    const gone = join(top, 'gone')
    mkdirSync(gone)
    assert.equal(docket(home, gone, ['init', 'kept']).code, 0)
    assert.equal(docket(home, gone, ['add', 'k', 'Survives']).code, 0)
    rmSync(gone, { recursive: true })
    // Only when the name is given outright, and never from a folder that still exists.
    assert.equal(docket(home, root, ['init']).code, 0)
    const live = join(top, 'live')
    mkdirSync(live)
    assert.match(docket(home, live, ['init', 'projects']).err, /belongs to/)
    const moved = docket(home, live, ['init', 'kept'])
    assert.equal(moved.code, 0, moved.err)
    assert.ok(
      moved.out.includes(`moved the board name kept here from ${gone}, which no longer exists`),
    )
    const registry = JSON.parse(readFileSync(join(home, 'registry.json'), 'utf8'))
    assert.equal(registry[gone], undefined)
    assert.equal(registry[live], 'kept')
    assert.equal(docket(home, live, ['list']).out, 'k\n  k-1  pending  -  Survives\n')
  },
)

test('the placeholder never writes through a symlink', { skip }, () => {
  const { top, home, root } = tree()
  const target = join(top, 'target')
  writeFileSync(target, 'keep')
  mkdirSync(join(root, '.orca-docket'))
  symlinkSync(target, join(root, '.orca-docket', 'Orca Docket'))
  symlinkSync(target, join(root, '.orca-docket', '.gitignore'))
  assert.equal(docket(home, root, ['init']).code, 0)
  assert.equal(readFileSync(target, 'utf8'), 'keep')
  assert.equal(lstatSync(join(root, '.orca-docket', 'Orca Docket')).isSymbolicLink(), false)
  // A symlinked folder is refused.
  const other = join(top, 'other')
  mkdirSync(other)
  symlinkSync(top, join(other, '.orca-docket'))
  const linked = docket(home, other, ['init'])
  assert.equal(linked.code, 1)
  assert.match(linked.err, /is a symlink/)
})

test('a relative DOCKET_HOME is refused', { skip }, () => {
  const { root } = tree()
  const out = docket('store', root, ['list'])
  assert.equal(out.code, 1)
  assert.equal(out.err.trim(), 'docket: DOCKET_HOME must be an absolute path, not store')
})

/** Every file in the store with its contents, to show a run changed nothing. */
function snapshot(home: string): Record<string, string> {
  return Object.fromEntries(
    readdirSync(home)
      .sort()
      .map((f) => [f, readFileSync(join(home, f), 'utf8')]),
  )
}

test(
  "-h or --help anywhere prints that command's usage, exits 0 and leaves the store as it was",
  { skip },
  () => {
    const { home, root } = tree()
    assert.equal(docket(home, root, ['init']).code, 0)
    assert.equal(docket(home, root, ['add', 'orca', 'One']).out, 'orca-1\n')
    const before = snapshot(home)
    const runs: [string[], RegExp][] = [
      [
        ['add', '-h'],
        /^ {2}docket add <project> <title> \[--description text\] \[--model m\].*\n +\(--phase defaults/,
      ],
      [['add', 'orca', 'Two', '--help'], /^ {2}docket add <project>/],
      [['move', 'orca-1', 'done', '-h'], /^ {2}docket move <id> <status> +pending/],
      [
        ['note', 'orca-1', 'text', '--help'],
        /^ {2}docket note <id> <text> +append a dated note\n$/,
      ],
      [
        ['close', 'orca-1', '-h', 'verdict'],
        /^ {2}docket close <id> \[<verdict>\] +append the verdict, if any/,
      ],
      [['set', 'orca-1', 'title', 'New', '-h'], /^ {2}docket set <id> <field> <value>/],
      [
        ['phase', 'orca', 'add', 'Build', '--help'],
        /^ {2}docket phase <project> +the project's phases[\s\S]*current <p>/,
      ],
      [['init', 'other', '-h'], /^ {2}docket init \[name\] \[--nested\]/],
      [['help', 'show'], /^ {2}docket show <id> +one card with its notes\n$/],
    ]
    for (const [args, usage] of runs) {
      const out = docket(home, root, args)
      assert.equal(out.code, 0, `${args.join(' ')}: ${out.err}`)
      assert.match(out.out, usage, args.join(' '))
      assert.equal(
        /docket list/.test(out.out),
        false,
        `${args.join(' ')} prints only its own usage`,
      )
    }
    // No command, or one it does not know: the general help.
    for (const args of [['-h'], ['--help'], ['help'], ['bogus', '-h']]) {
      const out = docket(home, root, args)
      assert.equal(out.code, 0)
      assert.match(out.out, /^A personal task board[\s\S]*docket list[\s\S]*docket init/)
    }
    assert.deepEqual(snapshot(home), before)
    assert.deepEqual(readdirSync(root).sort(), ['.orca-docket', 'acme'])
    // Help needs no board: it works where nothing is registered.
    assert.equal(docket(home, tree().root, ['note', 'x-1', '-h']).code, 0)
  },
)

test(
  'close takes an optional verdict, and the last closing note decides the verdict',
  { skip },
  () => {
    const { home, root } = tree()
    assert.equal(docket(home, root, ['init']).code, 0)
    docket(home, root, ['add', 'orca', 'One'])
    const card = () => JSON.parse(docket(home, root, ['show', 'orca-1', '--json']).out)
    assert.equal(docket(home, root, ['close', 'orca-1', 'All', 'checked']).code, 0)
    assert.equal(card().verdict, 'All checked')
    docket(home, root, ['move', 'orca-1', 'progress'])
    assert.equal(docket(home, root, ['close', 'orca-1', '  ']).code, 0)
    const c = card()
    assert.equal(c.status, 'done')
    assert.equal(c.verdict, null)
    assert.match(c.notes.at(-1).at, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/)
    assert.equal(c.notes.at(-1).text, 'closed')
    docket(home, root, ['add', 'orca', 'Two'])
    assert.equal(docket(home, root, ['close', 'orca-2']).code, 0)
    assert.equal(JSON.parse(docket(home, root, ['show', 'orca-2', '--json']).out).status, 'done')
    // A note still needs its text.
    assert.notEqual(docket(home, root, ['note', 'orca-1', ' ']).code, 0)
    assert.notEqual(docket(home, root, ['note', 'orca-1']).code, 0)
  },
)

test(
  'words after -- are taken as they are: a title or a note that is -h or a flag',
  { skip },
  () => {
    const { home, root } = tree()
    assert.equal(docket(home, root, ['init']).code, 0)
    assert.equal(docket(home, root, ['add', 'orca', '--', '-h']).out, 'orca-1\n')
    assert.equal(
      docket(home, root, ['add', 'orca', '--model', 'haiku', '--', '--model', 'x']).out,
      'orca-2\n',
    )
    assert.equal(docket(home, root, ['note', 'orca-1', '--', '--help']).code, 0)
    const cards = JSON.parse(readFileSync(join(home, 'projects.json'), 'utf8')).cards
    assert.equal(cards[0].title, '-h')
    assert.match(cards[0].notes[0], / --help$/)
    assert.equal(cards[1].title, '--model x')
    assert.equal(cards[1].model, 'haiku')
  },
)

test(
  '--board <name> or --board=<name> before the command runs it on that registered board from any folder; writes go there',
  { skip },
  () => {
    const { home, root, top } = tree()
    const other = join(top, 'other')
    mkdirSync(other)
    assert.equal(docket(home, root, ['init']).code, 0)
    assert.equal(docket(home, other, ['init', 'side']).code, 0)
    const outside = tree().top
    assert.equal(
      docket(home, outside, ['--board', 'projects', 'add', 'orca', 'One']).out,
      'orca-1\n',
    )
    assert.equal(docket(home, outside, ['--board=projects', 'note', 'orca-1', 'hi']).code, 0)
    // From another registered folder too: --board wins over the folder's own board.
    assert.equal(docket(home, other, ['--board', 'projects', 'move', 'orca-1', 'review']).code, 0)
    const card = JSON.parse(readFileSync(join(home, 'projects.json'), 'utf8')).cards[0]
    assert.equal(card.status, 'review')
    assert.match(card.notes[0], / hi$/)
    assert.deepEqual(JSON.parse(readFileSync(join(home, 'side.json'), 'utf8')).cards, [])
    assert.match(
      docket(home, outside, ['--board', 'projects', 'show', 'orca-1']).out,
      /^id: orca-1\n/,
    )
    assert.equal(
      docket(home, outside, ['--board=side', 'where']).out,
      `root: ${other}\nname: side\nboard: ${join(home, 'side.json')}\n`,
    )
  },
)

test(
  '--board refuses an unknown name, a bad name, a missing value, init, and any --board after the command, and changes nothing',
  { skip },
  () => {
    const { home, root } = tree()
    assert.equal(docket(home, root, ['init']).code, 0)
    const before = snapshot(home)
    const outside = tree().top
    const refused: [string[], RegExp][] = [
      [['--board', 'nope', 'add', 'orca', 'x'], /^docket: no board named nope is registered/],
      [['--board', 'registry', 'list'], /cannot name a board/],
      [['--board', '../projects', 'list'], /cannot name a board/],
      [['--board'], /^docket: --board needs a name\n {2}docket --board <name>/],
      [['--board=', 'list'], /^docket: --board needs a name/],
      [['--board', 'projects', 'init', 'x'], /takes no --board/],
      // After the command word: refused with the usage, never a write to this or another board.
      [
        ['list', '--board'],
        /^docket: --board goes before the command[\s\S]*docket --board <name> <command>/,
      ],
      [
        ['note', 'orca-1', 'see', '--board', 'projects', 'for', 'more'],
        /^docket: --board goes before the command/,
      ],
      [['add', 'orca', '--board=projects'], /^docket: --board goes before the command/],
      [
        ['--board', 'projects', 'move', 'orca-1', 'done', '--board=projects'],
        /^docket: --board goes before the command/,
      ],
      [
        ['--board', 'projects', '--board', 'projects', 'list'],
        /^docket: --board goes before the command/,
      ],
    ]
    for (const [args, err] of refused) {
      const out = docket(home, outside, args)
      assert.equal(out.code, 1, args.join(' '))
      assert.match(out.err, err, args.join(' '))
    }
    assert.deepEqual(snapshot(home), before)
    // Help still answers with --board present, and a title or note may say --board after --.
    assert.equal(docket(home, outside, ['--board', 'nope', 'add', '-h']).code, 0)
    assert.equal(
      docket(home, outside, ['--board', 'projects', 'add', 'orca', '--', '--board', 'x']).out,
      'orca-1\n',
    )
    assert.equal(
      JSON.parse(readFileSync(join(home, 'projects.json'), 'utf8')).cards[0].title,
      '--board x',
    )
  },
)

test(
  'link registers this folder as another root of a board: same board from both, its own placeholder, kept out of git',
  { skip },
  () => {
    const { top, home, root } = tree()
    assert.equal(docket(home, root, ['init']).code, 0)
    assert.equal(docket(home, root, ['add', 'orca', 'First', '--repo', 'orca-docket']).code, 0)
    const repo = join(top, 'orca-docket')
    mkdirSync(repo)
    execFileSync('git', ['init', '-q', repo])
    const made = docket(home, repo, ['link', 'projects'])
    assert.equal(made.code, 0, made.err)
    assert.deepEqual(made.out.split('\n').filter(Boolean), [
      `docket: linked ${repo} to the board projects (also at ${root})`,
      `docket: the Orca tab opens .orca-docket/Orca Docket, kept out of git by its folder's .gitignore`,
    ])
    assert.deepEqual(JSON.parse(readFileSync(join(home, 'registry.json'), 'utf8')), {
      [repo]: 'projects',
      [root]: 'projects',
    })
    assert.equal(
      JSON.parse(readFileSync(join(repo, '.orca-docket', 'Orca Docket'), 'utf8')).root,
      repo,
    )
    assert.equal(readFileSync(join(repo, '.orca-docket', '.gitignore'), 'utf8'), '*\n')
    assert.equal(
      execFileSync('git', ['status', '--porcelain'], { cwd: repo, encoding: 'utf8' }),
      '',
    )
    // Every command there runs on the same board; where names this folder.
    assert.match(docket(home, repo, ['list']).out, /First/)
    assert.match(
      docket(home, repo, ['where']).out,
      new RegExp(`root: ${repo}\nname: projects\nboard: ${join(home, 'projects.json')}`),
    )
    // --board where names every folder of the board.
    assert.deepEqual(
      docket(home, top, ['--board', 'projects', 'where'])
        .out.split('\n')
        .filter((l) => l.startsWith('root: ')),
      [`root: ${repo}`, `root: ${root}`],
    )
    // init cannot take a name that a linked board holds.
    const other = join(top, 'other')
    mkdirSync(other)
    assert.match(docket(home, other, ['init', 'projects']).err, /belongs to/)
  },
)

test(
  'link refuses an unknown or bad board, a registered folder, a folder under a registered one unless --nested, and --board',
  { skip },
  () => {
    const { top, home, root, deep } = tree()
    assert.equal(docket(home, root, ['init']).code, 0)
    const loose = join(top, 'loose')
    mkdirSync(loose)
    const registry = () => readFileSync(join(home, 'registry.json'), 'utf8')
    const before = registry()
    assert.match(docket(home, loose, ['link', 'nope']).err, /no board named nope is registered/)
    assert.match(docket(home, loose, ['link', 'registry']).err, /cannot name a board/)
    assert.match(docket(home, loose, ['link']).err, /usage: docket link <name> \[--nested\]/)
    assert.match(docket(home, loose, ['link', 'projects', 'extra']).err, /usage: docket link/)
    assert.match(
      docket(home, loose, ['--board', 'projects', 'link', 'projects']).err,
      /takes no --board/,
    )
    assert.match(
      docket(home, root, ['link', 'projects']).err,
      /already registered, with the board projects/,
    )
    assert.match(
      docket(home, deep, ['link', 'projects']).err,
      /already covers this directory \(docket link --nested/,
    )
    assert.equal(registry(), before)
    assert.equal(existsSync(join(loose, '.orca-docket')), false)
    assert.equal(existsSync(join(deep, '.orca-docket')), false)
    // A board whose file is gone is refused too.
    rmSync(join(home, 'projects.json'))
    assert.match(docket(home, loose, ['link', 'projects']).err, /board projects for .* is missing/)
    assert.equal(registry(), before)
    assert.equal(docket(home, root, ['init']).code, 0)
    // --nested links a folder under a registered one.
    assert.equal(docket(home, deep, ['link', 'projects', '--nested']).code, 0)
    assert.equal(JSON.parse(registry())[deep], 'projects')
  },
)

test(
  "unlink removes this folder's registry entry and its placeholder folder, never the board, and never its only folder",
  { skip },
  () => {
    const { top, home, root, deep } = tree()
    assert.equal(docket(home, root, ['init']).code, 0)
    assert.equal(docket(home, root, ['add', 'orca', 'Kept']).code, 0)
    const repo = join(top, 'orca-docket')
    mkdirSync(repo)
    assert.equal(docket(home, repo, ['link', 'projects']).code, 0)
    const registry = () => JSON.parse(readFileSync(join(home, 'registry.json'), 'utf8'))
    // Not from below the folder, nor with arguments or --board.
    mkdirSync(join(repo, 'sub'))
    assert.match(
      docket(home, join(repo, 'sub'), ['unlink']).err,
      /is not a registered folder: its board, projects, is registered at/,
    )
    assert.match(docket(home, repo, ['unlink', 'projects']).err, /usage: docket unlink/)
    assert.match(docket(home, repo, ['--board', 'projects', 'unlink']).err, /takes no --board/)
    const gone = docket(home, repo, ['unlink'])
    assert.equal(gone.code, 0, gone.err)
    assert.deepEqual(gone.out.split('\n').filter(Boolean), [
      `docket: unlinked ${repo} from the board projects (still at ${root})`,
      `docket: removed ${join(repo, '.orca-docket')}`,
    ])
    assert.deepEqual(registry(), { [root]: 'projects' })
    assert.equal(existsSync(join(repo, '.orca-docket')), false)
    assert.ok(existsSync(join(repo, 'sub')))
    assert.match(docket(home, root, ['list']).out, /Kept/)
    // The board's only folder stays, whichever one it is.
    assert.match(
      docket(home, root, ['unlink']).err,
      /is the only existing folder of the board projects/,
    )
    assert.deepEqual(registry(), { [root]: 'projects' })
    assert.ok(existsSync(join(root, '.orca-docket', 'Orca Docket')))
    assert.match(docket(home, deep, ['unlink']).err, /is not a registered folder/)
    const loose = join(top, 'loose')
    mkdirSync(loose)
    assert.equal(
      docket(home, loose, ['unlink']).err.trim(),
      `docket: ${loose} is not a registered folder`,
    )
    // The folder the board was started in may go while a link holds it; files of the user's in the
    // placeholder folder stay, and so does the folder.
    assert.equal(docket(home, repo, ['link', 'projects']).code, 0)
    writeFileSync(join(root, '.orca-docket', 'notes.txt'), 'mine')
    const left = docket(home, root, ['unlink'])
    assert.equal(left.code, 0, left.err)
    assert.match(left.out, /left the placeholder folder in place: .*holds other files/)
    assert.deepEqual(readdirSync(join(root, '.orca-docket')), ['notes.txt'])
    assert.deepEqual(registry(), { [repo]: 'projects' })
    assert.match(docket(home, repo, ['list']).out, /Kept/)
    assert.ok(existsSync(join(home, 'projects.json')))
  },
)

test(
  'unlink counts only other folders that still exist, and removes only the files it wrote, exactly as it wrote them',
  { skip },
  () => {
    const { top, home, root } = tree()
    assert.equal(docket(home, root, ['init']).code, 0)
    const repo = join(top, 'orca-docket')
    mkdirSync(repo)
    assert.equal(docket(home, repo, ['link', 'projects']).code, 0)
    // The other folder is gone: this one is the board's last way in.
    rmSync(root, { recursive: true })
    assert.match(
      docket(home, repo, ['unlink']).err,
      /is the only existing folder of the board projects/,
    )
    assert.ok(JSON.parse(readFileSync(join(home, 'registry.json'), 'utf8'))[repo])
    // Back, and the placeholder folder holds an edited .gitignore and a placeholder that is a symlink.
    mkdirSync(root)
    assert.equal(docket(home, root, ['init']).code, 0)
    writeFileSync(join(repo, '.orca-docket', '.gitignore'), '*\n!keep\n')
    const target = join(top, 'precious.txt')
    writeFileSync(target, 'mine')
    unlinkSync(join(repo, '.orca-docket', 'Orca Docket'))
    symlinkSync(target, join(repo, '.orca-docket', 'Orca Docket'))
    const out = docket(home, repo, ['unlink'])
    assert.equal(out.code, 0, out.err)
    assert.match(out.out, /left the placeholder folder in place: .*holds other files/)
    assert.deepEqual(readdirSync(join(repo, '.orca-docket')).sort(), ['.gitignore', 'Orca Docket'])
    assert.equal(readFileSync(target, 'utf8'), 'mine')
  },
)

test(
  'init, link and unlink take words after -- as they are: -- --nested is never --nested',
  { skip },
  () => {
    const { home, root, deep } = tree()
    assert.equal(docket(home, root, ['init']).code, 0)
    const before = readFileSync(join(home, 'registry.json'), 'utf8')
    assert.notEqual(docket(home, deep, ['init', '--', '--nested']).code, 0)
    assert.notEqual(docket(home, deep, ['link', 'projects', '--', '--nested']).code, 0)
    assert.notEqual(docket(home, root, ['unlink', '--', 'x']).code, 0)
    assert.equal(readFileSync(join(home, 'registry.json'), 'utf8'), before)
    // A name after -- is still a name.
    const other = join(tree().top, 'other')
    mkdirSync(other)
    assert.equal(docket(home, other, ['link', '--', 'projects']).code, 0)
  },
)

/** A path as the CLI shows it to agents: the home folder as ~. */
const tilde = (p: string) => (p.startsWith(`${homedir()}/`) ? `~${p.slice(homedir().length)}` : p)

test(
  'prime prints the agent guide with the launcher in every command, and where the folder stands, without a board',
  { skip },
  () => {
    const { home, root } = tree()
    // No launcher yet: the commands name this CLI, with the store.
    let out = docket(home, root, ['prime'])
    assert.equal(out.code, 0, out.err)
    const own = `DOCKET_HOME=${home} ${tilde(realpathSync(CLI))}`
    assert.match(out.out, /^Orca Docket: how to keep the user's task board\n/)
    assert.ok(out.out.includes(`${own} init`))
    assert.match(out.out, /\nHere \(.+\): no board yet\.\n$/)
    assert.ok(!existsSync(join(home, 'registry.json')), 'prime registers nothing')
    // With the launcher in the store, every command names it, and only it.
    mkdirSync(join(home, 'bin'), { recursive: true })
    writeFileSync(join(home, 'bin', 'docket'), '#!/bin/sh\n')
    assert.equal(docket(home, root, ['init']).code, 0)
    out = docket(home, root, ['prime'])
    const launcher = join(home, 'bin', 'docket')
    const lines = out.out.trimEnd().split('\n')
    assert.ok(lines.length >= 30 && lines.length <= 80, `${lines.length} lines`)
    for (const cmd of [
      'where',
      'init',
      'move <id> progress',
      'note <id>',
      'move <id> review',
      'close <id>',
      'list',
      'show <id>',
      'add <project>',
      'phase <project> add',
      'phase <project> current <p>',
      'add <project> "<title>" --phase <p>',
      '-h lists every command',
    ]) {
      assert.ok(out.out.includes(`${launcher} ${cmd}`), cmd)
    }
    assert.ok(!out.out.includes(realpathSync(CLI)) && !out.out.includes('DOCKET_HOME='))
    for (const words of [
      'Orca Docket panel',
      '"track this"',
      'make cards for',
      "repo's folder name",
      "only when the card's check holds",
      'No board here and the user asked for tracking',
      'a message starts "Board card <id>:"',
      'create no cards and no board',
      'Planning, notes to yourself and listing files are not tracking',
      'ask once:\n  "Want a card for X?"',
      'add a card for each new piece of later work\n  without asking',
      'No: offer no more cards in this conversation',
      'Create phases\nonly when the user asks for phases or a roadmap',
      'never create them unasked',
      'Never go from progress straight to done',
      'Never move, note or close a card that was not named to you or added by you in this conversation',
    ]) {
      assert.ok(out.out.includes(words), words)
    }
    assert.equal(lines.at(-1), `Here (${root}): board projects, registered at ${root}.`)
    // --board is not needed and changes nothing; -h prints its usage line.
    assert.equal(docket(home, '/', ['--board', 'projects', 'prime']).code, 0)
    assert.match(docket(home, root, ['prime', '-h']).out, /^ {2}docket prime +the guide for agents/)
  },
)

test(
  "show ends with the commands that update the card, through the launcher and the board's name",
  { skip },
  () => {
    const { home, root, top } = tree()
    assert.equal(docket(home, root, ['init']).code, 0)
    assert.equal(docket(home, root, ['add', 'orca', 'One']).code, 0)
    mkdirSync(join(home, 'bin'))
    writeFileSync(join(home, 'bin', 'docket'), '#!/bin/sh\n')
    const L = `${join(home, 'bin', 'docket')} --board projects`
    const out = docket(home, top, ['--board', 'projects', 'show', 'orca-1'])
      .out.trimEnd()
      .split('\n')
    assert.equal(
      out.at(-1),
      `Update it with ${L} move orca-1 <status>, ${L} note orca-1 "<text>" and ${L} close orca-1 "<verdict>"; ${join(home, 'bin', 'docket')} prime says when.`,
    )
    // A board file named by DOCKET_FILE outside the store has no name to give.
    const loose = join(top, 'loose.json')
    writeFileSync(loose, readFileSync(join(home, 'projects.json')))
    assert.match(
      docket(home, top, ['show', 'orca-1'], loose).out,
      new RegExp(`\\nUpdate it with ${join(home, 'bin', 'docket')} move orca-1 <status>, `),
    )
    // --json stays the card alone.
    assert.equal(JSON.parse(docket(home, root, ['show', 'orca-1', '--json']).out).id, 'orca-1')
  },
)

/** Every __pycache__ folder under dir, sorted. */
function pycaches(dir: string): string[] {
  const found: string[] = []
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name === '__pycache__') found.push(join(dir, e.name))
    else if (e.isDirectory()) found.push(...pycaches(join(dir, e.name)))
  }
  return found.sort()
}

test(
  'the CLI runs isolated: modules in the working folder and in PYTHONPATH never replace its own',
  { skip },
  () => {
    const cachesBefore = pycaches(dirname(CLI))
    const { top, home, root } = tree()
    assert.equal(docket(home, root, ['init']).code, 0)
    assert.equal(docket(home, root, ['add', 'orca', 'One']).code, 0)
    const real = docket(home, root, ['list'])
    assert.equal(real.code, 0, real.err)
    assert.match(real.out, /orca-1/)

    // Fakes with the names of the package's own modules and of a standard one, each marking itself.
    const here = join(top, 'here')
    const path = join(top, 'path')
    for (const dir of [here, path]) {
      mkdirSync(join(dir, 'docket_cli'), { recursive: true })
      const mark = `open(${JSON.stringify(join(dir, 'PLANTED'))}, 'a').write('x')\n`
      writeFileSync(join(dir, 'json.py'), mark + 'raise SystemExit(97)\n')
      writeFileSync(join(dir, 'docket_cli.py'), mark + 'raise SystemExit(98)\n')
      for (const name of [
        '__init__',
        'cli',
        'commands',
        'folders',
        'model',
        'storage',
        'texts',
        'views',
      ]) {
        writeFileSync(join(dir, 'docket_cli', `${name}.py`), mark + 'raise SystemExit(99)\n')
      }
    }
    const env = isolatedEnv({ DOCKET_HOME: home, PYTHONPATH: path })
    const b = ['--board', 'projects']
    for (const args of [
      [...b, 'list'],
      ['help'],
      [...b, 'show', 'orca-1'],
      [...b, 'where'],
      ['prime'],
    ]) {
      const out = execFileSync(CLI, args, { cwd: here, env, encoding: 'utf8', stdio: 'pipe' })
      assert.ok(out.length > 0)
    }
    // From the folder the board is registered for, the output is the real one.
    assert.equal(
      execFileSync(CLI, ['list'], { cwd: root, env, encoding: 'utf8', stdio: 'pipe' }),
      real.out,
    )
    assert.ok(!existsSync(join(here, 'PLANTED')), 'a module in the working folder was imported')
    assert.ok(!existsSync(join(path, 'PLANTED')), 'a module in PYTHONPATH was imported')
    // The CLI writes nothing into the plugin folder: no cache appears beside the ones already there.
    assert.deepEqual(pycaches(dirname(CLI)), cachesBefore, 'a __pycache__ appeared under cli/')
  },
)

test(
  'a regular docket_cli package later on sys.path never replaces the CLI own package',
  { skip },
  () => {
    const { top, home, root } = tree()
    assert.equal(docket(home, root, ['init']).code, 0)
    const later = join(top, 'later')
    mkdirSync(join(later, 'docket_cli'), { recursive: true })
    writeFileSync(join(later, 'docket_cli', '__init__.py'), '')
    writeFileSync(
      join(later, 'docket_cli', 'cli.py'),
      "def main(argv):\n    print('HIJACK main')\n",
    )
    // The later entry is appended after the interpreter has started, as a system dist-packages is.
    const harness =
      'import runpy, sys\n' +
      `sys.path.append(${JSON.stringify(later)})\n` +
      `sys.argv = [${JSON.stringify(CLI)}, 'where']\n` +
      `runpy.run_path(${JSON.stringify(CLI)}, run_name='__main__')\n`
    const out = execFileSync('/usr/bin/python3', ['-I', '-c', harness], {
      cwd: root,
      env: isolatedEnv({ DOCKET_HOME: home }),
      encoding: 'utf8',
    })
    assert.ok(!out.includes('HIJACK'), out)
    assert.match(out, /^root: /)
  },
)

test(
  'phase current on a hand-edited phase without a name fails and writes nothing',
  { skip },
  () => {
    const { home, root } = tree()
    assert.equal(docket(home, root, ['init']).code, 0)
    const board = join(home, 'projects.json')
    const data = JSON.parse(readFileSync(board, 'utf8'))
    data.projects = { p: { phases: [{ n: 1 }], current: null } }
    writeFileSync(board, JSON.stringify(data))
    const before = readFileSync(board, 'utf8')
    const r = docket(home, root, ['phase', 'p', 'current', '1'])
    assert.equal(r.code, 1)
    assert.equal(readFileSync(board, 'utf8'), before)
  },
)

test('a plugin folder without the docket_cli package says so and exits 1', { skip }, () => {
  const { top, home, root } = tree()
  const bare = join(top, 'bare plugin', 'cli')
  mkdirSync(bare, { recursive: true })
  const copy = join(bare, 'docket')
  writeFileSync(copy, readFileSync(CLI))
  chmodSync(copy, 0o755)
  try {
    execFileSync(copy, ['where'], {
      cwd: root,
      env: isolatedEnv({ DOCKET_HOME: home }),
      encoding: 'utf8',
      stdio: 'pipe',
    })
    assert.fail('the CLI ran without its package')
  } catch (e: any) {
    assert.equal(e.status, 1)
    assert.equal(
      String(e.stderr),
      `Orca Docket's CLI is incomplete at ${realpathSync(bare)}; reinstall the plugin\n`,
    )
  }
})

test(
  'add numbers a card after every id of that project on the board, including cards moved to another project and ids that are not numbers',
  { skip },
  () => {
    const { home, root } = tree()
    assert.equal(docket(home, root, ['init']).code, 0)
    assert.equal(docket(home, root, ['add', 'orca', 'One']).out, 'orca-1\n')
    // A card keeps its id when it moves, so orca-1 is taken although no orca card holds it.
    assert.equal(docket(home, root, ['set', 'orca-1', 'project', 'web']).code, 0)
    assert.equal(docket(home, root, ['add', 'orca', 'Two']).out, 'orca-2\n')
    // Projects that share a prefix never count each other's ids.
    assert.equal(docket(home, root, ['add', 'orca-x', 'Three']).out, 'orca-x-1\n')
    assert.equal(docket(home, root, ['add', 'orca', 'Four']).out, 'orca-3\n')
    const board = join(home, 'projects.json')
    const data = JSON.parse(readFileSync(board, 'utf8'))
    data.cards.push({ id: 'orca-draft', project: 'orca', title: 'x', status: 'pending', notes: [] })
    writeFileSync(board, JSON.stringify(data))
    const added = docket(home, root, ['add', 'orca', 'Five'])
    assert.equal(added.out, 'orca-4\n', added.err)
    const ids = JSON.parse(readFileSync(board, 'utf8')).cards.map((c: { id: string }) => c.id)
    assert.equal(new Set(ids).size, ids.length, ids.join(' '))
  },
)

/** An editor script: it records its arguments, then runs `body` (sh) with the file as "$last". */
function editorScript(top: string, body: string): string {
  const file = join(top, 'editor.sh')
  writeFileSync(
    file,
    `#!/bin/sh\nfor last; do :; done\nprintf '%s\\n' "$@" > "$(dirname "$0")/editor-args"\n${body}\n`,
  )
  chmodSync(file, 0o755)
  return file
}

test('edit runs an EDITOR that has arguments and saves the edit', { skip }, () => {
  const { top, home, root } = tree()
  assert.equal(docket(home, root, ['init']).code, 0)
  assert.equal(docket(home, root, ['add', 'orca', 'Original']).code, 0)
  const editor = editorScript(top, `sed -i 's/Original/Edited/' "$last"`)
  const r = docket(home, root, ['edit'], undefined, { EDITOR: `${editor} --wait` })
  assert.equal(r.code, 0, r.err)
  const args = readFileSync(join(top, 'editor-args'), 'utf8').split('\n')
  assert.equal(args[0], '--wait')
  assert.notEqual(args[1], join(home, 'projects.json'), 'the editor gets a copy of the board')
  assert.equal(
    JSON.parse(readFileSync(join(home, 'projects.json'), 'utf8')).cards[0].title,
    'Edited',
  )
})

test(
  'edit refuses to save over a board that changed while the editor was open, and keeps the edit',
  { skip },
  () => {
    const { top, home, root } = tree()
    assert.equal(docket(home, root, ['init']).code, 0)
    assert.equal(docket(home, root, ['add', 'orca', 'Original']).code, 0)
    const cli = realpathSync(CLI)
    // While the editor is open an agent adds a card, as docket add does.
    const editor = editorScript(
      top,
      `sed -i 's/Original/Edited/' "$last"\n'${cli}' add orca Agent > /dev/null`,
    )
    const r = docket(home, root, ['edit'], undefined, { EDITOR: editor })
    assert.equal(r.code, 1)
    assert.match(
      r.err,
      /^docket: the board changed while the editor was open; the board is unchanged, your edit is (\S+)/,
    )
    const titles = JSON.parse(readFileSync(join(home, 'projects.json'), 'utf8')).cards.map(
      (c: { title: string }) => c.title,
    )
    assert.deepEqual(titles, ['Original', 'Agent'])
    const kept = /your edit is (\S+)/.exec(r.err)![1]
    assert.match(readFileSync(kept, 'utf8'), /Edited/)
    rmSync(dirname(kept), { recursive: true })
  },
)

test(
  'edit leaves the board alone when nothing changed, the editor fails or the edit is not a board',
  { skip },
  () => {
    const { top, home, root } = tree()
    assert.equal(docket(home, root, ['init']).code, 0)
    assert.equal(docket(home, root, ['add', 'orca', 'Original']).code, 0)
    const board = join(home, 'projects.json')
    const before = readFileSync(board, 'utf8')
    const run = (body: string) =>
      docket(home, root, ['edit'], undefined, { EDITOR: editorScript(top, body) })
    assert.equal(run('true').code, 0)
    const failed = run('echo x >> "$last"; exit 3')
    assert.equal(failed.code, 1)
    assert.match(failed.err, /the editor exited with 3; the board is unchanged/)
    const broken = run('echo "{" > "$last"')
    assert.equal(broken.code, 1)
    assert.match(broken.err, /the edited board is not valid/)
    assert.equal(readFileSync(board, 'utf8'), before)
    const kept = /your edit is (\S+)/.exec(broken.err)![1]
    rmSync(dirname(kept), { recursive: true })
  },
)

test(
  'the commands agents are told to run quote a store or CLI path with spaces, and keep ~ for the shell',
  { skip },
  () => {
    const { top, root } = tree()
    // No launcher: DOCKET_HOME and this CLI, quoted.
    const spaced = join(top, 'store dir')
    let out = docket(spaced, root, ['prime'])
    assert.equal(out.code, 0, out.err)
    assert.ok(out.out.includes(`DOCKET_HOME='${spaced}' `), 'DOCKET_HOME is quoted')
    // With a launcher in a store whose path has a space.
    mkdirSync(join(spaced, 'bin'), { recursive: true })
    writeFileSync(join(spaced, 'bin', 'docket'), '#!/bin/sh\n')
    out = docket(spaced, root, ['prime'])
    assert.ok(out.out.includes(`'${join(spaced, 'bin', 'docket')}' init`), out.out)
    // Under the home folder the ~ stays outside the quotes.
    const inHome = join(TEST_HOME, 'my store')
    mkdirSync(join(inHome, 'bin'), { recursive: true })
    writeFileSync(join(inHome, 'bin', 'docket'), '#!/bin/sh\n')
    out = docket(inHome, root, ['prime'])
    assert.ok(out.out.includes("~/'my store/bin/docket' init"), out.out)
    // A path with nothing to quote is printed as it was.
    const plain = join(top, 'plain')
    mkdirSync(join(plain, 'bin'), { recursive: true })
    writeFileSync(join(plain, 'bin', 'docket'), '#!/bin/sh\n')
    assert.ok(docket(plain, root, ['prime']).out.includes(`${join(plain, 'bin', 'docket')} init`))
  },
)

test('a short option without its value is refused, not a crash', { skip }, () => {
  const { home, root } = tree()
  assert.equal(docket(home, root, ['init']).code, 0)
  for (const args of [
    ['list', '-p'],
    ['list', '-s'],
    ['add', 'orca', 'x', '-p'],
  ]) {
    const r = docket(home, root, args)
    assert.equal(r.code, 1, args.join(' '))
    assert.match(r.err, /^docket: -[ps] needs a value\n$/, r.err)
  }
})

test('the show footer names --board only for a board registered under that name', { skip }, () => {
  const { home, root } = tree()
  assert.equal(docket(home, root, ['init']).code, 0)
  assert.equal(docket(home, root, ['add', 'orca', 'One']).code, 0)
  assert.match(docket(home, root, ['show', 'orca-1']).out, / --board projects move orca-1/)
  // A board file in the store that no folder is registered for is not a board --board can name.
  const loose = join(home, 'loose.json')
  copyFileSync(join(home, 'projects.json'), loose)
  const out = docket(home, root, ['show', 'orca-1'], loose)
  assert.equal(out.code, 0, out.err)
  assert.ok(!out.out.includes('--board'), out.out)
})

test(
  'a reader that closes the pipe early gets no BrokenPipeError or traceback',
  { skip },
  async () => {
    const { home, root } = tree()
    assert.equal(docket(home, root, ['init']).code, 0)
    const child = spawn(CLI, ['-h'], {
      cwd: root,
      env: isolatedEnv({ DOCKET_HOME: home }),
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let err = ''
    child.stderr.setEncoding('utf8')
    child.stderr.on('data', (d: string) => (err += d))
    child.stdout.destroy()
    await new Promise((resolve) => child.on('close', resolve))
    assert.ok(!err.includes('BrokenPipeError'), err)
    assert.ok(!err.includes('Traceback'), err)
  },
)

test(
  "a reader that closes the pipe early gets the command's own error, not a BrokenPipeError, when the command prints and then exits with an error",
  { skip },
  async () => {
    const { home, root } = tree()
    assert.equal(docket(home, root, ['init']).code, 0)
    // init in a registered folder with its board missing prints a status line, then refuses the
    // symlinked placeholder folder through sys.exit.
    unlinkSync(join(home, 'projects.json'))
    rmSync(join(root, '.orca-docket'), { recursive: true })
    symlinkSync(root, join(root, '.orca-docket'))
    const child = spawn(CLI, ['init'], {
      cwd: root,
      env: isolatedEnv({ DOCKET_HOME: home }),
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let err = ''
    child.stderr.setEncoding('utf8')
    child.stderr.on('data', (d: string) => (err += d))
    child.stdout.destroy()
    const code = await new Promise((resolve) => child.on('close', resolve))
    assert.ok(err.includes('is a symlink; remove it and run docket init again'), err)
    assert.ok(!err.includes('BrokenPipeError'), err)
    assert.ok(!err.includes('Traceback'), err)
    assert.equal(code, 1)
  },
)

// The bundled docket CLI's card description and title rules: `add --description`, `set <id>
// description`, the 60-character and one-line titles, and what show and its JSON print.
import './testenv'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { assert } from 'orca/testing'
import { isolatedEnv } from './testenv'
import { findCli } from './worker'

const CLI = findCli()
const skip = !existsSync(CLI)

/** A board file with `cards` on it, and the CLI run against it. */
function boardOf(cards: object[] = []) {
  const dir = mkdtempSync(join(tmpdir(), 'docket-desc-'))
  const file = join(dir, 'b.json')
  writeFileSync(file, JSON.stringify({ updated: null, cards }))
  const run = (...args: string[]): { out: string; err: string; code: number } => {
    try {
      return {
        out: execFileSync(CLI, args, {
          cwd: dir,
          env: isolatedEnv({ DOCKET_FILE: file }),
          encoding: 'utf8',
          stdio: 'pipe',
        }),
        err: '',
        code: 0,
      }
    } catch (e: any) {
      return { out: String(e.stdout), err: String(e.stderr), code: e.status as number }
    }
  }
  return {
    run,
    raw: () => readFileSync(file, 'utf8'),
    read: () => JSON.parse(readFileSync(file, 'utf8')),
  }
}

const long = (n: number) => 'x'.repeat(n)

test(
  'add --description and set description store the text, and an empty value clears it',
  { skip },
  () => {
    const b = boardOf()
    const text = 'Why it matters.\n\n- one\n- two'
    assert.equal(b.run('add', 'web', 'Stale PR label', '--description', text).out.trim(), 'web-1')
    assert.equal(b.read().cards[0].description, text)
    assert.equal(b.run('set', 'web-1', 'description', 'New text').code, 0)
    assert.equal(b.read().cards[0].description, 'New text')
    assert.equal(b.run('set', 'web-1', 'description', '').code, 0)
    assert.ok(!b.read().cards[0].description)
    assert.equal(JSON.parse(b.run('show', 'web-1', '--json').out).description, null)
  },
)

test('a card without a description has none on its card, in show or in the JSON', { skip }, () => {
  const b = boardOf([
    { id: 'web-1', project: 'web', title: 'Old card', status: 'pending', notes: [] },
  ])
  assert.ok(!b.run('show', 'web-1').out.includes('description'))
  assert.equal(JSON.parse(b.run('show', 'web-1', '--json').out).description, null)
  assert.equal(b.run('add', 'web', 'Plain').code, 0)
  assert.ok(!('description' in b.read().cards[1]))
})

test(
  'a title over 60 characters or with a line break is refused on add and set, and nothing changes',
  { skip },
  () => {
    const b = boardOf([
      { id: 'web-1', project: 'web', title: 'Short', status: 'pending', notes: [] },
    ])
    const before = b.raw()
    assert.equal(b.run('add', 'web', long(60)).code, 0)
    const afterOk = b.raw()
    const tooLong = b.run('add', 'web', long(61))
    assert.notEqual(tooLong.code, 0)
    assert.match(tooLong.err, /A title is a short name, at most 60 characters \(this one has 61\)/)
    assert.match(tooLong.err, /--description/)
    const setLong = b.run('set', 'web-1', 'title', long(142))
    assert.notEqual(setLong.code, 0)
    assert.match(setLong.err, /this one has 142/)
    assert.match(setLong.err, /docket set web-1 description/)
    const broken = b.run('add', 'web', 'two\nlines')
    assert.notEqual(broken.code, 0)
    assert.match(broken.err, /A title is one line\./)
    assert.notEqual(b.run('set', 'web-1', 'title', 'two\nlines').code, 0)
    assert.equal(b.raw(), afterOk)
    assert.notEqual(before, afterOk)
    assert.equal(b.run('set', 'web-1', 'title', `  ${long(60)}  `).code, 0)
    assert.equal(b.read().cards[0].title, long(60))
  },
)

test('a card whose title is already long still takes the other commands', { skip }, () => {
  const b = boardOf([
    { id: 'web-1', project: 'web', title: long(180), status: 'pending', notes: [] },
  ])
  assert.equal(b.run('set', 'web-1', 'check', 'Holds').code, 0)
  assert.equal(b.run('set', 'web-1', 'description', 'Details').code, 0)
  assert.equal(b.run('move', 'web-1', 'progress').code, 0)
  assert.equal(b.run('note', 'web-1', 'Done').code, 0)
  const c = b.read().cards[0]
  assert.equal(c.title, long(180))
  assert.equal(c.status, 'progress')
  assert.equal(c.check, 'Holds')
})

test(
  'show prints the description after the title and indents the later lines of multi-line fields',
  { skip },
  () => {
    const b = boardOf([
      {
        id: 'web-1',
        project: 'web',
        title: 'Stale PR label',
        description: 'First line.\n\n- a\n- b',
        check: 'One\ntwo',
        status: 'pending',
        notes: ['2026-01-02 03:04 Fixed it.\n- flag added\n- tests pass'],
      },
    ])
    const lines = b.run('show', 'web-1').out.split('\n')
    assert.deepEqual(lines.slice(0, 11), [
      'id: web-1',
      'project: web',
      'title: Stale PR label',
      'description: First line.',
      '  ',
      '  - a',
      '  - b',
      'status: pending',
      'check: One',
      '  two',
      '- 2026-01-02 03:04 Fixed it.',
    ])
    assert.deepEqual(lines.slice(11, 13), ['  - flag added', '  - tests pass'])
    const json = JSON.parse(b.run('show', 'web-1', '--json').out)
    assert.equal(json.description, 'First line.\n\n- a\n- b')
    const listed = JSON.parse(b.run('list', '--json').out)
    assert.equal(listed.cards[0].description, 'First line.\n\n- a\n- b')
    assert.ok(!b.run('list').out.includes('First line'))
  },
)

test('help lists --description on add and description among the set fields', { skip }, () => {
  const b = boardOf()
  assert.match(b.run('add', '-h').out, /--description text/)
  assert.match(b.run('set', '-h').out, /title, description, model/)
})

test('an empty title is refused on add and set, and nothing changes', { skip }, () => {
  const b = boardOf([{ id: 'web-1', project: 'web', title: 'Short', status: 'pending', notes: [] }])
  const before = b.raw()
  for (const args of [
    ['add', 'web', '   '],
    ['set', 'web-1', 'title', '  '],
    ['set', 'web-1', 'title', ''],
  ]) {
    const r = b.run(...args)
    assert.notEqual(r.code, 0, args.join(' '))
    assert.match(r.err, /A title cannot be empty\./)
  }
  assert.equal(b.raw(), before)
  assert.equal(b.run('add', 'web', '  Padded  ').code, 0)
  assert.equal(b.read().cards[1].title, 'Padded')
})

test(
  'a description over 4000 characters is refused on add and set, and nothing changes',
  { skip },
  () => {
    const b = boardOf([
      { id: 'web-1', project: 'web', title: 'Short', status: 'pending', notes: [] },
    ])
    const before = b.raw()
    const add = b.run('add', 'web', 'T', '--description', long(4001))
    assert.notEqual(add.code, 0)
    assert.match(
      add.err,
      /A description is at most 4000 characters \(this one has 4001\)\. Keep the details/,
    )
    const set = b.run('set', 'web-1', 'description', long(5210))
    assert.notEqual(set.code, 0)
    assert.match(set.err, /this one has 5210/)
    assert.equal(b.raw(), before)
    assert.equal(b.run('set', 'web-1', 'description', long(4000)).code, 0)
    assert.equal(b.run('add', 'web', 'T', '--description', long(4000)).code, 0)
  },
)

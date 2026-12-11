// The roadmap source's pure parts: detection, the field mapping and the write arguments.
import './testenv'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assert, test } from 'orca/testing'
import { mapRoadmap, roadmapFiles, writeArgs } from './roadmap'

test('a folder is a roadmap only when it holds roadmap/board.js', () => {
  const plain = mkdtempSync(join(tmpdir(), 'rm-plain-'))
  mkdirSync(join(plain, 'roadmap'))
  assert.equal(roadmapFiles(plain), null)
  const repo = mkdtempSync(join(tmpdir(), 'rm-repo-'))
  mkdirSync(join(repo, 'roadmap'))
  writeFileSync(join(repo, 'roadmap', 'board.js'), '')
  assert.deepEqual(roadmapFiles(repo), [join(repo, 'roadmap', 'board.js')])
  writeFileSync(join(repo, 'roadmap', 'board-done.js'), '')
  assert.equal(roadmapFiles(repo)?.length, 2)
})

test('a roadmap is one project; the phase is a number on each card, the phases and the current one come along', () => {
  const phases = [
    { n: 2, name: 'Playable' },
    { n: 3, name: 'Single' },
  ]
  const r = mapRoadmap(
    {
      updated: 'u',
      current: 3,
      phases,
      cards: [
        {
          id: 'a',
          title: 't',
          what: '',
          area: 'A',
          phase: 3,
          status: 'pending',
          model: '',
          size: 'S',
          deps: [],
          specs: [],
          check: '',
        },
        {
          id: 'b',
          title: 't',
          what: '',
          area: 'A',
          phase: 2,
          status: 'done',
          model: '',
          size: 'S',
          deps: [],
          specs: [],
          check: '',
        },
      ],
    },
    'arcade',
  )
  assert.deepEqual(
    r.cards.map((c) => [c.project, c.phase]),
    [
      ['arcade', 3],
      ['arcade', 2],
    ],
  )
  assert.deepEqual(r.phases, phases)
  assert.equal(r.current, 3)
  assert.equal(
    mapRoadmap({ updated: 'u', current: null, phases: [], cards: [] }, 'x').current,
    null,
  )
})

test('unknown statuses fall back to pending; empty text becomes null', () => {
  const r = mapRoadmap(
    {
      updated: 'u',
      current: 9,
      phases: [],
      cards: [
        {
          id: 'a',
          title: 't',
          what: '',
          area: 'A',
          phase: 9,
          status: 'weird',
          model: '',
          size: 'S',
          deps: [],
          specs: [],
          check: '',
        },
      ],
    },
    'p',
  )
  assert.equal(r.cards[0].status, 'pending')
  assert.equal(r.cards[0].model, null)
  assert.equal(r.cards[0].what, null)
  assert.deepEqual(r.cards[0].notes, [])
})

test('a roadmap card keeps its dated notes as { at, text }', () => {
  const card = {
    id: 'a',
    title: 't',
    what: '',
    area: 'A',
    phase: 9,
    status: 'pending',
    model: '',
    size: 'S',
    deps: [],
    specs: [],
    check: 'c',
  }
  const r = mapRoadmap(
    {
      updated: 'u',
      current: 9,
      phases: [],
      cards: [
        { ...card, notes: ['2026-12-02 17:53 first  note', '2026-12-03 09:00 second'] },
        card,
      ],
    },
    'p',
  )
  assert.deepEqual(r.cards[0].notes, [
    { at: '2026-12-02 17:53', text: 'first  note' },
    { at: '2026-12-03 09:00', text: 'second' },
  ])
  assert.deepEqual(r.cards[1].notes, [])
  assert.equal(r.cards[0].verdict, null)
})

test('move, note and close pass to the card CLI under their own names', () => {
  assert.deepEqual(writeArgs('note', 'a', 'hi'), ['note', 'a', 'hi'])
  assert.deepEqual(writeArgs('note', 'a', '--replace x'), ['note', 'a', '--replace x'])
  assert.deepEqual(writeArgs('close', 'a', 'ok'), ['close', 'a', 'ok'])
  assert.deepEqual(writeArgs('move', 'a', 'done'), ['move', 'a', 'done'])
})

// A board kept as a repo roadmap (roadmap/board.js and roadmap/board-done.js) instead of in the docket store:
// how the worker tells one from the other, how its cards map onto the Card type, and the commands
// that read and write it. The roadmap's own card CLI (`npm run card`) stays the only reader and writer.
import { existsSync, statSync } from 'node:fs'
import { join } from 'node:path'
import type { Card, Note, Phase, Status } from './protocol'

const STATUSES: Status[] = ['pending', 'progress', 'review', 'blocked', 'done', 'archived']

/** A roadmap's columns, left to right (roadmap/board.js `columns`): no blocked. `card json` does not
 * print them, so they are fixed here. */
export const ROADMAP_STATUSES: Status[] = ['pending', 'progress', 'review', 'done', 'archived']

/** A folder is a roadmap repo when it holds roadmap/board.js: its files, the main one first, else null. */
export const roadmapFiles = (root: string): string[] | null => {
  const main = join(root, 'roadmap', 'board.js')
  if (!existsSync(main)) return null
  const done = join(root, 'roadmap', 'board-done.js')
  return existsSync(done) ? [main, done] : [main]
}

/** The newest modification of the files a roadmap lives in, in ms. */
export const roadmapMtime = (files: string[]): number =>
  Math.floor(Math.max(...files.map((f) => statSync(f).mtimeMs)))

/** The card CLI's invocation in the repo root; `args` reach it as separate arguments. */
export const cardCommand = (args: string[]): { file: string; args: string[] } => ({
  file: 'npm',
  args: ['run', '--silent', 'card', '--', ...args],
})

/** What `card json` prints. */
export interface RoadmapJson {
  updated: string
  current: number | null
  phases: Phase[]
  cards: {
    id: string
    title: string
    what: string
    area: string
    phase: number
    status: string
    model: string
    size: string
    deps: string[]
    specs: string[]
    check: string
    notes?: string[]
  }[]
}

/** A roadmap note, "YYYY-MM-DD HH:MM text", as the board's `{ at, text }` (the personal board's CLI splits it the same way). */
export const parseNote = (n: string): Note => ({
  at: n.slice(0, DATE_LENGTH),
  text: n.slice(DATE_LENGTH).replace(/^ +/, ''),
})
const DATE_LENGTH = 'YYYY-MM-DD HH:MM'.length

/** Roadmap cards as Cards: one project (`project`, the board's folder name), the phase as a number,
 * notes from the card's dated notes, no verdict, the rest in optional fields. The phases and the
 * current one come along for the pages' phase steps. */
export function mapRoadmap(
  json: RoadmapJson,
  project: string,
): { updated: string; phases: Phase[]; current: number | null; cards: Card[] } {
  const cards = json.cards.map((c): Card => ({
    id: c.id,
    project,
    title: c.title,
    status: (STATUSES.includes(c.status as Status) ? c.status : 'pending') as Status,
    model: c.model || null,
    ref: null,
    repo: null,
    deps: c.deps ?? [],
    check: c.check || null,
    parent: null,
    notes: (c.notes ?? []).map(parseNote),
    verdict: null,
    what: c.what || null,
    area: c.area || null,
    size: c.size || null,
    specs: c.specs ?? [],
    phase: c.phase,
  }))
  return { updated: json.updated, phases: json.phases ?? [], current: json.current ?? null, cards }
}

/** The card CLI's arguments for each write: move, note (adds a dated note) and close (adds the text as the last note and moves to done). */
export function writeArgs(kind: 'move' | 'note' | 'close', id: string, value: string): string[] {
  return [kind, id, value]
}

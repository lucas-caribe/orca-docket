// A docket board's list (`docket list --json -a`) as the pages read it: the cards, and the phases of
// each project that has them, in the shape a roadmap board carries its own (src/roadmap.ts).
import type { Card, Phase, ProjectPhases } from './protocol'

/** What `docket list --json` prints; `projects` only on a board where a project has phases. */
export interface DocketJson {
  updated?: string | null
  cards: Card[]
  projects?: Record<string, { phases?: unknown; current?: unknown }>
}

const isPhase = (p: unknown): p is Phase =>
  !!p &&
  typeof p === 'object' &&
  Number.isInteger((p as Phase).n) &&
  typeof (p as Phase).name === 'string'

/** The cards with `phase` kept only as a whole number, and each project's well-formed phases; a
 * current phase the project does not have reads as none. A board without phases maps to no `projects`. */
export function mapDocket(json: DocketJson): {
  updated: string
  cards: Card[]
  projects?: Record<string, ProjectPhases>
} {
  const cards = json.cards.map((c): Card => {
    if (c.phase === undefined || Number.isInteger(c.phase)) return c
    const { phase: _phase, ...rest } = c
    return rest
  })
  const entries: [string, ProjectPhases][] = []
  for (const [name, p] of Object.entries(json.projects ?? {})) {
    const phases = Array.isArray(p?.phases)
      ? p.phases.filter(isPhase).map((x) => ({ n: x.n, name: x.name }))
      : []
    if (!phases.length) continue
    const current = phases.some((x) => x.n === p.current) ? (p.current as number) : null
    entries.push([name, { phases, current }])
  }
  // fromEntries defines own keys, so a project named __proto__ stays a key and never sets the prototype.
  const projects: Record<string, ProjectPhases> = Object.fromEntries(entries)
  const updated = String(json.updated ?? '')
  return Object.keys(projects).length ? { updated, cards, projects } : { updated, cards }
}

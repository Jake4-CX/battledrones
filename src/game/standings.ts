/**
 * The scoreboard's numbers (SCOREBOARD.md): what each side has built up, in
 * points (a point is 10 scrap), and the ranking. Read-only on the world.
 */
import { BUILDINGS, UNITS } from "../sim/balance";
import { sidesOf, teamOf } from "../sim/sides";
import type { Faction, TeamId, Track, Unit, World } from "../sim/types";
import { trackCost } from "../sim/upgrades";

/** Points for each enemy unit and building a side has destroyed. */
export const KILL_POINTS = { unit: 5, building: 20 } as const;

/** A side's score: its troops at the health they have left, its finished buildings, its research and its kills. */
export function scoreOf(w: World, f: Faction): number {
  let scrap = 0;
  const worth = (u: Unit) => UNITS[u.kind].cost * Math.max(0, u.hp / UNITS[u.kind].hp);
  for (const u of w.units.values())
    if (u.faction === f) {
      scrap += worth(u);
      // (squads riding in a Condor are off the field, not lost)
      for (const p of u.passengers ?? []) scrap += worth(p);
    }
  for (const b of w.buildings.values()) if (b.faction === f && !b.site) scrap += BUILDINGS[b.kind].cost;
  const ups = w.factions[f].upgrades;
  for (const t of Object.keys(ups) as Track[]) for (let l = 1; l <= (ups[t] ?? 0); l++) scrap += trackCost(t, l);
  const s = w.factions[f].stats;
  return scrap / 10 + s.unitsKilled * KILL_POINTS.unit + s.buildingsKilled * KILL_POINTS.building;
}

export interface Standing {
  faction: Faction;
  score: number;
  /** Knocked out of a free-for-all: its score is the one it had (`kept`). */
  out: boolean;
  /** Its place among every side, whatever the teams. */
  place: number;
  /** Its team, when it shares one (TEAMS.md). */
  team?: TeamId;
}

/** A team's line on the scoreboard: the score of its members still in. */
export interface TeamTotal {
  team: TeamId;
  score: number;
}

/**
 * Every side, best score first; one knocked out goes below the rest with the
 * score it last had, which `kept` remembers between calls (its forces go with
 * it). Ties keep the canonical side order. With teams the sides of one stand
 * together, the best team first (a side on its own counts as one), each side
 * keeping its own place.
 */
export function standings(w: World, kept: Map<string, number>): Standing[] {
  const gone = new Set((w.out ?? []).map((o) => o.faction));
  const rows = sidesOf(w).map((f): Standing => {
    const out = gone.has(f);
    if (!out) kept.set(f, scoreOf(w, f));
    const team = teamOf(w, f).length > 1 ? w.teams![f] : undefined;
    return { faction: f, score: kept.get(f) ?? scoreOf(w, f), out, place: 0, ...(team ? { team } : {}) };
  });
  const byScore = (a: Standing, b: Standing) => Number(a.out) - Number(b.out) || b.score - a.score;
  rows.sort(byScore).forEach((r, i) => (r.place = i + 1));
  if (!w.teams) return rows;
  const totals = teamTotals(rows);
  const group = (r: Standing): TeamTotal & { out: boolean } =>
    r.team
      ? { ...totals.find((t) => t.team === r.team)!, out: rows.every((q) => q.team !== r.team || q.out) }
      : { team: "a", score: r.score, out: r.out };
  const strength = new Map(rows.map((r) => [r, group(r)]));
  return rows.sort((a, b) => {
    if (a.team && a.team === b.team) return byScore(a, b);
    const [p, q] = [strength.get(a)!, strength.get(b)!];
    // (equal strength: whole teams still stay together)
    return Number(p.out) - Number(q.out) || q.score - p.score || (a.team ?? "").localeCompare(b.team ?? "") || a.place - b.place;
  });
}

/** Each shared team's total, in the order its rows stand. */
export function teamTotals(rows: readonly Standing[]): TeamTotal[] {
  const out: TeamTotal[] = [];
  for (const r of rows) {
    if (!r.team) continue;
    let t = out.find((x) => x.team === r.team);
    if (!t) out.push((t = { team: r.team, score: 0 }));
    if (!r.out) t.score += r.score;
  }
  return out;
}

/** How often (ticks) a side's score is noted while it's in. */
export const NOTE_EVERY = 10;

/**
 * The scoreboard's memory, fed every game tick (GameScene: played, and a
 * replay's seek, which steps without drawing): every NOTE_EVERY ticks it notes
 * the score of each side still in, so one knocked out shows what it had just
 * before, however the match got there. A replay wound back puts a side back in.
 */
export class StandingsTracker {
  private kept = new Map<string, number>();

  observe(w: World): void {
    if (w.tick % NOTE_EVERY !== 0) return;
    const gone = new Set((w.out ?? []).map((o) => o.faction));
    for (const f of sidesOf(w)) if (!gone.has(f)) this.kept.set(f, scoreOf(w, f));
  }

  /** The scores noted, and back: a page that joins half way takes over another's (REJOIN.md). */
  notes(): [string, number][] {
    return [...this.kept];
  }
  take(notes: readonly (readonly [string, number])[]): void {
    this.kept = new Map(notes);
  }

  rows(w: World): Standing[] {
    return standings(w, this.kept);
  }
}

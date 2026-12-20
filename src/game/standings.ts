/**
 * The scoreboard's numbers (SCOREBOARD.md): what each side has built up, in
 * points (a point is 10 scrap), and the ranking. Read-only on the world.
 */
import { BUILDINGS, UNITS } from "../sim/balance";
import { sidesOf } from "../sim/sides";
import type { Faction, Track, World } from "../sim/types";
import { trackCost } from "../sim/upgrades";

/** Points for each enemy unit and building a side has destroyed. */
export const KILL_POINTS = { unit: 5, building: 20 } as const;

/** A side's score: its troops at the health they have left, its finished buildings, its research and its kills. */
export function scoreOf(w: World, f: Faction): number {
  let scrap = 0;
  for (const u of w.units.values()) if (u.faction === f) scrap += UNITS[u.kind].cost * Math.max(0, u.hp / UNITS[u.kind].hp);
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
}

/**
 * Every side, best score first; one knocked out goes below the rest with the
 * score it last had, which `kept` remembers between calls (its forces go with
 * it). Ties keep the canonical side order.
 */
export function standings(w: World, kept: Map<string, number>): Standing[] {
  const gone = new Set((w.out ?? []).map((o) => o.faction));
  const rows = sidesOf(w).map((f): Standing => {
    const out = gone.has(f);
    if (!out) kept.set(f, scoreOf(w, f));
    return { faction: f, score: kept.get(f) ?? scoreOf(w, f), out };
  });
  return rows.sort((a, b) => Number(a.out) - Number(b.out) || b.score - a.score);
}

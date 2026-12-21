/**
 * The Ceasefire mutator (MATCH-OPTIONS.md): for the first CEASEFIRE.secs
 * nothing does damage and nobody crosses the line halfway between the bases.
 * Everything that moves, builds, digs or shoots asks here whether it's still
 * on, and whose ground a tile is. Without the mutator, and once it's over,
 * every answer is "no ceasefire" and the sim plays as it always has.
 */
import { CEASEFIRE, TICK_RATE, UNITS } from "./balance";
import { hypot } from "./fmath";
import { isLifted } from "./goliath";
import { rulesOf } from "./rules";
import { FACTIONS, enemiesOf, perSide, sidesOf, teamOf } from "./sides";
import type { Faction, Unit, World } from "./types";

/** Ticks the ceasefire still has to run (0: there is none, or it's over). */
export const ceasefireLeft = (w: World): number => (rulesOf(w).ceasefire ? Math.max(0, CEASEFIRE.secs * TICK_RATE - w.tick) : 0);

export interface BorderMask {
  /** Per tile, the sides it's open to, as bits: its nearest base's, and both on the line itself. */
  mask: Uint8Array;
  bit: Readonly<Record<Faction, number>>;
}

const BIT = perSide((f) => 1 << FACTIONS.indexOf(f));
const masks = new WeakMap<World, BorderMask>();

/** Whose ground every tile is, while a ceasefire is on (null: none is). */
export function borderMask(w: World): BorderMask | null {
  if (ceasefireLeft(w) === 0) return null;
  const have = masks.get(w);
  if (have) return have;
  const homes = rulesOf(w).homes ?? {};
  const sides = sidesOf(w).filter((f) => homes[f]);
  const mask = new Uint8Array(w.width * w.height);
  for (let i = 0; i < mask.length; i++) {
    const x = (i % w.width) + 0.5;
    const y = Math.floor(i / w.width) + 0.5;
    // (halves all of them, so squared distances are exact and a tie is a tie for every side)
    const d = sides.map((f) => (homes[f]![0] - x) * (homes[f]![0] - x) + (homes[f]![1] - y) * (homes[f]![1] - y));
    const min = Math.min(...d);
    sides.forEach((f, k) => {
      if (d[k] === min) for (const a of teamOf(w, f)) mask[i] = mask[i]! | BIT[a]; // (a team's ground is all of its members')
    });
  }
  const m = { mask, bit: BIT };
  masks.set(w, m);
  return m;
}

/** May `f` be on the tile under (x, y) now? */
export function openTo(w: World, f: Faction, x: number, y: number): boolean {
  const b = borderMask(w);
  if (!b) return true;
  const tx = Math.floor(x);
  const ty = Math.floor(y);
  return tx >= 0 && ty >= 0 && tx < w.width && ty < w.height && (b.mask[ty * w.width + tx]! & b.bit[f]) !== 0;
}

/** Whose tile (tx, ty) alone is while a ceasefire is on (null: on the line, a team's, or there is none). */
export function borderSide(w: World, tx: number, ty: number): Faction | null {
  const b = borderMask(w);
  const m = b ? b.mask[ty * w.width + tx] : 0;
  return FACTIONS.find((f) => m === BIT[f]) ?? null;
}

/** How far (x, y) lies over the line from `f`'s base (its team's ground), in tiles (negative: on its own side; -Infinity with no ceasefire). */
export function beyondLine(w: World, f: Faction, x: number, y: number): number {
  if (ceasefireLeft(w) === 0) return -Infinity;
  const homes = rulesOf(w).homes ?? {};
  const enemies = enemiesOf(w, f);
  // the nearest way back onto the ground of any of its team (a side alone: its own)
  let nearest = Infinity;
  for (const a of teamOf(w, f)) {
    const [hx, hy] = homes[a] ?? [x, y];
    let over = -Infinity;
    for (const r of enemies) {
      const h = homes[r];
      if (!h) continue;
      const gap = (hx - x) * (hx - x) + (hy - y) * (hy - y) - (h[0] - x) * (h[0] - x) - (h[1] - y) * (h[1] - y);
      over = Math.max(over, gap / (2 * hypot(h[0] - hx, h[1] - hy)));
    }
    nearest = Math.min(nearest, over);
  }
  return nearest;
}

/**
 * Aircraft fly straight, so they go by the line itself: this far past it at
 * most (tiles). It's more than any point of a tile that is open lies past it,
 * so a flight between two open spots is never cut short.
 */
export const FLY_SLACK = 0.75;

/**
 * May `u` go to (x, y) now? (A Condor that hung over the line beside its
 * Goliath may always come back, if not go any farther.)
 */
export function mayBeAt(w: World, u: Unit, x: number, y: number): boolean {
  if (UNITS[u.kind].domain !== "air" && !isLifted(u)) return openTo(w, u.faction, x, y);
  const over = beyondLine(w, u.faction, x, y);
  return over <= FLY_SLACK || over < beyondLine(w, u.faction, u.x, u.y);
}

/** Says when it's over, once (sim.ts). */
export function tickCeasefire(w: World): void {
  if (rulesOf(w).ceasefire && w.tick === CEASEFIRE.secs * TICK_RATE) w.fx.push({ type: "ceasefireOver" });
}

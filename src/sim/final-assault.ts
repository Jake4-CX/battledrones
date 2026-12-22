/**
 * The Final Assault (CONTINENT.md): on a map that has one, attacks do ever
 * more damage to buildings from a set time on, every side's alike, so a long
 * match ends. Calldowns do their usual: it takes an army, not a Sky Hammer.
 * Nothing wears down by itself, and units take the usual damage.
 * Worked out from the world's tick alone: there is no state to keep.
 */
import { FINAL_ASSAULT, TICK_RATE } from "./balance";
import { rulesOf } from "./rules";
import type { World } from "./types";

/** Ticks until it starts (0: it's on), or null: this match has none. */
export function finalAssaultLeft(w: World): number | null {
  const at = rulesOf(w).finalAssault;
  return at === undefined ? null : Math.max(0, at * TICK_RATE - w.tick);
}

/** How many times the usual damage attacks do to buildings now. */
export function assaultMult(w: World): number {
  const at = rulesOf(w).finalAssault;
  if (at === undefined) return 1;
  return 1 + (Math.max(0, w.tick - at * TICK_RATE) * FINAL_ASSAULT.perMinute) / (60 * TICK_RATE);
}

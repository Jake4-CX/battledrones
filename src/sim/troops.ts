/**
 * The troop limit (TROOP-LIMIT.md): each HQ level raises how much army, and
 * how many Harvesters, a side can have. Counted from the world each time it's
 * asked, so there's no state to keep in step.
 */
import { TROOPS } from "./balance";
import { rulesOf } from "./rules";
import type { Faction, QueueItem, UnitKind, World } from "./types";
import { hqLevel, hqLocks } from "./upgrades";
import { hqOf } from "./world";

/** The room an army takes, and a number of Harvesters. */
export interface Troops {
  army: number;
  harvesters: number;
}

/** The room `kind` takes in the army (a Harvester: in its own count). */
export const roomOf = (kind: UnitKind): number => TROOPS.room[kind] ?? 1;

/** What `f` has, on the field, aboard its Condors and in training. */
export function troopsOf(w: World, f: Faction): Troops {
  const n: Troops = { army: 0, harvesters: 0 };
  const add = (kind: UnitKind) => {
    if (kind === "harvester") n.harvesters++;
    else n.army += roomOf(kind);
  };
  const queued = (q: readonly QueueItem[]) => q.forEach((item) => add(item.kind));
  for (const u of w.units.values()) {
    if (u.faction !== f) continue;
    add(u.kind);
    u.passengers?.forEach((p) => add(p.kind));
    if (u.goliath) queued(u.goliath.queue);
  }
  for (const b of w.buildings.values()) if (b.faction === f) queued(b.queue);
  return n;
}

/** The most an HQ at `level` (1 to 3) allows in this match. */
export const troopLimitAt = (w: World, level: number): Troops => ({
  army: TROOPS.army[level - 1]! * rulesOf(w).armyMult,
  harvesters: TROOPS.harvesters[level - 1]!
});

/** The most `f` can have: by its HQ's level, or the top one's where there's no HQ to level up. Null: no limit (the hand-tuned ops). */
export const troopLimit = (w: World, f: Faction): Troops | null =>
  w.ops ? null : troopLimitAt(w, hqLocks(w) ? hqLevel(w, f) : TROOPS.army.length);

/**
 * Why `f` has no room for another `kind` (null: it has). `coming`: troops
 * ordered but not in the world yet (a duel's orders on their way).
 */
export function troopBlocker(w: World, f: Faction, kind: UnitKind, coming?: Troops): string | null {
  const max = troopLimit(w, f);
  if (!max) return null;
  const which = kind === "harvester" ? "harvesters" : "army";
  const room = kind === "harvester" ? 1 : roomOf(kind);
  const has = troopsOf(w, f)[which] + (coming?.[which] ?? 0);
  if (has + room <= max[which]) return null;
  const full = has >= max[which];
  const what = full ? (which === "army" ? "Army full" : "Harvesters full") : `Needs room for ${room}`;
  const level = hqLevel(w, f);
  return hqLocks(w) && level < TROOPS.army.length && hqOf(w, f)
    ? `${what}: HQ Lv ${level + 1} raises ${full ? "it" : "the limit"} to ${troopLimitAt(w, level + 1)[which]}`
    : `${what} (${full ? "" : "limit "}${max[which]})`;
}

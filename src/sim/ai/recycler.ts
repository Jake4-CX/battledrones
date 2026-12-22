/**
 * When the AI wants a Recycler (RECYCLER.md): scrap for when the fields are
 * gone. One once its home field runs low, or by the middle of the match
 * anyway; the second and third later on.
 */
import { BUILDINGS, RECYCLER, TICK_RATE } from "../balance";
import { buildingBlocker } from "../economy";
import { hypot } from "../fmath";
import type { Faction, World } from "../types";
import { hqOf, isResource } from "../world";
import type { AiState } from "./commander";
import { sideMemory } from "./memory";

export const RECYCLER_AI = {
  /** Game times (s) from which it wants its first, second and third. */
  from: [360, 480, 600],
  /** The first as soon as its home field holds less than this share of what it started with. */
  fieldShare: 0.5,
  /** Boom, the builder, this much sooner; Easy this much later (s). */
  boomSooner: 120,
  easyLater: 120,
  /** Tiles round the HQ that count as its home field. */
  homeField: 13
};

/** What each commander's home field held when it first looked. */
const fields = sideMemory<number>("recycler");

/** Scrap left round `f`'s HQ (0 without one). */
function homeField(w: World, f: Faction): number {
  const hq = hqOf(w, f);
  if (!hq) return 0;
  const half = BUILDINGS.hq.size / 2;
  let left = 0;
  for (let i = 0; i < w.scrap.length; i++)
    if (isResource(w, i)) {
      const x = i % w.width;
      const y = (i - x) / w.width;
      if (hypot(x + 0.5 - hq.tx - half, y + 0.5 - hq.ty - half) <= RECYCLER_AI.homeField) left += w.scrap[i]!;
    }
  return left;
}

/** Does `f` want another Recycler now? (What it costs, and where it goes, is the commander's business.) */
export function wantRecycler(w: World, f: Faction, s: AiState, threatened: boolean): boolean {
  const left = homeField(w, f);
  if (!fields.has(s)) fields.set(s, left);
  if (threatened || buildingBlocker(w, f, "recycler")) return false;
  let have = 0;
  for (const b of w.buildings.values()) if (b.faction === f && b.kind === "recycler") have++;
  if (have >= RECYCLER.max) return false;
  const t = w.tick / TICK_RATE + (s.strategy.name === "boom" ? RECYCLER_AI.boomSooner : 0) - (s.difficulty === "easy" ? RECYCLER_AI.easyLater : 0);
  if (t >= RECYCLER_AI.from[have]!) return true;
  return have === 0 && left < fields.get(s)! * RECYCLER_AI.fieldShare;
}

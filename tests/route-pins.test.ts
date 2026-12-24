/** The routes units take are those they took before the search was made quicker (SPEED.md "Routes"): replays and online battles count on it. */
import { expect, it } from "vitest";
import { MAPS } from "../src/sim/maps";
import { findPath } from "../src/sim/movement";
import { FACTIONS } from "../src/sim/sides";
import { crowd } from "../tools/lab/crowd";
import { spawnBuilding } from "../src/sim/world";

/** A digest of 150 routes a map, all over it, for every way of moving and every side. */
const PINS: Record<string, string> = {
  "proving-grounds": "2ed061eb", riverlands: "2162a524", "dune-sea": "0d256894", frostbite: "febda7b3",
  ashlands: "e8de3b6c", blackwood: "b5a56731", highgate: "d130df67", whitecliff: "c381e06d",
  tableland: "84629b21", "compass-rose": "06437a19", "ring-of-fire": "81cc0d50", continent: "0ac4b329",
  archipelago: "d94502d7"
};

it.each(MAPS.map((m) => m.id))("%s", (map) => {
  const { w } = crowd(map, 0);
  let s = 5;
  const roll = (n: number) => ((s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff) / 0x7fffffff) * n;
  for (let i = 0; i < 25; i++) spawnBuilding(w, "turret", "blue", Math.floor(roll(w.width - 6)) + 2, Math.floor(roll(w.height - 6)) + 2);
  let h = 0x811c9dc5;
  let found = 0;
  for (let i = 0; i < 150; i++) {
    const way = findPath(w, roll(w.width), roll(w.height), roll(w.width), roll(w.height), (["ground", "foot", "hover"] as const)[i % 3]!, FACTIONS[i % 4]!);
    if (way && way.length > 5) found++;
    for (const p of way ?? [{ x: -1, y: -1 }]) h = Math.imul(h ^ (p.x * 2000 + p.y * 2), 0x01000193);
  }
  expect(found).toBeGreaterThan(20);
  expect((h >>> 0).toString(16).padStart(8, "0")).toBe(PINS[map]);
});

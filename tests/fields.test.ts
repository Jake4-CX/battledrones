import { describe, expect, it } from "vitest";
import { nearestScrapTile } from "../src/sim/economy";
import { createMapWorld } from "../src/sim/maps";
import { MUTATOR_IDS, makeRules, toggleMutator, type MutatorId } from "../src/sim/rules";
import { step } from "../src/sim/sim";
import { TICK_RATE } from "../src/sim/balance";
import { carryOf, mineRateOf } from "../src/sim/upgrades";
import { isResource } from "../src/sim/world";

const world = (...mutators: MutatorId[]) => createMapWorld("riverlands", { seed: 3, mutators });

describe("Rich Fields and Ludicrous Fields", () => {
  it("fill every field with 3 and 10 times the scrap, and change nothing else on the map", () => {
    const plain = world();
    for (const [id, k] of [["richfields", 3], ["ludicrous", 10]] as const) {
      const w = world(id);
      expect([...w.terrain]).toEqual([...plain.terrain]);
      expect([...w.scrap]).toEqual([...plain.scrap].map((v) => v * k));
      expect([...w.scrap].some((_, i) => isResource(w, i))).toBe(true);
    }
  });

  it("only Ludicrous makes Harvesters dig and carry twice as much, with upgrades on top", () => {
    const rich = world("richfields");
    const lud = world("ludicrous");
    expect([carryOf(rich, "blue"), carryOf(lud, "blue")]).toEqual([100, 200]);
    expect(mineRateOf(lud, "blue")).toBeCloseTo(2 * mineRateOf(rich, "blue"), 9);
    lud.factions.blue.upgrades.harvester = 1;
    expect(carryOf(lud, "blue")).toBe(250);
  });

  it("a Ludicrous Harvester brings in far more", () => {
    const earned = (...ids: MutatorId[]) => {
      const w = world(...ids);
      const h = [...w.units.values()].find((u) => u.kind === "harvester" && u.faction === "blue")!;
      const at = nearestScrapTile(w, h.x, h.y, "blue")!;
      for (let i = 0; i < 150 * TICK_RATE; i++) step(w, i === 0 ? [{ type: "harvest", faction: "blue", unitIds: [h.id], x: at.x + 0.5, y: at.y + 0.5 }] : []);
      return w.factions.blue.stats.scrapHarvested;
    };
    expect(earned("richfields")).toBeCloseTo(earned(), 0);
    expect(earned("ludicrous") / earned()).toBeGreaterThan(1.7);
  });

  it("are one or the other, and mix with the rest", () => {
    expect(toggleMutator(["goldrush", "richfields"], "ludicrous")).toEqual(["goldrush", "ludicrous"]);
    expect(makeRules(["richfields", "ludicrous"]).mutators).toEqual(["richfields"]);
    // (the order is part of the duel's pairing message: new ones go at the end)
    expect(MUTATOR_IDS.slice(0, 12)).toEqual(["blitz", "goldrush", "glass", "rapidfab", "airwar", "infantrywar", "airborne", "veterans", "clearskies", "nomads", "robotlove", "armada"]);
  });
});

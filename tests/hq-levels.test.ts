// HQ levels (HQ-LEVELS.md): what each one costs, unlocks and toughens.
import { describe, expect, it } from "vitest";
import { BUILDINGS, HQ_LEVELS } from "../src/sim/balance";
import { buildingBlocker } from "../src/sim/economy";
import { createMapWorld } from "../src/sim/maps";
import { step } from "../src/sim/sim";
import type { BuildingKind, World } from "../src/sim/types";
import { hqLevel, levelOf, researchPaused, researchTicks, shownLevel, startResearch, toughness, trackBlocker, trackCost } from "../src/sim/upgrades";
import { createWorld, hqOf, spawnBuilding, spawnUnit } from "../src/sim/world";

/** An empty world with an HQ each, blue's with every factory and plenty of scrap. */
function base(lab = true): World {
  const w = createWorld(48, 48);
  spawnBuilding(w, "hq", "blue", 2, 42);
  spawnBuilding(w, "hq", "red", 43, 2);
  (["fab-plant", "airpad", "assembly-bay"] as const).forEach((k, i) => spawnBuilding(w, k, "blue", 8 + i * 4, 42));
  if (lab) spawnBuilding(w, "tech-lab", "blue", 20, 42);
  w.factions.blue.scrap = 10_000;
  return w;
}
const run = (w: World, ticks: number) => {
  for (let i = 0; i < ticks; i++) step(w, []);
};
const labOf = (w: World) => [...w.buildings.values()].find((b) => b.kind === "tech-lab")!;

describe("HQ levels", () => {
  it("are researched at the HQ: 400 scrap and 45 s, then 900 and 75 s", () => {
    expect([1, 2].map((n) => [trackCost("hq", n), researchTicks("hq", n)])).toEqual([[400, 450], [900, 750]]);
    const w = base(false);
    const hq = hqOf(w, "blue")!;
    expect(hqLevel(w, "blue")).toBe(1);
    step(w, [{ type: "research", faction: "blue", buildingId: hq.id, track: "hq" }]);
    expect(w.factions.blue.scrap).toBeLessThan(9_610);
    run(w, 448);
    expect(hqLevel(w, "blue")).toBe(1);
    run(w, 1);
    expect(hqLevel(w, "blue")).toBe(2);
    expect(hqLevel(w, "red")).toBe(1);
    expect(w.factions.blue.crews).toBe(2);
  });

  it("are shown as the level the HQ reaches, other tracks as they are", () => {
    expect([shownLevel("hq", 0), shownLevel("hq", 1), shownLevel("stinger", 1)]).toEqual([1, 2, 1]);
  });

  it("unlock the Tech Lab at 2 and the Gantry at 3, and lock nothing else", () => {
    const w = base();
    const locked = () => (Object.keys(BUILDINGS) as BuildingKind[]).filter((k) => buildingBlocker(w, "blue", k)?.startsWith("Needs HQ"));
    expect(locked()).toEqual(["tech-lab", "gantry"]);
    expect(buildingBlocker(w, "blue", "tech-lab")).toBe("Needs HQ Lv 2");
    expect(buildingBlocker(w, "blue", "gantry")).toBe("Needs HQ Lv 3");
    w.factions.blue.upgrades.hq = 1;
    expect(locked()).toEqual(["gantry"]);
    w.factions.blue.upgrades.hq = 2;
    expect(locked()).toEqual([]);
    expect(buildingBlocker(w, "blue", "gantry")).toBeNull();
  });

  it("let other upgrades go as high as the HQ", () => {
    const w = base();
    const up = w.factions.blue.upgrades;
    const why = () => [0, 1, 2].map((n) => ((up.stinger = n), trackBlocker(w, "blue", "stinger")));
    expect(why()).toEqual([null, "Needs HQ Lv 2", "Needs HQ Lv 3"]);
    up.hq = 1;
    expect(why()).toEqual([null, null, "Needs HQ Lv 3"]);
    up.hq = 2;
    expect(why()).toEqual([null, null, null]);
  });

  it("Lv 3 needs a Tech Lab, and waits if it falls", () => {
    const w = base(false);
    w.factions.blue.upgrades.hq = 1;
    const hq = hqOf(w, "blue")!;
    expect(trackBlocker(w, "blue", "hq", hq)).toBe("Needs a Tech Lab");
    spawnBuilding(w, "tech-lab", "blue", 20, 42);
    expect(startResearch(w, "blue", hq.id, "hq")).toBe(true);
    labOf(w).hp = 0;
    step(w, []);
    const left = hq.research!.remaining;
    run(w, 10);
    expect(hq.research!.remaining).toBe(left);
    expect(researchPaused(w, hq)).toBe("Paused: needs a Tech Lab");
  });

  it("toughen every building of the side, on top of a defence's own upgrade, and no unit", () => {
    const w = base();
    const up = w.factions.blue.upgrades;
    const t = HQ_LEVELS.tough;
    up.hq = 1;
    for (const k of ["hq", "fab-plant", "recycler", "turret"] as const) expect(toughness(w, "blue", k)).toBeCloseTo(1 + t);
    expect(toughness(w, "blue", "stinger")).toBe(1);
    expect(toughness(w, "red", "hq")).toBe(1);
    up.hq = 2;
    up.turret = 2;
    expect(toughness(w, "blue", "turret")).toBeCloseTo((1 + 2 * t) * 1.2);
  });

  it("toughen less on an island map", () => {
    const w = createMapWorld("archipelago");
    w.factions.blue.upgrades.hq = 2;
    expect(toughness(w, "blue", "depot")).toBeCloseTo(1 + 2 * HQ_LEVELS.toughIslands);
    expect(HQ_LEVELS.toughIslands).toBeLessThan(HQ_LEVELS.tough);
  });

  it("count where damage is dealt", () => {
    const lost = (level: number) => {
      const w = base();
      w.factions.blue.upgrades.hq = level;
      const b = spawnBuilding(w, "depot", "blue", 24, 20);
      const full = b.hp;
      spawnUnit(w, "stinger", "red", 22.5, 21);
      for (let i = 0; i < 60 && b.hp === full; i++) step(w, []);
      return full - b.hp;
    };
    expect(lost(0)).toBeGreaterThan(0);
    expect(lost(2)).toBeCloseTo(lost(0) / (1 + 2 * HQ_LEVELS.tough));
  });

  it("stay with a side whose HQ has fallen", () => {
    const w = base();
    w.factions.blue.upgrades.hq = 1;
    spawnUnit(w, "goliath", "blue", 20, 30);
    hqOf(w, "blue")!.hp = 0;
    run(w, 5);
    expect(hqOf(w, "blue")).toBeFalsy();
    expect(levelOf(w, "blue", "hq")).toBe(1);
    expect(trackBlocker(w, "blue", "hq")).toBe("Needs an HQ");
    expect(buildingBlocker(w, "blue", "recycler")).toBeNull();
  });

  it("lock nothing under Nomads or Goliath Armada (no HQ to level up), nor in an op", () => {
    const worlds = [
      createMapWorld("riverlands", { mutators: ["nomads"] }),
      createMapWorld("riverlands", { mutators: ["armada"] }),
      createMapWorld("compass-rose", { mutators: ["nomads"] }),
      createMapWorld("frostbite", { op: "iron-tide" })
    ];
    for (const w of worlds) {
      for (const k of ["tech-lab", "gantry"] as const) expect(buildingBlocker(w, "blue", k) ?? "").not.toContain("HQ Lv");
      w.factions.blue.upgrades.stinger = 2;
      expect(trackBlocker(w, "blue", "stinger") ?? "").not.toContain("HQ Lv");
    }
    expect(buildingBlocker(createMapWorld("riverlands", { survival: {} }), "blue", "gantry")).toBe("Needs HQ Lv 3");
  });
});

// The AI under the troop limit (TROOP-LIMIT.md).
import { describe, expect, it } from "vitest";
import { STRATEGIES, createAiState, tickAi, type StrategyName } from "../src/sim/ai/commander";
import { GOLIATH_AI } from "../src/sim/ai/goliath";
import { BUILDINGS, TICK_RATE, TROOPS, UNITS } from "../src/sim/balance";
import { createMapWorld } from "../src/sim/maps";
import { step } from "../src/sim/sim";
import { roomOf, troopLimit, troopsOf } from "../src/sim/troops";
import type { BuildingKind, Command, UnitKind, World } from "../src/sim/types";
import { hqOf, spawnBuilding, spawnUnit } from "../src/sim/world";

/** Red's base at `secs` with `kinds` up and an army of `units`; one decision pass. */
function pass(secs: number, level: number, kinds: BuildingKind[], units: Partial<Record<UnitKind, number>>, setup: (w: World) => void = () => {}, strategy: StrategyName = "ironclad") {
  const w = createMapWorld("riverlands", { seed: 3 });
  const hq = hqOf(w, "red")!;
  for (const u of [...w.units.values()]) if (u.faction === "red") w.units.delete(u.id);
  kinds.forEach((k, i) => spawnBuilding(w, k, "red", hq.tx - 4 - 3 * (i % 3), hq.ty + 3 * Math.floor(i / 3)));
  for (const [k, n] of Object.entries(units)) for (let i = 0; i < n!; i++) spawnUnit(w, k as UnitKind, "red", hq.tx - 6 - (i % 8), hq.ty + 7 + Math.floor(i / 8));
  w.tick = secs * TICK_RATE;
  w.factions.red.scrap = 5000;
  w.factions.red.upgrades.hq = level - 1;
  w.factions.red.crews = level;
  setup(w);
  const s = createAiState(strategy, "normal", 1);
  return { w, s, cmds: tickAi(w, "red", s) };
}
const FACTORIES: BuildingKind[] = ["fab-plant", "turret", "assembly-bay", "airpad"];

describe("the commander with a full army", () => {
  it("orders no more, takes its HQ up for the room, and attacks", () => {
    const { cmds, s } = pass(100, 1, FACTORIES, { harvester: 3, trooper: 15 });
    expect(cmds.filter((c) => c.type === "produce")).toEqual([]);
    expect(cmds.some((c) => c.type === "research" && c.track === "hq")).toBe(true);
    // (its own bar for a wave is far above 15 Scouts' worth)
    const weak = pass(100, 1, FACTORIES, { harvester: 3, trooper: 15 }, () => {}, "skyforce");
    expect(15 * UNITS.trooper.cost).toBeLessThan(STRATEGIES.skyforce.assaultValue);
    expect([s.mode, weak.s.mode]).toEqual(["assault", "assault"]);
  });

  it("adds no factory it has no room to use", () => {
    const { s } = pass(500, 3, ["fab-plant", "turret", "tech-lab", "assembly-bay", "airpad", "depot", "fab-plant", "sam-site", "gantry"], { harvester: 7, stinger: 60 }, (w) => {
      for (const b of w.buildings.values()) if (b.faction === "red" && b.kind !== "hq" && b.kind !== "gantry") b.research = { track: "stinger", level: 1, remaining: 100 };
    });
    expect(s.extraProduction).toBe(0);
  });

  it("wants no more Harvesters than it may have, and isn't held up waiting for one", () => {
    expect(STRATEGIES.rush.harvesters).toBeGreaterThan(TROOPS.harvesters[0]!);
    const { cmds } = pass(100, 1, ["fab-plant", "assembly-bay", "turret", "airpad", "fab-plant"], { harvester: 3, stinger: 10 }, () => {}, "rush");
    expect(cmds.filter((c) => c.type === "produce" && c.unit === "harvester")).toEqual([]);
    expect(cmds.some((c) => c.type === "research" && c.track === "hq")).toBe(true);
  });

  it("keeps room for the Goliath it saves for", () => {
    const all: BuildingKind[] = ["fab-plant", "turret", "tech-lab", "assembly-bay", "airpad", "gantry"];
    const max = TROOPS.army[2]!;
    // (saving: no more than the room less a Goliath's)
    const { cmds, w } = pass(500, 3, all, { harvester: 7, stinger: max - roomOf("goliath") }, (w) => (w.factions.red.scrap = 1200));
    expect(troopsOf(w, "red").army).toBe(max - 5);
    expect(cmds.filter((c) => c.type === "produce")).toEqual([]);
    // (and with the scrap, it's ordered; with no room for it, it isn't)
    expect(pass(500, 3, all, { harvester: 7, stinger: max - 5 }).cmds.filter((c) => c.type === "produce")).toMatchObject([{ unit: "goliath" }]);
    expect(pass(500, 3, all, { harvester: 7, stinger: max - 4 }).cmds.filter((c) => c.type === "produce" && c.unit === "goliath")).toEqual([]);
    expect(GOLIATH_AI.max.normal).toBeGreaterThan(0);
  });
});

describe("a full army of cheap squads", () => {
  it("goes out to fight, though its own bar for a wave is higher than it can ever reach", () => {
    const { w, s } = pass(100, 1, FACTORIES, { trooper: 15 }, (w) => (w.factions.red.scrap = 0), "skyforce");
    const hq = hqOf(w, "red")!;
    let gone = false;
    for (let t = 0; t < 90 * TICK_RATE && !gone; t++) {
      w.factions.red.scrap = 0; // (no level, no new unit)
      step(w, tickAi(w, "red", s));
      gone = [...w.units.values()].filter((u) => u.faction === "red" && Math.hypot(u.x - hq.tx, u.y - hq.ty) > 20).length >= 6;
    }
    expect(gone).toBe(true);
  }, 30_000);
});

describe("AI against AI", () => {
  it("fills its army without going over, with the scrap to train far more", () => {
    const w = createMapWorld("frostbite", { seed: 5 });
    const ai = { blue: createAiState("boom", "normal", 1), red: createAiState("balanced", "normal", 2) };
    let full = 0;
    for (let t = 0; t < 150 * TICK_RATE && !w.winner; t++) {
      for (const f of ["blue", "red"] as const) w.factions[f].scrap = Math.max(w.factions[f].scrap, 3000);
      const had = { blue: troopsOf(w, "blue").army, red: troopsOf(w, "red").army };
      step(w, [...tickAi(w, "blue", ai.blue), ...tickAi(w, "red", ai.red)]);
      for (const f of ["blue", "red"] as const) {
        const [n, max] = [troopsOf(w, f).army, troopLimit(w, f)!.army];
        // (only free units take it over: never more than it had)
        if (n > max) expect(n, `${f} at ${w.tick}`).toBeLessThanOrEqual(had[f]);
        if (n === max) full++;
      }
    }
    expect(full).toBeGreaterThan(100);
  }, 60_000);

  it("never has too many Harvesters, nor orders what there's no room for", () => {
    const names = Object.keys(STRATEGIES) as StrategyName[];
    for (let i = 0; i < names.length; i += 2) {
      const w = createMapWorld("frostbite", { seed: 5 + i, mutators: ["ludicrous"] });
      const ai = { blue: createAiState(names[i], "normal", i), red: createAiState(names[i + 1], "normal", i + 9) };
      let refused = 0;
      let orders = 0;
      for (let t = 0; t < 6 * 60 * TICK_RATE && !w.winner; t++) {
        const cmds: Command[] = [...tickAi(w, "blue", ai.blue), ...tickAi(w, "red", ai.red)];
        // (only passes with the scrap for all of it: a Harvester and a tank on the scrap of one is an old habit)
        const price = (f: string) => cmds.reduce((n, c) => n + (c.faction !== f ? 0 : c.type === "produce" ? UNITS[c.unit].cost * 2 : c.type === "build" ? BUILDINGS[c.building].cost : c.type === "research" ? 1700 : 0), 0);
        const rich = (["blue", "red"] as const).every((f) => w.factions[f].scrap >= price(f));
        const want = rich ? cmds.filter((c) => c.type === "produce") : [];
        const queued = () => [...w.buildings.values()].reduce((n, b) => n + b.queue.length, 0);
        const before = queued() + w.factions.blue.stats.unitsBuilt + w.factions.red.stats.unitsBuilt;
        const stood = [...w.buildings.keys()];
        step(w, cmds);
        if (stood.some((id) => !w.buildings.has(id))) continue; // (a factory lost, its queue with it)
        orders += want.length;
        if (rich) refused += want.length - (queued() + w.factions.blue.stats.unitsBuilt + w.factions.red.stats.unitsBuilt - before);
        for (const f of ["blue", "red"] as const) expect(troopsOf(w, f).harvesters).toBeLessThanOrEqual(troopLimit(w, f)!.harvesters);
      }
      expect(orders).toBeGreaterThan(20);
      expect(refused, `${names[i]} and ${names[i + 1]}`).toBe(0);
    }
  }, 120_000);
});

// The AI and its HQ's levels (HQ-LEVELS.md, ai/research.ts planHqLevel).
import { describe, expect, it } from "vitest";
import { STRATEGIES, createAiState, tickAi, type StrategyName } from "../src/sim/ai/commander";
import { RESEARCH_AI, planHqLevel } from "../src/sim/ai/research";
import { TICK_RATE, UNITS } from "../src/sim/balance";
import { createMapWorld } from "../src/sim/maps";
import { step } from "../src/sim/sim";
import type { BuildingKind, Command, World } from "../src/sim/types";
import { hqLevel } from "../src/sim/upgrades";
import { createWorld, hqOf, sitesOf, spawnBuilding, spawnUnit } from "../src/sim/world";

describe("planHqLevel", () => {
  function plan(secs: number, level: number, over: Partial<Parameters<typeof planHqLevel>[3]> = {}, lab = true) {
    const w = createWorld(48, 48);
    spawnBuilding(w, "hq", "blue", 2, 42);
    spawnBuilding(w, "hq", "red", 43, 2);
    if (lab) spawnBuilding(w, "tech-lab", "blue", 16, 42);
    w.tick = secs * TICK_RATE;
    w.factions.blue.scrap = 5000;
    w.factions.blue.upgrades.hq = level;
    const s = createAiState("balanced", "normal", 1);
    return planHqLevel(w, "blue", s, { due: false, threatened: false, harvesterDue: false, harvesters: 4, scrap: 5000, ...over }).spent;
  }

  it("goes up as soon as it can pay, when its build order waits for it", () => {
    expect(plan(60, 0, { due: true, scrap: 399 })).toBe(0);
    expect(plan(60, 0, { due: true, scrap: 400 })).toBe(400);
    expect(plan(60, 1, { due: true, scrap: 900 })).toBe(900);
    expect(plan(60, 1, { due: true }, false)).toBe(0); // (Lv 3 needs a Tech Lab)
    expect(plan(60, 2, { due: true })).toBe(0);
  });

  it("not in a raid, nor while it's short of Harvesters", () => {
    expect(plan(60, 0, { due: true, threatened: true })).toBe(0);
    expect(plan(60, 0, { due: true, harvesterDue: true, harvesters: RESEARCH_AI.hqHarvesters - 1 })).toBe(0);
    expect(plan(60, 0, { due: true, harvesterDue: true, harvesters: RESEARCH_AI.hqHarvesters })).toBe(400);
  });

  it("without being held up, later and with scrap to spare", () => {
    expect([plan(299, 0), plan(300, 0)]).toEqual([0, 400]);
    expect([plan(RESEARCH_AI.lv3From - 1, 1), plan(RESEARCH_AI.lv3From, 1)]).toEqual([0, 900]);
    expect(plan(RESEARCH_AI.lv3From, 1, { scrap: 900 + RESEARCH_AI.keep - 1 })).toBe(0);
  });
});

describe("the commander", () => {
  /** Red's base with `kinds` up and `scrap`; one decision pass by `strategy`. */
  function pass(kinds: BuildingKind[], scrap: number, setup: (w: World) => void = () => {}, strategy: StrategyName = "ironclad", army = RESEARCH_AI.hqArmy) {
    const w = createMapWorld("riverlands", { seed: 3 });
    const hq = hqOf(w, "red")!;
    kinds.forEach((k, i) => spawnBuilding(w, k, "red", hq.tx - 4 - 3 * (i % 3), hq.ty + 3 * Math.floor(i / 3)));
    for (let i = 0; i < 3; i++) spawnUnit(w, "harvester", "red", hq.tx - 1, hq.ty + 4 + i);
    for (let i = 0; i < Math.ceil(army / UNITS.stinger.cost); i++) spawnUnit(w, "stinger", "red", hq.tx - 3 - i, hq.ty + 8);
    w.tick = 120 * TICK_RATE;
    w.factions.red.scrap = scrap;
    setup(w);
    const cmds = tickAi(w, "red", createAiState(strategy, "normal", 1));
    return { w, hq, cmds, built: cmds.flatMap((c) => (c.type === "build" ? [c.building] : [])), levels: cmds.filter((c) => c.type === "research" && c.track === "hq").length };
  }

  it("levels up before the Tech Lab its order wants next, then carries on with the order", () => {
    const { levels, built } = pass(["fab-plant", "turret"], 450);
    expect([levels, built]).toEqual([1, []]);
    const under = pass(["fab-plant", "turret"], 450, (w) => (hqOf(w, "red")!.research = { track: "hq", level: 1, remaining: 300 }));
    expect([under.levels, under.built]).toEqual([0, ["assembly-bay"]]);
    const done = pass(["fab-plant", "turret"], 450, (w) => (w.factions.red.upgrades.hq = 1));
    expect([done.levels, done.built]).toEqual([0, ["tech-lab"]]);
  });

  it("saves for it: no building, no army on the scrap it needs", () => {
    const { levels, built, cmds } = pass(["fab-plant", "turret"], 399);
    expect([levels, built, cmds.filter((c) => c.type === "produce")]).toEqual([0, [], []]);
  });

  it("builds an army before it: units get the scrap, and nothing else goes up", () => {
    const { levels, built, cmds } = pass(["fab-plant", "turret"], 450, () => {}, "ironclad", 0);
    expect([levels, built]).toEqual([0, []]);
    expect(cmds.some((c) => c.type === "produce" && c.unit !== "harvester")).toBe(true);
  });

  it("isn't stuck when it can't: raided, it goes on down its order", () => {
    const { built, levels } = pass(["fab-plant", "turret"], 1500, (w) => {
      const hq = hqOf(w, "red")!;
      for (let i = 0; i < 8; i++) spawnUnit(w, "stinger", "blue", hq.tx - 2 + (i % 4), hq.ty + 5 + Math.floor(i / 4));
      w.fog.red.vis.fill(2);
    });
    expect(levels).toBe(0);
    expect(built.length).toBe(1);
  });

  it("gets every personality to Lv 2 and a Tech Lab, every order a good one", () => {
    const names = Object.keys(STRATEGIES) as StrategyName[];
    for (let i = 0; i < names.length; i += 2) {
      const w = createMapWorld("riverlands", { seed: 7 + i });
      const ai = { blue: createAiState(names[i], "normal", i), red: createAiState(names[i + 1], "normal", i + 9) };
      const reached = { blue: 1, red: 1 };
      for (let t = 0; t < 12 * 60 * TICK_RATE && !w.winner && Math.min(reached.blue, reached.red) < 2; t++) {
        const cmds: Command[] = [];
        for (const f of ["blue", "red"] as const) cmds.push(...tickAi(w, f, ai[f]));
        step(w, cmds);
        for (const c of cmds) {
          if (c.type === "research") expect(w.buildings.get(c.buildingId)?.research?.track, `${c.faction} ${c.track} at ${w.tick}`).toBe(c.track);
          if (c.type === "build") expect(sitesOf(w, c.faction).some((b) => b.kind === c.building), `${c.faction} ${c.building} at ${w.tick}`).toBe(true);
        }
        for (const f of ["blue", "red"] as const) reached[f] = hqLevel(w, f);
      }
      expect(reached, `${names[i]} and ${names[i + 1]}`).toEqual({ blue: 2, red: 2 });
    }
  }, 60_000);
});

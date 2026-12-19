import { describe, expect, it } from "vitest";
import { createAiState, tickAi, type Difficulty, type StrategyName } from "../src/sim/ai/commander";
import { planResearch } from "../src/sim/ai/research";
import { TICK_RATE } from "../src/sim/balance";
import { createMapWorld } from "../src/sim/maps";
import { step } from "../src/sim/sim";
import type { Command, Faction, Track, UnitKind } from "../src/sim/types";
import { levelOf } from "../src/sim/upgrades";
import { createWorld, spawnBuilding, spawnUnit } from "../src/sim/world";

describe("planResearch", () => {
  /** Blue's base (an HQ, a Fab Plant, an Airpad, a Tech Lab) at `secs`, with an army of `kinds`. */
  function base(secs: number, kinds: Partial<Record<UnitKind, number>> = {}, difficulty: Difficulty = "normal", strategy: StrategyName = "balanced") {
    const w = createWorld(48, 48);
    spawnBuilding(w, "hq", "blue", 2, 42);
    spawnBuilding(w, "hq", "red", 43, 2);
    spawnBuilding(w, "fab-plant", "blue", 8, 42);
    spawnBuilding(w, "airpad", "blue", 12, 42);
    spawnBuilding(w, "tech-lab", "blue", 16, 42);
    w.tick = secs * TICK_RATE;
    w.factions.blue.scrap = 5000;
    const army = Object.entries(kinds).flatMap(([k, n]) => Array.from({ length: n! }, (_, i) => spawnUnit(w, k as UnitKind, "blue", 20 + i, 30)));
    const s = createAiState(strategy, difficulty, 1);
    const plan = (over: Partial<Parameters<typeof planResearch>[3]> = {}) =>
      planResearch(w, "blue", s, { threatened: false, airShort: false, spendable: 5000, army, harvesters: 2, ...over });
    const track = (over: Parameters<typeof plan>[0] = {}) => {
      const c = plan(over).cmds[0];
      return c?.type === "research" ? c.track : null;
    };
    return { w, plan, track, up: w.factions.blue.upgrades };
  }

  it("starts one thing a pass: Crews first, once the mid game is here", () => {
    const { plan, track, up } = base(240, { stinger: 6 });
    expect(plan()).toMatchObject({ cmds: [{ type: "research", track: "crews" }], spent: 400 });
    expect(plan().cmds.length).toBe(1);
    up.crews = 1; // (one level does: then its army)
    expect(track()).toBe("stinger");
    expect(base(200, { stinger: 6 }).track()).toBe("stinger");
    expect(base(200, {}, "normal", "boom").track()).toBe("crews");
  });

  it("then what it fields most of, if there's enough of it to be worth the price", () => {
    const { track, up } = base(200, { stinger: 4, wasp: 5 });
    expect(track()).toBe("wasp");
    up.wasp = 2; // (Lv 3 is for late in the game)
    expect(track()).toBe("stinger");
    expect(base(200, { stinger: 2 }).track()).toBeNull();
    const late = base(720, { wasp: 7 });
    Object.assign(late.up, { crews: 1, wasp: 2 });
    expect(late.track()).toBe("wasp");
    // Ironclad leans on its Mastodons
    expect(base(200, { mastodon: 3, lancer: 6 }).track()).toBe("lancer");
    expect(base(200, { mastodon: 3, lancer: 6 }, "normal", "ironclad").track()).toBe("mastodon");
  });

  it("and its harvesters and turrets, once it has a few (Boom: harvesters first)", () => {
    expect(base(200).track({ harvesters: 3 })).toBe("harvester");
    expect(base(200, { stinger: 6 }).track({ harvesters: 3 })).toBe("stinger");
    const boom = base(200, { stinger: 6 }, "normal", "boom");
    boom.up.crews = 1;
    expect(boom.track({ harvesters: 3 })).toBe("harvester");
    const { w, track } = base(200);
    spawnBuilding(w, "turret", "blue", 20, 42);
    expect(track()).toBeNull();
    spawnBuilding(w, "turret", "blue", 22, 42);
    expect(track()).toBe("turret");
  });

  it("not while the base is under attack, short of scrap, or early on Easy", () => {
    const { track } = base(240, { stinger: 6 });
    expect(track({ threatened: true })).toBeNull();
    expect(track({ spendable: 300 })).toBeNull();
    expect(track({ airShort: true })).toBeNull(); // (its factories are wanted for anti-air)
    expect(base(179, { stinger: 6 }).track({ harvesters: 5 })).toBeNull(); // (the opening is for an army)
    expect(base(479, { stinger: 6 }, "easy").track()).toBeNull();
    expect(base(480, { stinger: 6 }, "easy").track()).toBe("crews");
  });
});

describe("how much at once", () => {
  it("one research at a time at first, two later on", () => {
    const at = (secs: number, going: number) => {
      const w = createWorld(48, 48);
      spawnBuilding(w, "hq", "blue", 2, 42);
      spawnBuilding(w, "hq", "red", 43, 2);
      for (let i = 0; i < 3; i++) {
        const fab = spawnBuilding(w, "fab-plant", "blue", 8 + i * 4, 42);
        if (i < going) fab.research = { track: (["lancer", "mortar"] as const)[i]!, level: 1, remaining: 100 };
      }
      w.tick = secs * TICK_RATE;
      w.factions.blue.scrap = 5000;
      w.factions.blue.upgrades.crews = 1;
      const army = Array.from({ length: 6 }, (_, i) => spawnUnit(w, "stinger", "blue", 20 + i, 30));
      const s = createAiState("balanced", "normal", 1);
      return planResearch(w, "blue", s, { threatened: false, airShort: false, spendable: 5000, army, harvesters: 2 }).cmds.length;
    };
    expect([at(200, 0), at(200, 1), at(480, 1), at(480, 2)]).toEqual([1, 0, 1, 0]);
  });
});

describe("AI against AI", () => {
  it("both sides research Construction Crews and what they fight with", () => {
    const w = createMapWorld("frostbite", { seed: 5 });
    const ai = { blue: createAiState("balanced", "normal", 1), red: createAiState("boom", "normal", 2) };
    const started: Record<"blue" | "red", Track[]> = { blue: [], red: [] };
    for (let i = 0; i < 14 * 60 * TICK_RATE && !w.winner; i++) {
      const cmds: Command[] = [];
      for (const f of ["blue", "red"] as const) {
        const own = tickAi(w, f, ai[f]);
        const r = own.filter((c) => c.type === "research");
        expect(r.length).toBeLessThanOrEqual(1);
        for (const c of r) if (c.type === "research") started[f].push(c.track);
        cmds.push(...own);
      }
      step(w, cmds);
    }
    for (const f of ["blue", "red"] as Faction[] as ("blue" | "red")[]) {
      expect(started[f], f).toContain("crews");
      expect(started[f].some((t) => t !== "crews" && t !== "harvester"), f).toBe(true);
      expect(levelOf(w, f, "crews"), f).toBe(1);
    }
  }, 60_000);
});

import { describe, expect, it } from "vitest";
import { createAiState, tickAi, type Difficulty, type StrategyName } from "../src/sim/ai/commander";
import { planResearch } from "../src/sim/ai/research";
import { TICK_RATE, UNITS } from "../src/sim/balance";
import { createSkirmishWorld } from "../src/sim/map";
import { createMapWorld } from "../src/sim/maps";
import { step } from "../src/sim/sim";
import type { Building, Command, Track, UnitKind, World } from "../src/sim/types";
import { createWorld, hqOf, spawnBuilding, spawnUnit } from "../src/sim/world";

describe("planResearch", () => {
  /** Blue's base (an HQ, a Fab Plant, an Airpad, a Tech Lab) at `secs`, with an army of `kinds`. */
  function base(secs: number, kinds: Partial<Record<UnitKind, number>> = {}, difficulty: Difficulty = "normal", strategy: StrategyName = "balanced", crews = 1) {
    const w = createWorld(48, 48);
    spawnBuilding(w, "hq", "blue", 2, 42);
    spawnBuilding(w, "hq", "red", 43, 2);
    spawnBuilding(w, "fab-plant", "blue", 8, 42);
    spawnBuilding(w, "airpad", "blue", 12, 42);
    spawnBuilding(w, "tech-lab", "blue", 16, 42);
    w.tick = secs * TICK_RATE;
    w.factions.blue.scrap = 5000;
    w.factions.blue.upgrades.crews = crews;
    const army = Object.entries(kinds).flatMap(([k, n]) => Array.from({ length: n! }, (_, i) => spawnUnit(w, k as UnitKind, "blue", 20 + i, 30)));
    const s = createAiState(strategy, difficulty, 1);
    const plan = (over: Partial<Parameters<typeof planResearch>[3]> = {}) =>
      planResearch(w, "blue", s, { threatened: false, airShort: false, harvesterDue: false, spendable: 5000, army, harvesters: 2, ...over });
    const track = (over: Parameters<typeof plan>[0] = {}) => {
      const c = plan(over).cmds[0];
      return c?.type === "research" ? c.track : null;
    };
    return { w, plan, track, up: w.factions.blue.upgrades };
  }

  it("starts one thing a pass: Crews first, once the mid game is here", () => {
    const early = base(299, { stinger: 6 }, "normal", "balanced", 0);
    expect(early.track({ harvesters: 5 })).toBeNull(); // (the opening is for an army)
    const { plan, track, up } = base(300, { stinger: 6 }, "normal", "balanced", 0);
    expect(plan()).toMatchObject({ cmds: [{ type: "research", track: "crews" }], spent: 400 });
    expect(plan().cmds.length).toBe(1);
    up.crews = 1; // (one level does: then its army)
    expect(track()).toBe("stinger");
  });

  it("then what it fields most of, if there's enough of it to be worth the price", () => {
    const { track, up } = base(300, { stinger: 5, wasp: 5 });
    expect(track()).toBe("wasp");
    up.wasp = 2; // (Lv 3 is for late in the game)
    expect(track()).toBe("stinger");
    expect(base(300, { stinger: 4 }).track()).toBeNull();
    const late = base(720, { wasp: 11 });
    late.up.wasp = 2;
    expect(late.track()).toBe("wasp");
    // Ironclad leans on its Mastodons
    expect(base(300, { mastodon: 4, lancer: 6 }).track()).toBe("lancer");
    expect(base(300, { mastodon: 4, lancer: 6 }, "normal", "ironclad").track()).toBe("mastodon");
  });

  it("no Mender upgrade: the Airpad has fighters to make", () => {
    expect(base(300, { mender: 8 }).track()).toBeNull();
  });

  it("at its only factory of a kind, only with scrap to spare: it trains nothing meanwhile", () => {
    const { w, track } = base(300, { stinger: 6 });
    expect(track({ spendable: 500 })).toBeNull();
    expect(track({ spendable: 625 })).toBe("stinger");
    spawnBuilding(w, "fab-plant", "blue", 24, 42);
    expect(track({ spendable: 500 })).toBe("stinger");
  });

  it("the raiders (Rush, Air Swarm) leave Crews and harvesters for later: their window is early", () => {
    for (const raider of ["rush", "airswarm"] as const) {
      expect(base(450, { stinger: 6 }, "normal", raider, 0).track({ harvesters: 4 })).toBe("stinger");
      expect(base(450, {}, "normal", raider, 0).track({ harvesters: 4 })).toBeNull();
      expect(base(480, {}, "normal", raider, 0).track({ harvesters: 4 })).toBe("crews");
    }
  });

  it("and its harvesters and turrets, once it has a few", () => {
    expect(base(419).track({ harvesters: 3 })).toBeNull();
    expect(base(420).track({ harvesters: 2 })).toBeNull();
    expect(base(420).track({ harvesters: 3 })).toBe("harvester");
    expect(base(420, { stinger: 6 }).track({ harvesters: 3 })).toBe("stinger");
    const { w, track } = base(300);
    spawnBuilding(w, "turret", "blue", 20, 42);
    expect(track()).toBeNull();
    spawnBuilding(w, "turret", "blue", 22, 42);
    expect(track()).toBe("turret");
  });

  it("nothing at the HQ while a Harvester is due there: its income comes first", () => {
    const { track, up } = base(420, { stinger: 6 }, "normal", "balanced", 0);
    expect(track({ harvesters: 3 })).toBe("crews");
    expect(track({ harvesters: 3, harvesterDue: true })).toBe("stinger");
    up.stinger = 2;
    expect(track({ harvesters: 3, harvesterDue: true })).toBeNull();
  });

  it("not while the base is under attack, short of anti-air or scrap, or early on Easy", () => {
    const { track } = base(300, { stinger: 6 });
    expect(track()).toBe("stinger");
    expect(track({ threatened: true })).toBeNull();
    expect(track({ airShort: true })).toBeNull(); // (its factories are wanted for anti-air)
    expect(track({ spendable: 300 })).toBeNull();
    expect(base(479, { stinger: 6 }, "easy").track()).toBeNull();
    expect(base(480, { stinger: 6 }, "easy").track()).toBe("stinger");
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
      return planResearch(w, "blue", s, { threatened: false, airShort: false, harvesterDue: false, spendable: 5000, army, harvesters: 2 }).cmds.length;
    };
    expect([at(300, 0), at(300, 1), at(720, 1), at(720, 2)]).toEqual([1, 0, 1, 0]);
  });
});

describe("the commander", () => {
  /** Red's base at 6:00, rich, with a Fab Plant, an Airpad and a Tech Lab; one decision pass. */
  function pass(setup: (w: World, fab: Building, pad: Building) => void) {
    const w = createSkirmishWorld();
    const hq = hqOf(w, "red")!;
    const fab = spawnBuilding(w, "fab-plant", "red", hq.tx - 4, hq.ty);
    const pad = spawnBuilding(w, "airpad", "red", hq.tx - 4, hq.ty + 4);
    w.tick = 360 * TICK_RATE;
    w.factions.red.scrap = 1500;
    setup(w, fab, pad);
    const s = createAiState("balanced", "normal", 1);
    return { cmds: tickAi(w, "red", s), s, hq };
  }

  it("raided down to no harvesters, trains one and leaves the HQ free for it", () => {
    const { cmds, hq } = pass((w) => {
      for (const u of [...w.units.values()]) if (u.faction === "red" && u.kind === "harvester") w.units.delete(u.id);
    });
    expect(cmds).toContainEqual({ type: "produce", faction: "red", buildingId: hq.id, unit: "harvester" });
    expect(cmds.filter((c) => c.type === "research" && c.buildingId === hq.id)).toEqual([]);
  });

  it("rich, counts a factory researching as a busy one, and adds another", () => {
    const grown = (busy: boolean) =>
      pass((w, fab, pad) => {
        const hq = hqOf(w, "red")!;
        // its build order done, so only more production is left to want
        for (const [i, k] of (["turret", "tech-lab", "assembly-bay", "depot", "turret", "radar"] as const).entries())
          spawnBuilding(w, k, "red", hq.tx - 8 - 3 * (i % 2), hq.ty + 3 * i);
        pad.queue.push({ kind: "wasp", remaining: 50 }, { kind: "wasp", remaining: 80 });
        if (busy) fab.research = { track: "stinger", level: 1, remaining: 200 };
        else fab.queue.length = 0;
      }).s.extraProduction;
    expect([grown(false), grown(true)]).toEqual([0, 1]);
  });
});

describe("AI against AI", () => {
  it("researches Construction Crews and what it fights with, every order a good one", () => {
    // (not every side in every match: about one in five of those over 12 minutes never has scrap to spare)
    const done: Track[] = [];
    for (const seed of [5, 6]) {
      const w = createMapWorld("frostbite", { seed });
      const ai = { blue: createAiState("balanced", "normal", seed), red: createAiState("boom", "normal", seed + 20) };
      for (let i = 0; i < 15 * 60 * TICK_RATE && !w.winner; i++) {
        const cmds: Command[] = [];
        for (const f of ["blue", "red"] as const) {
          const own = tickAi(w, f, ai[f]);
          expect(own.filter((c) => c.type === "research").length).toBeLessThanOrEqual(1);
          cmds.push(...own);
        }
        step(w, cmds);
        for (const c of cmds)
          if (c.type === "research") expect(w.buildings.get(c.buildingId)?.research?.track, `${c.faction} ${c.track} at ${w.tick}`).toBe(c.track);
        for (const e of w.fx) if (e.type === "researched") done.push(e.track);
      }
    }
    expect(done).toContain("crews");
    expect(done.some((t) => t in UNITS && t !== "harvester")).toBe(true);
  }, 60_000);
});

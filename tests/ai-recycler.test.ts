import { describe, expect, it } from "vitest";
import { createAiState, tickAi, type Difficulty, type StrategyName } from "../src/sim/ai/commander";
import { RECYCLER_AI, wantRecycler } from "../src/sim/ai/recycler";
import { planResearch } from "../src/sim/ai/research";
import { TICK_RATE } from "../src/sim/balance";
import { createMapWorld } from "../src/sim/maps";
import { step } from "../src/sim/sim";
import { hqOf, isResource, removeBuilding, spawnBuilding } from "../src/sim/world";

describe("when the AI wants a Recycler", () => {
  /** Blue at home on Riverlands with a Fab Plant and `have` Recyclers. */
  function base(have = 0, difficulty: Difficulty = "normal", strategy: StrategyName = "balanced") {
    const w = createMapWorld("riverlands", { seed: 1 });
    const hq = hqOf(w, "blue")!;
    spawnBuilding(w, "fab-plant", "blue", hq.tx, hq.ty - 4);
    const lab = spawnBuilding(w, "tech-lab", "blue", hq.tx - 3, hq.ty - 4);
    for (let i = 0; i < have; i++) spawnBuilding(w, "recycler", "blue", hq.tx + 4 + 3 * i, hq.ty - 4);
    const s = createAiState(strategy, difficulty, 1);
    wantRecycler(w, "blue", s, false); // (its first look at its field)
    const at = (secs: number, threatened = false) => {
      w.tick = secs * TICK_RATE;
      return wantRecycler(w, "blue", s, threatened);
    };
    return { w, hq, s, at, lab };
  }

  it("one from 6:00, two from 8:00, three from 10:00, and never a fourth", () => {
    expect([base().at(359), base().at(360)]).toEqual([false, true]);
    expect([base(1).at(479), base(1).at(480)]).toEqual([false, true]);
    expect([base(2).at(599), base(2).at(600)]).toEqual([false, true]);
    expect(base(3).at(1500)).toBe(false);
  });

  it("Boom two minutes sooner, Easy two later", () => {
    expect([base(0, "normal", "boom").at(239), base(0, "normal", "boom").at(240)]).toEqual([false, true]);
    expect([base(0, "easy").at(479), base(0, "easy").at(480)]).toEqual([false, true]);
  });

  it("the first as soon as its home field is under half, not the second", () => {
    const drain = (have: number, share: number) => {
      const { w, hq, at } = base(have);
      for (let i = 0; i < w.scrap.length; i++)
        if (isResource(w, i) && Math.hypot((i % w.width) - hq.tx - 1, Math.floor(i / w.width) - hq.ty - 1) <= RECYCLER_AI.homeField + 1) w.scrap[i] = Math.floor(w.scrap[i]! * share);
      return at(60);
    };
    expect([drain(0, 0.6), drain(0, 0.4), drain(1, 0.4)]).toEqual([false, true, false]);
  });

  it("not without a Tech Lab, however late it is", () => {
    const { w, at, lab } = base();
    removeBuilding(w, lab);
    expect(at(1200)).toBe(false);
  });

  it("not while its base is under attack", () => {
    expect(base().at(700, true)).toBe(false);
  });

  it("upgrades them once it has two", () => {
    const study = (have: number) => {
      const { w, s } = base(have);
      w.tick = 600 * TICK_RATE;
      w.factions.blue.scrap = 5000;
      w.factions.blue.upgrades.hq = 1;
      const c = planResearch(w, "blue", s, { threatened: false, airShort: false, harvesterDue: false, spendable: 5000, army: [], harvesters: 0 }).cmds[0];
      return c?.type === "research" ? c.track : null;
    };
    expect([study(1), study(2)]).toEqual([null, "recycler"]);
  });
});

describe("AI against AI", () => {
  it("has Recyclers running by the late game", () => {
    // (a match that gets there: this pair fights for about 14 minutes)
    const w = createMapWorld("frostbite", { seed: 5 });
    const ai = { blue: createAiState("balanced", "normal", 1), red: createAiState("ironclad", "normal", 2) };
    let seen = 0;
    for (let i = 0; i < 14 * 60 * TICK_RATE && !w.winner; i++) {
      step(w, [...tickAi(w, "blue", ai.blue), ...tickAi(w, "red", ai.red)]);
      if (i % 100 === 0) seen = Math.max(seen, [...w.buildings.values()].filter((b) => b.kind === "recycler" && !b.site).length);
    }
    expect(seen).toBeGreaterThanOrEqual(2);
    expect(w.factions.blue.stats.scrapRecycled + w.factions.red.stats.scrapRecycled).toBeGreaterThan(300);
  }, 60_000);
});

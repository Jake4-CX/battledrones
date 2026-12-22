import { describe, expect, it } from "vitest";
import { scoreOf, standings } from "../src/game/standings";
import { BUILDINGS, UNITS } from "../src/sim/balance";
import { createMapWorld } from "../src/sim/maps";
import { step } from "../src/sim/sim";
import { hqOf, spawnBuilding, spawnUnit } from "../src/sim/world";

// The scoreboard (SCOREBOARD.md): points are tenths of scrap.
describe("a side's score", () => {
  it("counts its troops (at the health they have left), its finished buildings, its research and its kills", () => {
    const w = createMapWorld("riverlands");
    const base = scoreOf(w, "blue");
    const u = spawnUnit(w, "mastodon", "blue", 20, 20);
    expect(scoreOf(w, "blue") - base).toBeCloseTo(UNITS.mastodon.cost / 10, 5);
    u.hp = UNITS.mastodon.hp / 2;
    expect(scoreOf(w, "blue") - base).toBeCloseTo(UNITS.mastodon.cost / 20, 5);
    const b = spawnBuilding(w, "turret", "blue", 12, 30);
    b.site = { built: 0, placed: 0 };
    const withSite = scoreOf(w, "blue");
    delete b.site;
    expect(scoreOf(w, "blue") - withSite).toBeCloseTo(BUILDINGS.turret.cost / 10, 5);
    const before = scoreOf(w, "blue");
    w.factions.blue.upgrades.stinger = 2;
    expect(scoreOf(w, "blue")).toBeGreaterThan(before);
    const r = scoreOf(w, "blue");
    w.factions.blue.stats.unitsKilled = 3;
    w.factions.blue.stats.buildingsKilled = 1;
    expect(scoreOf(w, "blue") - r).toBe(3 * 5 + 20);
  });

  it("is the same for every side at the start", () => {
    const w = createMapWorld("ring-of-fire");
    const s = ["blue", "red", "green", "purple"].map((f) => scoreOf(w, f as never));
    expect(new Set(s).size).toBe(1);
  });
});

describe("the standings", () => {
  it("best first; a side knocked out drops to the bottom, keeping the score it had", () => {
    const w = createMapWorld("ring-of-fire", { seed: 3 });
    spawnUnit(w, "mastodon", "green", 30, 30);
    const kept = new Map<string, number>();
    const first = standings(w, kept);
    expect(first[0]!.faction).toBe("green");
    expect(first.map((s) => s.faction).sort()).toEqual(["blue", "green", "purple", "red"]);
    // green goes out: its forces go with it, its score stays
    const had = first[0]!.score;
    for (const u of [...w.units.values()]) if (u.faction === "green") u.hp = 0;
    hqOf(w, "green")!.hp = 0;
    step(w, []);
    const after = standings(w, kept);
    expect(after.at(-1)).toMatchObject({ faction: "green", out: true, score: had });
    expect(after.slice(0, 3).every((s) => !s.out)).toBe(true);
  });

  it("in a duel too", () => {
    const w = createMapWorld("riverlands");
    expect(standings(w, new Map()).map((s) => s.faction).sort()).toEqual(["blue", "red"]);
  });
});

describe("after the review", () => {
  it("squads riding in a Condor still count", async () => {
    const { stowAboard } = await import("../src/sim/transport");
    const w = createMapWorld("riverlands");
    const condor = spawnUnit(w, "condor", "blue", 20, 20);
    const squad = spawnUnit(w, "trooper", "blue", 21, 20);
    const before = scoreOf(w, "blue");
    stowAboard(w, condor, squad);
    expect(w.units.has(squad.id)).toBe(false);
    expect(scoreOf(w, "blue")).toBeCloseTo(before, 5);
  });

  it("counts the HQ's levels at their price", async () => {
    const { HQ_LEVELS } = await import("../src/sim/balance");
    const w = createMapWorld("riverlands");
    const s = scoreOf(w, "blue");
    w.factions.blue.upgrades.hq = 2;
    expect(scoreOf(w, "blue") - s).toBeCloseTo((HQ_LEVELS.cost[0]! + HQ_LEVELS.cost[1]!) / 10, 5);
  });

  it("the tracker keeps the score a side had just before it went out, however the match got there (a replay's seek)", async () => {
    const { StandingsTracker } = await import("../src/game/standings");
    const w = createMapWorld("ring-of-fire", { seed: 3 });
    const t = new StandingsTracker();
    for (let i = 0; i < 25; i++) {
      step(w, []);
      t.observe(w);
    }
    spawnUnit(w, "mastodon", "purple", 60, 30);
    for (let i = 0; i < 12; i++) {
      step(w, []);
      t.observe(w);
    }
    const had = scoreOf(w, "purple");
    for (const u of [...w.units.values()]) if (u.faction === "purple") u.hp = 0;
    hqOf(w, "purple")!.hp = 0;
    for (let i = 0; i < 3; i++) {
      step(w, []);
      t.observe(w);
    }
    const rows = t.rows(w);
    expect(rows.at(-1)).toMatchObject({ faction: "purple", out: true });
    expect(rows.at(-1)!.score).toBeCloseTo(had, 5);
    // several out: still best first among themselves
    expect(rows.filter((r) => !r.out).every((r, i, a) => i === 0 || a[i - 1]!.score >= r.score)).toBe(true);
  });
  it("another page takes over what it remembers of a side knocked out", async () => {
    const { StandingsTracker } = await import("../src/game/standings");
    const t = new StandingsTracker();
    t.take([["red", 77]]);
    expect(t.notes()).toEqual([["red", 77]]);
  });
});

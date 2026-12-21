import { describe, expect, it } from "vitest";
import { InboundWatch, calldownThreatens, tallyView } from "../src/game/awareness";
import { EnemyIntel } from "../src/game/advisor";
import { recapOf } from "../src/game/career";
import { chronicleOf } from "../src/game/chronicle";
import { hitTest } from "../src/game/controller";
import { finaleBanner } from "../src/game/finale";
import { borderLines } from "../src/game/render/border";
import { standings, teamTotals } from "../src/game/standings";
import { createMapWorld } from "../src/sim/maps";
import { tickFog } from "../src/sim/fog";
import { step } from "../src/sim/sim";
import type { Faction, Teams, World } from "../src/sim/types";
import { buildingCenter, hqOf, spawnUnit } from "../src/sim/world";
import { headline, placings } from "../src/ui/report";

// Teams as the player sees them (TEAMS.md).
const TWO: Teams = { blue: "a", green: "a", red: "b", purple: "b" };
const match = (teams: Teams | null = TWO) => createMapWorld("ring-of-fire", { seed: 7, ...(teams ? { teams } : {}) });
const raze = (w: World, ...fs: Faction[]) => {
  for (const f of fs) hqOf(w, f)!.hp = 0;
  step(w, []);
};

describe("an ally on screen", () => {
  it("is never a target: a tap on its unit or building is a tap on the ground", () => {
    const w = match();
    const u = spawnUnit(w, "stinger", "green", 40.5, 40.5);
    expect(hitTest(w, u.x, u.y, 0.6)).toEqual({ kind: "ground" });
    const h = buildingCenter(hqOf(w, "green")!);
    expect(hitTest(w, h.x, h.y, 0.6)).toEqual({ kind: "ground" });
    // (an enemy beside it still is)
    const foe = spawnUnit(w, "stinger", "red", 41, 40.5);
    expect(hitTest(w, u.x, u.y, 0.6)).toMatchObject({ kind: "enemy", id: foe.id });
    // without the team it's an enemy like any
    const ffa = match(null);
    expect(hitTest(ffa, spawnUnit(ffa, "stinger", "green", 40.5, 40.5).x, 40.5, 0.6).kind).toBe("enemy");
  });

  it("counts on your side of the battle meter, and warns of nothing", () => {
    const w = match();
    const at = buildingCenter(hqOf(w, "blue")!);
    for (let i = 0; i < 6; i++) spawnUnit(w, "wasp", "green", at.x + 5, at.y - 3 + i);
    tickFog(w);
    const t = tallyView(w, "blue", () => true, () => true);
    expect(t.own.n).toBeGreaterThanOrEqual(6);
    expect(t.enemy.n).toBe([...w.units.values()].filter((u) => (u.faction === "red" || u.faction === "purple") && u.kind !== "harvester").length);
    expect(new InboundWatch({ world: w, player: "blue" } as never).events([], 100)).toEqual([]);
    const seen = new EnemyIntel(w, "blue");
    seen.update(10);
    expect(seen.count("wasp" as never, 10)).toBe(0);
    expect(calldownThreatens(w, "blue", at.x, at.y, 3)).toBe(true); // (an ally's strike is told apart by its caller)
  });

  it("no ceasefire line runs between allies", () => {
    const lines = (teams: Teams | null) => borderLines(createMapWorld("ring-of-fire", { mutators: ["ceasefire"], ...(teams ? { teams } : {}) })).length;
    expect(lines(null)).toBe(4);
    expect(lines(TWO)).toBe(2);
  });
});

describe("the scoreboard with teams", () => {
  it("groups the sides by team, best team first, with each side's own place and the team's total", () => {
    const w = match();
    const add = (f: Faction, n: number) => (w.factions[f].stats.unitsKilled = n);
    add("blue", 40); // 200 points
    add("red", 30);
    add("purple", 30);
    const rows = standings(w, new Map());
    expect(rows.map((r) => r.faction)).toEqual(["red", "purple", "blue", "green"]);
    expect(rows.map((r) => r.place)).toEqual([2, 3, 1, 4]);
    const totals = teamTotals(rows);
    expect(totals.map((t) => t.team)).toEqual(["b", "a"]);
    expect(totals[0]!.score).toBeCloseTo(rows[0]!.score + rows[1]!.score, 6);
  });

  it("leaves a loner and a free-for-all without a total, and a fallen member below its team", () => {
    expect(teamTotals(standings(match(null), new Map()))).toEqual([]);
    const w = match({ red: "b", green: "b", purple: "b" });
    const kept = new Map<string, number>();
    standings(w, kept);
    raze(w, "red");
    const rows = standings(w, kept);
    expect(rows.filter((r) => r.team === "b").map((r) => r.faction)).toEqual(["green", "purple", "red"]);
    const [t] = teamTotals(rows);
    // (a fallen member's old score is no strength of the team's any more)
    expect(t!.score).toBeCloseTo(rows.filter((r) => r.team === "b" && !r.out).reduce((s, r) => s + r.score, 0), 6);
    expect(teamTotals(rows)).toHaveLength(1);
  });
});

describe("the end", () => {
  const at = { x: 0, y: 0, cause: "hq" as const, player: "blue" as const, spectator: false };

  it("says the team won, the fallen member's player too, and who won otherwise", () => {
    expect(finaleBanner({ ...at, winner: "green", lastOut: "red", team: ["blue", "green"] })).toMatchObject({ key: "victory", sub: "Victory" });
    expect(finaleBanner({ ...at, winner: "red", lastOut: "blue", team: ["red", "purple"] })).toMatchObject({ key: "defeat", text: "We're out" });
    expect(finaleBanner({ ...at, winner: "red", lastOut: "green", team: ["red", "purple"] })).toMatchObject({ key: "defeat", text: "Red and Purple take the field", sub: "Red and Purple win" });
    expect(finaleBanner({ ...at, spectator: true, winner: "red", lastOut: "green", team: ["red", "purple"] })).toMatchObject({ sub: "Red and Purple win" });
    expect(headline({ winner: "green", pov: "blue", spectator: false, love: false, team: ["blue", "green"] })).toMatchObject({ title: "VICTORY", cls: "win" });
    expect(headline({ winner: "red", pov: "blue", spectator: false, love: false, team: ["red", "purple"] })).toMatchObject({ title: "DEFEAT" });
    expect(headline({ winner: "green", pov: "blue", spectator: true, love: false, team: ["blue", "green"] })).toMatchObject({ title: "BLUE AND GREEN WIN", cls: "win" });
  });

  it("puts the whole winning team first in the report, and in the career", () => {
    const w = match();
    raze(w, "blue");
    raze(w, "red");
    raze(w, "purple");
    expect(placings(w)).toEqual([
      { faction: "blue", place: 1 }, { faction: "green", place: 1 }, { faction: "purple", place: 3 }, { faction: "red", place: 4 }
    ]);
    const recap = recapOf(w, chronicleOf(w), "blue");
    expect(recap.won).toBe(true);
    expect(recap.rivals).toEqual(["red", "purple"]);
  });
});

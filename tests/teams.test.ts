import { describe, expect, it } from "vitest";
import { recordSetup, replay } from "../src/arena/record";
import { OBJECTIVES, POWERS, TICK_RATE, UNITS } from "../src/sim/balance";
import { beyondLine, openTo } from "../src/sim/ceasefire";
import { findTarget, isOut } from "../src/sim/combat";
import { isVisible, tickFog } from "../src/sim/fog";
import { concealedFrom, unitSeenBy } from "../src/sim/infantry";
import { createMapWorld, type MatchOptions } from "../src/sim/maps";
import { setupWorld } from "../src/sim/setup";
import { allied, cleanTeams, enemiesOf, sidesOf, teamOf, wonBy } from "../src/sim/sides";
import { step } from "../src/sim/sim";
import { Terrain, type Command, type Faction, type Teams, type Unit, type UnitKind, type World } from "../src/sim/types";
import { buildingCenter, hqOf, passable, setTerrain, spawnUnit } from "../src/sim/world";

// Teams (TEAMS.md): you and an AI against two AIs, and every other split.
const TWO: Teams = { blue: "a", green: "a", red: "b", purple: "b" };
const match = (teams: Teams | null = TWO, o: MatchOptions = {}) => createMapWorld("ring-of-fire", { seed: 7, ...(teams ? { teams } : {}), ...o });

/** Open ground for a fight, away from every base: a flat patch at (x, y). */
function field(w: World): { x: number; y: number } {
  const c = Math.floor(w.width / 2);
  for (let r = 0; r < 24; r++)
    for (let dy = -r; dy <= r; dy++)
      for (let dx = -r; dx <= r; dx++) {
        const x = c + dx, y = c + dy;
        let ok = true;
        for (let j = -3; j <= 3 && ok; j++) for (let i = -3; i <= 3 && ok; i++) ok = passable(w, x + i, y + j, "ground");
        if (ok) return { x: x + 0.5, y: y + 0.5 };
      }
  throw new Error("no open ground");
}
const put = (w: World, kind: UnitKind, f: Faction, at: { x: number; y: number }, dx = 0, dy = 0): Unit => spawnUnit(w, kind, f, at.x + dx, at.y + dy);
const run = (w: World, ticks: number, cmds: Command[] = []) => {
  for (let i = 0; i < ticks; i++) step(w, i === 0 ? cmds : []);
};
/** Knock a side out: its HQ gone. */
const raze = (w: World, ...fs: Faction[]) => {
  for (const f of fs) hqOf(w, f)!.hp = 0;
};

describe("who is an ally", () => {
  it("the same side, or the same team; with no teams, everyone else is an enemy", () => {
    const w = match();
    expect(w.teams).toEqual(TWO);
    expect(allied(w, "blue", "blue")).toBe(true);
    expect(allied(w, "blue", "green")).toBe(true);
    expect(allied(w, "blue", "red")).toBe(false);
    expect(enemiesOf(w, "blue")).toEqual(["red", "purple"]);
    expect(teamOf(w, "green")).toEqual(["blue", "green"]);
    const ffa = createMapWorld("ring-of-fire");
    expect(ffa.teams).toBeUndefined();
    expect(allied(ffa, "blue", "green")).toBe(false);
    expect(enemiesOf(ffa, "blue")).toEqual(["red", "green", "purple"]);
  });

  it("a side with no team is on its own", () => {
    const w = match({ blue: "a", red: "a" });
    expect(allied(w, "green", "purple")).toBe(false);
    expect(enemiesOf(w, "green")).toEqual(["blue", "red", "purple"]);
  });

  it("keeps only teams that make a pair and leave an enemy", () => {
    const all: Faction[] = ["blue", "red", "green", "purple"];
    expect(cleanTeams(all, undefined)).toBeUndefined();
    expect(cleanTeams(all, {})).toBeUndefined();
    expect(cleanTeams(all, { blue: "a", red: "b" })).toBeUndefined(); // (two teams of one: a free-for-all)
    expect(cleanTeams(all, { blue: "a", red: "a", green: "a", purple: "a" })).toBeUndefined(); // (nobody to fight)
    expect(cleanTeams(["blue", "red", "green"], { blue: "a", green: "a", purple: "b" })).toEqual({ blue: "a", green: "a" });
    expect(cleanTeams(["blue", "red", "green"], { blue: "a", purple: "a", red: "b" })).toBeUndefined(); // (the ally's corner is empty)
    expect(cleanTeams(["blue", "red"], { blue: "a", red: "a" })).toBeUndefined(); // (a duel)
    expect(cleanTeams(all, { red: "a", green: "a", purple: "a", blue: "b" })).toEqual({ red: "a", green: "a", purple: "a", blue: "b" });
  });

  it("a duel, a two-player map, an op and Last Stand take no teams", () => {
    expect(createMapWorld("riverlands", { teams: { blue: "a", red: "a" } }).teams).toBeUndefined();
    expect(match({ blue: "a", red: "a" }, { sides: ["blue", "red"] }).teams).toBeUndefined();
    expect(match(TWO, { survival: { difficulty: "easy" } }).teams).toBeUndefined();
  });
});

describe("allies do each other no harm", () => {
  it("standing side by side they never fire, and an enemy is shot at", () => {
    const w = match();
    const at = field(w);
    const a = put(w, "stinger", "blue", at);
    const b = put(w, "stinger", "green", at, 2);
    run(w, 40);
    expect([a.hp, b.hp]).toEqual([UNITS.stinger.hp, UNITS.stinger.hp]);
    expect(findTarget(w, "blue", "both", at.x, at.y, 6)).toBeNull();
    const foe = put(w, "stinger", "red", at, 1, 2);
    run(w, 40);
    expect(foe.hp).toBeLessThan(UNITS.stinger.hp);
  });

  it("an attack order on an ally does nothing, whatever the unit was doing", () => {
    const w = match();
    const at = field(w);
    const a = put(w, "mastodon", "blue", at);
    const b = put(w, "stinger", "green", at, 2);
    run(w, 20, [{ type: "attack", faction: "blue", unitIds: [a.id], targetId: b.id }]);
    expect(b.hp).toBe(UNITS.stinger.hp);
    expect(a.order.type).toBe("idle");
    // (its HQ too)
    run(w, 5, [{ type: "attack", faction: "blue", unitIds: [a.id], targetId: hqOf(w, "green")!.id }]);
    expect(a.order.type).toBe("idle");
  });

  it("splash and every calldown spare an ally and hit an enemy", () => {
    for (const power of ["barrage", "hammer", "emp"] as const) {
      const w = match();
      const at = field(w);
      const ally = put(w, "mastodon", "green", at, -0.7);
      const foe = put(w, "mastodon", "red", at, 0.7);
      // (neither can shoot back: stunned units hold still and fire nothing)
      w.powers.stunned.set(ally.id, 1e9);
      w.powers.stunned.set(foe.id, 1e9);
      w.powers.meter.blue = POWERS.meterMax;
      w.tick = 6000; // (late enough for every power)
      tickFog(w); // (blue has nobody here: green's tank is its eyes)
      if (power === "emp") {
        w.powers.stunned.delete(ally.id);
        w.powers.stunned.delete(foe.id);
      }
      step(w, [{ type: "calldown", faction: "blue", power, x: at.x, y: at.y }]);
      expect(w.powers.active.length, power).toBe(1);
      let stunnedAlly = false, stunnedFoe = false;
      for (let i = 0; i < 80; i++) {
        step(w, []);
        stunnedAlly ||= w.powers.stunned.has(ally.id);
        stunnedFoe ||= w.powers.stunned.has(foe.id);
      }
      if (power === "emp") expect([stunnedAlly, stunnedFoe]).toEqual([false, true]);
      else {
        expect(ally.hp, power).toBe(UNITS.mastodon.hp);
        expect(foe.hp, power).toBeLessThan(UNITS.mastodon.hp);
      }
    }
  });

  it("a Mastodon rolls through an enemy squad, and round an ally's", () => {
    for (const f of ["green", "red"] as const) {
      const w = match();
      const at = field(w);
      const tank = put(w, "mastodon", "blue", at, -2);
      const squad = put(w, "trooper", f, at);
      let crushed = false;
      for (let i = 0; i < 30; i++) {
        step(w, i === 0 ? [{ type: "move", faction: "blue", unitIds: [tank.id], x: at.x + 2, y: at.y }] : []);
        crushed ||= w.fx.some((e) => e.type === "crush" && e.id === squad.id);
      }
      expect(crushed, f).toBe(f === "red");
      if (f === "green") expect(squad.hp).toBe(UNITS.trooper.hp);
    }
  });
});

describe("a team sees as one", () => {
  it("shares what its units and Uplinks light up, and the enemy buildings it found", () => {
    const w = match();
    const red = buildingCenter(hqOf(w, "red")!);
    const green = buildingCenter(hqOf(w, "green")!);
    tickFog(w);
    expect(isVisible(w, "blue", Math.floor(green.x), Math.floor(green.y))).toBe(true);
    expect(isVisible(w, "red", Math.floor(green.x), Math.floor(green.y))).toBe(false);
    put(w, "scout", "green", red);
    tickFog(w);
    expect(isVisible(w, "blue", Math.floor(red.x), Math.floor(red.y))).toBe(true);
    expect([...w.fog.blue.vis]).toEqual([...w.fog.green.vis]);
    expect([...w.fog.blue.known.keys()]).toEqual([...w.fog.green.known.keys()]);
    expect(w.fog.blue.known.has(hqOf(w, "red")!.id)).toBe(true);
    // (an ally's buildings aren't enemy buildings to remember)
    expect([...w.fog.blue.known.values()].some((k) => k.faction === "green")).toBe(false);
  });

  it("an ally close to a hidden Sniper Team shows it to the whole team; an ally's own never hides from it", () => {
    const w = match();
    const at = field(w);
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) setTerrain(w, Math.floor(at.x) + i, Math.floor(at.y) + j, Terrain.Forest);
    const foe = put(w, "sniper", "red", at);
    const ours = put(w, "sniper", "green", at, 1);
    w.tick = 2000;
    expect(concealedFrom(w, "blue", ours)).toBe(false);
    expect(unitSeenBy(w, "blue", ours)).toBe(true);
    expect(concealedFrom(w, "blue", foe)).toBe(false); // (green's team is a tile away)
    w.units.delete(ours.id);
    expect(concealedFrom(w, "blue", foe)).toBe(true);
  });
});

describe("a ceasefire", () => {
  it("lets allies into each other's ground, and neither into an enemy's", () => {
    const w = match(TWO, { mutators: ["ceasefire"] });
    const c = Object.fromEntries(sidesOf(w).map((f) => [f, buildingCenter(hqOf(w, f)!)])) as Record<Faction, { x: number; y: number }>;
    for (const a of sidesOf(w))
      for (const b of sidesOf(w)) {
        expect(openTo(w, a, c[b].x, c[b].y), `${a} at ${b}'s`).toBe(allied(w, a, b));
        expect(beyondLine(w, a, c[b].x, c[b].y) <= 0, `${a} flying to ${b}'s`).toBe(allied(w, a, b));
      }
    // without teams every line stands
    const ffa = match(null, { mutators: ["ceasefire"] });
    expect(openTo(ffa, "blue", c.green.x, c.green.y)).toBe(false);
  });
});

describe("Uplinks and allies", () => {
  const uplink = (teams: Teams | null) => {
    const w = match(teams, { objectives: true });
    const l = w.objectives.uplinks[0]!;
    return { w, l };
  };
  const SECS = (100 / OBJECTIVES.uplink.perUnit) * TICK_RATE;

  it("allies in one ring push together, for the one with more in it", () => {
    const { w, l } = uplink(TWO);
    put(w, "stinger", "blue", l);
    put(w, "stinger", "green", l, 0.8);
    put(w, "stinger", "green", l, -0.8);
    step(w, []);
    expect(l.contested).toBe(false);
    expect([l.bar, l.pushing]).toEqual(["green", "green"]);
    const three = l.progress;
    const alone = uplink(TWO);
    put(alone.w, "stinger", "green", alone.l);
    put(alone.w, "stinger", "green", alone.l, 0.8);
    step(alone.w, []);
    expect(three).toBeGreaterThan(alone.l.progress);
    run(w, SECS);
    expect(l.owner).toBe("green");
  });

  it("an ally can't take a held one, but helps push it back up; an enemy inside freezes it", () => {
    const { w, l } = uplink(TWO);
    l.owner = l.bar = "blue";
    l.progress = 60;
    put(w, "stinger", "green", l);
    run(w, 10);
    expect(l.owner).toBe("blue");
    expect(l.progress).toBeGreaterThan(60 + OBJECTIVES.uplink.settle);
    run(w, SECS);
    expect([l.owner, l.bar, l.progress]).toEqual(["blue", "blue", 100]);
    const foe = put(w, "mastodon", "red", l, 1);
    foe.hp = 1e9;
    step(w, []);
    expect(l.contested).toBe(true);
  });

  it("without teams two sides in a ring freeze it, as ever", () => {
    const { w, l } = uplink(null);
    w.powers.stunned.set(put(w, "stinger", "blue", l).id, 1e9);
    w.powers.stunned.set(put(w, "stinger", "green", l, 1).id, 1e9);
    step(w, []);
    expect(l.contested).toBe(true);
  });
});

describe("the end", () => {
  it("comes when one team is left, and every member has won, the fallen too", () => {
    const w = match();
    raze(w, "blue");
    step(w, []);
    expect(w.winner).toBeNull();
    expect(isOut(w, "blue")).toBe(true);
    raze(w, "red");
    step(w, []);
    expect(w.winner).toBeNull();
    raze(w, "purple");
    step(w, []);
    expect(w.winner).toBe("green");
    expect(sidesOf(w).map((f) => wonBy(w, f))).toEqual([true, false, true, false]);
  });

  it("both enemies in one tick ends it at once; everyone in one tick is a draw", () => {
    const w = match();
    raze(w, "red", "purple");
    step(w, []);
    expect(w.winner).toBe("blue");
    const d = match();
    raze(d, "blue", "red", "green", "purple");
    step(d, []);
    expect(d.winner).toBe("draw");
    expect(wonBy(d, "blue")).toBe(false);
  });

  it("one against three goes on until the last of the three, or the one, falls", () => {
    const three: Teams = { red: "b", green: "b", purple: "b" };
    const w = match(three);
    raze(w, "red", "green");
    step(w, []);
    expect(w.winner).toBeNull();
    const lost = match(three);
    raze(lost, "blue");
    step(lost, []);
    expect(lost.winner).toBe("red");
    expect(wonBy(lost, "purple")).toBe(true);
  });

  it("a resign knocks out one side, not its team", () => {
    const w = match();
    step(w, [{ type: "resign", faction: "red" }]);
    expect(w.winner).toBeNull();
    step(w, [{ type: "resign", faction: "purple" }]);
    expect(wonBy(w, "blue")).toBe(true);
  });
});

describe("records", () => {
  it("rebuild a match with its teams, and one from before with none", () => {
    const rec = {
      v: 1, commit: null, sim: null, created: "", map: "ring-of-fire", mutators: [], seed: 5, round: 10, maxTicks: 60, openers: {},
      seats: Object.fromEntries(["blue", "red", "green", "purple"].map((f) => [f, { player: "ai" }])), frames: "own", turns: [], radio: [], hashes: [], log: [], tick: 20
    };
    expect(replay({ ...rec, teams: TWO } as never).world.teams).toEqual(TWO);
    expect(setupWorld(recordSetup(rec as never)).teams).toBeUndefined();
  });
});



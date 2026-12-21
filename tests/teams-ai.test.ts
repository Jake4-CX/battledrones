import { describe, expect, it } from "vitest";
import { createAiState, tickAi, type AiState } from "../src/sim/ai/commander";
import { planObjectives } from "../src/sim/ai/objectives";
import { UNITS } from "../src/sim/balance";
import { tickFog } from "../src/sim/fog";
import { createMapWorld } from "../src/sim/maps";
import { allied, sidesOf } from "../src/sim/sides";
import { step } from "../src/sim/sim";
import type { Command, Faction, Teams, Unit, World } from "../src/sim/types";
import { buildingCenter, hqOf, spawnUnit } from "../src/sim/world";

// The AI ally (TEAMS.md): never against its own team, there when an ally is raided, and with it on the attack.
const TWO: Teams = { blue: "a", green: "a", red: "b", purple: "b" };
const home = (w: World, f: Faction) => buildingCenter(hqOf(w, f)!);
const near = (p: { x: number; y: number }, q: { x: number; y: number }, r: number) => Math.hypot(p.x - q.x, p.y - q.y) <= r;

function army(w: World, f: Faction, at: { x: number; y: number }, n: number): Unit[] {
  // (toward the middle of the map: open ground outside the base)
  const dx = Math.sign(w.width / 2 - at.x), dy = Math.sign(w.height / 2 - at.y);
  return Array.from({ length: n }, (_, i) => spawnUnit(w, "stinger", f, at.x + dx * (4 + (i % 4)), at.y + dy * (4 + Math.floor(i / 4))));
}
/** One decision pass of green's, late enough for raids and waves. */
function pass(w: World, s: AiState): Command[] {
  w.tick = Math.max(w.tick, 1200);
  s.lastDecisionTick = -1e9;
  tickFog(w);
  return tickAi(w, "green", s);
}
const sentTo = (cmds: Command[], at: { x: number; y: number }, r = 12) =>
  new Set(cmds.flatMap((c) => (c.type === "attackMove" && near(c, at, r) ? c.unitIds : [])));

describe("the AI ally", () => {
  it("comes with much of its army when a raid outguns an ally's base", () => {
    const w = createMapWorld("ring-of-fire", { seed: 3, teams: TWO });
    const mine = army(w, "green", home(w, "green"), 12);
    army(w, "red", home(w, "blue"), 8);
    const s = createAiState("balanced", "normal", 1);
    const sent = sentTo(pass(w, s), home(w, "blue"));
    const value = [...sent].reduce((v, id) => v + UNITS[w.units.get(id)!.kind].cost, 0);
    expect(value).toBeGreaterThanOrEqual(UNITS.stinger.cost * 6);
    expect(value).toBeLessThanOrEqual(UNITS.stinger.cost * mine.length * 0.76);
    expect(s.focus).toBe("red"); // (and its next waves go to the raider)
  });

  it("stays home when nobody needs it, when the ally copes, without the team, or when it's raided itself", () => {
    const go = (teams: Teams | undefined, set: (w: World) => void) => {
      const w = createMapWorld("ring-of-fire", { seed: 3, ...(teams ? { teams } : {}) });
      army(w, "green", home(w, "green"), 12);
      set(w);
      return sentTo(pass(w, createAiState("balanced", "normal", 1)), home(w, "blue")).size;
    };
    expect(go(TWO, () => {})).toBe(0);
    expect(go(TWO, (w) => (army(w, "red", home(w, "blue"), 5), army(w, "blue", home(w, "blue"), 8)))).toBe(0);
    expect(go(undefined, (w) => army(w, "red", home(w, "blue"), 8))).toBe(0);
    expect(go(TWO, (w) => (army(w, "red", home(w, "blue"), 8), army(w, "purple", home(w, "green"), 8)))).toBe(0);
  });

  it("doesn't send the same help twice", () => {
    const w = createMapWorld("ring-of-fire", { seed: 3, teams: TWO });
    army(w, "green", home(w, "green"), 12);
    army(w, "red", home(w, "blue"), 8);
    const s = createAiState("balanced", "normal", 1);
    const first = pass(w, s);
    const sent = sentTo(first, home(w, "blue"));
    for (const id of sent) w.units.get(id)!.order = { type: "attackMove", ...home(w, "blue") };
    expect(sentTo(pass(w, s), home(w, "blue")).size).toBe(0);
  });

  it("joins the enemy its ally is attacking, unless it is in the middle of an attack", () => {
    for (const mode of ["buildup", "assault"] as const) {
      const w = createMapWorld("ring-of-fire", { seed: 3, teams: TWO });
      army(w, "blue", home(w, "red"), 8);
      const s = createAiState("balanced", "normal", 1);
      s.focus = "purple";
      s.focusUntil = 1e9;
      s.mode = mode;
      pass(w, s);
      expect(s.focus, mode).toBe(mode === "buildup" ? "red" : "purple");
    }
  });

  it("leaves an ally's Uplink alone, and one an ally is taking", () => {
    const go = (owner: Faction | null, pushing: Faction | null) => {
      const w = createMapWorld("ring-of-fire", { seed: 3, teams: TWO, objectives: true });
      const h = home(w, "green");
      const l = [...w.objectives.uplinks].sort((a, b) => Math.hypot(a.x - h.x, a.y - h.y) - Math.hypot(b.x - h.x, b.y - h.y))[0]!;
      w.objectives.uplinks = [l];
      Object.assign(l, { owner, bar: owner ?? pushing, pushing, progress: owner ? 100 : pushing ? 40 : 0 });
      const us = army(w, "green", h, 10);
      w.tick = 3000;
      tickFog(w);
      const cmds = planObjectives(w, "green", createAiState("balanced", "normal", 1), {
        mode: "buildup", hqC: h, enemyHqPos: home(w, "red"), guardPoint: h, guardNeed: 0, army: us, used: new Set(), threatened: false
      });
      return cmds.filter((c) => c.type === "attackMove" && near(c, l, 1)).length;
    };
    expect(go("blue", null)).toBe(0);
    expect(go(null, "blue")).toBe(0);
    expect(go("red", null)).toBe(1);
    expect(go(null, null)).toBe(1);
    expect(go("blue", "red")).toBe(1); // (an ally's being taken off it: help hold it)
  });

  it("over a long match no AI ever aims at an ally", () => {
    const w = createMapWorld("ring-of-fire", { seed: 11, teams: TWO, objectives: true });
    const ais = sidesOf(w).map((f, i) => [f, createAiState((["rush", "balanced", "airswarm", "ironclad"] as const)[i]!, "normal", 20 + i)] as const);
    while (!w.winner && w.tick < 4200) {
      const cmds = ais.flatMap(([f, s]) => tickAi(w, f, s));
      for (const c of cmds)
        if (c.type === "attack") {
          const t = w.units.get(c.targetId) ?? w.buildings.get(c.targetId);
          if (t) expect(allied(w, c.faction, t.faction)).toBe(false);
        }
      step(w, cmds);
      for (const e of w.fx)
        if (e.type === "hit") {
          const by = w.units.get(e.attackerId) ?? w.buildings.get(e.attackerId);
          if (by && by.faction !== e.faction) expect(allied(w, by.faction, e.faction)).toBe(false);
        }
    }
    expect(w.factions.blue.stats.unitsLost + w.factions.red.stats.unitsLost).toBeGreaterThan(0);
  }, 60000);
});

describe("the AI ally's help, after the review", () => {
  const two = () => createMapWorld("ring-of-fire", { seed: 3, teams: TWO });

  it("goes in when it has arrived and the raiders stand just out of its reach", () => {
    const w = two();
    const b = home(w, "blue");
    const dx = Math.sign(w.width / 2 - b.x);
    const raid = Array.from({ length: 6 }, (_, i) => spawnUnit(w, "mortar", "red", b.x + dx * 6, b.y - 1 + i * 0.6));
    const ours = Array.from({ length: 10 }, (_, i) => spawnUnit(w, "stinger", "green", b.x - dx * 1, b.y + 2.5 + (i % 5) * 0.8));
    const cmds = pass(w, createAiState("balanced", "normal", 1));
    const sent = sentTo(cmds, raid[0]!, 4);
    expect(ours.filter((u) => sent.has(u.id)).length).toBeGreaterThanOrEqual(8);
  });

  it("sends nobody that can't hit the raiders", () => {
    const w = two();
    const g = home(w, "green");
    const b = home(w, "blue");
    const guns = Array.from({ length: 8 }, (_, i) => spawnUnit(w, "mortar", "green", g.x + 4 + (i % 4), g.y + 4 + (i >> 2)));
    const flak = Array.from({ length: 6 }, (_, i) => spawnUnit(w, "flak-crawler", "green", g.x + 4 + (i % 3), g.y + 7 + Math.floor(i / 3)));
    for (let i = 0; i < 4; i++) spawnUnit(w, "hornet", "red", b.x + 3, b.y - 2 + i);
    const sent = sentTo(pass(w, createAiState("balanced", "normal", 1)), b);
    expect(guns.filter((u) => sent.has(u.id))).toEqual([]);
    expect(flak.some((u) => sent.has(u.id))).toBe(true);
  });

  it("isn't called off any enemy's base, whoever the raider is", () => {
    const w = two();
    const at = army(w, "green", home(w, "purple"), 12);
    army(w, "red", home(w, "blue"), 8);
    const s = createAiState("balanced", "normal", 1);
    s.focus = "purple";
    s.focusUntil = 1e9;
    const sent = sentTo(pass(w, s), home(w, "blue"));
    expect(at.filter((u) => sent.has(u.id))).toEqual([]);
  });
});

import { describe, expect, it } from "vitest";
import { CEASEFIRE, TICK_RATE } from "../src/sim/balance";
import { SEARCH, findPath } from "../src/sim/movement";
import { step } from "../src/sim/sim";
import { createMapWorld } from "../src/sim/maps";
import { Terrain, type Faction, type UnitKind, type World } from "../src/sim/types";
import { createWorld, hqOf, setTerrain, spawnBuilding, spawnUnit } from "../src/sim/world";

// Routes, after the review (ROUTES.md).
const open = (size = 80): World => {
  const w = createWorld(size, size);
  spawnBuilding(w, "hq", "blue", 2, size - 5);
  spawnBuilding(w, "hq", "red", size - 5, 2);
  return w;
};
const yard = (w: World, f: Faction, cx: number, cy: number, half: number) => {
  for (let y = cy - half; y <= cy + half; y++)
    for (let x = cx - half; x <= cx + half; x++) if (Math.max(Math.abs(x - cx), Math.abs(y - cy)) === half) spawnBuilding(w, "sam-site", f, x, y);
};

describe("a target inside a walled yard", () => {
  for (const [kind, half] of [["stinger", 2], ["mastodon", 3], ["rocket-squad", 3], ["sniper", 6], ["mortar", 6], ["mortar", 7], ["stinger", 6]] as [UnitKind, number][])
    it(`a ${kind} coming at ${half} tiles of yard from the corner shoots at it, or at what it can reach`, () => {
      const w = open();
      yard(w, "red", 45, 35, half);
      const target = spawnBuilding(w, "radar", "red", 45, 35);
      target.hp = 1e6;
      const u = spawnUnit(w, kind, "blue", 25.5, 55.5);
      u.order = { type: "attack", targetId: target.id };
      const full = [...w.buildings.values()].reduce((s, b) => s + b.hp, 0);
      for (let i = 0; i < 300; i++) step(w, []);
      expect([...w.buildings.values()].reduce((s, b) => s + b.hp, 0)).toBeLessThan(full);
    });
});

describe("a unit shut in", () => {
  it("and sent far away looks for the nearest spot without combing the map ring by ring", () => {
    const w = open(200);
    yard(w, "blue", 30, 170, 3);
    SEARCH.probes = 0;
    expect(findPath(w, 30.5, 170.5, 180.5, 20.5, "ground", "blue")).not.toBeNull();
    expect(SEARCH.probes).toBeGreaterThan(0);
    expect(SEARCH.probes).toBeLessThan(200 * 200 * 5);
  });
});

describe("following a teammate", () => {
  it("not through a gap to the far side of a wall and back", () => {
    for (const end of [4, 6, 8]) {
      const w = open(90);
      // a wall up the map; its end (or a one-tile gap) `end` tiles below the pair
      for (let y = 10; y < 80; y++) if (end === 4 ? y !== 44 : y < 40 + end) setTerrain(w, 40, y, Terrain.Rock);
      const lead = spawnUnit(w, "stinger", "blue", 38.5, 40.5);
      const us = [lead, spawnUnit(w, "stinger", "blue", 42.5, 40.5)];
      step(w, [{ type: "move", faction: "blue", unitIds: us.map((u) => u.id), x: 58.5, y: 40.5 }]);
      let walked = 0;
      let at = { x: us[1]!.x, y: us[1]!.y };
      for (let i = 0; i < 500; i++) {
        step(w, []);
        walked += Math.hypot(us[1]!.x - at.x, us[1]!.y - at.y);
        at = { x: us[1]!.x, y: us[1]!.y };
      }
      expect(walked, `wall end ${end} away`).toBeLessThan(21);
      for (const u of us) expect(Math.hypot(u.x - 58.5, u.y - 40.5), `wall end ${end} away`).toBeLessThan(3);
    }
  });
});

describe("an attack order given during a ceasefire", () => {
  it("still sends the unit in when it is over, even at a walled-in target", () => {
    const w = createMapWorld("ashlands", { seed: 3, mutators: ["ceasefire"] });
    const hq = hqOf(w, "red")!;
    for (let y = hq.ty - 4; y <= hq.ty + 6; y++)
      for (let x = hq.tx - 4; x <= hq.tx + 6; x++)
        if (x >= 0 && y >= 0 && x < w.width && y < w.height && (x === hq.tx - 4 || x === hq.tx + 6 || y === hq.ty - 4 || y === hq.ty + 6) && w.occupancy[y * w.width + x] === 0) spawnBuilding(w, "sam-site", "red", x, y);
    const me = hqOf(w, "blue")!;
    const u = spawnUnit(w, "stinger", "blue", me.tx + 5, me.ty - 2);
    w.tick = CEASEFIRE.secs * TICK_RATE - 400;
    u.order = { type: "attack", targetId: hq.id };
    for (let i = 0; i < 400; i++) step(w, []);
    const from = Math.hypot(u.x - hq.tx, u.y - hq.ty);
    for (let i = 0; i < 80; i++) step(w, []);
    expect(Math.hypot(u.x - hq.tx, u.y - hq.ty)).toBeLessThan(from - 5);
  });
});

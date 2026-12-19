import { describe, expect, it } from "vitest";
import { GOLIATH, TERRAIN, TICK_RATE, UNITS } from "../src/sim/balance";
import { Controller } from "../src/game/controller";
import { setDownPoint } from "../src/sim/lift";
import { MAPS, closePockets, createMapWorld } from "../src/sim/maps";
import { findPath } from "../src/sim/movement";
import { step } from "../src/sim/sim";
import { Terrain, type Unit, type UnitKind, type World } from "../src/sim/types";
import { createWorld, hqOf, isResource, onHomeLand, passable, regionAt, regionLabels, setTerrain, spawnBuilding, spawnUnit, terrainAt } from "../src/sim/world";

const paint = (w: World, x0: number, y0: number, x1: number, y1: number, t: Terrain) => {
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) setTerrain(w, x, y, t);
};
/** A bare world that doesn't end by itself. */
function bare(size = 48): World {
  const w = createWorld(size, size);
  spawnBuilding(w, "hq", "blue", 1, size - 4);
  spawnBuilding(w, "hq", "red", size - 4, 1);
  return w;
}
const under = (w: World, u: { x: number; y: number }) => terrainAt(w, Math.floor(u.x), Math.floor(u.y));
/** Send `kind` from (4, 20) to (x, y); where it ends up, and whether it was ever in the woods. */
function drive(w: World, kind: UnitKind, x: number, y: number, secs = 60): { u: Unit; inWoods: boolean } {
  const u = spawnUnit(w, kind, "blue", 4.5, 20.5);
  let inWoods = false;
  for (let i = 0; i < secs * TICK_RATE; i++) {
    step(w, i === 0 ? [{ type: "move", faction: "blue", unitIds: [u.id], x, y }] : []);
    inWoods ||= under(w, u) === Terrain.Forest;
  }
  return { u, inWoods };
}

describe("woods", () => {
  it("let squads and aircraft in, and nothing on tracks, wheels or a hover skirt", () => {
    const w = createWorld(12, 12);
    setTerrain(w, 5, 5, Terrain.Forest);
    expect((["ground", "hover", "foot", "air"] as const).map((mc) => passable(w, 5, 5, mc))).toEqual([false, false, true, true]);
    expect(TERRAIN[Terrain.Forest]).toMatchObject({ speed: 0, hoverSpeed: 0, footSpeed: 1, buildable: false });
  });

  for (const kind of ["stinger", "mastodon", "harvester", "lancer", "goliath"] as const)
    it(`a ${kind} goes round them`, () => {
      const w = bare();
      paint(w, 18, 8, 21, 47, Terrain.Forest); // a belt with a way round at the north end
      const { u, inWoods } = drive(w, kind, 34.5, 20.5, 80);
      expect(inWoods).toBe(false);
      expect(Math.hypot(u.x - 34.5, u.y - 20.5)).toBeLessThan(2);
    });

  it("a Trooper Squad walks straight through", () => {
    const w = bare();
    paint(w, 18, 8, 21, 47, Terrain.Forest);
    const { u, inWoods } = drive(w, "trooper", 34.5, 20.5, 60);
    expect(inWoods).toBe(true);
    expect(Math.hypot(u.x - 34.5, u.y - 20.5)).toBeLessThan(2);
  });

  it("a tank sent deep into a big wood stops at its edge, on its own side", () => {
    const w = bare();
    paint(w, 14, 10, 34, 30, Terrain.Forest);
    const { u, inWoods } = drive(w, "stinger", 24.5, 20.5);
    expect(inWoods).toBe(false);
    expect(u.x).toBeGreaterThan(11);
    expect(u.x).toBeLessThan(14);
  });

  it("a crowd can't push a tank in among the trees", () => {
    const w = bare();
    paint(w, 20, 0, 30, 47, Terrain.Forest);
    const us = Array.from({ length: 12 }, (_, i) => spawnUnit(w, "stinger", "blue", 12.5 + (i % 4), 18.5 + Math.floor(i / 4)));
    for (let i = 0; i < 20 * TICK_RATE; i++) {
      step(w, i % 30 === 0 ? [{ type: "move", faction: "blue", unitIds: us.map((u) => u.id), x: 19.5, y: 20.5 }] : []);
      for (const u of us) expect(under(w, u)).not.toBe(Terrain.Forest);
    }
  });

  it("a Goliath dropped over the middle of a wood slides off to open ground, hurt but alive", () => {
    const w = bare();
    paint(w, 14, 10, 34, 30, Terrain.Forest);
    const g = spawnUnit(w, "goliath", "blue", 24.5, 20.5);
    const cs = [0, 1].map((i) => spawnUnit(w, "condor", "blue", 22.5 + 4 * i, 20.5));
    step(w, [{ type: "lift", faction: "blue", unitIds: cs.map((c) => c.id), goliathId: g.id }]);
    for (let i = 0; i < 200 && g.goliath!.lift?.phase !== "carrying"; i++) step(w, []);
    expect(g.goliath!.lift?.phase).toBe("carrying");
    cs[0]!.hp = 0;
    step(w, []);
    expect(w.units.has(g.id)).toBe(true);
    expect(passable(w, Math.floor(g.x), Math.floor(g.y), "ground")).toBe(true);
    expect(UNITS.goliath.hp - g.hp).toBeCloseTo(UNITS.goliath.hp * GOLIATH.lift.dropDamage, -1);
  });

  it("a plane shot down over the middle of a wood leaves a wreck there, for a squad", () => {
    const w = bare();
    paint(w, 10, 6, 38, 34, Terrain.Forest);
    const u = spawnUnit(w, "hornet", "red", 24.5, 20.5);
    u.hp = 0;
    step(w, []);
    expect(w.wrecks).toHaveLength(1);
    expect(under(w, w.wrecks[0]!)).toBe(Terrain.Forest);
  });
});

describe("woods, found by the final review", () => {
  it("a mixed army tapped onto a squad deep in the trees: the tanks go along fighting, the Harvester just drives", () => {
    const w = bare();
    paint(w, 14, 10, 34, 30, Terrain.Forest);
    const foe = spawnUnit(w, "trooper", "red", 24.5, 20.5);
    const mine = (["sniper", "stinger", "harvester"] as const).map((k, i) => spawnUnit(w, k, "blue", 8.5, 18.5 + i * 2));
    const ctrl = new Controller(w);
    ctrl.selectUnits(mine.map((u) => u.id));
    ctrl.tapWorld(foe.x, foe.y, { kind: "enemy", id: foe.id, targetsAir: false });
    step(w, ctrl.drainCommands());
    expect(mine.map((u) => u.order.type)).toEqual(["attack", "attackMove", "move"]);
  });

  it("a carried Goliath sent down in the middle of a big wood is set down at its edge", () => {
    const w = bare();
    paint(w, 10, 6, 38, 34, Terrain.Forest);
    const g = spawnUnit(w, "goliath", "blue", 6.5, 20.5);
    const at = setDownPoint(w, g, 24.5, 20.5)!;
    expect(at).not.toBeNull();
    expect(passable(w, Math.floor(at.x), Math.floor(at.y), "ground")).toBe(true);
    // (over a lake that wide there's still nowhere)
    paint(w, 10, 6, 38, 34, Terrain.Water);
    expect(setDownPoint(w, g, 24.5, 20.5)).toBeNull();
  });

  it("a Goliath killed over the middle of a wood still scatters its scrap, for a squad", () => {
    const w = bare();
    paint(w, 10, 6, 38, 34, Terrain.Forest);
    const g = spawnUnit(w, "goliath", "red", 24.5, 20.5);
    g.hp = 0;
    step(w, []);
    expect(w.wrecks.length).toBeGreaterThan(1);
    for (const r of w.wrecks) expect(under(w, r)).toBe(Terrain.Forest);
  });
});

describe("clearings inside woods", () => {
  it("under 6 tiles they fill with trees; bigger ones stay", () => {
    const w = bare();
    paint(w, 10, 10, 30, 30, Terrain.Forest);
    paint(w, 13, 13, 14, 14, Terrain.Ground);
    paint(w, 20, 20, 23, 21, Terrain.Ground);
    closePockets(w);
    expect([terrainAt(w, 13, 13), terrainAt(w, 14, 14)]).toEqual([Terrain.Forest, Terrain.Forest]);
    expect([terrainAt(w, 20, 20), terrainAt(w, 23, 21)]).toEqual([Terrain.Ground, Terrain.Ground]);
  });

  it("one shut in by rock or water as well is left as it was", () => {
    const w = bare();
    paint(w, 10, 10, 12, 12, Terrain.Rock);
    setTerrain(w, 11, 11, Terrain.Ground);
    closePockets(w);
    expect(terrainAt(w, 11, 11)).toBe(Terrain.Ground);
  });
});

describe("the island map", () => {
  it("counts the woods on a side's own land as home, not as an island", () => {
    const w = createMapWorld("archipelago");
    const hq = hqOf(w, "blue")!;
    const home = regionAt(w, hq.tx + 1, hq.ty + 1, "foot");
    let woods = 0;
    for (let i = 0; i < w.terrain.length; i++) {
      const [x, y] = [i % w.width, Math.floor(i / w.width)];
      if (w.terrain[i] !== Terrain.Forest) continue;
      expect(onHomeLand(w, "blue", x, y)).toBe(regionAt(w, x, y, "foot") === home);
      if (regionAt(w, x, y, "foot") === home) woods++;
    }
    expect(woods).toBeGreaterThan(20);
  });
});

describe("the maps, for vehicles", () => {
  for (const def of MAPS)
    it(`${def.name}: both bases, every field and every Uplink a squad can walk to, a tank can drive to`, () => {
      const w = createMapWorld(def.id, { objectives: true });
      const hqs = [...w.buildings.values()].filter((b) => b.kind === "hq");
      const at = hqOf(w, "blue")!;
      const label = (mc: "ground" | "foot", x: number, y: number) => regionAt(w, x, y, mc);
      const home = { ground: label("ground", at.tx + 1, at.ty + 1), foot: label("foot", at.tx + 1, at.ty + 1) };
      const missed: string[] = [];
      const need = (what: string, x: number, y: number) => {
        if (label("foot", x, y) === home.foot && label("ground", x, y) !== home.ground) missed.push(`${what} ${x},${y}`);
      };
      for (const h of hqs) need("hq", h.tx + 1, h.ty + 1);
      for (const l of w.objectives.uplinks) need("uplink", Math.floor(l.x), Math.floor(l.y));
      for (let i = 0; i < w.terrain.length; i++) if (isResource(w, i)) need("field", i % w.width, Math.floor(i / w.width));
      expect(missed).toEqual([]);
      // no clearing too small to leave: whatever lands in one is stuck
      const size = new Map<number, number>();
      const labels = regionLabels(w, "ground");
      for (let i = 0; i < labels.length; i++) if (labels[i] && label("foot", i % w.width, Math.floor(i / w.width)) === home.foot) size.set(labels[i]!, (size.get(labels[i]!) ?? 0) + 1);
      expect([...size.values()].filter((n) => n < 6)).toEqual([]);
      expect(findPath(w, at.tx + 3.5, at.ty + 1.5, hqs[1]!.tx - 0.5, hqs[1]!.ty + 1.5, "ground", "blue")).not.toBeNull();
    });
});

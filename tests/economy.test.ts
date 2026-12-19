import { describe, expect, it } from "vitest";
import { BUILDINGS, ECONOMY, TICK_RATE, UNITS } from "../src/sim/balance";
import { createSkirmishWorld } from "../src/sim/map";
import { step } from "../src/sim/sim";
import { Terrain } from "../src/sim/types";
import { createWorld, hqOf, isResource, setTerrain, spawnBuilding, spawnUnit, terrainAt } from "../src/sim/world";

describe("skirmish map", () => {
  it("has an HQ and a starting harvester per faction, and stocked scrap fields", () => {
    const w = createSkirmishWorld();
    expect(hqOf(w, "blue")).not.toBeNull();
    expect(hqOf(w, "red")).not.toBeNull();
    const units = [...w.units.values()];
    expect(units.filter((u) => u.faction === "blue" && u.kind === "harvester")).toHaveLength(1);
    expect(units.filter((u) => u.faction === "red" && u.kind === "harvester")).toHaveLength(1);
    let scrapTiles = 0;
    for (let ty = 0; ty < w.height; ty++)
      for (let tx = 0; tx < w.width; tx++)
        if (terrainAt(w, tx, ty) === Terrain.Scrap) {
          scrapTiles++;
          expect(w.scrap[ty * w.width + tx]).toBe(ECONOMY.scrapPerTile);
        }
    expect(scrapTiles).toBeGreaterThan(10);
    expect(w.factions.blue.scrap).toBe(ECONOMY.startingScrap);
  });
});

describe("building construction (place-first sites)", () => {
  it("deducts cost on placing, builds where it stands, and finishes", () => {
    const w = createSkirmishWorld();
    // Near the blue HQ (HQ at 4,40 size 3), clear of the starting harvester.
    step(w, [{ type: "build", faction: "blue", building: "fab-plant", tx: 8, ty: 44 }]);
    expect(w.factions.blue.scrap).toBe(ECONOMY.startingScrap - BUILDINGS["fab-plant"].cost);
    const placed = [...w.buildings.values()].find((b) => b.kind === "fab-plant");
    expect(placed?.faction).toBe("blue");
    expect(placed?.site).toBeDefined();

    for (let i = 0; i < BUILDINGS["fab-plant"].buildTime * TICK_RATE; i++) step(w, []);
    expect(placed?.site).toBeUndefined();
  });

  it("rejects placement out of radius, overlapping, or on a parked unit", () => {
    const w = createSkirmishWorld();
    const before = w.buildings.size;
    // far from any friendly building
    step(w, [{ type: "build", faction: "blue", building: "turret", tx: 30, ty: 10 }]);
    // overlapping own HQ footprint
    step(w, [{ type: "build", faction: "blue", building: "turret", tx: 5, ty: 41 }]);
    // blocked by a ground unit standing in the footprint (starting harvester)
    step(w, [{ type: "build", faction: "blue", building: "turret", tx: 8, ty: 41 }]);
    expect(w.buildings.size).toBe(before);
    expect(w.factions.blue.scrap).toBeGreaterThanOrEqual(ECONOMY.startingScrap);
    step(w, [{ type: "build", faction: "blue", building: "turret", tx: 8, ty: 44 }]);
    expect(w.buildings.size).toBe(before + 1);
  });

  it("rejects construction it cannot afford", () => {
    const w = createSkirmishWorld();
    w.factions.blue.scrap = 100;
    step(w, [{ type: "build", faction: "blue", building: "airpad", tx: 8, ty: 44 }]);
    expect([...w.buildings.values()].some((b) => b.kind === "airpad")).toBe(false);
    expect(w.factions.blue.scrap).toBe(100);
  });
});

describe("unit production", () => {
  it("queues at a building, deducts cost, spawns next to it after build time", () => {
    const w = createSkirmishWorld();
    const hq = hqOf(w, "blue")!;
    const unitsBefore = w.units.size;
    step(w, [{ type: "produce", faction: "blue", buildingId: hq.id, unit: "harvester" }]);
    expect(w.factions.blue.scrap).toBe(ECONOMY.startingScrap - UNITS.harvester.cost);
    expect(hq.queue).toHaveLength(1);

    for (let i = 0; i < UNITS.harvester.buildTime * TICK_RATE + 1; i++) step(w, []);
    expect(hq.queue).toHaveLength(0);
    expect(w.units.size).toBe(unitsBefore + 1);
    const spawned = [...w.units.values()].at(-1)!;
    expect(spawned.kind).toBe("harvester");
    // spawned adjacent to the HQ footprint
    expect(Math.abs(spawned.x - 5.5)).toBeLessThan(6);
    expect(Math.abs(spawned.y - 41.5)).toBeLessThan(6);
  });

  it("rejects producing a unit at the wrong building type", () => {
    const w = createSkirmishWorld();
    const hq = hqOf(w, "blue")!;
    step(w, [{ type: "produce", faction: "blue", buildingId: hq.id, unit: "wasp" }]);
    expect(hq.queue).toHaveLength(0);
    expect(w.factions.blue.scrap).toBe(ECONOMY.startingScrap);
  });

  it("builds the queue strictly in order", () => {
    const w = createSkirmishWorld();
    w.factions.blue.scrap = 1000;
    const hq = hqOf(w, "blue")!;
    step(w, [
      { type: "produce", faction: "blue", buildingId: hq.id, unit: "harvester" },
      { type: "produce", faction: "blue", buildingId: hq.id, unit: "harvester" }
    ]);
    expect(hq.queue).toHaveLength(2);
    for (let i = 0; i < UNITS.harvester.buildTime * TICK_RATE + 1; i++) step(w, []);
    expect(hq.queue).toHaveLength(1); // only the head ticks down
  });
});

describe("win condition", () => {
  it("declares the winner when an HQ dies", () => {
    const w = createWorld(16, 16);
    spawnBuilding(w, "hq", "blue", 2, 2);
    const redHq = spawnBuilding(w, "hq", "red", 10, 10);
    redHq.hp = 1;
    step(w, []);
    expect(w.winner).toBeNull(); // nothing damaged it
    redHq.hp = 0;
    step(w, []);
    expect(w.winner).toBe("blue");
  });
});

describe("fields keep every scrap", () => {
  /** One Harvester by the HQ and one tile of `t` beside it, mined until the Harvester has nothing left to do. */
  function mineOut(t: Terrain, left?: number) {
    const w = createWorld(24, 24);
    spawnBuilding(w, "hq", "blue", 4, 10);
    spawnBuilding(w, "hq", "red", 20, 20);
    setTerrain(w, 9, 11, t);
    const i = 11 * w.width + 9;
    if (left !== undefined) w.scrap[i] = left;
    const h = spawnUnit(w, "harvester", "blue", 8.5, 11.5);
    step(w, [{ type: "harvest", faction: "blue", unitIds: [h.id], x: 9.5, y: 11.5 }]);
    for (let n = 0; n < 4000 && h.order.type !== "idle"; n++) step(w, []);
    return { w, h, i, got: w.factions.blue.stats.scrapHarvested };
  }

  it("a tile yields all it holds", () => {
    expect(mineOut(Terrain.Scrap).got).toBeGreaterThan(ECONOMY.scrapPerTile - 1);
    expect(mineOut(Terrain.Scrap).got).toBeLessThanOrEqual(ECONOMY.scrapPerTile + 1e-6);
    const crystal = ECONOMY.crystalPerTile * ECONOMY.crystalValue;
    expect(mineOut(Terrain.Crystal).got).toBeGreaterThan(crystal - 1);
    expect(mineOut(Terrain.Crystal).got).toBeLessThanOrEqual(crystal + 1e-6);
  });

  it("the last crumb counts as empty: the tile is done with, and nobody waits on it", () => {
    const { w, h, i } = mineOut(Terrain.Scrap, 100.3);
    expect(w.scrap[i]).toBe(0);
    expect(isResource(w, i)).toBe(false);
    expect(h.order.type).toBe("idle");
    expect(h.cargo).toBe(0);
  });
});

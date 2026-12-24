/** Who is near, without looking at the whole army (SPEED.md): the same answers as going through everybody. */
import { afterEach, describe, expect, it } from "vitest";
import { BUILDINGS, UNITS } from "../src/sim/balance";
import { NEAR, buildingsNear, closeNear, movedNear, openNear, unitsNear } from "../src/sim/near";
import type { Building, BuildingKind, Unit, UnitKind, World } from "../src/sim/types";
import { createWorld, distToBuilding, spawnBuilding, spawnUnit } from "../src/sim/world";

/** A repeatable 0..1. */
function dice(seed: number): () => number {
  let s = seed;
  return () => ((s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff) / 0x7fffffff);
}
const KINDS = Object.keys(UNITS) as UnitKind[], HOUSES = Object.keys(BUILDINGS) as BuildingKind[];
function field(size: number, units: number, buildings: number, seed = 7): { w: World; roll: () => number } {
  const w = createWorld(size, size), roll = dice(seed);
  for (let i = 0; i < units; i++) spawnUnit(w, KINDS[i % KINDS.length]!, i % 2 ? "red" : "blue", roll() * size, roll() * size);
  for (let i = 0; i < buildings; i++) spawnBuilding(w, HOUSES[i % HOUSES.length]!, i % 3 ? "red" : "blue", Math.floor(roll() * (size - 5)), Math.floor(roll() * (size - 5)));
  return { w, roll };
}
/** It holds everybody within reach, and they and whoever else is in it come in the world's order. */
function right(w: World, x: number, y: number, r: number): void {
  const got = [...unitsNear(w, x, y, r)], all = [...w.units.values()];
  for (const u of all) if (Math.hypot(u.x - x, u.y - y) <= r) expect(got, `${u.id} at ${u.x},${u.y} from ${x},${y} within ${r}`).toContain(u);
  expect(got).toEqual(all.filter((u) => got.includes(u)));
  const near = [...buildingsNear(w, x, y, r)], every = [...w.buildings.values()];
  for (const b of every) if (distToBuilding(b, x, y) <= r) expect(near, `${b.kind} at ${b.tx},${b.ty} from ${x},${y} within ${r}`).toContain(b);
  expect(near).toEqual(every.filter((b) => near.includes(b)));
}
const ids = (l: Iterable<Unit | Building>) => [...l].map((e) => e.id);

afterEach(() => {
  closeNear();
  NEAR.on = true;
});

describe("who is near", () => {
  it.each([[250, 400, 160], [64, 150, 60], [41, 30, 9]])("nobody in reach is missed, in the world's order (%i tiles, %i units, %i buildings)", (size, units, buildings) => {
    const { w, roll } = field(size, units, buildings);
    openNear(w);
    for (let i = 0; i < 300; i++) right(w, roll() * size, roll() * size, [0.5, 0.9, 2, 5, 9.5, 14][i % 6]!);
    // (the edge of the map, off it, and exactly on the lines between squares)
    for (const at of [0, size, -3, size + 3, 4, 8, 8.0000001, 7.9999999]) for (const r of [0, 1, 4, 8]) right(w, at, at, r);
  });

  it("looks at far fewer than everybody", () => {
    const { w } = field(250, 400, 0);
    openNear(w);
    NEAR.looked = 0;
    expect(ids(unitsNear(w, 125, 125, 8)).length).toBeLessThan(20);
    expect(NEAR.looked).toBeLessThan(20);
    closeNear();
    unitsNear(w, 125, 125, 8);
    expect(NEAR.looked).toBeGreaterThanOrEqual(400);
  });

  it("knows a unit that has moved, once told", () => {
    const { w, roll } = field(64, 120, 0);
    openNear(w);
    for (let round = 0; round < 20; round++) {
      for (const u of w.units.values()) {
        if (roll() < 0.5) continue;
        u.x = Math.min(64, Math.max(0, u.x + (roll() - 0.5) * 6));
        u.y = Math.min(64, Math.max(0, u.y + (roll() - 0.5) * 6));
        movedNear(w, u);
      }
      for (let i = 0; i < 20; i++) right(w, roll() * 64, roll() * 64, roll() * 10);
    }
  });

  it("only those after somebody, when asked", () => {
    const { w } = field(40, 60, 0);
    const all = [...w.units.values()], after = all[20]!;
    const rest = all.slice(21).filter((u) => Math.hypot(u.x - after.x, u.y - after.y) <= 12);
    for (const open of [true, false]) {
      if (open) openNear(w);
      else closeNear();
      const got = [...unitsNear(w, after.x, after.y, 12, after)];
      for (const u of rest) expect(got).toContain(u);
      expect(got).toEqual(all.slice(21).filter((u) => got.includes(u)));
    }
  });

  it("goes by the world's order, not by number: a squad put back is last", () => {
    const w = createWorld(20, 20);
    const [a, b, c] = [1, 2, 3].map((i) => spawnUnit(w, "trooper", "blue", 5 + i / 10, 5));
    w.units.delete(a!.id);
    w.units.set(a!.id, a!);
    openNear(w);
    expect(ids(unitsNear(w, 5, 5, 2))).toEqual([b!.id, c!.id, a!.id]);
  });

  it("closed, switched off or asked about another world, it gives everybody", () => {
    const { w } = field(64, 50, 20), other = field(64, 40, 10, 9).w;
    const everybody = () => {
      expect(ids(unitsNear(w, 1, 1, 0.1))).toEqual([...w.units.keys()]);
      expect(ids(buildingsNear(w, 1, 1, 0.1))).toEqual([...w.buildings.keys()]);
    };
    everybody();
    openNear(other);
    everybody();
    movedNear(w, [...w.units.values()][0]!); // (no trouble)
    openNear(w);
    expect(ids(unitsNear(w, 1, 1, 0.1)).length).toBeLessThan(10);
    closeNear();
    everybody();
    NEAR.on = false;
    openNear(w);
    everybody();
  });

  it("somebody who came or went meanwhile: it gives everybody again rather than leave them out", () => {
    const { w } = field(64, 50, 20);
    openNear(w);
    const late = spawnUnit(w, "tank" in UNITS ? ("tank" as UnitKind) : KINDS[0]!, "blue", 60, 60);
    expect(ids(unitsNear(w, 1, 1, 0.1))).toContain(late.id);
  });
});

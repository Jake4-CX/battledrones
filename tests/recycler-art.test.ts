import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { buildingDef } from "../src/game/three/models";
import { turnsRotors } from "../src/game/render/entities";
import { spawnBuilding, createWorld } from "../src/sim/world";

const box = (g: THREE.BufferGeometry) => {
  g.computeBoundingBox();
  return g.boundingBox!;
};

describe("the Recycler's model", () => {
  for (const f of ["blue", "red", "green", "purple"] as const)
    it(`stands on its 2×2 footprint, in ${f}`, () => {
      const d = buildingDef("recycler", f);
      const b = box(d.hull);
      for (const v of [b.min.x, b.min.z]) expect(v).toBeGreaterThanOrEqual(-1);
      for (const v of [b.max.x, b.max.z]) expect(v).toBeLessThanOrEqual(1);
      expect(b.min.y).toBeGreaterThanOrEqual(-0.01);
      expect(b.max.y).toBeLessThanOrEqual(d.height + 0.02);
      expect(b.max.y).toBeGreaterThan(1);
    });

  it("has two rollers turning into each other, down inside its hopper, and steam from the top of its chimney", () => {
    const d = buildingDef("recycler", "blue");
    expect(d.rotors).toHaveLength(2);
    expect(Math.sign(d.rotors[0]!.speed)).toBe(-Math.sign(d.rotors[1]!.speed));
    const hull = box(d.hull);
    for (const r of d.rotors) {
      const b = box(r.geo).clone().translate(new THREE.Vector3(...r.at));
      expect(hull.containsBox(b)).toBe(true);
    }
    // (they don't grind each other)
    const [l, r] = d.rotors.map((x) => x.at[0]).sort((a, b) => a - b) as [number, number];
    expect(r - l).toBeGreaterThan(0.22);
    expect(d.stack![1]).toBeCloseTo(hull.max.y, 1);
  });

  it("isn't the Depot's", () => {
    expect(buildingDef("recycler", "blue").hull).not.toBe(buildingDef("depot", "blue").hull);
    expect(buildingDef("depot", "blue").rotors).toHaveLength(0);
  });
});

describe("when a building's machinery runs", () => {
  it("finished, in sight and not under an EMP", () => {
    const w = createWorld(24, 24);
    const b = spawnBuilding(w, "recycler", "blue", 5, 5);
    expect(turnsRotors(w, b, true)).toBe(true);
    expect(turnsRotors(w, b, false)).toBe(false);
    w.powers.stunned.set(b.id, w.tick + 10);
    expect(turnsRotors(w, b, true)).toBe(false);
    w.powers.stunned.clear();
    b.site = { built: 3, placed: 0 };
    expect(turnsRotors(w, b, true)).toBe(false);
  });
});

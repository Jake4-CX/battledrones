import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { buildingDef, instance, reskin, unitDef, unitScale, type ModelDef } from "../src/game/three/models";
import { SquadRig } from "../src/game/three/infantry";
import { BUILDINGS, UNITS } from "../src/sim/balance";
import type { BuildingKind, UnitKind } from "../src/sim/types";
import { trackOf } from "../src/sim/upgrades";

// Upgrade levels you can see (VISIBLE-LEVELS.md): a level changes the model itself.
const UNITS_DONE = (Object.keys(UNITS) as UnitKind[]).filter((k) => trackOf(k));
const BUILDINGS_DONE = (Object.keys(BUILDINGS) as BuildingKind[]).filter((k) => trackOf(k) && k !== "hq");

const box = (g: THREE.BufferGeometry) => {
  g.computeBoundingBox();
  return g.boundingBox!;
};
const tris = (d: ModelDef) => [d.hull, d.turret, ...Object.values(d.parts ?? {}).map((p) => p.geo)].reduce((n, g) => n + (g ? g.attributes.position!.count / 3 : 0), 0);
const levels = [0, 1, 2, 3];

describe("a unit's upgrade level shows on its model", () => {
  for (const kind of UNITS_DONE) {
    it(`${kind}: every level adds to the last, with the same moving parts in the same places`, () => {
      const defs = levels.map((l) => unitDef(kind, "blue", l));
      for (const l of [1, 2, 3]) {
        expect(tris(defs[l]!)).toBeGreaterThan(tris(defs[l - 1]!));
        expect(!!defs[l]!.turret).toBe(!!defs[0]!.turret);
        expect(defs[l]!.mount).toEqual(defs[0]!.mount);
        expect(defs[l]!.rotors.map((r) => r.at)).toEqual(defs[0]!.rotors.map((r) => r.at));
        expect(Object.entries(defs[l]!.parts ?? {}).map(([k, p]) => [k, p.at])).toEqual(Object.entries(defs[0]!.parts ?? {}).map(([k, p]) => [k, p.at]));
        expect(defs[l]!.ramp?.hinge).toEqual(defs[0]!.ramp?.hinge);
        expect(!!defs[l]!.cargo).toBe(!!defs[0]!.cargo);
      }
    });
    it(`${kind}: a level never makes it spill far past its size`, () => {
      const size = (l: number) => {
        const s = box(unitDef(kind, "blue", l).hull).getSize(new THREE.Vector3());
        return Math.max(s.x, s.z);
      };
      expect(size(3)).toBeLessThan(size(0) * 1.2);
    });
  }
  it("is cheap: a Lv 3 is under three times the triangles of a Lv 0", () => {
    for (const kind of UNITS_DONE) expect(tris(unitDef(kind, "blue", 3))).toBeLessThan(tris(unitDef(kind, "blue", 0)) * 3);
  });
  it("keeps one scale per kind: the hull doesn't shrink as it gains armour", () => {
    const s = unitScale("stinger");
    unitDef("stinger", "blue", 3);
    expect(unitScale("stinger")).toBe(s);
  });
});

describe("a building's upgrade level shows on its model", () => {
  for (const kind of BUILDINGS_DONE)
    it(`${kind}: every level adds to the last, on its footprint, with the same moving parts`, () => {
      const half = BUILDINGS[kind].size / 2 + 1e-6;
      const defs = levels.map((l) => buildingDef(kind, "blue", l));
      for (const l of [1, 2, 3]) {
        const d = defs[l]!;
        expect(tris(d)).toBeGreaterThan(tris(defs[l - 1]!));
        expect(tris(d)).toBeLessThan(tris(defs[0]!) * 3);
        expect(d.mount).toEqual(defs[0]!.mount);
        expect(d.stack).toEqual(defs[0]!.stack);
        expect(d.rotors.map((r) => r.at)).toEqual(defs[0]!.rotors.map((r) => r.at));
        const b = box(d.hull);
        for (const a of ["x", "z"] as const) {
          expect(b.max[a]).toBeLessThanOrEqual(half);
          expect(b.min[a]).toBeGreaterThanOrEqual(-half);
        }
      }
    });
});

describe("the HQ grows with its level", () => {
  const defs = [0, 1, 2].map((l) => buildingDef("hq", "blue", l));
  it("stands taller each level, on the same footprint", () => {
    for (const l of [1, 2]) {
      expect(defs[l]!.height).toBeGreaterThan(defs[l - 1]!.height + 0.2);
      for (const a of ["x", "z"] as const) {
        expect(box(defs[l]!.hull).max[a]).toBeLessThanOrEqual(box(defs[0]!.hull).max[a] + 1e-6);
        expect(box(defs[l]!.hull).min[a]).toBeGreaterThanOrEqual(box(defs[0]!.hull).min[a] - 1e-6);
      }
    }
  });
  it("says how tall it is, for the bars over it", () => {
    for (const d of defs) expect(Math.abs(box(d.hull).max.y - d.height)).toBeLessThan(0.1);
  });
});

describe("changing level in place", () => {
  it("reskin swaps a model's shapes and leaves the instance standing", () => {
    const m = instance(unitDef("stinger", "red"));
    const { root, turret } = m;
    const to = unitDef("stinger", "red", 2);
    reskin(m, to);
    expect(m.def).toBe(to);
    expect(m.root).toBe(root);
    expect(m.turret).toBe(turret);
    expect((m.body.children[0] as THREE.Mesh).geometry).toBe(to.hull);
    expect((turret!.children[0] as THREE.Mesh).geometry).toBe(to.turret);
  });
  it("a squad changes its robots' gear without losing its pose", () => {
    const rig = new SquadRig("trooper", "blue", 1);
    const before = rig.mesh.geometry;
    const bones = rig.mesh.skeleton;
    rig.setLevel(3);
    expect(rig.mesh.geometry).not.toBe(before);
    expect(rig.mesh.skeleton).toBe(bones);
    expect(rig.mesh.geometry.attributes.position!.count).toBeGreaterThan(before.attributes.position!.count);
  });
});

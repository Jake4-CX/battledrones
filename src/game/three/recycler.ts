/**
 * The Recycler (RECYCLER.md): a scrap-recycling plant. Seen from above, west
 * to east: an open hopper with two toothed rollers turning in it, a belt up
 * to a furnace with a glowing crown and mouth, and its chimney; in front, the
 * pressed cubes it turns out, and the three chasing arrows on the roof of its
 * works. The open pit, the arrows and the cubes are what tell it from the
 * Depot's silos and the Tech Lab's dome.
 */
import type * as THREE from "three";
import { ModelBuilder, type Vec3 } from "./builder";
import { AMBER, GM, GM_D, GM_L, HAZ, HAZ_D, PLATE, TRACK, WHITE, type ModelDef, type Team } from "./models";

const RUST = 0x8a5a34;
const BRASS = 0xc09a4e;
const STEEL = 0x8b949d;
const SCRAP = [RUST, BRASS, STEEL, 0x6e5a40, 0x9a7a44];
const PIT = 0x101113;
const HEAT = 0xff7a1c;

/** The hopper's centre, and where its rollers sit in it (x from the centre, height). */
const HOPPER: Vec3 = [-0.46, 0, -0.34];
const ROLL = { x: 0.155, y: 0.62, r: 0.11, len: 0.6 };

/** A roller along Z about its own axis: a shaft with rows of teeth, each row a step round from the last. */
function roller(): THREE.BufferGeometry {
  const b = new ModelBuilder({ grade: 0.1 });
  b.tube(ROLL.r, ROLL.len, 10, [0, 0, 0], GM_L);
  b.tube(ROLL.r * 0.45, ROLL.len + 0.1, 8, [0, 0, 0], GM_D);
  const rows = 6;
  for (let i = 0; i < rows; i++) {
    const z = (i / (rows - 1) - 0.5) * (ROLL.len - 0.1);
    b.tube(ROLL.r + 0.012, 0.03, 10, [0, 0, z], GM_D);
    for (let k = 0; k < 4; k++) {
      const a = (k / 4) * Math.PI * 2 + i * 0.5;
      const r = ROLL.r + 0.022;
      b.box(0.05, 0.05, 0.05, [Math.cos(a) * r, Math.sin(a) * r, z], k % 2 ? HAZ : STEEL, { rot: [0, 0, a + Math.PI / 4] });
    }
  }
  return b.build();
}

/** The three chasing arrows, flat on a roof at `at`, `s` across. */
function arrows(b: ModelBuilder, at: Vec3, s: number, hex: number): void {
  const turn = (x: number, z: number, a: number): [number, number] => [x * Math.cos(a) - z * Math.sin(a), x * Math.sin(a) + z * Math.cos(a)];
  for (let k = 0; k < 3; k++) {
    const a = (k / 3) * Math.PI * 2;
    // (along one side of the triangle: a bar, then the head that chases the next)
    const bar: [number, number][] = [[-0.3, -0.4], [0.1, -0.4], [0.1, -0.22], [-0.2, -0.22]];
    const head: [number, number][] = [[0.1, -0.5], [0.4, -0.31], [0.1, -0.12]];
    for (const shape of [bar, head]) b.prism(shape.map(([x, z]) => turn(x * s, z * s, a)), 0.014, at, hex, { glow: 0.25 });
  }
}

/** The model at upgrade level `lv` (what a level adds: models.ts UnitBuilder). */
export function recyclerModel(t: Team, lv = 0): ModelDef {
  const b = new ModelBuilder({ grade: 0.22, ao: [0.3, 0.38] });
  const light = (at: Vec3, s = 0.045) => b.box(s, s * 0.8, s, at, AMBER, { glow: 1 });
  b.block(1.92, 0.12, 1.92, [0, 0.06, 0], GM_D, { taper: 0.03, bevel: 0.03 });
  for (let i = 0; i < 10; i++) b.box(0.17, 0.02, 0.06, [-0.8 + i * 0.178, 0.125, 0.9], i % 2 ? HAZ_D : HAZ);

  // the shredder: a squat block, then a hopper flaring open over the rollers, team-painted lip
  const [hx, , hz] = HOPPER;
  b.block(0.86, 0.36, 0.9, [hx, 0.3, hz], GM, { bevel: 0.03 });
  b.box(0.66, 0.02, 0.7, [hx, 0.49, hz], PIT);
  for (const sx of [-1, 1]) {
    b.box(0.045, 0.34, 0.94, [hx + sx * 0.385, 0.64, hz], GM, { rot: [0, 0, -sx * 0.28] });
    b.block(0.07, 0.05, 1.02, [hx + sx * 0.44, 0.815, hz], t.main, { bevel: 0.015, edge: 1.4 });
  }
  for (const sz of [-1, 1]) {
    b.box(0.82, 0.34, 0.045, [hx, 0.64, hz + sz * 0.405], GM, { rot: [sz * 0.28, 0, 0] });
    b.block(0.95, 0.05, 0.07, [hx, 0.815, hz + sz * 0.475], t.main, { bevel: 0.015, edge: 1.4 });
  }
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) b.block(0.1, 0.09, 0.1, [hx + sx * 0.44, 0.815, hz + sz * 0.475], GM_L, { bevel: 0.02 });
  // scrap waiting at the back of it, and between the rollers
  const heap: [number, number, number, number][] = [
    [-0.24, 0.74, -0.31, 0.085], [-0.06, 0.78, -0.33, 0.1], [0.14, 0.75, -0.3, 0.09], [0.27, 0.73, -0.34, 0.07],
    [-0.31, 0.72, 0.3, 0.06], [0.3, 0.72, 0.27, 0.06], [0.0, 0.7, 0.1, 0.045], [0.02, 0.7, -0.12, 0.05]
  ];
  heap.forEach(([x, y, z, s], i) =>
    b.box(s * 1.7, s, s * 1.4, [hx + x, y, hz + z], SCRAP[i % SCRAP.length]!, { rot: [i * 0.7, i * 1.1, 0.3 + i * 0.5] })
  );

  // the furnace: a banded drum with a glowing crown, its mouth open to the front
  const fx = 0.46;
  const fz = -0.4;
  b.drum(0.4, 0.36, 0.66, 12, [fx, 0.45, fz], GM, { bevel: 0.04 });
  b.cyl(0.405, 0.405, 0.09, 12, [fx, 0.62, fz], t.main);
  b.cyl(0.41, 0.41, 0.05, 12, [fx, 0.2, fz], GM_D);
  b.cyl(0.27, 0.31, 0.06, 12, [fx, 0.8, fz], GM_D);
  b.cyl(0.215, 0.215, 0.02, 12, [fx, 0.835, fz], HEAT, { glow: 1 });
  b.torus(0.225, 0.03, [fx, 0.84, fz], GM_L, { rot: [Math.PI / 2, 0, 0], seg: 16 });
  for (const a of [0, Math.PI / 2]) b.box(0.44, 0.02, 0.035, [fx, 0.855, fz], GM_D, { rot: [0, a + Math.PI / 4, 0] });
  b.block(0.34, 0.3, 0.14, [fx, 0.3, fz + 0.4], GM_D, { bevel: 0.02 });
  b.box(0.24, 0.17, 0.02, [fx, 0.29, fz + 0.475], HEAT, { glow: 1 });
  for (const x of [-0.06, 0.06]) b.box(0.02, 0.18, 0.03, [fx + x, 0.29, fz + 0.48], GM_D);
  // the belt up to it from the shredder, scrap riding it
  b.box(0.42, 0.05, 0.24, [0.05, 0.66, hz - 0.12], TRACK, { rot: [0, 0, 0.42] });
  for (const z of [-0.13, 0.13]) b.box(0.44, 0.07, 0.025, [0.05, 0.665, hz - 0.12 + z], HAZ, { rot: [0, 0, 0.42] });
  b.box(0.07, 0.06, 0.08, [-0.02, 0.69, hz - 0.12], RUST, { rot: [0.3, 0.4, 0.4] });
  b.box(0.06, 0.05, 0.07, [0.12, 0.755, hz - 0.1], BRASS, { rot: [0.1, 1.1, 0.4] });
  // the chimney, team-banded, a lamp at its lip
  const cx = 0.8;
  const cz = -0.82;
  b.cyl(0.085, 0.115, 1.2, 10, [cx, 0.72, cz], GM_L);
  b.cyl(0.1, 0.1, 0.1, 10, [cx, 1.1, cz], t.main);
  b.cyl(0.105, 0.095, 0.06, 10, [cx, 1.32, cz], GM_D);
  b.cyl(0.07, 0.07, 0.01, 10, [cx, 1.352, cz], PIT);
  light([cx, 1.24, cz + 0.1], 0.035);

  // the works in front of the hopper, the three arrows on its roof
  b.block(0.86, 0.28, 0.62, [hx, 0.26, 0.5], GM, { bevel: 0.03 });
  b.block(0.8, 0.03, 0.56, [hx, 0.41, 0.5], t.main, { bevel: 0.012, edge: 1.3 });
  arrows(b, [hx, 0.43, 0.515], 0.56, WHITE);
  b.box(0.3, 0.12, 0.02, [hx - 0.2, 0.25, 0.815], PIT);
  b.box(0.26, 0.03, 0.025, [hx - 0.2, 0.325, 0.818], AMBER, { glow: 0.9 });

  // what comes out: pressed cubes, strapped, stacked on a pallet
  b.block(0.8, 0.04, 0.6, [0.46, 0.14, 0.5], GM_L, { bevel: 0.01 });
  const c = 0.2;
  const cube = (x: number, y: number, z: number, hex: number, turn: number) => {
    b.block(c, c, c, [x, y, z], hex, { rot: [0, turn, 0], bevel: 0.02, edge: 1.35 });
    b.box(c + 0.008, 0.03, c + 0.008, [x, y, z], GM_D, { rot: [0, turn, 0] });
    b.box(0.03, c + 0.008, c + 0.008, [x, y, z], HAZ, { rot: [0, turn, 0] });
  };
  const row = 0.16 + c / 2;
  cube(0.2, row, 0.4, RUST, 0.06);
  cube(0.44, row, 0.38, STEEL, -0.05);
  cube(0.69, row, 0.41, BRASS, 0.08);
  cube(0.3, row, 0.65, BRASS, -0.08);
  cube(0.58, row, 0.66, RUST, 0.04);
  cube(0.33, row + c, 0.41, BRASS, 0.12);
  cube(0.57, row + c, 0.43, STEEL, -0.1);
  light([0.88, 0.14, 0.78], 0.05);
  light([-0.88, 0.14, 0.86], 0.05);

  // pale marks on the hopper's lip and the furnace's band
  if (lv >= 1) {
    for (const sx of [-1, 1]) for (const z of [-0.24, 0.24]) b.block(0.072, 0.014, 0.2, [hx + sx * 0.44, 0.842, hz + z], t.light, { bevel: 0.004 });
    b.cyl(0.41, 0.41, 0.03, 12, [fx, 0.62, fz], t.light);
  }
  // buttresses up the shredder and round the furnace, a parapet round the works' roof
  if (lv >= 2) {
    for (const z of [-0.3, 0, 0.3]) b.block(0.09, 0.5, 0.14, [hx - 0.45, 0.36, hz + z], PLATE, { bevel: 0.03, edge: 1.2 });
    for (const a of [-0.5, 0.35, 1.2, 2.05]) b.block(0.16, 0.62, 0.1, [fx + Math.cos(a) * 0.4, 0.43, fz - Math.sin(a) * 0.4], PLATE, { rot: [0, a + Math.PI / 2, 0], bevel: 0.03, edge: 1.2 });
    for (const sx of [-1, 1]) b.block(0.08, 0.08, 0.64, [hx + sx * 0.41, 0.43, 0.5], PLATE, { bevel: 0.02, edge: 1.2 });
  }
  // the furnace runs hotter: a lit crown, lit corners on the hopper, a second flue, a taller stack of cubes
  if (lv >= 3) {
    b.torus(0.3, 0.035, [fx, 0.83, fz], t.light, { rot: [Math.PI / 2, 0, 0], seg: 18, glow: 1 });
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) b.box(0.07, 0.03, 0.07, [hx + sx * 0.44, 0.872, hz + sz * 0.475], t.light, { glow: 1 });
    b.cyl(0.06, 0.08, 1.0, 10, [0.6, 0.62, -0.87], GM_L);
    b.cyl(0.072, 0.072, 0.08, 10, [0.6, 1.02, -0.87], t.main);
    b.cyl(0.075, 0.07, 0.04, 10, [0.6, 1.12, -0.87], t.light, { glow: 1 });
    cube(0.45, row + 2 * c, 0.42, RUST, 0.2);
    cube(0.44, row + c, 0.64, STEEL, 0.05);
  }

  const geo = roller();
  return {
    hull: b.build(), mount: [0, 0, 0], muzzle: [0, 0.6, 0], height: 1.36, stack: [cx, 1.38, cz],
    // (turning into each other, as a shredder's do)
    rotors: [-1, 1].map((s) => ({ geo, at: [hx + s * ROLL.x, ROLL.y, hz] as Vec3, axis: "z" as const, speed: s * -1.9 }))
  };
}

import { describe, expect, it } from "vitest";
import { TERRAIN } from "../src/sim/balance";
import { Painter, createMapWorld, highGround, mapById } from "../src/sim/maps";
import { Terrain, type World } from "../src/sim/types";
import { createWorld, hqOf, passable } from "../src/sim/world";

// High ground (HIGH-GROUND.md): land a storey up, cliffs round it, ramps to it.
/** The terrain of the maps there were before high ground, as it was then (FNV-1a over the grid). */
const BEFORE: Record<string, string> = {
  "proving-grounds": "55476891", riverlands: "652648cd", "dune-sea": "72201ef3", frostbite: "2b73e13", ashlands: "6cf24907", blackwood: "5bc301e7",
  highgate: "87b05bd7", "compass-rose": "217bfdf9", "ring-of-fire": "c03a5179", continent: "e7dcae1d", archipelago: "445983c7"
};
const fnv = (a: Uint8Array) => {
  let h = 2166136261;
  for (const v of a) h = Math.imul(h ^ v, 16777619);
  return (h >>> 0).toString(16);
};

/** A mesa in the middle of a 40-tile map, one ramp in from the south (and its mirror from the north). */
function mesa(): { w: World; p: Painter; level: (x: number, y: number) => number } {
  const w = createWorld(40, 40);
  const p = new Painter(w, 7);
  p.raise(20, 20, 11, 0.2);
  p.ramp([20, 33], [20, 26], 6);
  p.cliffs();
  return { w, p, level: (x, y) => p.levels![y * 40 + x]! };
}

/** Pairs of walkable neighbours (8 ways) whose levels differ by more than `max`. */
function ledges(w: World, levels: Float32Array, max: number): string[] {
  const out: string[] = [];
  for (let y = 0; y < w.height; y++)
    for (let x = 0; x < w.width; x++) {
      if (!passable(w, x, y, "ground") && !passable(w, x, y, "foot")) continue;
      for (const [dx, dy] of [[1, 0], [0, 1], [1, 1], [-1, 1]] as const) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || nx >= w.width || ny >= w.height || (!passable(w, nx, ny, "ground") && !passable(w, nx, ny, "foot"))) continue;
        if (Math.abs(levels[y * w.width + x]! - levels[ny * w.width + nx]!) > max) out.push(`${x},${y} to ${nx},${ny}`);
      }
    }
  return out;
}

describe("the painter's high ground", () => {
  it("leaves the maps there were exactly as they were", () => {
    for (const [id, was] of Object.entries(BEFORE)) {
      expect(highGround(id), id).toBeNull();
      expect(fnv(createMapWorld(id).terrain), id).toBe(was);
    }
    expect(highGround("random-desert-abc")).toBeNull();
  });

  it("shuts high land off with rock wherever lower land is near: no edge to drive off", () => {
    const { w, p, level } = mesa();
    expect(level(20, 20)).toBe(1);
    expect(level(2, 20)).toBe(0);
    expect(ledges(w, p.levels!, 0.3)).toEqual([]);
    // (a tile's walk in from the edge is all it takes: the top stays open)
    expect(w.terrain[20 * 40 + 20]).toBe(Terrain.Ground);
  });

  it("cuts ramps in that rise steadily, a road up the middle and rough ground beside it", () => {
    const { w, level } = mesa();
    const up = Array.from({ length: 10 }, (_, i) => level(20, 34 - i));
    for (let i = 1; i < up.length; i++) {
      expect(up[i]! - up[i - 1]!).toBeGreaterThanOrEqual(0);
      expect(up[i]! - up[i - 1]!).toBeLessThan(0.2);
    }
    expect([up[0], up[up.length - 1]]).toEqual([0, 1]);
    for (let y = 27; y < 33; y++) {
      const row = Array.from({ length: 6 }, (_, i) => w.terrain[y * 40 + 17 + i]);
      expect(row).toEqual([Terrain.Rough, Terrain.Rough, Terrain.Road, Terrain.Road, Terrain.Rough, Terrain.Rough]);
    }
  });

  it("is the same for both sides", () => {
    const { p } = mesa();
    const L = p.levels!;
    for (let i = 0; i < L.length; i++) expect(L[i]).toBeCloseTo(L[L.length - 1 - i]!, 6);
  });
});

/** The new maps, and the tiles of each ramp (blue's half; the mirror's come with them): [x0, x1, y0, y1). */
const MAPS_HIGH = {
  whitecliff: { ramps: [[8, 19, 43, 53], [27, 37, 62, 73]] },
  tableland: { ramps: [[21, 31, 33, 46], [33, 44, 48, 58]] }
} as const;

/** Every tile a tank can get to from beside blue's HQ, with the tiles `shut` says closed off. */
function drive(w: World, shut: (x: number, y: number) => boolean = () => false): (x: number, y: number) => boolean {
  const b = hqOf(w, "blue")!;
  const W = w.width;
  const seen = new Uint8Array(W * w.height);
  const q: [number, number][] = [[b.tx + 1, b.ty - 2]];
  seen[(b.ty - 2) * W + b.tx + 1] = 1;
  for (const [x, y] of q)
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= W || ny >= w.height || seen[ny * W + nx] || !passable(w, nx, ny, "ground") || shut(nx, ny)) continue;
      seen[ny * W + nx] = 1;
      q.push([nx, ny]);
    }
  return (x, y) => seen[Math.floor(y) * W + Math.floor(x)] === 1;
}

describe("the maps with high ground", () => {
  for (const [id, m] of Object.entries(MAPS_HIGH)) {
    const make = () => createMapWorld(id, { objectives: true });
    const L = () => highGround(id)!;

    it(`${id}: is there, for two, and the same from both ends`, () => {
      expect(mapById(id).id).toBe(id);
      const w = make();
      const n = w.terrain.length;
      for (let i = 0; i < n; i++) {
        expect(w.terrain[i]).toBe(w.terrain[n - 1 - i]);
        expect(L()[i]).toBeCloseTo(L()[n - 1 - i]!, 6);
      }
    });

    it(`${id}: tanks reach the enemy's HQ, every Uplink and every field, and nobody can drive off a cliff`, () => {
      const w = make();
      const can = drive(w);
      const r = hqOf(w, "red")!;
      expect(can(r.tx + 1, r.ty + 4)).toBe(true);
      for (const u of w.objectives.uplinks) expect(can(u.x, u.y), `the Uplink at ${u.x},${u.y}`).toBe(true);
      w.terrain.forEach((t, i) => {
        if (t === Terrain.Scrap || t === Terrain.Crystal) expect(can(i % w.width, Math.floor(i / w.width)), `the field at ${i % w.width},${Math.floor(i / w.width)}`).toBe(true);
      });
      expect(ledges(w, L(), 0.3)).toEqual([]);
    });

    it(`${id}: has no water, ford or bridge above the low land`, () => {
      const w = make();
      w.terrain.forEach((t, i) => {
        if (t === Terrain.Water || t === Terrain.Shallows || t === Terrain.Bridge) expect(L()[i], `${i % w.width},${Math.floor(i / w.width)}`).toBe(0);
      });
    });

    it(`${id}: the ramps are the only ways up, each one enough, and no building shuts one`, () => {
      const w = make();
      const S = w.width;
      const on = (k: number) => (x: number, y: number) => {
        const [x0, x1, y0, y1] = m.ramps[k]!;
        const inside = (a: number, b: number) => a >= x0 && a < x1 && b >= y0 && b < y1;
        return inside(x, y) || inside(S - 1 - x, S - 1 - y);
      };
      expect(drive(w)(40, 40)).toBe(true);
      expect(drive(w, (x, y) => on(0)(x, y) || on(1)(x, y))(40, 40)).toBe(false);
      for (const other of [0, 1]) {
        expect(drive(w, on(other))(40, 40)).toBe(true);
        const [x0, x1, y0, y1] = m.ramps[1 - other]!;
        for (let ty = y0 - 1; ty < y1; ty++)
          for (let tx = x0 - 1; tx < x1; tx++)
            for (const size of [2, 3]) {
              // (only where the rules let one stand)
              let ok = true;
              for (let y = ty; y < ty + size; y++) for (let x = tx; x < tx + size; x++) ok &&= TERRAIN[w.terrain[y * S + x] as Terrain].buildable;
              if (!ok) continue;
              const built = (x: number, y: number) => x >= tx && x < tx + size && y >= ty && y < ty + size;
              expect(drive(w, (x, y) => on(other)(x, y) || built(x, y))(40, 40), `a ${size}x${size} at ${tx},${ty}`).toBe(true);
            }
      }
    });
  }

  it("Whitecliff: the bases and two fields stand up on the cliffs, the crystals down in the valley", () => {
    const w = createMapWorld("whitecliff");
    const L = highGround("whitecliff")!;
    const b = hqOf(w, "blue")!;
    expect(L[b.ty * w.width + b.tx]).toBe(1);
    const own = (t: Terrain) => [...w.terrain].flatMap((v, i) => (v === t && i % w.width < 30 && i / w.width > 50 ? [L[i]!] : []));
    expect(own(Terrain.Scrap).length).toBeGreaterThanOrEqual(18);
    expect(own(Terrain.Scrap).every((h) => h === 1)).toBe(true);
    const crystal = [...w.terrain].flatMap((v, i) => (v === Terrain.Crystal ? [L[i]!] : []));
    expect(crystal.length).toBeGreaterThanOrEqual(12);
    expect(crystal.every((h) => h === 0)).toBe(true);
  });

  it("Tableland: the bases stand low, the crystals and the middle Uplink up on the mesa, with a way round it", () => {
    const w = createMapWorld("tableland");
    const L = highGround("tableland")!;
    const b = hqOf(w, "blue")!;
    expect(L[b.ty * w.width + b.tx]).toBe(0);
    expect(L[40 * w.width + 40]).toBe(1);
    const crystal = [...w.terrain].flatMap((v, i) => (v === Terrain.Crystal ? [L[i]!] : []));
    expect(crystal.length).toBeGreaterThanOrEqual(12);
    expect(crystal.every((h) => h === 1)).toBe(true);
    const r = hqOf(w, "red")!;
    expect(drive(w, (x, y) => L[y * w.width + x]! > 0)(r.tx + 1, r.ty + 4)).toBe(true);
  });
});

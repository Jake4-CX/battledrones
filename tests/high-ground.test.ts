import { describe, expect, it } from "vitest";
import { CameraRig } from "../src/game/three/camera";
import { GroundGfx } from "../src/game/three/ground-gfx";
import { HighGround, STOREY } from "../src/game/three/high";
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

describe("the height of high ground", () => {
  const of = (id: string) => {
    const w = createMapWorld(id);
    return { w, L: highGround(id)!, g: HighGround.of(w.terrain, w.width, w.height, highGround(id)!) };
  };
  const walk = (w: World, i: number) => TERRAIN[w.terrain[i] as Terrain].footSpeed > 0;

  for (const id of Object.keys(MAPS_HIGH)) {
    it(`${id}: is flat a storey up and flat down below, right to the cliff's edge`, () => {
      const { w, L, g } = of(id);
      for (let y = 0; y < w.height; y++)
        for (let x = 0; x < w.width; x++) {
          const i = y * w.width + x;
          // (all round the tile is on the same level: nothing here to do with a ramp)
          let even = walk(w, i);
          for (let dy = -1; dy <= 1; dy++)
            for (let dx = -1; dx <= 1; dx++) {
              const n = Math.min(w.height - 1, Math.max(0, y + dy)) * w.width + Math.min(w.width - 1, Math.max(0, x + dx));
              even &&= !walk(w, n) || L[n] === L[i];
            }
          if (!even) continue;
          for (const [u, v] of [[0.5, 0.5], [0.02, 0.5], [0.98, 0.5], [0.5, 0.02], [0.5, 0.98]] as const)
            expect(g.at(x + u, y + v), `${x + u},${y + v}`).toBeCloseTo(L[i]! * STOREY, 4);
        }
    });

    it(`${id}: a ramp's road climbs without a step, from the low land to the top`, () => {
      const { g } = of(id);
      for (const [from, to] of id === "whitecliff" ? [[[13, 40], [13, 56]], [[40, 67], [24, 67]]] : [[[18, 42], [34, 37]], [[37, 62], [39.4, 46]]]) {
        const n = Math.ceil(Math.hypot(to![0]! - from![0]!, to![1]! - from![1]!) * 3);
        const h = Array.from({ length: n + 1 }, (_, k) => g.at(from![0]! + ((to![0]! - from![0]!) * k) / n, from![1]! + ((to![1]! - from![1]!) * k) / n));
        expect(h[0]).toBe(0);
        expect(h[n]).toBeCloseTo(STOREY, 4);
        for (let k = 1; k <= n; k++) {
          expect(h[k]! - h[k - 1]!).toBeGreaterThan(-1e-6);
          expect(h[k]! - h[k - 1]!).toBeLessThan(0.2);
        }
      }
    });

    it(`${id}: aircraft are above it everywhere, and climb and sink gently`, () => {
      const { w, g } = of(id);
      for (let y = 0.25; y < w.height - 1; y += 0.5)
        for (let x = 0.25; x < w.width - 1; x += 0.5) {
          expect(g.sky(x, y)).toBeGreaterThanOrEqual(g.at(x, y) - 1e-6);
          expect(Math.abs(g.sky(x + 0.5, y) - g.sky(x, y))).toBeLessThan(0.3);
        }
      const hq = id === "whitecliff" ? STOREY : 0;
      expect(g.sky(7.5, 71.5)).toBeCloseTo(hq, 4);
    });
  }
});

describe("the camera over high ground", () => {
  const w = createMapWorld("tableland");
  const g = HighGround.of(w.terrain, w.width, w.height, highGround("tableland")!);
  const rig = (high: boolean, x = 40, y = 40, zoom = 40) => {
    const r = new CameraRig();
    r.setViewport(800, 600);
    r.bounds = { x0: -4, y0: -4, x1: 84, y1: 84 };
    r.zoom = zoom;
    if (high) r.land = (a, b) => (a < 0 || b < 0 || a > 80 || b > 80 ? 0 : g.at(a, b));
    r.centerOn(x, y);
    return r;
  };
  /** On the top, on the low land, halfway up a ramp. */
  const SPOTS = [[40, 40], [33, 32], [12, 60], [40, 70], [38.2, 53]] as const;

  it("is exactly today's on a flat map", () => {
    const r = rig(false);
    expect(r.spot(123, 456)).toEqual(r.ground(123, 456));
    expect(r.project(30, 31)).toEqual(r.project(30, 31, 0));
    expect(r.worldPerPx(30, 31)).toBe(r.worldPerPx(30, 31, 0));
  });

  it("finds the ground under a finger: where a spot is drawn is where a tap on it lands", () => {
    for (const zoom of [20, 40, 100])
      for (const [x, y] of SPOTS) {
        const r = rig(true, x + 1, y - 1, zoom);
        const s = r.project(x, y);
        const p = r.spot(s.x, s.y);
        expect(p.x).toBeCloseTo(x, 1);
        expect(p.y).toBeCloseTo(y, 1);
      }
  });

  it("finds what's in front: a finger on a cliff's wall gets the cliff, not the land hidden behind it", () => {
    // (close in, looking north over the mesa's edge: a sixth of the screen here has land hidden behind it)
    const r = rig(true, 30, 20, 100);
    const eye = r.camera.position;
    let hidden = 0;
    for (let sx = 10; sx < 800; sx += 40)
      for (let sy = 5; sy < 600; sy += 15) {
        const p = r.spot(sx, sy);
        const h = r.land!(p.x, p.y);
        const at = r.project(p.x, p.y);
        expect(Math.hypot(at.x - sx, at.y - sy)).toBeLessThan(1.5);
        // nothing stands between it and the camera
        for (let k = 0.02; k < 1; k += 0.01) {
          const y = h + (eye.y - h) * k;
          if (y > STOREY) break;
          expect(r.land!(p.x + (eye.x - p.x) * k, p.y + (eye.z - p.y) * k)).toBeLessThan(y + 0.05);
        }
        // (is there land further along the same line, behind what was found?)
        const b = r.ground(sx, sy);
        let clear = false;
        for (let k = 0.05; k < 1; k += 0.05) {
          const over = h * (1 - k) - r.land!(p.x + (b.x - p.x) * k, p.y + (b.y - p.y) * k);
          if (over > 0.05) clear = true;
        }
        if (clear) hidden++;
      }
    expect(hidden).toBeGreaterThan(40);
  });

  it("keeps hold of the ground's real height when it centres, zooms and drags", () => {
    for (const [x, y] of SPOTS) {
      const r = rig(true, 38, 42);
      const to = r.targetFor(x, y, 300, 250);
      r.centerOn(to.x, to.y);
      const s = r.project(x, y);
      expect(s.x).toBeCloseTo(300, 0);
      expect(s.y).toBeCloseTo(250, 0);
      r.zoomAround(70, 300, 250);
      expect(r.project(x, y).x).toBeCloseTo(300, 0);
      expect(r.project(x, y).y).toBeCloseTo(250, 0);
    }
    const r = rig(true, 40, 40);
    const a = r.project(40, 40);
    r.pan(30, -20);
    const b = r.project(40, 40);
    expect(b.x - a.x).toBeCloseTo(30, -0.5);
    expect(b.y - a.y).toBeCloseTo(-20, -0.5);
  });
});

describe("the camera close in, on a phone held sideways", () => {
  const w = createMapWorld("whitecliff");
  const g = HighGround.of(w.terrain, w.width, w.height, highGround("whitecliff")!);
  const rig = () => {
    const r = new CameraRig();
    r.setViewport(800, 360);
    r.bounds = { x0: -4, y0: -4, x1: 84, y1: 84 };
    r.zoom = 110;
    r.land = (x, y) => g.at(x, y);
    r.over = (x, y) => g.sky(x, y);
    return r;
  };

  it("climbs with the land, so it keeps as far off the top as off the low land", () => {
    const r = rig();
    r.centerOn(44, 46); // (the low land)
    const low = r.camera.position.y;
    r.centerOn(10, 68); // (the base's cliff top)
    expect(r.camera.position.y - STOREY).toBeCloseTo(low, 3);
    // ...and from further out it doesn't, so nothing bobs as you scroll
    r.zoom = 24;
    r.centerOn(44, 46);
    const far = r.camera.position.y;
    r.centerOn(10, 68);
    expect(r.camera.position.y).toBeCloseTo(far, 6);
  });

  it("still centres, zooms and taps true while it climbs", () => {
    for (const [x, y] of [[10, 68], [13, 49], [13, 42], [30, 60]] as const) {
      const r = rig();
      const to = r.targetFor(x, y, 400, 180);
      r.centerOn(to.x, to.y);
      const s = r.project(x, y);
      expect(Math.hypot(s.x - 400, s.y - 180)).toBeLessThan(3);
      const p = r.spot(s.x, s.y);
      expect(Math.hypot(p.x - x, p.y - y)).toBeLessThan(0.1);
      r.zoomAround(60, 400, 180);
      const z = r.project(x, y);
      expect(Math.hypot(z.x - 400, z.y - 180)).toBeLessThan(6);
    }
  });
});

describe("the camera in play, over high ground", () => {
  const w = createMapWorld("whitecliff");
  const g = HighGround.of(w.terrain, w.width, w.height, highGround("whitecliff")!);
  const rig = (W: number, H: number, zoom: number, x: number, y: number) => {
    const r = new CameraRig();
    r.setViewport(W, H);
    r.bounds = { x0: -4, y0: -4, x1: 84, y1: 84 };
    r.zoom = zoom;
    r.land = (a, b) => g.at(a, b);
    r.over = (a, b) => g.sky(a, b);
    r.centerOn(x, y);
    return r;
  };

  it("points down the screen at trouble far to the south, whatever the land on the way", () => {
    for (let x = 8; x < 76; x += 6)
      for (const y of [12, 20, 28]) {
        const r = rig(800, 360, 42, x, y);
        const p = r.toward(x, 76, 400, 180);
        expect(p.y).toBeGreaterThan(180);
        expect(Math.abs(p.x - 400)).toBeLessThan(p.y - 180);
      }
  });

  it("keeps the ground grabbed under the finger for the whole drag, up and down cliffs, without a leap", () => {
    for (const zoom of [42, 90])
      for (let x = 6; x < 76; x += 7)
        for (let y = 14; y < 70; y += 5)
          for (const s of [1, -1]) {
            const r = rig(800, 360, zoom, x, y);
            const p = r.spot(300, 200);
            const h = g.at(p.x, p.y);
            for (let k = 1; k <= 28; k++) {
              const was = { x: r.x, y: r.y };
              r.drag(0, 5 * s, 300, 200 + 5 * s * k);
              expect(Math.hypot(r.x - was.x, r.y - was.y) * zoom).toBeLessThan(26);
            }
            // (it may lag behind a step or two at a cliff, never lose hold)
            for (let k = 0; k < 20; k++) r.drag(1, 0, 301, 200 + 140 * s), r.drag(-1, 0, 300, 200 + 140 * s);
            const q = r.project(p.x, p.y, h);
            expect(Math.hypot(q.x - 300, q.y - (200 + 140 * s))).toBeLessThan(8);
          }
  });

  it("takes a new hold for another finger, when the camera is sent somewhere else, and when the map's edge stops it", () => {
    const r = rig(800, 360, 42, 40, 40);
    r.drag(0, 10, 300, 200);
    let was = r.y;
    r.drag(0, 10, 500, 100);
    expect(was - r.y).toBeGreaterThan(0.1);
    expect(was - r.y).toBeLessThan(0.6);
    r.look(20, 30);
    was = r.y;
    r.drag(0, 10, 500, 110);
    expect(Math.abs(was - r.y)).toBeLessThan(0.6);
    // at the edge the finger runs on; turning back moves the map at once
    for (let n = 0; n < 12; n++) for (let k = 1; k <= 24; k++) r.drag(0, 10, 300, 100 + 10 * k);
    expect(r.y).toBe(-4);
    r.drag(0, -10, 300, 330);
    expect(r.y).toBeGreaterThan(-3.95);
  });

  it("a place jumped to is drawn in the middle of the screen", () => {
    for (const [W, H, zoom] of [[390, 844, 42], [390, 844, 90], [800, 360, 42]] as const)
      for (const [x, y] of [[10, 68], [13, 49], [44, 46]] as const) {
        const r = rig(W, H, zoom, 40, 40);
        r.look(x, y);
        const s = r.project(x, y);
        expect(Math.hypot(s.x - W / 2, s.y - H / 2)).toBeLessThan(2);
      }
  });

  it("outlines on the minimap what the screen shows: its corners are at the height of the land looked at", () => {
    const r = rig(800, 360, 90, 40, 40);
    r.look(10, 66);
    const q = r.viewQuad();
    expect(r.project(q[0]!.x, q[0]!.y, STOREY)).toMatchObject({ x: expect.closeTo(0, 1), y: expect.closeTo(0, 1) });
    expect(r.project(q[2]!.x, q[2]!.y, STOREY)).toMatchObject({ x: expect.closeTo(800, 1), y: expect.closeTo(360, 1) });
  });

  it("on a flat map a drag and a jump are the plain ones", () => {
    const mk = () => {
      const r = rig(800, 360, 60, 40, 40);
      r.land = r.over = null;
      r.centerOn(40, 40);
      return r;
    };
    const a = mk(), b = mk();
    for (let k = 0; k < 9; k++) a.drag(7, -11, 300, 200), b.pan(7, -11);
    expect([a.x, a.y]).toEqual([b.x, b.y]);
    a.look(12, 13);
    expect([a.x, a.y]).toEqual([12, 13]);
  });
});

describe("marks on the ground beside a cliff", () => {
  const top = (high: boolean) => {
    const r = new CameraRig();
    r.setViewport(800, 600);
    const wall = (x: number) => (x < 10 ? 0 : x > 11 ? STOREY : (x - 10) * STOREY);
    if (high) r.land = wall;
    const g = new GroundGfx(r, wall);
    g.lineStyle(2, 0xffffff).strokeCircle(9.6, 5, 0.8).fillStyle(0xffffff).fillCircle(9.6, 5, 0.8);
    const p = g.mesh.geometry.attributes.position!;
    let m = -Infinity;
    for (let i = 0; i < p.count; i++) m = Math.max(m, p.getY(i));
    return m;
  };
  it("a unit's ring keeps about level with the unit instead of climbing the wall", () => {
    expect(top(true)).toBeLessThan(0.6);
    // (a flat map's rings lie on whatever is there, as ever)
    expect(top(false)).toBeGreaterThan(0.8);
  });
});

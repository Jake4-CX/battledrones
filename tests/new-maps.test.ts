import { describe, expect, it } from "vitest";
import { DAILY_MAPS } from "../src/game/daily";
import { createMapWorld, mapById } from "../src/sim/maps";
import { findPath } from "../src/sim/movement";
import { sidesOf } from "../src/sim/sides";
import { Terrain, type World } from "../src/sim/types";
import { hqOf, passable } from "../src/sim/world";
import { DUEL_MAPS } from "../src/versus/pairing";

// Three bigger maps (NEW-MAPS.md): what makes each of them itself. (What every map must be: features.test.ts and friends.)
type Tile = readonly [number, number];
const NEW = ["blackwood", "highgate", "ring-of-fire"];
/** The grids the painter was given (tools/export-maps.ts). */
const PAINTED = import.meta.glob("../art/maps/*.json", { import: "default", eager: true }) as Record<string, { terrain: string[] }>;

/** Every tile a `move` unit can get to from (sx, sy), with the tiles `shut` says closed off. */
function reach(w: World, sx: number, sy: number, move: "ground" | "foot", shut: (x: number, y: number) => boolean = () => false): (x: number, y: number) => boolean {
  const seen = new Uint8Array(w.width * w.height);
  const q: Tile[] = [[sx, sy]];
  seen[sy * w.width + sx] = 1;
  for (const [x, y] of q)
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= w.width || ny >= w.height || seen[ny * w.width + nx] || !passable(w, nx, ny, move) || shut(nx, ny)) continue;
      seen[ny * w.width + nx] = 1;
      q.push([nx, ny]);
    }
  return (x, y) => seen[y * w.width + x] === 1;
}
const share = (w: World, t: Terrain) => w.terrain.reduce((n, v) => n + Number(v === t), 0) / w.terrain.length;

describe("the new maps", () => {
  for (const id of NEW)
    it(`${id}: is there, one of the big ones, and vehicles get from every HQ to every other and to each Uplink`, () => {
      const def = mapById(id);
      expect(def.id).toBe(id);
      expect(def.size).toBeGreaterThanOrEqual(84);
      const w = createMapWorld(id, { objectives: true });
      const blue = hqOf(w, "blue")!;
      for (const f of sidesOf(w).slice(1)) {
        const h = hqOf(w, f)!;
        // (a spot beside each HQ, on the side that faces the map's middle)
        const by = (b: typeof h): Tile => [b.tx + 1.5 + Math.sign(w.width / 2 - b.tx) * 3, b.ty + 1.5 + Math.sign(w.height / 2 - b.ty) * 3];
        expect(findPath(w, ...by(blue), ...by(h))).not.toBeNull();
      }
      const can = reach(w, blue.tx + 1, blue.ty - 2, "ground");
      for (const u of w.objectives.uplinks) expect(can(Math.floor(u.x), Math.floor(u.y))).toBe(true);
    });

  for (const id of NEW)
    it(`${id}: its painted ground is of the map as it plays (else: tools/export-maps.ts, then art/terrain.py)`, () => {
      const w = createMapWorld(id);
      const rows = Array.from({ length: w.height }, (_, y) => Array.from(w.terrain.subarray(y * w.width, (y + 1) * w.width), (t) => t.toString(36)).join(""));
      expect(PAINTED[`../art/maps/${id}.json`]!.terrain).toEqual(rows);
    });

  it("leave the Daily Op's frozen maps alone, and fit the duel lobby", () => {
    for (const id of NEW) expect(DAILY_MAPS as readonly string[]).not.toContain(id);
    expect(DUEL_MAPS.map((m) => m.id)).toEqual(expect.arrayContaining(["blackwood", "highgate"]));
    expect(DUEL_MAPS.length).toBeLessThanOrEqual(11);
  });
});

describe("Blackwood", () => {
  it("is mostly woods: squads walk where no vehicle can", () => {
    const w = createMapWorld("blackwood");
    expect(share(w, Terrain.Forest)).toBeGreaterThan(0.45);
    const b = hqOf(w, "blue")!;
    const drive = reach(w, b.tx + 1, b.ty - 2, "ground");
    const walk = reach(w, b.tx + 1, b.ty - 2, "foot");
    let only = 0;
    for (let y = 0; y < w.height; y++) for (let x = 0; x < w.width; x++) if (walk(x, y) && !drive(x, y)) only++;
    expect(only).toBeGreaterThan(w.terrain.length * 0.45);
  });

  it("has three roads out of each base: cut any two and the third still gets a tank to the middle", () => {
    const w = createMapWorld("blackwood");
    const b = hqOf(w, "blue")!;
    const west = (x: number, y: number) => y === 60 && x < 16;
    const middle = (x: number, y: number) => y === 60 && x >= 16 && x < 27;
    const south = (x: number, y: number) => x === 25 && y > 66;
    const open = (...shut: ((x: number, y: number) => boolean)[]) => reach(w, b.tx + 1, b.ty - 2, "ground", (x, y) => shut.some((s) => s(x, y)))(42, 42);
    expect(open(middle, south)).toBe(true);
    expect(open(west, south)).toBe(true);
    expect(open(west, middle)).toBe(true);
    expect(open(west, middle, south)).toBe(false);
  });

  it("has roads no 2×2 building can shut", () => {
    const w = createMapWorld("blackwood");
    const b = hqOf(w, "blue")!;
    // (along each road out, the last one open: a building anywhere across it leaves a way by)
    const roads = [
      { shut: (x: number, y: number) => (y === 60 && x >= 16 && x < 27) || (x === 25 && y > 66), x: [5, 16], y: [53, 64] },
      { shut: (x: number, y: number) => (y === 60 && x < 16) || (x === 25 && y > 66), x: [16, 28], y: [53, 64] },
      { shut: (x: number, y: number) => y === 60 && x < 27, x: [19, 28], y: [67, 80] }
    ];
    for (const r of roads)
      for (let ty = r.y[0]!; ty < r.y[1]!; ty++)
        for (let tx = r.x[0]!; tx < r.x[1]!; tx++) {
          const built = (x: number, y: number) => x >= tx && x < tx + 2 && y >= ty && y < ty + 2;
          expect(reach(w, b.tx + 1, b.ty - 2, "ground", (x, y) => r.shut(x, y) || built(x, y))(42, 42), `a building at ${tx},${ty}`).toBe(true);
        }
  });
});

describe("Highgate", () => {
  const north = (x: number, y: number) => x >= 8 && x < 21 && y >= 46 && y < 52;
  const east = (x: number, y: number) => y >= 64 && y < 79 && x >= 33 && x < 39;

  it("has exactly two gates in each base's wall", () => {
    const w = createMapWorld("highgate");
    const b = hqOf(w, "blue")!;
    const open = (...shut: ((x: number, y: number) => boolean)[]) => reach(w, b.tx + 1, b.ty - 2, "ground", (x, y) => shut.some((s) => s(x, y)))(42, 42);
    expect(open(north)).toBe(true);
    expect(open(east)).toBe(true);
    expect(open(north, east)).toBe(false);
  });

  it("has gates no building can shut, not even a Gantry", () => {
    const w = createMapWorld("highgate");
    const b = hqOf(w, "blue")!;
    for (const [other, x0, x1, y0, y1] of [[east, 8, 20, 44, 52], [north, 31, 39, 63, 78]] as const)
      for (let ty = y0; ty < y1; ty++)
        for (let tx = x0; tx < x1; tx++) {
          const built = (x: number, y: number) => x >= tx && x < tx + 3 && y >= ty && y < ty + 3;
          expect(reach(w, b.tx + 1, b.ty - 2, "ground", (x, y) => other(x, y) || built(x, y))(42, 42), `a Gantry at ${tx},${ty}`).toBe(true);
        }
  });

  it("keeps two scrap fields inside the wall, and every crystal outside", () => {
    const w = createMapWorld("highgate");
    const b = hqOf(w, "blue")!;
    const inside = reach(w, b.tx + 1, b.ty - 2, "ground", (x, y) => north(x, y) || east(x, y));
    let scrap = 0;
    let crystal = 0;
    for (let y = 0; y < w.height; y++)
      for (let x = 0; x < w.width; x++) {
        if (!inside(x, y)) continue;
        if (w.terrain[y * w.width + x] === Terrain.Scrap) scrap++;
        if (w.terrain[y * w.width + x] === Terrain.Crystal) crystal++;
      }
    expect(scrap).toBeGreaterThanOrEqual(18);
    expect(crystal).toBe(0);
    expect(share(w, Terrain.Crystal)).toBeGreaterThan(0);
  });
});

describe("Ring of Fire", () => {
  it("seats four, and its island is reached only over the four bridges", () => {
    const w = createMapWorld("ring-of-fire", { objectives: true });
    expect(sidesOf(w)).toHaveLength(4);
    const b = hqOf(w, "blue")!;
    const mid = w.width / 2;
    const onto = (x: number, y: number) => Math.hypot(x + 0.5 - mid, y + 0.5 - mid) < 14 && w.terrain[y * w.width + x] === Terrain.Bridge;
    expect(reach(w, b.tx + 1, b.ty - 2, "ground")(mid, mid)).toBe(true);
    expect(reach(w, b.tx + 1, b.ty - 2, "ground", onto)(mid, mid)).toBe(false);
    // …any one of them is enough
    const all = [[mid, mid + 11], [mid - 11, mid], [mid, mid - 11], [mid + 11, mid]] as const;
    for (const [x, y] of all)
      expect(reach(w, b.tx + 1, b.ty - 2, "ground", (tx, ty) => onto(tx, ty) && Math.hypot(tx - x, ty - y) > 6)(mid, mid)).toBe(true);
  });
});

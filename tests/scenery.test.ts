/** Sharper ground, water and lava (SCENERY.md): the parts that need no screen. */
import { describe, expect, it } from "vitest";
import { crustUrl, detailUrl, materialMap, packSheet } from "../src/game/scenery";
import { riverFlow } from "../src/game/three/flow";
import { MAPS, createMapWorld } from "../src/sim/maps";
import { Terrain } from "../src/sim/types";

describe("the detail sheets", () => {
  it("come in the size the level asks for, and low asks for nothing", () => {
    expect(detailUrl("desert", "high")).toBe("assets/textures/detail-desert-1024.webp");
    expect(detailUrl("desert", "medium")).toBe("assets/textures/detail-desert-512.webp");
    expect(detailUrl("desert", "low")).toBeNull();
    expect(crustUrl("volcanic", "high")).toBe("assets/textures/crust-1024.webp");
    expect(crustUrl("volcanic", "medium")).toBe("assets/textures/crust-512.webp");
    expect(crustUrl("volcanic", "low")).toBeNull();
    expect(crustUrl("arctic", "high")).toBeNull();
  });

  it("are all there", () => {
    const files = Object.keys(import.meta.glob("../public/assets/textures/*.webp", { query: "?url" })).map((f) => f.replace("../public/", ""));
    for (const level of ["high", "medium"] as const) {
      for (const m of MAPS) expect(files).toContain(detailUrl(m.biome, level));
      expect(files).toContain(crustUrl("volcanic", level));
    }
  });

  it("are packed a quarter to a channel: ground, rough, road, forest", () => {
    // a 4 × 4 sheet, its quarters 10, 20, 30 and 40
    const px = new Uint8ClampedArray(4 * 4 * 4);
    for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) px[(y * 4 + x) * 4] = 10 * (1 + (x >> 1) + 2 * (y >> 1)) + (x & 1) + 2 * (y & 1);
    expect([...packSheet(px, 2)]).toEqual([10, 20, 30, 40, 11, 21, 31, 41, 12, 22, 32, 42, 13, 23, 33, 43]);
  });

  it("go where their material is, and nowhere else", () => {
    const T = [Terrain.Ground, Terrain.Scrap, Terrain.Crystal, Terrain.Rough, Terrain.Road, Terrain.Forest, Terrain.Rock, Terrain.Water, Terrain.Bridge, Terrain.Shallows, Terrain.Deep];
    const m = materialMap(T);
    const at = (i: number) => [...m.slice(i * 4, i * 4 + 4)].map((v) => v / 255);
    expect([0, 1, 2].map(at)).toEqual([[1, 0, 0, 0], [1, 0, 0, 0], [1, 0, 0, 0]]);
    expect([3, 4, 5].map(at)).toEqual([[0, 1, 0, 0], [0, 0, 1, 0], [0, 0, 0, 1]]);
    for (const i of [6, 7, 8, 9, 10]) expect(at(i)).toEqual([0, 0, 0, 0]);
  });
});

/** A map drawn in letters: ~ water, = bridge, s shallows, d open sea, . ground. */
function draw(rows: string[]): { t: number[]; W: number; H: number } {
  const K: Record<string, number> = { "~": Terrain.Water, "=": Terrain.Bridge, s: Terrain.Shallows, d: Terrain.Deep, ".": Terrain.Ground };
  return { t: rows.join("").split("").map((c) => K[c]!), W: rows[0]!.length, H: rows.length };
}

describe("the rivers' current", () => {
  const flow = (rows: string[]) => {
    const { t, W, H } = draw(rows);
    const f = riverFlow(t, W, H);
    return (x: number, y: number) => ({ x: f[(y * W + x) * 2]!, y: f[(y * W + x) * 2 + 1]! });
  };

  it("runs one way along a river, over its fords and under its bridges", () => {
    const at = flow([".........", "~~~==~ss~", "~~~==~ss~", "~~~==~ss~", "........."]);
    const s = Math.sign(at(0, 2).x);
    expect(s).not.toBe(0);
    for (let x = 0; x < 9; x++) {
      expect(at(x, 2).x * s, `x ${x}`).toBeGreaterThan(0.7);
      expect(Math.abs(at(x, 2).y)).toBeLessThan(0.1);
    }
    expect(at(4, 0)).toEqual({ x: 0, y: 0 });
  });

  it("turns with a bend", () => {
    const at = flow(["..........", "~~~~~~~...", "~~~~~~~...", "~~~~~~~...", "....~~~...", "....~~~...", "....~~~...", "....~~~..."]);
    const s = Math.sign(at(1, 2).x);
    expect(Math.abs(at(1, 2).x)).toBeGreaterThan(5 * Math.abs(at(1, 2).y));
    expect(at(5, 6).y * s).toBeGreaterThan(0.5);
    expect(Math.abs(at(5, 6).x)).toBeLessThan(0.1);
  });

  it("is still in a closed lake, a creek with no way out, and the open sea", () => {
    for (const rows of [["......", ".~~~~.", ".~~~~.", "......"], ["......", "~~~~~.", "~~~~~.", "......"], ["ddssdd", "ddssdd", "d~~~~d", "dddddd"]]) {
      const { t, W, H } = draw(rows);
      expect(Math.max(...riverFlow(t, W, H).map(Math.abs))).toBe(0);
    }
  });

  it("is sound on every map: finite, never faster than 1, and only on the water", () => {
    for (const m of MAPS) {
      const w = createMapWorld(m.id);
      const f = riverFlow(w.terrain, w.width, w.height);
      let bad = 0;
      let moving = 0;
      for (let i = 0; i < w.terrain.length; i++) {
        const l = Math.hypot(f[i * 2]!, f[i * 2 + 1]!);
        if (!(l <= 1.0001)) bad++;
        const wet = [Terrain.Water, Terrain.Bridge, Terrain.Shallows, Terrain.Deep].includes(w.terrain[i]!);
        if (l > 0 && !wet) bad++;
        if (l > 0.3) moving++;
      }
      expect(bad, m.id).toBe(0);
      if (m.id === "riverlands" || m.id === "ashlands") expect(moving, m.id).toBeGreaterThan(50);
    }
  });
});

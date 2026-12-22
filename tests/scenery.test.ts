/** Sharper ground, water and lava (SCENERY.md): the parts that need no screen. */
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { crustUrl, detailUrl, materialMap, packSheet } from "../src/game/scenery";
import { SceneryDetail, patient, type DetailArt } from "../src/game/three/detail";
import { riverFlow } from "../src/game/three/flow";
import { patchGround, patchLiquid } from "../src/game/three/terrain-glsl";
import { waveData } from "../src/game/three/terrain-tex";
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

  it("runs from a spring to the edge, or from end to end, where a long river ends inland", () => {
    const land = ".".repeat(30);
    for (const river of ["~".repeat(24) + "......", "..." + "~".repeat(24) + "..."]) {
      const at = flow([land, river, river, river, land]);
      const s = Math.sign(at(12, 2).x);
      for (let x = 7; x < 20; x++) expect(at(x, 2).x * s, `${river} ${x}`).toBeGreaterThan(0.7);
    }
  });

  it("is still in a closed lake, a creek with no way out, and the open sea", () => {
    for (const rows of [["......", ".~~~~.", ".~~~~.", "......"], Array.from({ length: 24 }, (_, y) => (y < 2 || y > 21 ? "." : ".." + "~".repeat(20) + "..").padEnd(24, ".")), ["......", "~~~~~.", "~~~~~.", "......"], ["ddssdd", "ddssdd", "d~~~~d", "dddddd"]]) {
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
      if (["riverlands", "ashlands", "continent"].includes(m.id)) expect(moving, m.id).toBeGreaterThan(50);
    }
  });
});

describe("the detail on the ground", () => {
  /** Loads answered by hand, each texture noting whether it was freed. */
  const rig = (biome: "temperate" | "volcanic" = "temperate") => {
    const freed: string[] = [];
    const asked: string[] = [];
    const answer = new Map<string, (ok: boolean) => void>();
    const tex = (name: string) => {
      const t = new THREE.Texture();
      t.addEventListener("dispose", () => freed.push(name));
      return t;
    };
    const load = (_b: string, level: "high" | "medium") => {
      asked.push(level);
      return new Promise<DetailArt | null>((done) =>
        answer.set(level, (ok) => done(ok ? { level, sheet: tex(level), crust: biome === "volcanic" ? tex(`crust ${level}`) : null } : null))
      );
    };
    const d = new SceneryDetail(biome, [Terrain.Ground, Terrain.Road], 2, 1, load);
    return { d, freed, asked, tex, answer: async (l: string, ok = true) => (answer.get(l)!(ok), await new Promise((r) => setTimeout(r, 0))) };
  };

  it("is on once its sheet has come, and off at low, which frees it", async () => {
    const { d, freed, answer } = rig();
    d.set("high");
    expect(d.ground.uDetailOn.value).toBe(0);
    expect(d.liquid.uLiq.value).toBe(1);
    await answer("high");
    expect(d.ground.uDetailOn.value).toBe(1);
    d.set("low");
    expect([d.ground.uDetailOn.value, d.liquid.uLiq.value, d.ground.uSheet.value]).toEqual([0, 0, null]);
    expect(freed).toEqual(["high"]);
  });

  it("changed again while it loads, ends on the last choice, whichever comes first", async () => {
    const { d, freed, answer } = rig("volcanic");
    d.set("high");
    d.set("medium");
    await answer("medium");
    const kept = d.ground.uSheet.value;
    await answer("high");
    expect(d.ground.uSheet.value).toBe(kept);
    expect(freed).toEqual(["high", "crust high"]);
    d.set("high");
    d.set("low");
    await answer("high");
    expect([d.ground.uDetailOn.value, d.liquid.uCrustOn.value]).toEqual([0, 0]);
    expect(freed.slice(2).sort()).toEqual(["crust high", "crust medium", "high", "medium"]);
  });

  it("the same choice again asks for nothing", async () => {
    const { d, asked, answer } = rig();
    d.set("medium");
    d.set("medium");
    await answer("medium");
    d.set("medium");
    expect(asked).toEqual(["medium"]);
  });

  it("without its sheet leaves the ground as painted, and may be asked again", async () => {
    const { d, asked, answer } = rig();
    d.set("high");
    await answer("high", false);
    expect(d.ground.uDetailOn.value).toBe(0);
    d.set("high");
    expect(asked).toEqual(["high", "high"]);
  });

  it("starts with what the loading screen fetched, and frees it like any other", () => {
    const { d, asked, freed, tex } = rig();
    const sheet = tex("early");
    d.start({ level: "medium", art: { level: "medium", sheet, crust: null }, coming: Promise.resolve(null) });
    d.set("medium");
    expect([asked.length, d.ground.uDetailOn.value, d.ground.uSheet.value]).toEqual([0, 1, sheet]);
    d.set("low");
    expect(freed).toEqual(["early"]);
    expect(d.ground.uSheet.value).toBeNull();
  });

  it("takes over what the loading screen didn't wait for, without asking twice", async () => {
    const { d, asked, freed, tex } = rig();
    const sheet = tex("late");
    let come = (_: DetailArt | null) => {};
    d.start({ level: "high", art: null, coming: new Promise((r) => (come = r)) });
    d.set("high");
    expect(d.ground.uDetailOn.value).toBe(0);
    come({ level: "high", sheet, crust: null });
    await new Promise((r) => setTimeout(r, 0));
    expect([asked.length, d.ground.uSheet.value]).toEqual([0, sheet]);
    // (not the choice any more when it comes: freed)
    const other = rig();
    const old = other.tex("old");
    other.d.start({ level: "high", art: null, coming: Promise.resolve({ level: "high", sheet: old, crust: null }) });
    other.d.set("low");
    await new Promise((r) => setTimeout(r, 0));
    expect([other.freed, other.d.ground.uDetailOn.value, freed]).toEqual([["old"], 0, []]);
  });

  it("gone with the match while it loads, frees what still comes", async () => {
    const { d, freed, answer } = rig();
    d.set("high");
    d.dispose();
    await answer("high");
    expect([freed, d.ground.uDetailOn.value]).toEqual([["high"], 0]);
  });

  it("holds the loading screen up for a moment at most", async () => {
    const t = performance.now();
    const p = await patient("high", new Promise(() => {}), 30);
    expect(performance.now() - t).toBeLessThan(500);
    expect([p.level, p.art]).toEqual(["high", null]);
    const art = { level: "high", sheet: new THREE.Texture(), crust: null } as DetailArt;
    expect((await patient("high", Promise.resolve(art), 30)).art).toBe(art);
  });
});

describe("the waves", () => {
  it("tile, and lean no way on average", () => {
    const n = 64;
    const w = waveData(n);
    const at = (x: number, y: number, c: number) => w[(((y + n) % n) * n + ((x + n) % n)) * 4 + c]!;
    for (const c of [0, 1, 2]) {
      let inside = 0;
      let across = 0;
      let mean = 0;
      for (let k = 0; k < n; k++) {
        across = Math.max(across, Math.abs(at(-1, k, c) - at(0, k, c)), Math.abs(at(k, -1, c) - at(k, 0, c)));
        for (let j = 0; j < n; j++) {
          mean += at(j, k, c) / (n * n);
          if (j) inside = Math.max(inside, Math.abs(at(j, k, c) - at(j - 1, k, c)));
          if (k) inside = Math.max(inside, Math.abs(at(j, k, c) - at(j, k - 1, c)));
        }
      }
      expect(across, `channel ${c}`).toBeLessThanOrEqual(inside);
      if (c < 2) expect(Math.abs(mean - 127.5)).toBeLessThan(2);
    }
  });
});

/** The fog lookup the fog-of-war patch (materials.ts) puts in first. */
const FOG_LINE = "// fowAt( fp )\n";

describe("the shaders", () => {
  it("still find every place they patch in this three.js", () => {
    const lib = (k: "lambert" | "standard") => ({ uniforms: {}, vertexShader: THREE.ShaderLib[k].vertexShader, fragmentShader: `${FOG_LINE}${THREE.ShaderLib[k].fragmentShader}` }) as never;
    const g = lib("lambert") as { fragmentShader: string; vertexShader: string };
    patchGround(g as never, {} as never, null, true);
    expect(g.fragmentShader).toContain("uSheet, ");
    expect(g.fragmentShader).toContain("totalEmissiveRadiance +=");
    expect(g.vertexShader).toContain("vGlow = aGlow");
    const w = lib("standard") as { fragmentShader: string; vertexShader: string };
    patchLiquid(w as never, {} as never);
    expect(w.fragmentShader).toContain("uWaves, ");
    expect(w.fragmentShader).toContain("uCrust, ");
    expect(w.vertexShader).toContain("vFlow = aFlow");
  });
});

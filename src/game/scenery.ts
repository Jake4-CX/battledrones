/**
 * The ground's detail and the lava's crust (SCENERY.md): which files a level
 * of detail asks for, and how a sheet of them is laid out for the shaders.
 * Engine-free; art/textures.py bakes the files.
 */
import { Terrain, type Biome } from "../sim/types";
import type { DetailLevel } from "./graphics";

/** Px a side of one material. */
export const DETAIL_SIZE = { high: 1024, medium: 512 } as const;

/** A biome's sheet: its ground, rough, road and forest materials' light and dark, a quarter each. Low has none. */
export const detailUrl = (biome: Biome, level: DetailLevel): string | null =>
  level === "low" ? null : `assets/textures/detail-${biome}-${DETAIL_SIZE[level]}.webp`;

/** The cooled crust on lava; other biomes have none. */
export const crustUrl = (biome: Biome, level: DetailLevel): string | null =>
  level === "low" || biome !== "volcanic" ? null : `assets/textures/crust-${DETAIL_SIZE[level]}.webp`;

/** A sheet's four n × n quarters (RGBA pixels, grey) as one n × n texture, a quarter to a channel. */
export function packSheet(px: Uint8ClampedArray, n: number): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(n * n * 4);
  for (let q = 0; q < 4; q++) {
    const x0 = (q & 1) * n;
    const y0 = (q >> 1) * n;
    for (let y = 0; y < n; y++) {
      let s = ((y0 + y) * 2 * n + x0) * 4;
      let d = y * n * 4 + q;
      for (let x = 0; x < n; x++, s += 4, d += 4) out[d] = px[s]!;
    }
  }
  return out;
}

const CHANNEL: Partial<Record<Terrain, number>> = {
  [Terrain.Ground]: 0,
  [Terrain.Scrap]: 0,
  [Terrain.Crystal]: 0,
  [Terrain.Rough]: 1,
  [Terrain.Road]: 2,
  [Terrain.Forest]: 3
};

/** How much of each material (the sheet's channels) lies on every tile; rock and what's under water have none. */
export function materialMap(terrain: ArrayLike<number>): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(terrain.length * 4);
  for (let i = 0; i < terrain.length; i++) {
    const c = CHANNEL[terrain[i] as Terrain];
    if (c !== undefined) out[i * 4 + c] = 255;
  }
  return out;
}

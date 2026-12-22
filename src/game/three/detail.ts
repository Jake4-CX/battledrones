/**
 * The ground's detail and the lava's crust on this device (SCENERY.md): loads
 * what the player's level of detail asks for, changes it in mid-match, and
 * holds the shaders' uniforms, so a change recompiles nothing. Until a sheet
 * has come, or without one, the ground is as painted.
 */
import * as THREE from "three";
import type { Biome } from "../../sim/types";
import type { DetailLevel } from "../graphics";
import { crustUrl, detailUrl, DETAIL_SIZE, materialMap, packSheet } from "../scenery";
import { waves } from "./terrain-tex";

export interface DetailArt {
  level: "high" | "medium";
  /** The materials' light and dark, one to a channel (scenery.ts). */
  sheet: THREE.Texture;
  /** Lava's cooled crust, on lava maps. */
  crust: THREE.Texture | null;
}

/** What the loading screen passes on: the level it asked for, what has come of it, and what may still. */
export interface DetailStart {
  level: DetailLevel;
  art: DetailArt | null;
  coming: Promise<DetailArt | null>;
}

/** Give a level's textures a moment more (ms): a match never waits long for looks, the scene takes them up as they come. */
export async function patient(level: DetailLevel, coming: Promise<DetailArt | null>, ms = 1500): Promise<DetailStart> {
  const art = await Promise.race([coming, new Promise<null>((r) => setTimeout(() => r(null), ms))]);
  return { level, art, coming };
}

export interface DetailUniforms {
  uDetailOn: { value: number };
  uSheet: { value: THREE.Texture | null };
  /** How much of each material lies on a tile: a texel per tile. */
  uMats: { value: THREE.Texture | null };
}

export interface FlowUniforms {
  /** 1: the waves and the current; 0: the plain water and lava. */
  uLiq: { value: number };
  uWaves: { value: THREE.Texture | null };
  uCrustOn: { value: number };
  uCrust: { value: THREE.Texture | null };
}

/** Fetch a level's textures; null if the sheet can't be had (a lava map does without its crust). */
export async function loadDetail(biome: Biome, level: DetailLevel): Promise<DetailArt | null> {
  const url = detailUrl(biome, level);
  if (level === "low" || !url) return null;
  const loader = new THREE.TextureLoader();
  const crusts = crustUrl(biome, level);
  const [sheet, crust] = await Promise.all([
    new THREE.ImageLoader().loadAsync(url).then((im) => sheetTexture(im, DETAIL_SIZE[level])).catch(() => null),
    crusts ? loader.loadAsync(crusts).catch(() => null) : null
  ]);
  if (crust) {
    crust.colorSpace = THREE.SRGBColorSpace;
    crust.wrapS = crust.wrapT = THREE.RepeatWrapping;
    crust.anisotropy = 4;
  }
  if (sheet) return { level, sheet, crust };
  console.warn("ground detail failed:", biome, level);
  crust?.dispose();
  return null;
}

function sheetTexture(im: HTMLImageElement, n: number): THREE.Texture | null {
  const c = document.createElement("canvas");
  c.width = c.height = 2 * n;
  const ctx = c.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(im, 0, 0, 2 * n, 2 * n);
  const tex = new THREE.DataTexture(packSheet(ctx.getImageData(0, 0, 2 * n, 2 * n).data, n), n, n, THREE.RGBAFormat);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

export class SceneryDetail {
  readonly ground: DetailUniforms;
  readonly liquid: FlowUniforms = { uLiq: { value: 0 }, uWaves: { value: null }, uCrustOn: { value: 0 }, uCrust: { value: null } };
  private art: DetailArt | null = null;
  /** The level being fetched. */
  private coming: DetailLevel | null = null;
  private turn = 0;

  constructor(
    private biome: Biome,
    terrain: ArrayLike<number>,
    W: number,
    H: number,
    private load: (biome: Biome, level: "high" | "medium") => Promise<DetailArt | null> = loadDetail
  ) {
    const mats = new THREE.DataTexture(materialMap(terrain), W, H, THREE.RGBAFormat);
    mats.magFilter = mats.minFilter = THREE.LinearFilter;
    mats.needsUpdate = true;
    this.ground = { uDetailOn: { value: 0 }, uSheet: { value: null }, uMats: { value: mats } };
  }

  /** What the loading screen fetched, or is still fetching. */
  start(s: DetailStart): void {
    if (s.art) this.show(s.art);
    else if (s.level !== "low") this.follow(s.level, s.coming);
  }

  /** Draw at this level from now on (its textures follow as they come; the last choice wins). */
  set(level: DetailLevel): void {
    this.liquid.uLiq.value = level === "low" ? 0 : 1;
    if (level !== "low") this.liquid.uWaves.value ??= waves();
    if (level === "low") {
      this.turn++;
      this.coming = null;
      this.show(null);
      return;
    }
    if (this.art?.level === level) {
      this.turn++;
      this.coming = null;
      return;
    }
    if (this.coming === level) return;
    this.follow(level, this.load(this.biome, level));
  }

  private follow(level: DetailLevel, coming: Promise<DetailArt | null>): void {
    this.coming = level;
    const turn = ++this.turn;
    void coming.then((art) => {
      if (turn !== this.turn) return free(art);
      this.coming = null;
      // (if it can't be had, what was there stays)
      if (art) this.show(art);
    });
  }

  private show(art: DetailArt | null): void {
    if (this.art !== art) free(this.art);
    this.art = art;
    this.ground.uSheet.value = art?.sheet ?? null;
    this.ground.uDetailOn.value = art ? 1 : 0;
    this.liquid.uCrust.value = art?.crust ?? null;
    this.liquid.uCrustOn.value = art?.crust ? 1 : 0;
  }

  dispose(): void {
    this.set("low");
    this.ground.uMats.value?.dispose();
  }
}

function free(art: DetailArt | null): void {
  art?.sheet.dispose();
  art?.crust?.dispose();
}

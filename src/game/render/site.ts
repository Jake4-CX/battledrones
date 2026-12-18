/**
 * How a construction site looks (CONSTRUCTION.md): a pale holographic
 * blueprint while it waits for a crew; then the real model filling in from
 * the ground up behind a scaffold, a welding arc working along the build
 * line; then the scaffold comes down. Everything is drawn from the
 * building's own model, so every kind, side and biome works.
 */
import * as THREE from "three";
import { setVariant, siteMats } from "../three/materials";

export type SiteStage = "blueprint" | "building" | "done";

/** What a site shows at `progress` (0..1): a blueprint before any work, then building, then done. */
export function siteStage(progress: number): SiteStage {
  if (progress >= 1) return "done";
  return progress <= 0 ? "blueprint" : "building";
}

/** How high the build line stands over the model's base, for `height` its roof: 0 at the start, the roof when done. */
export function revealY(progress: number, height: number): number {
  return height * Math.min(1, Math.max(0, progress));
}

/** The scaffold's gunmetal poles and amber work lights (shared by every site). */
let poleMat: THREE.MeshStandardMaterial | null = null;
let lampMat: THREE.MeshBasicMaterial | null = null;
const box = new THREE.BoxGeometry(1, 1, 1);

/** Scaffolding round a `size`-tile footprint, `height` tall: corner poles, rails, and a lamp on top. */
function scaffold(size: number, height: number): THREE.Group {
  poleMat ??= new THREE.MeshStandardMaterial({ color: 0x59636f, roughness: 0.55, metalness: 0.55, flatShading: true });
  lampMat ??= new THREE.MeshBasicMaterial({ color: 0xffb347, toneMapped: false });
  const g = new THREE.Group();
  const h = Math.max(0.6, height + 0.12);
  const r = size / 2 - 0.04;
  const t = 0.045;
  const add = (w: number, hh: number, d: number, x: number, y: number, z: number, mat: THREE.Material = poleMat!) => {
    const m = new THREE.Mesh(box, mat);
    m.scale.set(w, hh, d);
    m.position.set(x, y, z);
    m.castShadow = mat === poleMat;
    g.add(m);
  };
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) add(t, h, t, sx * r, h / 2, sz * r);
  // rails at two heights round all four sides
  for (const y of [h * 0.45, h * 0.92]) {
    for (const sz of [-1, 1]) add(2 * r, t * 0.8, t * 0.8, 0, y, sz * r);
    for (const sx of [-1, 1]) add(t * 0.8, t * 0.8, 2 * r, sx * r, y, 0);
  }
  // an amber work lamp on two corners
  add(0.09, 0.09, 0.09, -r, h + 0.05, -r, lampMat);
  add(0.09, 0.09, 0.09, r, h + 0.05, r, lampMat);
  return g;
}

/** A spot on the build line for the welding arc (tile coordinates and height). */
export interface WeldAt {
  x: number;
  y: number;
  h: number;
}

/** One site's look, on top of its building's model (`root`, standing at (cx, base, cy) world). */
export class SiteView {
  private readonly plane = new THREE.Plane(new THREE.Vector3(0, -1, 0), 0);
  private readonly scaffold: THREE.Group;
  private mats: { mat: THREE.MeshStandardMaterial; clear: THREE.MeshStandardMaterial } | null = null;
  private stage: SiteStage | null = null;
  private weldT = 0;

  constructor(
    private readonly root: THREE.Object3D,
    private readonly size: number,
    private readonly height: number,
    private readonly base: number,
    private readonly cx: number,
    private readonly cy: number
  ) {
    this.scaffold = scaffold(size, height);
    root.add(this.scaffold);
  }

  /**
   * Show `progress` (0..1). `weld` is called now and then with a point on the
   * build line while it's going up (and on show).
   */
  update(progress: number, dtMs: number, onShow: boolean, weld: (p: WeldAt) => void): void {
    const stage = siteStage(progress);
    if (stage !== this.stage) {
      this.stage = stage;
      if (stage === "blueprint") setVariant(this.root, "blueprint");
      else if (stage === "building") this.clip();
    }
    if (stage !== "building") return;
    const line = revealY(progress, this.height);
    this.plane.constant = this.base + line;
    if (!onShow) return;
    this.weldT -= dtMs;
    if (this.weldT <= 0) {
      this.weldT = 220 + Math.random() * 380;
      // somewhere along the footprint's edge, at the build line
      const side = Math.floor(Math.random() * 4);
      const along = (Math.random() - 0.5) * this.size * 0.9;
      const out = (this.size / 2) * 0.92;
      const [dx, dy] = side === 0 ? [along, -out] : side === 1 ? [out, along] : side === 2 ? [along, out] : [-out, along];
      weld({ x: this.cx + dx, y: this.cy + dy, h: this.base + line });
    }
  }

  /** The site's own materials, cut off at the build line, in place of the shared ones. */
  private clip(): void {
    this.mats ??= siteMats(this.plane);
    const { mat, clear } = this.mats;
    this.root.traverse((o) => {
      if ((o as THREE.Mesh).isMesh && o.userData.model) (o as THREE.Mesh).material = o.userData.clear ? clear : mat;
    });
  }

  /** Finished (or gone): back to the shared materials, the scaffold down. */
  dispose(): void {
    this.root.remove(this.scaffold);
    setVariant(this.root, "normal");
    this.mats?.mat.dispose();
    this.mats?.clear.dispose();
    this.mats = null;
  }
}

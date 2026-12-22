import { Vis } from "../sim/fog";

/**
 * Fog texel targets (see the fog shader in three/materials.ts). Unexplored is already a full shroud at a
 * tile's heart; Uncharted's 1 also pushes it right up to the explored edge, past the edge's mist bank.
 */
export const FOG_TARGET = { visible: 0, explored: 0.5, unexplored: 0.94, uncharted: 1 };

/** This near its target (half a level of 255), a texel is there: a fade ends. */
const THERE = 1 / 512;

/**
 * The fog of war's picture: one texel a tile, and a border of shroud around
 * the map. Each fades to its target, and a soft 3×3 blur keeps the shader to
 * one lookup. Only what is still fading is worked out: on a 250-tile map
 * (CONTINENT.md) that is a few thousand texels of 63,504.
 */
export class FogFade {
  /** What the texture shows (0–255), (W+2) × (H+2). */
  readonly data: Uint8Array;
  /** Texels blurred in the last update. */
  blurred = 0;
  private readonly cur: Float32Array;
  /** Target by Vis. */
  private readonly targets: Float32Array;
  /** What faded in each row: first and last x (none: first > last). */
  private readonly from: Int32Array;
  private readonly to: Int32Array;

  constructor(
    private readonly W: number,
    private readonly H: number,
    /** Over unexplored ground, and past the map's edge. */
    shroud: number
  ) {
    const n = (W + 2) * (H + 2);
    this.data = new Uint8Array(n).fill(255);
    this.cur = new Float32Array(n).fill(1);
    this.targets = new Float32Array(3);
    this.targets[Vis.Unexplored] = shroud;
    this.targets[Vis.Explored] = FOG_TARGET.explored;
    this.targets[Vis.Visible] = FOG_TARGET.visible;
    this.from = new Int32Array(H + 2);
    this.to = new Int32Array(H + 2);
  }

  /** Fade on by `step` (0–1) of what's left. True: the picture changed. */
  update(vis: Uint8Array, step: number): boolean {
    this.fade(vis, step);
    return this.blur();
  }

  private fade(vis: Uint8Array, step: number): void {
    const { W, H, cur, targets } = this;
    const FW = W + 2;
    const edge = this.targets[Vis.Unexplored]!;
    for (let y = 0; y < H + 2; y++) {
      const inside = y > 0 && y <= H;
      const row = y * FW;
      const tiles = (y - 1) * W - 1;
      let a = FW;
      let b = -1;
      for (let x = 0; x < FW; x++) {
        const t = inside && x > 0 && x <= W ? targets[vis[tiles + x]!]! : edge;
        const c = cur[row + x]!;
        if (c === t) continue;
        const next = c + (t - c) * step;
        cur[row + x] = Math.abs(t - next) < THERE ? t : next;
        if (b < 0) a = x;
        b = x;
      }
      this.from[y] = a;
      this.to[y] = b;
    }
  }

  /** Blur what faded and the texels beside it. */
  private blur(): boolean {
    const FW = this.W + 2;
    const FH = this.H + 2;
    const { cur, data, from, to } = this;
    this.blurred = 0;
    let changed = false;
    for (let y = 0; y < FH; y++) {
      let a = FW;
      let b = -1;
      for (let yy = Math.max(0, y - 1); yy <= Math.min(FH - 1, y + 1); yy++) {
        a = Math.min(a, from[yy]!);
        b = Math.max(b, to[yy]!);
      }
      if (b < 0) continue;
      a = Math.max(0, a - 1);
      b = Math.min(FW - 1, b + 1);
      this.blurred += b - a + 1;
      for (let x = a; x <= b; x++) {
        let sum = 0;
        let wsum = 0;
        for (let dy = -1; dy <= 1; dy++) {
          const yy = y + dy;
          if (yy < 0 || yy >= FH) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const xx = x + dx;
            if (xx < 0 || xx >= FW) continue;
            const wgt = (dx === 0 ? 2 : 1) * (dy === 0 ? 2 : 1);
            sum += cur[yy * FW + xx]! * wgt;
            wsum += wgt;
          }
        }
        const v = Math.round((sum / wsum) * 255);
        if (data[y * FW + x] === v) continue;
        data[y * FW + x] = v;
        changed = true;
      }
    }
    return changed;
  }
}

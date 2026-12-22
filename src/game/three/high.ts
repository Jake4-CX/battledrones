import { Terrain } from "../../sim/types";

/**
 * The height of high ground (HIGH-GROUND.md), from the map's levels (sim/maps.ts highGround): flat a
 * storey up and flat down below, sloping on the ramps, and dropping only inside the cliffs' rock tiles.
 * Engine-free.
 */

/** How high a storey is (tiles). */
export const STOREY = 2.2;
/** Height samples per tile: the ground's own lattice (terrain.ts RES). */
export const HIGH_RES = 3;
/** Rock on high land with land under this level so near (tiles, centre to centre) is cliff. */
const NEAR = 2.9;
const LOW = 0.7;
/** How far inside a cliff to look for its foot and its brink (tiles). */
const LOOK = 4;
/** How far the way over is widened before it's smoothed, and how far it's smoothed (tiles): aircraft climb before the cliff. */
const WIDEN = 3.6;
const SMOOTH = 2;

const smooth = (t: number) => t * t * (3 - 2 * t);

export class HighGround {
  private constructor(
    private W: number,
    private H: number,
    /** Height at each lattice point, (W·RES+1) × (H·RES+1). */
    readonly lat: Float32Array,
    /** 1 for the cliffs' tiles. */
    readonly cliff: Uint8Array,
    /** What aircraft clear, at each tile's centre. */
    private over: Float32Array
  ) {}

  static of(terrain: ArrayLike<number>, W: number, H: number, levels: ArrayLike<number>): HighGround {
    const cliff = new Uint8Array(W * H);
    const R = Math.ceil(NEAR);
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const i = y * W + x;
        if (terrain[i] !== Terrain.Rock || levels[i]! < 1) continue;
        for (let dy = -R; dy <= R && !cliff[i]; dy++)
          for (let dx = -R; dx <= R; dx++) {
            const nx = x + dx;
            const ny = y + dy;
            if (nx < 0 || ny < 0 || nx >= W || ny >= H || Math.hypot(dx, dy) > NEAR || levels[ny * W + nx]! >= LOW) continue;
            cliff[i] = 1;
            break;
          }
      }
    const lat = lattice(W, H, levels, cliff);
    return new HighGround(W, H, lat, cliff, skyOver(W, H, lat));
  }

  /** The height of the land at tile point (x, y), its own relief aside (bilinear on the lattice; held at the map's edge). */
  at(x: number, y: number): number {
    const w = this.W * HIGH_RES + 1;
    return bilinear(this.lat, w, this.H * HIGH_RES + 1, x * HIGH_RES, y * HIGH_RES);
  }

  /** The height aircraft fly over at (x, y): never under the land, rising before a cliff and sinking after it. */
  sky(x: number, y: number): number {
    return bilinear(this.over, this.W, this.H, x - 0.5, y - 0.5);
  }
}

function bilinear(a: Float32Array, w: number, h: number, fx: number, fy: number): number {
  const x = Math.min(w - 1, Math.max(0, fx));
  const y = Math.min(h - 1, Math.max(0, fy));
  const i = Math.min(w - 2, Math.floor(x));
  const j = Math.min(h - 2, Math.floor(y));
  const u = x - i;
  const v = y - j;
  const k = j * w + i;
  return (a[k]! * (1 - u) + a[k + 1]! * u) * (1 - v) + (a[k + w]! * (1 - u) + a[k + w + 1]! * u) * v;
}

/**
 * Points on or beside open tiles take those tiles' levels, blended from centre to centre. Points inside a
 * cliff stand between its foot and its brink: how far along they are, steepened to a wall.
 */
function lattice(W: number, H: number, levels: ArrayLike<number>, cliff: Uint8Array): Float32Array {
  const w = W * HIGH_RES + 1;
  const h = H * HIGH_RES + 1;
  const out = new Float32Array(w * h).fill(NaN);
  const eps = 1e-6;
  for (let j = 0; j < h; j++)
    for (let i = 0; i < w; i++) {
      const x = i / HIGH_RES;
      const y = j / HIGH_RES;
      let touches = false;
      for (let ty = Math.floor(y - eps); ty <= Math.floor(y + eps); ty++)
        for (let tx = Math.floor(x - eps); tx <= Math.floor(x + eps); tx++)
          touches ||= tx >= 0 && ty >= 0 && tx < W && ty < H && !cliff[ty * W + tx];
      if (!touches) continue;
      let sum = 0;
      let ws = 0;
      const x0 = Math.floor(x - 0.5);
      const y0 = Math.floor(y - 0.5);
      for (let ty = y0; ty <= y0 + 1; ty++)
        for (let tx = x0; tx <= x0 + 1; tx++) {
          const t = Math.min(H - 1, Math.max(0, ty)) * W + Math.min(W - 1, Math.max(0, tx));
          if (cliff[t]) continue;
          const k = (1 - Math.abs(tx + 0.5 - x)) * (1 - Math.abs(ty + 0.5 - y));
          sum += levels[t]! * k;
          ws += k;
        }
      out[j * w + i] = ws > eps ? sum / ws : 0;
    }
  const open = out.slice();
  const R = LOOK * HIGH_RES;
  for (let j = 0; j < h; j++)
    for (let i = 0; i < w; i++) {
      if (!Number.isNaN(open[j * w + i]!)) continue;
      // the nearest foot and brink, and their levels round here (nearer counts for much more)
      let dl = LOOK;
      let dh = LOOK / 2;
      let ls = 0;
      let lw = 0;
      let hs = 0;
      let hw = 0;
      for (let b = Math.max(0, j - R); b <= Math.min(h - 1, j + R); b++)
        for (let a = Math.max(0, i - R); a <= Math.min(w - 1, i + R); a++) {
          const v = open[b * w + a]!;
          if (Number.isNaN(v)) continue;
          const d2 = ((a - i) * (a - i) + (b - j) * (b - j)) / (HIGH_RES * HIGH_RES);
          const k = 1 / (d2 * d2);
          const d = Math.sqrt(d2);
          if (v < LOW) {
            dl = Math.min(dl, d);
            ls += v * k;
            lw += k;
          } else {
            dh = Math.min(dh, d);
            hs += v * k;
            hw += k;
          }
        }
      const lo = lw > 0 ? ls / lw : 1;
      const hi = hw > 0 ? hs / hw : 1;
      const t = Math.min(1, Math.max(0, (dl / (dl + dh) - 0.5) * 1.5 + 0.5));
      out[j * w + i] = lo + (hi - lo) * smooth(t);
    }
  for (let i = 0; i < out.length; i++) out[i] = out[i]! * STOREY;
  return out;
}

/** The highest land within WIDEN of each tile's centre, then smoothed over a smaller square: so never under the land itself. */
function skyOver(W: number, H: number, lat: Float32Array): Float32Array {
  const w = W * HIGH_RES + 1;
  const top = new Float32Array(W * H);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++)
      for (let b = y * HIGH_RES; b <= (y + 1) * HIGH_RES; b++)
        for (let a = x * HIGH_RES; a <= (x + 1) * HIGH_RES; a++) top[y * W + x] = Math.max(top[y * W + x]!, lat[b * w + a]!);
  const wide = new Float32Array(W * H);
  const R = Math.ceil(WIDEN);
  const near = (x: number, y: number, r: number, see: (v: number) => void, from: Float32Array, round: boolean) => {
    for (let dy = -r; dy <= r; dy++)
      for (let dx = -r; dx <= r; dx++) {
        if (round && Math.hypot(dx, dy) > WIDEN) continue;
        see(from[Math.min(H - 1, Math.max(0, y + dy)) * W + Math.min(W - 1, Math.max(0, x + dx))]!);
      }
  };
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      let m = 0;
      near(x, y, R, (v) => (m = Math.max(m, v)), top, true);
      wide[y * W + x] = m;
    }
  const out = new Float32Array(W * H);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      let s = 0;
      near(x, y, SMOOTH, (v) => (s += v), wide, false);
      out[y * W + x] = s / (2 * SMOOTH + 1) ** 2;
    }
  return out;
}

/**
 * The rivers' current, for the water and lava shaders (SCENERY.md): looks
 * only, engine-free. Water runs from where a river enters the map to where it
 * leaves, so a river is treated like a sheet of metal with a voltage across
 * it: full where it enters, none where it leaves, nothing through the banks.
 * The slope of that is a current that follows every bend, splits at a fork
 * and is still in a dead end. A long river that ends inland runs from there
 * (a spring) to the edge, or from end to end. Lakes and the open sea have none.
 */
import { Terrain } from "../../sim/types";

const WET = new Set<number>([Terrain.Water, Terrain.Bridge, Terrain.Shallows, Terrain.Deep]);

/** The current on every tile (x, y pairs), its length 0 to 1. */
export function riverFlow(terrain: ArrayLike<number>, W: number, H: number): Float32Array {
  const out = new Float32Array(W * H * 2);
  const body = new Int32Array(W * H).fill(-1);
  const near = (i: number, f: (j: number, dx: number, dy: number) => void) => {
    const x = i % W;
    if (x > 0) f(i - 1, -1, 0);
    if (x < W - 1) f(i + 1, 1, 0);
    if (i >= W) f(i - W, 0, -1);
    if (i < W * (H - 1)) f(i + W, 0, 1);
  };
  const edge = (i: number) => i % W === 0 || i % W === W - 1 || i < W || i >= W * (H - 1);
  for (let s = 0; s < W * H; s++) {
    if (body[s] !== -1 || !WET.has(terrain[s]!)) continue;
    // one body of water, `body` numbering its tiles
    const tiles = [s];
    body[s] = 0;
    for (let k = 0; k < tiles.length; k++)
      near(tiles[k]!, (j) => {
        if (body[j] === -1 && WET.has(terrain[j]!)) {
          body[j] = tiles.length;
          tiles.push(j);
        }
      });
    if (tiles.some((i) => terrain[i] === Terrain.Deep)) continue;
    let mouths = openings(tiles, near, edge);
    if (mouths.length < 2) mouths = ends(tiles, body, mouths[0], near);
    if (mouths.length < 2) continue;
    current(tiles, body, mouths, near, out);
  }
  return out;
}

type Near = (i: number, f: (j: number, dx: number, dy: number) => void) => void;

/** Where a body of water meets the map's edge: runs of touching edge tiles. */
function openings(tiles: number[], near: Near, edge: (i: number) => boolean): number[][] {
  const left = new Set(tiles.filter(edge));
  const out: number[][] = [];
  for (const s of left) {
    left.delete(s);
    const run = [s];
    for (let k = 0; k < run.length; k++) near(run[k]!, (j) => left.delete(j) && run.push(j));
    out.push(run);
  }
  return out;
}

/** A river is at least this many tiles long, and this many times longer than it is wide. */
const LONG = 12;
const SLIM = 5;

/**
 * The two ends of a long, thin body of water that meets the map's edge at `mouth` or nowhere: the spot
 * farthest from its mouth, or the two farthest apart. None for a lake.
 */
function ends(tiles: number[], body: Int32Array, mouth: number[] | undefined, near: Near): number[][] {
  const farthest = (from: number[]) => {
    const steps = new Int32Array(tiles.length).fill(-1);
    const q = from.slice();
    for (const i of q) steps[body[i]!] = 0;
    for (let k = 0; k < q.length; k++)
      near(q[k]!, (j) => {
        if (body[j]! < 0 || steps[body[j]!] !== -1) return;
        steps[body[j]!] = steps[body[q[k]!]!]! + 1;
        q.push(j);
      });
    const at = q[q.length - 1]!;
    return { at, far: steps[body[at]!]! };
  };
  const spot = (i: number) => {
    const out = [i];
    near(i, (j) => body[j]! >= 0 && out.push(j));
    return out;
  };
  const from = mouth ?? spot(farthest([tiles[0]!]).at);
  const { at, far } = farthest(from);
  if (far < LONG || tiles.length > (far * far) / SLIM) return [];
  return [spot(at), from];
}

/** Solve one body (conjugate gradients: a river is long and thin, which simple sweeps take ages over) and write its current. */
function current(tiles: number[], body: Int32Array, mouths: number[][], near: Near, out: Float32Array): void {
  const n = tiles.length;
  const nb = tiles.map((i) => {
    const l: { k: number; dx: number; dy: number }[] = [];
    near(i, (j, dx, dy) => body[j]! >= 0 && l.push({ k: body[j]!, dx, dy }));
    return l;
  });
  // held at 1 where it enters and 0 where it leaves
  const held = new Float64Array(n).fill(NaN);
  mouths.forEach((m, k) => m.forEach((i) => (held[body[i]!] = k === 0 ? 1 : 0)));
  const free = (k: number) => Number.isNaN(held[k]!);
  const v = held.map((h) => (Number.isNaN(h) ? 0.5 : h));
  const A = (p: Float64Array, q: Float64Array) => {
    for (let k = 0; k < n; k++) {
      let s = 0;
      if (free(k)) for (const e of nb[k]!) s += p[k]! - p[e.k]!;
      q[k] = s;
    }
  };
  const q = new Float64Array(n);
  A(v, q);
  const r = q.map((x) => -x);
  const p = r.slice();
  let rr = r.reduce((s, x) => s + x * x, 0);
  for (let it = 0; it < 4 * n && rr > 1e-14; it++) {
    A(p, q);
    let pq = 0;
    for (let k = 0; k < n; k++) pq += p[k]! * q[k]!;
    if (pq <= 0) break;
    const a = rr / pq;
    let next = 0;
    for (let k = 0; k < n; k++) {
      v[k] = v[k]! + a * p[k]!;
      r[k] = r[k]! - a * q[k]!;
      next += r[k]! * r[k]!;
    }
    for (let k = 0; k < n; k++) p[k] = r[k]! + (next / rr) * p[k]!;
    rr = next;
  }
  // downhill (nothing through a bank), then evened out over neighbours: the banks are stairs of tiles
  let fx = new Float64Array(n);
  let fy = new Float64Array(n);
  nb.forEach((l, k) => {
    for (const e of l) {
      const d = v[k]! - v[e.k]!;
      // (at the map's edge the river carries on: what comes in on one side goes out on the other)
      const share = free(k) ? 0.5 : 1;
      fx[k] = fx[k]! + d * e.dx * share;
      fy[k] = fy[k]! + d * e.dy * share;
    }
  });
  for (let pass = 0; pass < 2; pass++) {
    const smooth = (f: Float64Array) => f.map((x, k) => nb[k]!.reduce((s, e) => s + f[e.k]!, 2 * x) / (nb[k]!.length + 2));
    fx = smooth(fx) as typeof fx;
    fy = smooth(fy) as typeof fy;
  }
  // the usual pace is 1; a backwater far under it lies still
  const pace = Array.from(fx, (x, k) => Math.hypot(x, fy[k]!)).filter((l) => l > 1e-6).sort((a, b) => a - b);
  const ref = pace[Math.floor(pace.length / 2)];
  if (!ref) return;
  tiles.forEach((i, k) => {
    const l = Math.hypot(fx[k]!, fy[k]!);
    const t = Math.min(1, l / (ref * 0.8));
    const to = l > 1e-6 && t > 0.05 ? t / l : 0;
    out[i * 2] = fx[k]! * to;
    out[i * 2 + 1] = fy[k]! * to;
  });
}

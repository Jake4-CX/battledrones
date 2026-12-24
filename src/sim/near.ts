/**
 * Who is near a spot, without going through the whole army (SPEED.md).
 *
 * Units and buildings are kept by the square of tiles they stand in, only
 * while a part of the tick needs it: combat and movement each open it afresh
 * and close it when they are done. Whoever moves a unit while it's open says
 * so (movedNear). It is no part of the world: nothing of it is ever saved,
 * copied or hashed.
 *
 * What it hands out comes in the world's own order, so a rule that goes
 * through it settles its ties just as it would going through everybody.
 */
import { BUILDINGS } from "./balance";
import type { Building, Unit, World } from "./types";

/** For tests and measuring: switched off, everybody is always handed out; how many were, ever. */
export const NEAR = { on: true, looked: 0 };

/** Squares of 4 by 4 tiles. */
const SHIFT = 2;
/** Beyond the reach asked for: a hair for rounding, and what a building's far corner lies from the tile it's kept by. */
const HAIR = 0.01;
const FOOTPRINT = Math.max(...Object.values(BUILDINGS).map((b) => b.size));

/** Things by square: a chain of them for each (`head`, then `next` until -1), in the world's order when made. */
class Squares<T> {
  things: T[] = [];
  head = new Int32Array(0);
  next = new Int32Array(0);
  square = new Int32Array(0);
  cols = 0;
  rows = 0;

  clear(w: World, n: number): void {
    this.cols = (w.width >> SHIFT) + 1;
    this.rows = (w.height >> SHIFT) + 1;
    const squares = this.cols * this.rows;
    if (this.head.length !== squares) this.head = new Int32Array(squares);
    this.head.fill(-1);
    if (this.next.length < n) {
      this.next = new Int32Array(n * 2);
      this.square = new Int32Array(n * 2);
    }
    this.things.length = 0;
  }

  /** The square of a point (the nearest one, off the map). */
  at(x: number, y: number): number {
    const cx = Math.min(this.cols - 1, Math.max(0, Math.floor(x) >> SHIFT));
    const cy = Math.min(this.rows - 1, Math.max(0, Math.floor(y) >> SHIFT));
    return cy * this.cols + cx;
  }

  put(i: number, square: number): void {
    this.next[i] = this.head[square]!;
    this.head[square] = i;
    this.square[i] = square;
  }

  move(i: number, to: number): void {
    const from = this.square[i]!;
    if (from === to) return;
    if (this.head[from] === i) this.head[from] = this.next[i]!;
    else {
      let k = this.head[from]!;
      while (this.next[k] !== i) k = this.next[k]!;
      this.next[k] = this.next[i]!;
    }
    this.put(i, to);
  }

  /** Everything after `after` in the squares from (x0, y0) to (x1, y1), in order. */
  within(x0: number, y0: number, x1: number, y1: number, after: number): T[] {
    const a = this.at(x0, y0), b = this.at(x1, y1), wide = (b % this.cols) - (a % this.cols);
    let n = 0;
    for (let row = a; row <= b; row += this.cols)
      for (let s = row; s <= row + wide; s++)
        for (let i = this.head[s]!; i >= 0; i = this.next[i]!) {
          if (i <= after) continue;
          if (n === found.length) {
            const more = new Int32Array(n * 2);
            more.set(found);
            found = more;
          }
          found[n++] = i;
        }
    if (n > 24) found.subarray(0, n).sort();
    else
      for (let i = 1; i < n; i++) {
        const v = found[i]!;
        let k = i;
        while (k > 0 && found[k - 1]! > v) found[k] = found[--k]!;
        found[k] = v;
      }
    NEAR.looked += n;
    const out = new Array<T>(n);
    for (let i = 0; i < n; i++) out[i] = this.things[found[i]!]!;
    return out;
  }
}

let found = new Int32Array(256);
/** The world it is open for (null: closed). */
let open: World | null = null;
const units = new Squares<Unit>();
const buildings = new Squares<Building>();
const placeOf = new Map<Unit, number>();

/** From here until closeNear, only movedNear's callers move units, and nobody comes or goes. */
export function openNear(w: World): void {
  open = null;
  if (!NEAR.on) return;
  units.clear(w, w.units.size);
  placeOf.clear();
  for (const u of w.units.values()) placeOf.set(u, units.things.push(u) - 1);
  // (from the last to the first, so each chain is in order)
  for (let i = units.things.length - 1; i >= 0; i--) units.put(i, units.at(units.things[i]!.x, units.things[i]!.y));
  buildings.clear(w, w.buildings.size);
  for (const b of w.buildings.values()) buildings.things.push(b);
  for (let i = buildings.things.length - 1; i >= 0; i--) buildings.put(i, buildings.at(buildings.things[i]!.tx, buildings.things[i]!.ty));
  open = w;
}

export function closeNear(): void {
  open = null;
}

/** `u` stands somewhere else now. */
export function movedNear(w: World, u: Unit): void {
  if (open !== w) return;
  const i = placeOf.get(u);
  if (i !== undefined) units.move(i, units.at(u.x, u.y));
}

/**
 * Every unit within `r` tiles of (x, y), and maybe some farther off, in the
 * world's order; with `after`, only those that come after it. Closed, it is everybody.
 */
export function unitsNear(w: World, x: number, y: number, r: number, after?: Unit): Iterable<Unit> {
  if (open === w && units.things.length === w.units.size) {
    const reach = r + HAIR;
    return units.within(x - reach, y - reach, x + reach, y + reach, after ? placeOf.get(after)! : -1);
  }
  NEAR.looked += w.units.size;
  if (!after) return w.units.values();
  const all = [...w.units.values()];
  return all.slice(all.indexOf(after) + 1);
}

/** Every building whose footprint is within `r` tiles of (x, y), as unitsNear. */
export function buildingsNear(w: World, x: number, y: number, r: number): Iterable<Building> {
  if (open === w && buildings.things.length === w.buildings.size) {
    const reach = r + HAIR;
    return buildings.within(x - reach - FOOTPRINT, y - reach - FOOTPRINT, x + reach, y + reach, -1);
  }
  NEAR.looked += w.buildings.size;
  return w.buildings.values();
}

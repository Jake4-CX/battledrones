/** `npm run lab -- speed` (SPEED.md): the same crowded battles on this code and on main's, and how long a step takes each. */
import { crowd, everything, play } from "./crowd";

export interface Paced {
  /** Map and size of the battle, as people read it. */
  what: string;
  /** Milliseconds a step on main's code and on this. */
  base: number;
  here: number;
  /** Did both play the same battle, to the last bit? */
  same: boolean;
}

/** What is played: one of each size people play. `steps` in each of a few rounds. */
export const CROWDS: readonly { what: string; map: string; perSide: number; steps: number }[] = [
  { what: "Riverlands, 80 units", map: "riverlands", perSide: 40, steps: 1000 },
  { what: "Compass Rose, 160 units", map: "compass-rose", perSide: 40, steps: 600 },
  { what: "Continent, 400 units", map: "continent", perSide: 100, steps: 300 }
];

/** Slower than main by more than a busy computer explains? */
export const slower = (p: Paced): boolean => p.here > p.base * 1.15;

export function speedLine(p: Paced): string {
  const times = p.base / p.here;
  const how = times > 1.1 ? `${times.toFixed(1)} times as fast` : times < 1 / 1.1 ? `${(1 / times).toFixed(1)} times as SLOW` : "about the same";
  return `${p.what}: ${p.base.toFixed(1)} ms a step on main, ${p.here.toFixed(1)} ms here (${how}). ${p.same ? "The same battle." : "Not the same battle: the rules changed."}`;
}

/** One round of one of them (speed-worker.mjs runs this from both codes in turn): time a step, and the battle's end. */
export function round(i: number): { ms: number; end: string } {
  const { map, perSide, steps } = CROWDS[i]!;
  const c = crowd(map, perSide);
  const t = performance.now();
  play(c, steps);
  return { ms: (performance.now() - t) / Math.max(1, c.w.tick), end: everything(c) };
}

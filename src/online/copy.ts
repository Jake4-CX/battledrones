/**
 * A copy of a battle (REJOIN.md): everything a page knows of it after a tick,
 * as text another page can carry on from exactly. The packer takes plain data
 * only (objects, arrays, maps, sets, number grids, text) and keeps every
 * number to the last bit, every order of keys, and an object held in two
 * places one object. The reader trusts nothing: a copy comes from another
 * person's browser. Engine-free.
 */
import type { ChronicleSnapshot } from "../game/chronicle";
import type { AiState } from "../sim/ai/commander";
import type { Faction, World } from "../sim/types";

export interface BattleCopy {
  tick: number;
  world: World;
  /** The AIs playing a seat, each with what it keeps beside its state (sim/ai/memory.ts). */
  ais: [Faction, AiState, Record<string, unknown>][];
  scene: SceneMemory | null;
}

/** What the game screen remembers of a battle besides the world. */
export interface SceneMemory {
  /** The report's story so far. */
  chronicle: ChronicleSnapshot;
  /** The scoreboard's: what each side had when last in. */
  scores: [string, number][];
}

/** Has it the shape the screen counts on? */
export function sceneFits(m: SceneMemory): boolean {
  const c = m.chronicle;
  return (
    [c.samples, c.deaths, c.strikes, c.out, m.scores].every(Array.isArray) &&
    [c.built, c.firstBuilt, c.factories, c.fallen, c.refs.hq, c.startGoliaths].every((x) => x !== null && typeof x === "object")
  );
}

const GRIDS = { Uint8Array, Uint8ClampedArray, Int8Array, Uint16Array, Int16Array, Uint32Array, Int32Array, Float32Array, Float64Array } as const;
type Grid = InstanceType<(typeof GRIDS)[keyof typeof GRIDS]>;
/** The most cells in all of a copy's grids (the largest map has some forty grids of 62,500). */
const MAX_CELLS = 20_000_000;
/** The most objects, lists and the like in one copy (the largest seen: 23,000). */
const MAX_THINGS = 200_000;
const MAX_DEPTH = 100;
/** Names and ids: nothing that could be markup where a page shows it. */
const TEXT = /^[^\u0000-\u001f\u007f<>&"'`\\]{0,200}$/;
const KEY = /^[\w-][\w .:-]{0,60}$/;
const BAD_KEYS = new Set(["__proto__", "constructor", "prototype"]);

/**
 * Plain data as text. In it, an object with one of these keys is something
 * JSON has no word for: $n a number, $u undefined, $m a map, $s a set, $t a
 * grid (as runs: how many, of what), $r the n-th object from the start again.
 */
export function packData(x: unknown): string {
  const seen = new Map<object, number>();
  const put = (v: unknown): unknown => {
    if (typeof v === "number") return Number.isFinite(v) && !Object.is(v, -0) ? v : { $n: Object.is(v, -0) ? "-0" : String(v) };
    if (v === undefined) return { $u: 1 };
    if (v === null || typeof v === "string" || typeof v === "boolean") return v;
    if (typeof v !== "object") throw new Error(`a copy can't hold a ${typeof v}`);
    const before = seen.get(v);
    if (before !== undefined) return { $r: before };
    seen.set(v, seen.size);
    if (Array.isArray(v)) return Array.from(v, put);
    if (v instanceof Map) return { $m: Array.from(v, ([k, x]) => [put(k), put(x)]) };
    if (v instanceof Set) return { $s: Array.from(v, put) };
    if (ArrayBuffer.isView(v)) {
      const g = v as Grid;
      if (!Object.hasOwn(GRIDS, g.constructor.name)) throw new Error(`a copy can't hold a ${g.constructor.name}`);
      const r: unknown[] = [];
      for (let i = 0; i < g.length; ) {
        let j = i + 1;
        while (j < g.length && Object.is(g[j], g[i])) j++;
        r.push(j - i, put(g[i]));
        i = j;
      }
      return { $t: g.constructor.name, n: g.length, r };
    }
    const proto = Object.getPrototypeOf(v) as unknown;
    if (proto !== Object.prototype && proto !== null) throw new Error(`a copy can't hold a ${(v as object).constructor?.name ?? "thing like that"}`);
    const o: Record<string, unknown> = {};
    for (const [k, y] of Object.entries(v)) {
      if (!KEY.test(k) || BAD_KEYS.has(k)) throw new Error(`a copy can't hold the key ${k}`);
      o[k] = put(y);
    }
    return o;
  };
  return JSON.stringify(put(x));
}

const bad = (what: string): never => {
  throw new Error(`not a copy: ${what}`);
};
const count = (x: unknown): x is number => Number.isInteger(x) && (x as number) >= 0;

/** The data in a packed text. Throws on anything packData wouldn't have made. */
export function readData(text: string): unknown {
  const seen: unknown[] = [];
  let cells = 0;
  const number = (v: unknown): number => {
    if (typeof v === "number") return v;
    const n = v && typeof v === "object" ? (v as { $n?: unknown }).$n : undefined;
    return n === "-0" ? -0 : n === "NaN" ? NaN : n === "Infinity" ? Infinity : n === "-Infinity" ? -Infinity : bad("a number");
  };
  const get = (v: unknown, depth: number): unknown => {
    if (typeof v === "string") return TEXT.test(v) ? v : bad("text");
    if (v === null || typeof v !== "object") return v;
    if (depth > MAX_DEPTH || seen.length > MAX_THINGS) return bad("too much");
    const list = (x: unknown): unknown[] => (Array.isArray(x) ? x : bad("a list"));
    if (Array.isArray(v)) {
      const a: unknown[] = [];
      seen.push(a);
      for (const x of v) a.push(get(x, depth + 1));
      return a;
    }
    const o = v as Record<string, unknown>;
    if ("$n" in o) return number(o);
    if ("$u" in o) return undefined;
    if ("$r" in o) return count(o.$r) && o.$r < seen.length ? seen[o.$r] : bad("a reference");
    if ("$m" in o) {
      const m = new Map<unknown, unknown>();
      seen.push(m);
      for (const e of list(o.$m)) {
        const [k, x] = list(e);
        const key = get(k, depth + 1);
        m.set(key, get(x, depth + 1));
      }
      return m;
    }
    if ("$s" in o) {
      const s = new Set<unknown>();
      seen.push(s);
      for (const x of list(o.$s)) s.add(get(x, depth + 1));
      return s;
    }
    if ("$t" in o) {
      const { $t: type, n } = o;
      if (typeof type !== "string" || !Object.hasOwn(GRIDS, type) || !count(n) || (cells += n) > MAX_CELLS) return bad("a grid");
      const g = new GRIDS[type as keyof typeof GRIDS](n);
      seen.push(g);
      const r = list(o.r);
      let i = 0;
      for (let k = 0; k < r.length; k += 2) {
        const run = r[k];
        if (!count(run) || run === 0 || i + run > n) return bad("a grid's runs");
        g.fill(number(r[k + 1]), i, (i += run));
      }
      return i === n ? g : bad("a grid's length");
    }
    const out: Record<string, unknown> = {};
    seen.push(out);
    for (const k of Object.keys(o)) {
      if (!KEY.test(k) || BAD_KEYS.has(k)) return bad("a key");
      out[k] = get(o[k], depth + 1);
    }
    return out;
  };
  return get(JSON.parse(text), 0);
}

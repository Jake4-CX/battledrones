/** The packer behind a copy of a battle (REJOIN.md "A copy"): everything there and back exactly, and nothing else let in. */
import { describe, expect, it } from "vitest";
import { packData, readData } from "../src/online/copy";
import { MAX_TEXT, browserZip } from "../src/online/zip";

const back = <T>(x: T): T => readData(packData(x)) as T;

describe("packing", () => {
  it("every value a battle holds, to the last bit", () => {
    const x = {
      n: [0, -0, 1, -1.5, 0.1 + 0.2, 1e300, 5e-324, Infinity, -Infinity, NaN, -1e9], s: ["", "fab-plant", "random:123-ice"], b: [true, false, null, undefined],
      m: new Map<unknown, unknown>([[7, { a: 1 }], [3, new Map([["k", new Set([2, 1])]])]]), none: undefined,
      u8: Uint8Array.of(1, 1, 1, 0, 9), i32: Int32Array.of(-5, -5, 7), f64: Float64Array.of(0.25, 0.25, -0, 3), empty: new Float32Array(0)
    };
    const y = back(x);
    expect(y).toStrictEqual(x);
    expect(Object.is(y.n[1], -0)).toBe(true);
    expect("none" in y).toBe(true);
    expect([...y.m.keys()]).toEqual([7, 3]);
    expect(Object.keys(y)).toEqual(Object.keys(x));
  });

  it("a grid of one value takes no room", () => {
    expect(packData(new Uint8Array(250 * 250)).length).toBeLessThan(80);
  });

  it("something held in two places is still one thing, and a ring stays a ring", () => {
    const p = { x: 1, y: 2 };
    const g = new Uint8Array(4);
    const x = { a: [p, { q: p }], m: new Map([[1, p]]), g, h: g } as { a: [object, { q: object }]; m: Map<number, object>; g: Uint8Array; h: Uint8Array; me?: unknown };
    x.me = x;
    const y = back(x);
    expect(y.a[0]).toBe(y.a[1].q);
    expect(y.m.get(1)).toBe(y.a[0]);
    expect(y.g).toBe(y.h);
    expect(y.me).toBe(y);
  });

  it("won't pack what it couldn't bring back", () => {
    class Thing { x = 1; }
    for (const bad of [() => 1, new Thing(), new Date(), new WeakMap(), Symbol("s"), 10n, { $m: 1 }]) expect(() => packData({ bad })).toThrow();
  });
});

describe("reading what somebody else sent", () => {
  it("only plain data: no markup, no strange keys, no made-up grids or references", () => {
    for (const bad of [
      "", "{", '"<img src=x>"', '{"a":"x&amp;"}', '{"a":"\\u0000"}', JSON.stringify("x".repeat(500)), '{"__proto__":{"x":1}}', '{"<b>":1}', '{"constructor":1}', '{"$x":1}',
      '{"$r":5}', '{"$r":-1}', '{"$n":"12"}', '{"$t":"Function","n":1,"r":[1,0]}', '{"$t":"Uint8Array","n":9999999999,"r":[1,0]}', '{"$t":"Uint8Array","n":2,"r":[3,0]}',
      '{"$t":"Uint8Array","n":2,"r":[1,0]}', '{"$t":"Uint8Array","n":2,"r":[1.5,0,0.5,1]}', '{"$t":"Uint8Array","n":2,"r":[2,"a"]}', '{"$m":[1]}', '{"$m":{}}', '{"$s":1}', "[".repeat(5000) + "]".repeat(5000)
    ]) expect(() => readData(bad), bad.slice(0, 60)).toThrow();
    expect(({} as { x?: number }).x).toBeUndefined();
  });

  it("a little text that means a great many things is refused before it fills the memory", () => {
    expect(() => readData(`[${Array(300_000).fill("{}").join()}]`)).toThrow();
    expect(MAX_TEXT).toBeLessThanOrEqual(4_000_000);
  });

  it("the grids of one copy together can't fill the memory", () => {
    const grid = '{"$t":"Float64Array","n":1000000,"r":[1000000,0]}';
    expect(() => readData(`[${Array(100).fill(grid).join()}]`)).toThrow();
  });
});

describe("the browser's compression", () => {
  const zip = browserZip()!;
  const pack = (t: string) => new Promise<string | null>((r) => zip.pack(t, r));
  const unpack = (t: string) => new Promise<string | null>((r) => zip.unpack(t, r));
  it("there and back, as text a message can carry", async () => {
    const text = JSON.stringify(Array.from({ length: 20_000 }, (_, i) => i * 7));
    const data = (await pack(text))!;
    expect(data).toMatch(/^[A-Za-z0-9+/]+=*$/);
    expect(data.length).toBeLessThan(text.length);
    expect(await unpack(data)).toBe(text);
  });
  it("nonsense is refused, and so is a little that swells into a lot", async () => {
    expect(await unpack("!!!")).toBeNull();
    expect(await unpack("AAAA")).toBeNull();
    const data = (await pack("some text to cut short, some text to cut short"))!;
    expect(await unpack(data.slice(0, 24))).toBeNull();
    const bomb = (await pack("0".repeat(MAX_TEXT + 10)))!;
    expect(bomb.length).toBeLessThan(100_000);
    expect(await unpack(bomb)).toBeNull();
  }, 30_000);
  it("a browser without it has none", () => {
    expect(browserZip({})).toBeNull();
  });
});

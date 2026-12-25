// @ts-nocheck (Node's own types aren't installed here, as for tools/: the types cover the game)
/** The game server over real connections (ONLINE.md "The server"): the game's files, and battles over WebSockets. */
import { gunzipSync } from "node:zlib";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PROTO } from "../src/online/protocol";
import WebSocket from "ws";

let server;
let port = 0;
const SCRIPT = "console.log('battle');".repeat(200);

beforeAll(async () => {
  // (by a computed path, or tsc would follow it into server/)
  const { gameServer } = await import(/* @vite-ignore */ ["..", "server", "serve.ts"].join("/"));
  const dir = mkdtempSync(join(tmpdir(), "bd-server-"));
  const root = join(dir, "dist");
  mkdirSync(join(root, "assets"), { recursive: true });
  writeFileSync(join(dir, "secret.txt"), "no");
  writeFileSync(join(root, "index.html"), "<!doctype html><title>Battle Drones</title>");
  writeFileSync(join(root, "assets/main-Ab3_dE9x.js"), SCRIPT);
  writeFileSync(join(root, "assets/tile.webp"), "pixels");
  server = await gameServer({ root, port: 0, host: "127.0.0.1", max: 2, origins: ["https://drones.example"] });
  port = server.port;
});
afterAll(() => server.close());

/** (fetch tidies `..` out of a path and unpacks by itself: this asks for exactly what it's given) */
const get = (path: string, headers: Record<string, string> = {}, method = "GET") =>
  new Promise<{ status: number; headers: Record<string, string | string[] | undefined>; body: Buffer }>((done, fail) => {
    const r = request({ port, host: "127.0.0.1", path, headers, method }, (res) => {
      const parts: Buffer[] = [];
      res.on("data", (d: Buffer) => parts.push(d)).on("end", () => done({ status: res.statusCode!, headers: res.headers, body: Buffer.concat(parts) }));
    });
    r.on("error", fail).end();
  });

/** A page's connection: what it was told, and a wait for one thing. */
function page(headers: Record<string, string> = {}) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/play`, { headers });
  const got: { t: string; [k: string]: unknown }[] = [];
  let seen: () => void = () => undefined;
  let code: number | null = null;
  ws.on("message", (d) => (got.push(JSON.parse(String(d))), seen()));
  ws.on("close", (c) => ((code = c), seen()));
  ws.on("error", () => undefined);
  const until = async <T,>(what: () => T | undefined | null | false): Promise<T> => {
    for (;;) {
      const v = what();
      if (v) return v;
      await new Promise<void>((r) => (seen = r));
    }
  };
  return {
    ws, got,
    open: () => new Promise<void>((r) => ws.once("open", r)),
    say: (m: object) => ws.send(JSON.stringify(m)),
    told: (t: string) => until(() => got.findLast((m) => m.t === t)),
    closed: async () => (await until(() => code !== null), code)
  };
}
const hello = (name: string, more: object) => ({ proto: PROTO, build: "b", name, key: name.toLowerCase().padEnd(16, "k"), ...more });

describe("the game's files", () => {
  it("the page at the root, checked each time", async () => {
    const r = await get("/");
    expect(r.status).toBe(200);
    expect(String(r.body)).toContain("Battle Drones");
    expect(r.headers).toMatchObject({ "content-type": "text/html; charset=utf-8", "cache-control": "no-cache", "x-content-type-options": "nosniff" });
    expect((await get("/", { "if-none-match": r.headers.etag as string })).status).toBe(304);
    expect((await get("/index.html?map=x", {}, "HEAD")).body.length).toBe(0);
  });
  it("scripts packed, and kept for good when their name has a hash", async () => {
    const r = await get("/assets/main-Ab3_dE9x.js", { "accept-encoding": "br, gzip" });
    expect(r.headers).toMatchObject({ "content-type": "text/javascript; charset=utf-8", "content-encoding": "gzip", "cache-control": "public, max-age=31536000, immutable" });
    expect(String(gunzipSync(r.body))).toBe(SCRIPT);
    expect(r.body.length).toBeLessThan(SCRIPT.length / 5);
    expect(String((await get("/assets/main-Ab3_dE9x.js")).body)).toBe(SCRIPT);
    expect((await get("/assets/tile.webp", { "accept-encoding": "gzip" })).headers).toMatchObject({ "content-type": "image/webp", "cache-control": "no-cache" });
  });
  it("nothing outside its folder, and nothing but reading", async () => {
    for (const p of ["/../secret.txt", "/..%2fsecret.txt", "/%2e%2e/secret.txt", "/assets/..\\..\\secret.txt", "/assets/%00", "/%", "/nope.js", "/assets"]) expect((await get(p)).status, p).toBeGreaterThanOrEqual(400);
    expect((await get("/", {}, "POST")).status).toBe(405);
  });
});

describe("battles over WebSockets", () => {
  it("two pages meet, start, and get the same ticks", async () => {
    const a = page({ origin: `http://127.0.0.1:${port}` }), b = page({ origin: "https://drones.example" });
    await Promise.all([a.open(), b.open()]);
    a.say(hello("Ann", { t: "create", plan: { map: "riverlands", mutators: [], seats: {} } }));
    const { code } = await a.told("lobby");
    expect(JSON.parse(String((await get(`/play/${code}`)).body))).toEqual({ phase: "lobby" });
    b.say(hello("Bo", { t: "hello", code, match: null, have: -1 }));
    await b.told("lobby");
    a.say({ t: "start" });
    await Promise.all([a.told("start"), b.told("start")]);
    a.say({ t: "ready" });
    b.say({ t: "ready" });
    expect(((await a.told("ev")).e as number[])[0]).toBe(0);
    await b.told("ev");
    expect(JSON.parse(String((await get(`/play/${code}`)).body))).toEqual({ phase: "battle" });
    expect(JSON.parse(String((await get("/play/health")).body))).toMatchObject({ battles: 1, max: 2 });
    a.ws.close();
    b.ws.close();
  });
  it("a connection that is refused, or asks for something else, and then breaks harms nobody and isn't kept", async () => {
    const ask = (path: string, headers = "") =>
      new Promise<string>((done) => {
        let got = "";
        const s = connect(port, "127.0.0.1", () => s.write(`GET ${path} HTTP/1.1\r\nHost: x\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n${headers}\r\n`));
        s.on("data", (d) => (got += d, s.resetAndDestroy(), done(got)));
        s.on("close", () => done(got));
        s.on("error", () => undefined);
      });
    expect(await ask("/play", "Origin: https://other.example\r\n")).toContain("403");
    expect(await ask("/x")).toBe(""); // (closed on them, not left open)
    // (and one that breaks at once, before any answer)
    for (const path of ["/play", "/x"]) {
      const s = connect(port, "127.0.0.1", () => (s.write(`GET ${path} HTTP/1.1\r\nHost: x\r\nOrigin: https://other.example\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n`), setTimeout(() => s.resetAndDestroy(), 5)));
      s.on("error", () => undefined);
    }
    await new Promise((r) => setTimeout(r, 200));
    expect((await get("/play/health")).status).toBe(200);
  });

  it("a page from another site can't connect", async () => {
    expect(await page({ origin: "https://evil.example" }).closed()).toBe(1006);
    expect(await page({ origin: "null" }).closed()).toBe(1006);
  });
  it("a message over the limit ends the connection", async () => {
    const p = page();
    await p.open();
    p.ws.send("x".repeat(200_000));
    expect(await p.closed()).toBe(1009);
  });
  it("a battle that isn't here", async () => {
    expect((await get("/play/00000000")).status).toBe(404);
    const p = page();
    await p.open();
    p.say(hello("Ann", { t: "hello", code: "00000000", match: null, have: -1 }));
    expect((await p.told("end")).why).toBe("gone");
    expect(await p.closed()).toBe(4004);
  });
});

describe("the list of games", () => {
  const list = async (build: string) => {
    const r = await get(`/play/list?build=${build}`);
    expect(r.status).toBe(200);
    expect(r.headers["cache-control"]).toBe("no-store");
    return JSON.parse(String(r.body));
  };
  it("a public game is on it for pages of its build", async () => {
    const a = page();
    await a.open();
    a.say(hello("Ann", { t: "create", open: true, build: "x+y z", plan: { map: "riverlands", mutators: [], seats: {} } }));
    const { code } = await a.told("lobby");
    expect((await list(encodeURIComponent("x+y z"))).games).toMatchObject([{ code, by: "Ann", people: 1, of: 2 }]);
    expect((await list("other")).games).toEqual([]);
    expect((await get("/play/list")).status).toBe(200);
    expect((await get("/play/list?build=%E0%A4%A")).status).toBe(200); // (nonsense: no games, and no harm)
    a.say({ t: "bye" });
    a.ws.close();
  });
});

describe("whose connection it is", () => {
  it("by its address; an IPv6 home by the first half of it; a proxy's word only when told to take it", async () => {
    const { addressOf } = await import(/* @vite-ignore */ ["..", "server", "address.ts"].join("/"));
    expect(addressOf("1.2.3.4", undefined, false)).toBe("1.2.3.4");
    expect(addressOf("::ffff:1.2.3.4", undefined, false)).toBe("1.2.3.4");
    expect(addressOf("2001:db8:1:2:3:4:5:6", undefined, false)).toBe("2001:db8:1:2");
    expect(addressOf("2001:db8:1:2:ffff::1", undefined, false)).toBe("2001:db8:1:2");
    expect(addressOf("2001:db8::1", undefined, false)).toBe("2001:db8:0:0");
    expect(addressOf("::1", undefined, false)).toBe("0:0:0:0");
    expect(addressOf("fe80::1%eth0", undefined, false)).toBe("fe80:0:0:0");
    for (const x of ["::ffff:102:304", "0:0:0:0:0:ffff:1.2.3.4", "::FFFF:1.2.3.4", "0:0:0:0:0:ffff:0102:0304"]) expect(addressOf(x, undefined, false), x).toBe("1.2.3.4");
    expect(addressOf("10.0.0.1", "9.9.9.9", false)).toBe("10.0.0.1");
    // (only the last was written by our proxy; whoever connects may send the others)
    expect(addressOf("10.0.0.1", "9.9.9.9, 1.2.3.4", true)).toBe("1.2.3.4");
    expect(addressOf("10.0.0.1", "9.9.9.9, [2001:db8:1:2::7]:443", true)).toBe("2001:db8:1:2");
    expect(addressOf("10.0.0.1", "1.2.3.4:5678", true)).toBe("1.2.3.4");
    expect(addressOf("10.0.0.1", undefined, true)).toBe("10.0.0.1");
    expect(addressOf("10.0.0.1", "junk", true)).toBe("10.0.0.1");
    expect(addressOf(undefined, undefined, false)).toBeNull();
  });
});

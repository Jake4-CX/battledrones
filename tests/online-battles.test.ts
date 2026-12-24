/** Many battles on one server (ONLINE.md "Limits"): codes, who may come in, floods, and what is forgotten. */
import { describe, expect, it, vi } from "vitest";
import { Battles, EMPTY_MS, LONGEST_MS, SILENT_MS } from "../src/online/battles";
import { MAX_IN, PROTO, isCode, readServerMsg, type ServerMsg } from "../src/online/protocol";
import { Room, type Link } from "../src/online/room";

const key = (n: string) => n.toLowerCase().padEnd(16, "k");

function server(max = 3, perAddress = 0) {
  let now = 0;
  const battles = new Battles({ max, perAddress, now: () => now });
  const connect = (from: string | null = null) => {
    const got: ServerMsg[] = [];
    const link: Link & { closed: number | null } = { closed: null, send: (t) => void got.push(readServerMsg(t)!), close: (code) => void (link.closed ??= code), buffered: () => 0 };
    const session = battles.connect(link, from);
    const say = (m: object) => session.message(JSON.stringify(m));
    return {
      got, link, session, say,
      create: (name = "Ann", more: object = {}) => say({ t: "create", proto: PROTO, build: "b", name, key: key(name), plan: { map: "riverlands", mutators: [], seats: {} }, ...more }),
      hello: (code: string, name = "Bo", more: object = {}) => say({ t: "hello", proto: PROTO, build: "b", name, key: key(name), code, match: null, have: -1, ...more }),
      get code() {
        return (got.find((m) => m.t === "lobby") as { code: string }).code;
      },
      get why() {
        return (got.find((m) => m.t === "end") as { why: string } | undefined)?.why;
      }
    };
  };
  return { battles, connect, wait: (ms: number) => { for (const end = now + ms; now < end; now += 1000) battles.pump(); } };
}

describe("battles on one server", () => {
  it("each has a code of its own, and its link's code leads into it", () => {
    const { battles, connect } = server();
    const a = connect(), b = connect(), c = connect();
    a.create();
    b.create("Di");
    expect(isCode(a.code)).toBe(true);
    expect(a.code).not.toBe(b.code);
    expect(battles.count).toBe(2);
    c.hello(a.code);
    expect(c.got[0]).toMatchObject({ t: "lobby", you: "red", seats: [{ name: "Ann" }, { name: "Bo" }] });
    expect(battles.status(a.code)).toBe("lobby");
    a.say({ t: "start" });
    expect(battles.status(a.code)).toBe("battle");
    expect(battles.status("00000000")).toBeNull();
  });

  it("one that breaks ends for its own people, and the others go on", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { battles, connect, wait } = server();
    const a = connect(), b = connect(), c = connect();
    a.create();
    b.create("Di");
    c.create("Cy");
    vi.spyOn(Room.prototype, "pump").mockImplementationOnce(() => { throw new Error("broken"); });
    expect(() => wait(1000)).not.toThrow();
    expect([a.why, b.why, c.why, battles.count]).toEqual(["gone", undefined, undefined, 2]);
    vi.spyOn(Room.prototype, "receive").mockImplementationOnce(() => { throw new Error("broken"); });
    expect(() => b.say({ t: "start" })).not.toThrow();
    expect([b.why, c.why, battles.count]).toEqual(["gone", undefined, 1]);
    vi.restoreAllMocks();
  });

  it("says why a page can't come in, and closes for good", () => {
    const { connect } = server(1);
    const a = connect(), none = connect(), old = connect(), other = connect(), full = connect(), junk = connect();
    a.create();
    none.hello("00000000");
    old.hello(a.code, "Bo", { proto: 1 });
    other.hello(a.code, "Bo", { build: "b2" });
    full.create("Cy");
    expect([none.why, old.why, other.why, full.why]).toEqual(["gone", "version", "version", "busy"]);
    expect([none, old, other, full].every((p) => p.link.closed !== null)).toBe(true);
    junk.say({ t: "ping", at: 1 }); // (before a hello: nothing to say it to)
    expect(junk.got).toEqual([]);
  });

  it("closes a page that floods it or sends too much at once, and one that never says hello", () => {
    const { connect, wait } = server();
    const a = connect(), big = connect(), mute = connect();
    a.create();
    for (let i = 0; i < 110; i++) a.say({ t: "ping", at: i });
    expect(a.link.closed).toBeNull();
    for (let i = 0; i < 50; i++) a.say({ t: "ping", at: i });
    expect(a.link.closed).toBe(4008);
    big.session.message("x".repeat(MAX_IN + 1));
    expect(big.link.closed).toBe(4008);
    wait(SILENT_MS + 2000);
    expect(mute.link.closed).not.toBeNull();
  });

  it("a page playing as pages do is never closed", () => {
    const { connect, wait } = server();
    const a = connect();
    a.create();
    for (let s = 0; s < 100; s++) {
      for (let i = 0; i < 12; i++) a.say({ t: "ping", at: i });
      wait(1000);
    }
    expect(a.link.closed).toBeNull();
  });

  it("forgets a battle nobody has been in for ten minutes, not one somebody is in", () => {
    const { battles, connect, wait } = server();
    const a = connect(), b = connect();
    a.create();
    b.create("Bo");
    a.session.closed();
    wait(EMPTY_MS - 2000);
    expect(battles.count).toBe(2);
    wait(4000);
    expect(battles.count).toBe(1);
    expect(battles.status(b.code)).toBe("lobby");
    const back = connect();
    back.hello(a.code, "Ann");
    expect(back.why).toBe("gone");
  });

  it("a lobby everyone left is forgotten at once; when the server is full, one nobody is in makes room", () => {
    const { battles, connect, wait } = server(2);
    const a = connect(), b = connect(), c = connect(), d = connect(), e = connect();
    a.create();
    a.say({ t: "bye" });
    a.session.closed();
    wait(1000);
    expect(battles.count).toBe(0);
    b.create("Bo");
    c.create("Cy");
    b.session.closed();
    wait(5000);
    d.create("Di"); // (Bo may be back any moment: a phone that went to send the link)
    expect(d.why).toBe("busy");
    wait(60_000);
    e.create("Ed");
    expect([e.why, battles.count, battles.status(b.code), battles.status(c.code)]).toEqual([undefined, 2, null, "lobby"]);
  });

  it("a random map is two corners, and costs the server nothing to name", () => {
    const battles = new Battles({ max: 200, now: () => 0 });
    const t = performance.now();
    for (let i = 0; i < 60; i++) {
      const told: string[] = [];
      battles.connect({ send: (s) => void told.push(s), close: () => undefined, buffered: () => 0 }).message(JSON.stringify({ t: "create", proto: PROTO, build: "b", name: "Ann", key: key(`ann${i}`), page: "p", plan: { map: `random-desert-${(i + 77).toString(36)}`, mutators: [], seats: {} } }));
      expect(JSON.parse(told[0]!)).toMatchObject({ t: "lobby", seats: [{ side: "blue" }, { side: "red" }] });
    }
    expect(performance.now() - t).toBeLessThan(500); // (growing them takes 25 ms each, and stops every battle's clock)
  });

  it("ends one that has gone on for six hours", () => {
    const { battles, connect, wait } = server();
    const a = connect();
    a.create();
    wait(LONGEST_MS + 2000);
    expect(a.why).toBe("gone");
    expect(battles.count).toBe(0);
  });
});

describe("the list of games", () => {
  it("public ones waiting for players, the longest waiting first, and how many battles are fought", () => {
    const { battles, connect, wait } = server(9);
    const [a, b, c, d] = [connect(), connect(), connect(), connect()];
    a.create("Ann", { open: true });
    wait(2000);
    b.create("Bo", { open: true });
    c.create("Cy");
    d.create("Di", { open: true });
    expect(battles.list("b").games.map((g) => g.by)).toEqual(["Ann", "Bo", "Di"]);
    expect(battles.list("b").games[0]).toMatchObject({ code: a.code, people: 1, of: 2 });
    a.say({ t: "start" });
    c.say({ t: "start" });
    expect(battles.list("b")).toMatchObject({ games: [{ by: "Bo" }, { by: "Di" }], fighting: 2 });
    b.say({ t: "bye" });
    expect(battles.list("b").games.map((g) => g.by)).toEqual(["Di"]);
  });
  it("one that comes back on the list goes to its end: the others don't move under a finger", () => {
    const { battles, connect } = server(9);
    const [a, b, c, d] = [connect(), connect(), connect(), connect()];
    a.create("Ann", { open: true });
    b.create("Bo");
    c.create("Cy", { open: true });
    const names = () => battles.list("b").games.map((g) => g.by);
    expect(names()).toEqual(["Ann", "Cy"]);
    b.say({ t: "open", on: true });
    expect(names()).toEqual(["Ann", "Cy", "Bo"]);
    d.hello(a.code, "Di");
    expect(names()).toEqual(["Cy", "Bo"]);
    d.say({ t: "bye" });
    expect(names()).toEqual(["Cy", "Bo", "Ann"]);
  });
  it("a battle everybody has left, or finished, isn't being fought", () => {
    const { battles, connect } = server(9);
    const [a, b, c] = [connect(), connect(), connect()];
    for (const [p, name] of [[a, "Ann"], [b, "Bo"], [c, "Cy"]] as const) {
      p.create(name);
      p.say({ t: "start" });
    }
    expect(battles.list("b").fighting).toBe(3);
    a.session.closed();
    b.say({ t: "bye" });
    c.say({ t: "over", tick: 0 });
    expect(battles.list("b").fighting).toBe(0);
  });
  it("only those a page of this build can join, and never more than fifty", () => {
    const { battles, connect } = server(200);
    for (let i = 0; i < 60; i++) connect().create(`P${i}`, { open: true });
    connect().create("Old", { open: true, build: "a" });
    expect(battles.list("b").games).toHaveLength(50);
    expect(battles.list("a").games.map((g) => g.by)).toEqual(["Old"]);
    expect(battles.list("c").games).toEqual([]);
  });
});

describe("games from one address", () => {
  it("only so many at once; others aren't held up", () => {
    const { connect, battles } = server(9, 2);
    const mine = [connect("1.2.3.4"), connect("1.2.3.4"), connect("1.2.3.4")];
    mine.forEach((p, i) => p.create(`A${i}`));
    const other = connect("5.6.7.8"), guest = connect("1.2.3.4");
    other.create("Bo");
    guest.hello(other.code, "Cy"); // (joining is no game of one's own)
    expect([...mine, other, guest].map((p) => p.why)).toEqual([undefined, undefined, "many", undefined, undefined]);
    expect(battles.count).toBe(3);
    mine[0]!.say({ t: "bye" });
    mine[0]!.session.closed();
    battles.pump();
    const again = connect("1.2.3.4");
    again.create("A4");
    expect(again.why).toBeUndefined();
  });
  it("an empty lobby of theirs gives way after a minute, never one of somebody else's", () => {
    const { connect, battles, wait } = server(9, 1);
    const a = connect("1.2.3.4"), other = connect("5.6.7.8");
    a.create("Ann");
    other.create("Bo");
    a.session.closed();
    other.session.closed();
    wait(5000);
    const soon = connect("1.2.3.4");
    soon.create("Ann2");
    expect(soon.why).toBe("many");
    wait(60_000);
    const later = connect("1.2.3.4");
    later.create("Ann3");
    expect([later.why, battles.status(a.code), battles.status(other.code)]).toEqual([undefined, null, "lobby"]);
  });
  it("a battle everybody left gives way after a minute too, not one they only lost the connection to", () => {
    const { connect, battles, wait } = server(9, 1);
    const a = connect("1.2.3.4"), b = connect("5.6.7.8");
    for (const [p, name] of [[a, "Ann"], [b, "Bo"]] as const) {
      p.create(name);
      p.say({ t: "start" });
    }
    a.say({ t: "bye" });
    a.session.closed();
    b.session.closed();
    wait(65_000);
    const c = connect("1.2.3.4"), d = connect("5.6.7.8");
    c.create("Ann2");
    d.create("Bo2");
    expect([c.why, d.why, battles.status(a.code), battles.status(b.code)]).toEqual([undefined, "many", null, "battle"]);
  });
  it("no limit where none is set, or the address isn't known", () => {
    const free = server(9), blind = server(9, 1);
    for (let i = 0; i < 4; i++) {
      const p = free.connect("1.2.3.4"), q = blind.connect(null);
      p.create(`A${i}`);
      q.create(`B${i}`);
      expect([p.why, q.why]).toEqual([undefined, undefined]);
    }
  });
});

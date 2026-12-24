/** Online battles (ONLINE.md): the invite link, every message read and refused, and the match a setup makes. Engine-free. */
import { describe, expect, it } from "vitest";
import { BattleMatch } from "../src/online/match";
import {
  PROTO, PART, MAX_MESSAGE, MAX_UNITS, battleUrl, chunk, parseBattle, cleanName, readClientMsg, readList, readServerMsg, sanitizeCommand, splitOrder,
  type BattleSetup, type ClientMsg, type ServerMsg
} from "../src/online/protocol";

const KEY = "abcdefghijklmnop";
const standIn = { strategy: "balanced", difficulty: "normal", seed: 7 } as const;
const duo: BattleSetup = {
  id: "K7QM2XP4-1", map: "riverlands", seed: 0x7fffffff, mutators: [], openers: { blue: "blitz", red: "industry" },
  seats: [{ side: "blue", kind: "human", name: "Ann" }, { side: "red", kind: "ai", strategy: "rush", difficulty: "hard", seed: -0x7fffffff }],
  standIn
};
const three: BattleSetup = {
  id: "K7QM2XP4-2", map: "compass-rose", seed: 5, mutators: [], openers: {}, teams: { blue: "a", green: "a" },
  seats: [
    { side: "blue", kind: "human", name: "Ann" },
    { side: "red", kind: "ai", strategy: "boom", difficulty: "easy", seed: 3 },
    { side: "green", kind: "human", name: "Bo" }
  ],
  standIn
};

describe("a battle's link", () => {
  it("is this page with the code in its fragment, read back in either case", () => {
    const url = battleUrl({ origin: "http://192.168.8.177:8080", pathname: "/game/" }, "K7QM2XP4");
    expect(url).toBe("http://192.168.8.177:8080/game/#play=K7QM2XP4");
    expect(parseBattle(new URL(url).hash)).toBe("K7QM2XP4");
    expect(parseBattle("#play=k7qm2xp4")).toBe("K7QM2XP4");
    for (const h of ["", "#play=", "#play=ILOU0000", "#play=K7QM2XP", "#play=K7QM2XP45", "#ffa=K7QM2XP4-1"]) expect(parseBattle(h)).toBeNull();
  });
});

describe("what a page says", () => {
  const good: ClientMsg[] = [
    {
      t: "create", proto: PROTO, build: "b", name: "Ann", key: KEY, page: "p1",
      plan: {
        map: "compass-rose", mutators: ["glass"], seats: {
          red: { fill: { difficulty: "hard", style: "rush" }, team: "b" }, green: { fill: null, team: null }, blue: { fill: { difficulty: "normal", style: "any" }, team: "a" }
        }
      }
    },
    { t: "hello", proto: PROTO, build: "b", name: "Ann", key: KEY, page: "p1", code: "K7QM2XP4", match: null, have: -1 },
    { t: "hello", proto: PROTO, build: "b", name: "Ann", key: KEY, page: "p1", code: "K7QM2XP4", match: "K7QM2XP4-1", have: 120 },
    { t: "name", name: "Bo" }, { t: "pick", opener: "blitz" }, { t: "sit", side: "green" },
    { t: "team", side: "green", team: "a" }, { t: "team", side: "green", team: null },
    { t: "fill", side: "purple", fill: { difficulty: "easy", style: "any" } }, { t: "fill", side: "purple", fill: null },
    { t: "open", on: true }, { t: "open", on: false }, { t: "remove", who: 3 },
    { t: "start" }, { t: "ready" }, { t: "ready", copies: true }, { t: "copy", tick: 300, i: 0, n: 64, d: "AbC+/9==" }, { t: "jump" }, { t: "whole", have: 12 }, { t: "cmd", seq: 3, c: [{ type: "stop", faction: "red", unitIds: [4] }] },
    { t: "at", have: 10, tick: 9 }, { t: "hash", tick: 100, h: "1a2b" }, { t: "over", tick: 900 }, { t: "ping", at: 12.5 }, { t: "bye" }
  ];
  it.each(good.map((m) => [m.t, m] as const))("%s", (_t, m) => expect(readClientMsg(JSON.stringify(m))).toEqual(m));

  it("anything malformed is refused", () => {
    for (const bad of [
      "not json", "[]", "null", '"x"', '{"t":"nope"}', '{"t":"hello","proto":2}', '{"t":"sit","side":"gold"}', '{"t":"team","side":"red","team":"c"}',
      '{"t":"fill","side":"red","fill":{"difficulty":"godlike","style":"any"}}', '{"t":"fill","side":"red"}', '{"t":"at","have":"x","tick":1}',
      '{"t":"cmd","seq":-1,"c":[]}', '{"t":"open"}', '{"t":"open","on":1}', '{"t":"remove","side":"red"}', '{"t":"remove","who":1.5}', '{"t":"pick","opener":"constructor"}', '{"t":"over","tick":1.5}',
      JSON.stringify({ ...good[1], key: "short" }), JSON.stringify({ ...good[1], code: "nope" }),
      JSON.stringify({ ...good[0], plan: { map: "riverlands", mutators: Array.from({ length: 1900 }, () => "glass"), seats: {} } }),
      JSON.stringify({ ...good[0], plan: { map: "atlantis", mutators: [], seats: {} } }),
      '{"t":"copy","tick":300,"i":3,"n":3,"d":"AA"}', '{"t":"copy","tick":300,"i":0,"n":65,"d":"AA"}', '{"t":"copy","tick":300,"i":0,"n":1,"d":"<b>"}', '{"t":"copy","tick":300,"i":0,"n":1,"d":""}',
      JSON.stringify({ t: "copy", tick: 300, i: 0, n: 2, d: "A".repeat(PART + 1) }), '{"t":"whole","have":-1}',
      JSON.stringify({ t: "name", name: "x".repeat(20_000) })
    ]) expect(readClientMsg(bad), bad.slice(0, 80)).toBeNull();
    expect(readClientMsg('{"t":"name","name":"<b>\\u0007Ann & \\"Bo\\" the third of her name"}')).toEqual({ t: "name", name: "bAnn  Bo the thi" });
  });

  it("a name nobody could see is no name, and none turns the text around it about", () => {
    for (const blank of ["\u200b\u200b", "\u2060", "\u3164", "\u2800 ", "\ufeff"]) expect(cleanName(blank)).toBe("");
    expect(cleanName("\u202eAnn\u200b")).toBe("Ann");
    expect(cleanName("Zoë 李 🚀")).toBe("Zoë 李 🚀");
  });

  it("an order is stamped with its seat's side, and dropped if it isn't one", () => {
    expect(sanitizeCommand({ type: "move", faction: "blue", unitIds: [1, 2], x: 3.5, y: 4 }, "green")).toEqual({ type: "move", faction: "green", unitIds: [1, 2], x: 3.5, y: 4 });
    expect(sanitizeCommand({ type: "resign", faction: "blue" }, "purple")).toEqual({ type: "resign", faction: "purple" });
    expect(sanitizeCommand({ type: "move", unitIds: "all", x: 1, y: 1 }, "red")).toBeNull();
    expect(sanitizeCommand({ type: "produce", buildingId: 3, unit: "deathstar" }, "red")).toBeNull();
    expect(sanitizeCommand({ type: "teleport" }, "red")).toBeNull();
    expect(sanitizeCommand({ type: "build", faction: "blue", building: "gantry", tx: 3, ty: 70 }, "green")).toEqual({ type: "build", faction: "green", building: "gantry", tx: 3, ty: 70 });
    expect(sanitizeCommand({ type: "build", building: "castle", tx: 1, ty: 1 }, "red")).toBeNull();
    expect(sanitizeCommand({ type: "build", building: "turret", tx: 1.5, ty: 1 }, "red")).toBeNull();
    expect(sanitizeCommand({ type: "cancelBuilding", buildingId: 123456 }, "red")).toEqual({ type: "cancelBuilding", faction: "red", buildingId: 123456 });
    expect(sanitizeCommand({ type: "cancelBuilding" }, "red")).toBeNull();
    expect(sanitizeCommand({ type: "research", faction: "blue", buildingId: 7, track: "hq" }, "green")).toEqual({ type: "research", faction: "green", buildingId: 7, track: "hq" });
    expect(sanitizeCommand({ type: "research", buildingId: 7, track: "goliath" }, "red")).toBeNull();
    expect(sanitizeCommand({ type: "research", buildingId: 7, track: "recycler" }, "red")).toEqual({ type: "research", faction: "red", buildingId: 7, track: "recycler" });
    expect(sanitizeCommand({ type: "cancelResearch", buildingId: 7 }, "red")).toEqual({ type: "cancelResearch", faction: "red", buildingId: 7 });
    expect(sanitizeCommand({ type: "build", building: "recycler", tx: 3, ty: 4 }, "red")).toEqual({ type: "build", faction: "red", building: "recycler", tx: 3, ty: 4 });
    expect(sanitizeCommand({ type: "move", unitIds: [1], x: Infinity, y: 0 }, "red")).toBeNull();
  });
});

describe("what the server says", () => {
  const good: ServerMsg[] = [
    {
      t: "lobby", proto: PROTO, code: "K7QM2XP4", you: "red", leader: "blue", map: "compass-rose", mutators: ["glass"], open: true,
      seats: [
        { side: "blue", fill: { difficulty: "normal", style: "any" }, team: "a", name: "Ann", who: 1, pick: "blitz", online: true },
        { side: "red", fill: { difficulty: "hard", style: "rush" }, team: null, name: null, who: null, pick: null, online: false }
      ]
    },
    { t: "start", you: "blue", setup: duo, from: 0 }, { t: "start", you: "green", setup: three, from: 1200 },
    { t: "keep", tick: 300 }, { t: "copy", tick: 300, have: 412, h: "0a1b2c3d", n: 3 }, { t: "part", i: 2, d: "AbC+/9==" },
    { t: "ev", from: 0, e: [{ ai: "red", on: true }, { type: "stop", faction: "red", unitIds: [4] }, 0], ack: -1 },
    { t: "pong", at: 3 }, { t: "wait" }, { t: "hold", side: "red" }, { t: "hold", side: null }, { t: "end", why: "gone" }, { t: "end", why: "removed" }, { t: "end", why: "many" }
  ];
  it.each(good.map((m, i) => [`${m.t} ${i}`, m] as const))("%s", (_t, m) => expect(readServerMsg(JSON.stringify(m))).toEqual(m));

  it("a broken setup or log is refused whole", () => {
    const start = (s: unknown) => readServerMsg(JSON.stringify({ t: "start", you: "blue", setup: s, from: 0 }));
    expect(start({ ...duo, map: "atlantis" })).toBeNull();
    expect(start({ ...duo, seats: duo.seats.slice(0, 1) })).toBeNull();
    expect(start({ ...duo, seats: [duo.seats[0], duo.seats[0]] })).toBeNull();
    expect(start({ ...duo, teams: { blue: "z" } })).toBeNull();
    expect(readServerMsg('{"t":"ev","from":0,"e":[{"type":"teleport","faction":"red"}],"ack":-1}')).toBeNull();
    expect(readServerMsg('{"t":"end","why":"because"}')).toBeNull();
    for (const bad of ['{"t":"keep","tick":0.5}', '{"t":"copy","tick":1,"have":1,"h":"a","n":0}', '{"t":"copy","tick":1,"have":-1,"h":"a","n":1}', '{"t":"part","i":0,"d":"\\u0000"}']) expect(readServerMsg(bad), bad).toBeNull();
  });
});

describe("sending", () => {
  it("a unit list over the limit goes in pieces, a lifted Goliath first with its Condors", () => {
    const ids = Array.from({ length: 450 }, (_, i) => i + 1);
    const parts = splitOrder({ type: "move", faction: "red", unitIds: ids, x: 1, y: 1 }, new Set([350, 351, 352]));
    expect(parts).toHaveLength(Math.ceil(450 / MAX_UNITS));
    expect((parts[0] as { unitIds: number[] }).unitIds.slice(0, 3)).toEqual([350, 351, 352]);
    expect(parts.flatMap((p) => (p as { unitIds: number[] }).unitIds).sort((a, b) => a - b)).toEqual(ids);
    for (const p of parts) expect(sanitizeCommand(p, "red")).toEqual(p);
    expect(splitOrder({ type: "resign", faction: "red" })).toHaveLength(1);
  });
  it("a long log goes in messages under the limit", () => {
    const events = Array.from({ length: 4000 }, (_, i) => (i % 3 ? i : { type: "move", faction: "red", unitIds: [i, i + 1, i + 2], x: i, y: i }));
    const parts = chunk(events, 48);
    expect(parts.length).toBeGreaterThan(5);
    expect(parts.flat()).toEqual(events);
    for (const p of parts) expect(JSON.stringify({ t: "ev", from: 123456, e: p, ack: 12345 }).length).toBeLessThanOrEqual(MAX_MESSAGE);
  });
});

describe("the match a setup makes", () => {
  it("two sides on a two-player map; a corner left empty and a team on a four-player one, in its record too", () => {
    const m = new BattleMatch(duo);
    expect(m.world.sides ?? ["blue", "red"]).toEqual(["blue", "red"]);
    const t = new BattleMatch(three);
    expect(t.world.sides).toEqual(["blue", "red", "green"]);
    expect(t.world.teams).toEqual({ blue: "a", green: "a" });
    expect(t.record()).toMatchObject({ teams: { blue: "a", green: "a" }, seats: { blue: { player: "online:Ann" }, red: { player: "ai:boom:easy" } } });
    expect(t.record()!.seats.purple).toBeUndefined();
  });
});

describe("the list of games", () => {
  const ann = { code: "K7QM2XP4", by: "Ann", map: "compass-rose", mutators: ["glass"], people: 2, of: 4, teams: true };
  const read = (...games: unknown[]) => readList({ games, fighting: 3 });
  it("a page making a public game says so", () => {
    const create = { t: "create", proto: PROTO, build: "b", name: "Ann", key: KEY, page: "p1", plan: { map: "riverlands", mutators: [], seats: {} } };
    expect(readClientMsg(JSON.stringify({ ...create, open: true }))).toMatchObject({ t: "create", open: true });
    for (const open of [undefined, false, 1, "yes"]) expect(readClientMsg(JSON.stringify({ ...create, open }))).not.toHaveProperty("open");
  });
  it("is read", () => {
    const wild = { ...ann, code: "AAAABBBB", map: "random-desert-2x", mutators: [], people: 1, of: 2, teams: false };
    expect(read(ann, wild)).toEqual({ games: [ann, wild], fighting: 3 });
    expect(readList({ games: [], fighting: 0 })).toEqual({ games: [], fighting: 0 });
  });
  it("one that makes no sense is left out, and the others stay", () => {
    const bad = [null, 7, { ...ann, code: "nope" }, { ...ann, map: "atlantis" }, { ...ann, mutators: ["x"] }, { ...ann, mutators: "glass" }, { ...ann, mutators: ["glass", "glass"] }, { ...ann, people: "2" }, { ...ann, of: 1.5 }, { ...ann, by: 5 }];
    expect(read(...bad, ann)?.games).toEqual([ann]);
    expect(read({ ...ann, by: "<img src=x>Ann" })?.games[0]!.by).toBe("img src=xAnn");
  });
  it("what isn't a list is none", () => {
    for (const x of [null, 5, [], {}, { games: 5, fighting: 1 }, { games: [], fighting: "x" }]) expect(readList(x)).toBeNull();
    expect(read(...Array.from({ length: 500 }, () => ann))?.games).toHaveLength(50);
  });
});

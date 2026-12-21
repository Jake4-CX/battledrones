import { describe, expect, it } from "vitest";
import { starsFor, type MatchResult } from "../src/game/career";
import {
  DEFAULT_OPPONENTS, careerDifficulty, isFullMatch, opponentsLine, parseOpponents, seatDifficulty, seatedSides, teamsLine, teamsOf, type Opponents
} from "../src/game/opponents";
import { replay } from "../src/arena/record";
import { createMapWorld, mapById } from "../src/sim/maps";
import { setupWorld } from "../src/sim/setup";
import { isMulti, sidesOf } from "../src/sim/sides";
import { step } from "../src/sim/sim";
import { hqOf } from "../src/sim/world";

// Choosing your opponents (OPPONENTS.md).
const ring = mapById("ring-of-fire");
const two = mapById("riverlands");
const opp = (o: Partial<Record<"red" | "green" | "purple", Partial<Opponents["red"]>>> & { you?: Opponents["you"] }): Opponents =>
  ({ red: { ...DEFAULT_OPPONENTS.red, ...o.red }, green: { ...DEFAULT_OPPONENTS.green, ...o.green }, purple: { ...DEFAULT_OPPONENTS.purple, ...o.purple }, you: o.you ?? null });

describe("a four-player map with corners left empty", () => {
  it("seats only the sides asked for: no HQ, harvester or squad in an empty corner", () => {
    const w = createMapWorld("ring-of-fire", { sides: ["blue", "red", "green"], objectives: true, openers: { purple: "blitz" } });
    expect(sidesOf(w)).toEqual(["blue", "red", "green"]);
    expect(isMulti(w)).toBe(true);
    expect([...w.buildings.values()].some((b) => b.faction === "purple")).toBe(false);
    expect([...w.units.values()].some((u) => u.faction === "purple")).toBe(false);
  });

  it("two sides on it are a duel: opposite corners, and the HQ's fall settles it", () => {
    const w = createMapWorld("ring-of-fire", { sides: ["blue", "red"] });
    expect(sidesOf(w)).toEqual(["blue", "red"]);
    expect(isMulti(w)).toBe(false);
    const b = hqOf(w, "blue")!;
    const r = hqOf(w, "red")!;
    expect(b.tx + r.tx + 3).toBe(w.width);
    expect(b.ty + r.ty + 3).toBe(w.height);
    r.hp = 0;
    step(w, []);
    expect(w.winner).toBe("blue");
  });

  it("keeps every side in its own corner, whoever else plays", () => {
    const all = createMapWorld("ring-of-fire");
    const some = createMapWorld("ring-of-fire", { sides: ["blue", "red", "purple"] });
    for (const f of ["blue", "red", "purple"] as const) expect([hqOf(some, f)!.tx, hqOf(some, f)!.ty]).toEqual([hqOf(all, f)!.tx, hqOf(all, f)!.ty]);
  });

  it("a record of it rebuilds with the same sides, and replays to the same world", () => {
    const w = setupWorld({ map: "ring-of-fire", seed: 5, mutators: [], openers: {}, sides: ["blue", "red", "green"] });
    expect(sidesOf(w)).toEqual(["blue", "red", "green"]);
    const rec = { v: 1, commit: null, sim: null, created: "", map: "ring-of-fire", mutators: [], seed: 5, round: 10, maxTicks: 60, openers: {},
      seats: { blue: { player: "player" }, red: { player: "ai" }, green: { player: "ai" } }, frames: "own", turns: [], radio: [], hashes: [], log: [], tick: 20 };
    const r = replay(rec as never);
    expect(sidesOf(r.world)).toEqual(["blue", "red", "green"]);
    // (a four-player record from before: all four seats)
    const old = replay({ ...rec, seats: { ...rec.seats, purple: { player: "ai" } } } as never);
    expect(sidesOf(old.world)).toEqual(["blue", "red", "green", "purple"]);
  });

  it("a two-player map takes no sides option", () => {
    expect(sidesOf(createMapWorld("riverlands", { sides: ["blue", "red"] }))).toEqual(["blue", "red"]);
  });
});

describe("the menu's choice", () => {
  it("seats every AI that's switched on; Red always plays", () => {
    expect(seatedSides(ring, DEFAULT_OPPONENTS)).toEqual(["blue", "red", "green", "purple"]);
    expect(seatedSides(ring, opp({ green: { on: false } }))).toEqual(["blue", "red", "purple"]);
    expect(seatedSides(ring, opp({ red: { on: false }, green: { on: false }, purple: { on: false } }))).toEqual(["blue", "red"]);
    expect(seatedSides(two, opp({ green: { on: false } }))).toBeUndefined();
  });

  it("each AI plays at its own difficulty, or the menu's", () => {
    expect(seatDifficulty(opp({ red: { difficulty: "hard" } }).red, "easy")).toBe("hard");
    expect(seatDifficulty(DEFAULT_OPPONENTS.red, "easy")).toBe("easy");
  });

  it("a match counts at its easiest opponent, and only with every corner filled for stars", () => {
    const o = opp({ red: { difficulty: "hard" }, green: { difficulty: "easy" } });
    expect(careerDifficulty(ring, o, "normal")).toBe("easy");
    // (an empty corner's difficulty doesn't count)
    expect(careerDifficulty(ring, opp({ green: { on: false, difficulty: "easy" } }), "normal")).toBe("normal");
    expect(careerDifficulty(two, o, "normal")).toBe("hard");
    expect(isFullMatch(ring, o)).toBe(true);
    expect(isFullMatch(ring, opp({ purple: { on: false } }))).toBe(false);
    expect(isFullMatch(two, opp({ green: { on: false } }))).toBe(true);
  });

  it("says who you're up against in a line", () => {
    expect(opponentsLine(ring, opp({ red: { difficulty: "hard", style: "ironclad" }, purple: { on: false } }), "normal")).toBe("🤖 Hard Ironclad · 🤖 Normal · empty");
    expect(opponentsLine(two, opp({ red: { style: "rush" } }), "easy")).toBe("🤖 Easy Rush");
  });

  it("reads what was saved, keeping what makes sense", () => {
    expect(parseOpponents(undefined)).toEqual(DEFAULT_OPPONENTS);
    expect(parseOpponents({ red: { on: false, difficulty: "hard", style: "boom" }, green: { difficulty: "silly", style: 7 }, purple: "x" })).toEqual(
      opp({ red: { difficulty: "hard", style: "boom" } })
    );
  });
});

describe("teams (TEAMS.md)", () => {
  const pair = opp({ you: "a", green: { team: "a", difficulty: "easy" }, red: { team: "b", difficulty: "hard" }, purple: { team: "b" } });

  it("come from the picks of the sides that play; a duel, or nobody to fight, has none", () => {
    expect(teamsOf(ring, DEFAULT_OPPONENTS)).toBeUndefined();
    expect(teamsOf(ring, pair)).toEqual({ blue: "a", green: "a", red: "b", purple: "b" });
    expect(teamsOf(two, pair)).toBeUndefined();
    expect(teamsOf(ring, opp({ you: "a", green: { team: "a", on: false } }))).toBeUndefined();
    expect(teamsOf(ring, opp({ you: "a", red: { team: "a" }, green: { team: "a" }, purple: { team: "a" } }))).toBeUndefined();
  });

  it("the menu's line marks your allies, and says who is with whom", () => {
    expect(opponentsLine(ring, pair, "normal")).toBe("🤖 Hard · 🤝 Easy · 🤖 Normal");
    expect(teamsLine(ring, pair)).toBe("You + Green vs Red + Purple");
    expect(teamsLine(ring, opp({ you: "b", red: { team: "b" } }))).toBe("You + Red vs Green vs Purple");
    expect(teamsLine(ring, opp({ red: { team: "b" }, green: { team: "b" }, purple: { team: "b" } }))).toBe("You vs Red + Green + Purple");
    expect(teamsLine(ring, DEFAULT_OPPONENTS)).toBe("Every side for itself");
    expect(teamsLine(ring, opp({ you: "a", red: { team: "a" }, green: { team: "a" }, purple: { team: "a" } }))).toBe("Everyone is on one team, so it's every side for itself");
  });

  it("a match counts at its easiest enemy, not its easiest ally, and earns no stars", () => {
    expect(careerDifficulty(ring, pair, "normal")).toBe("normal");
    expect(careerDifficulty(ring, { ...pair, purple: { ...pair.purple, difficulty: "hard" } }, "normal")).toBe("hard");
    expect(isFullMatch(ring, pair)).toBe(false);
    expect(isFullMatch(ring, opp({ you: "a" }))).toBe(true);
    // (a team picked on a four-player map, then a two-player one: a duel as ever)
    expect(careerDifficulty(two, pair, "normal")).toBe("hard");
    expect(isFullMatch(two, pair)).toBe(true);
  });

  it("are saved, and read back whatever an older build or a bad save says", () => {
    expect(parseOpponents(JSON.parse(JSON.stringify(pair)))).toEqual(pair);
    expect(parseOpponents({ you: "c", red: { team: 3 }, green: { on: false } })).toEqual(opp({ green: { on: false } }));
  });
});

describe("the career", () => {
  const won: MatchResult = { kind: "skirmish", mapId: "ring-of-fire", difficulty: "normal", won: true, secs: 600, buildingsLost: 0, medals: [], mutators: [], daily: null };
  it("gives no map stars for a match with a corner empty", () => {
    expect(starsFor(won)).toBe(7);
    expect(starsFor({ ...won, partial: true })).toBe(0);
  });
});

describe("after the review", () => {
  const rec = (seats: string[]) => ({
    v: 1, commit: null, sim: null, created: "", map: "ring-of-fire", mutators: [], seed: 5, round: 10, maxTicks: 60, openers: {},
    seats: Object.fromEntries(seats.map((f) => [f, { player: "ai" }])), frames: "own", turns: [], radio: [], hashes: [], log: [], tick: 20
  });

  it("every way of rebuilding a record seats the sides it had: the battle viewer's too", async () => {
    const { recordSetup } = await import("../src/arena/record");
    expect(sidesOf(setupWorld(recordSetup(rec(["blue", "red", "green"]) as never)))).toEqual(["blue", "red", "green"]);
    expect(isMulti(setupWorld(recordSetup(rec(["blue", "red"]) as never)))).toBe(false);
    const src = (await import("../src/game/replay.ts?raw")).default as string;
    expect(src).toContain("setupWorld(recordSetup(");
  });

  it("the end screen says why a match with a corner empty earned no stars or medals", async () => {
    const { applyResult, emptyCareer } = await import("../src/game/career");
    const { careerBlockHtml } = await import("../src/ui/career");
    const won: MatchResult = { kind: "skirmish", mapId: "ring-of-fire", difficulty: "hard", won: true, secs: 300, buildingsLost: 0, medals: [], mutators: [], daily: null, partial: true };
    const { career, s } = applyResult(emptyCareer(), won);
    const html = careerBlockHtml(s, "");
    expect(html).toContain("A corner left empty: no map stars or medals");
    expect(html).not.toContain("No medals this time");
    // (and it sets no best time for the map)
    expect(Object.values(career.records).every((r) => r.bestSecs === null)).toBe(true);
  });

  it("a style the mutators can't play gives way to one they can", async () => {
    const { STRATEGIES } = await import("../src/sim/ai/commander");
    const { MUTATOR_IDS, makeRules, strategyFits } = await import("../src/sim/rules");
    const { seatStrategy } = await import("../src/game/meta");
    const { gameMode } = await import("../src/game/mode");
    const pair = MUTATOR_IDS.flatMap((m) => (Object.keys(STRATEGIES) as (keyof typeof STRATEGIES)[]).filter((st) => !strategyFits(STRATEGIES[st], makeRules([m]))).map((st) => [m, st] as const))[0];
    expect(pair).toBeDefined();
    const [m, style] = pair!;
    Object.assign(gameMode, { mode: "skirmish", mapId: "riverlands", mutators: [m], daily: null, op: null });
    const seat = { on: true, difficulty: "match" as const, style, team: null };
    const got = seatStrategy(seat, "normal");
    expect(got).not.toBe(style);
    expect(strategyFits(STRATEGIES[got!], makeRules([m]))).toBe(true);
    gameMode.mutators = [];
    expect(seatStrategy(seat, "normal")).toBe(style);
  });

  it("Last Stand and the Daily Op keep all four corners whatever the menu says", async () => {
    const { gameMode, matchOptions } = await import("../src/game/mode");
    Object.assign(gameMode, { mapId: "ring-of-fire", mode: "skirmish", daily: null, op: null, mutators: [], opponents: opp({ purple: { on: false } }) });
    expect(matchOptions().sides).toEqual(["blue", "red", "green"]);
    gameMode.mode = "survival";
    expect(matchOptions().sides).toBeUndefined();
    gameMode.mode = "skirmish";
    gameMode.daily = { seed: 1, mutators: [] } as never;
    expect(matchOptions().sides).toBeUndefined();
    gameMode.daily = null;
  });

  it("the summary names a style as the panel does", () => {
    expect(opponentsLine(two, opp({ red: { style: "airswarm" } }), "normal")).toBe("🤖 Normal Air Swarm");
  });
});

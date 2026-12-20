import { describe, expect, it } from "vitest";
import { starsFor, type MatchResult } from "../src/game/career";
import {
  DEFAULT_OPPONENTS, careerDifficulty, isFullMatch, opponentsLine, parseOpponents, seatDifficulty, seatedSides, type Opponents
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
const opp = (o: Partial<Record<"red" | "green" | "purple", Partial<Opponents["red"]>>>): Opponents =>
  ({ red: { ...DEFAULT_OPPONENTS.red, ...o.red }, green: { ...DEFAULT_OPPONENTS.green, ...o.green }, purple: { ...DEFAULT_OPPONENTS.purple, ...o.purple } });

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

describe("the career", () => {
  const won: MatchResult = { kind: "skirmish", mapId: "ring-of-fire", difficulty: "normal", won: true, secs: 600, buildingsLost: 0, medals: [], mutators: [], daily: null };
  it("gives no map stars for a match with a corner empty", () => {
    expect(starsFor(won)).toBe(7);
    expect(starsFor({ ...won, partial: true })).toBe(0);
  });
});

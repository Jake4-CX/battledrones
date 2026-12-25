/** What the online lobby says (src/online/lobby-text.ts), and what the menu's opponents make of it. */
import { describe, expect, it } from "vitest";
import { DEFAULT_OPPONENTS, onlineSeats } from "../src/game/opponents";
import { keepAwake } from "../src/online/awake";
import { cameIn, gameText, startText, teamsText } from "../src/online/lobby-text";
import { guestName, loadName, saveName } from "../src/online/names";
import { cleanName, type Listing, type SeatView } from "../src/online/protocol";

const AI = { difficulty: "normal", style: "any" } as const;
const seat = (side: SeatView["side"], name: string | null, team: SeatView["team"] = null, fill: SeatView["fill"] = AI): SeatView => ({ side, name, who: name === null ? null : 1, team, fill, pick: null, online: true });

describe("the lobby's words", () => {
  it("who is with whom, by name where somebody sits", () => {
    expect(teamsText([seat("blue", "Ann", "a"), seat("red", null, "b"), seat("green", "Bo", "a"), seat("purple", null, "b")])).toBe("Ann + Bo vs Red + Purple");
    expect(teamsText([seat("blue", "Ann", "a"), seat("red", null), seat("green", "Bo", "a"), seat("purple", null, "b", null)])).toBe("Ann + Bo vs Red");
    expect(teamsText([seat("blue", "Ann"), seat("red", null), seat("green", "Bo", "a"), seat("purple", null)])).toBe("Every side for itself");
    expect(teamsText([seat("blue", "Ann", "a"), seat("red", null, "a"), seat("green", "Bo", "a"), seat("purple", null, "b", null)])).toBe("Everyone is on one team, so it's every side for itself");
    expect(teamsText([seat("blue", "Ann"), seat("red", null)])).toBe("");
  });
  it("who it starts with", () => {
    expect(startText([seat("blue", "Ann"), seat("red", null)])).toBe("1 player, 1 AI");
    expect(startText([seat("blue", "Ann"), seat("red", "Bo")])).toBe("2 players");
    expect(startText([seat("blue", "Ann"), seat("red", null), seat("green", null), seat("purple", null, null, null)])).toBe("1 player, 2 AIs");
  });
  it("starts from the menu's opponents", () => {
    const o = structuredClone(DEFAULT_OPPONENTS);
    o.you = o.green.team = "a";
    o.red.difficulty = "hard";
    o.red.style = "rush";
    o.purple.on = false;
    expect(onlineSeats(o, "easy")).toEqual({
      blue: { fill: { difficulty: "easy", style: "any" }, team: "a" }, red: { fill: { difficulty: "hard", style: "rush" }, team: null },
      green: { fill: { difficulty: "easy", style: "any" }, team: "a" }, purple: { fill: null, team: null }
    });
  });
});

describe("the screen", () => {
  it("is asked to stay on, again whenever the page comes back, and let go once at the end", async () => {
    const seen = new Set<() => void>();
    const doc = { visibilityState: "visible" as DocumentVisibilityState, addEventListener: (_: string, f: () => void) => void seen.add(f), removeEventListener: (_: string, f: () => void) => void seen.delete(f) };
    let asked = 0, freed = 0;
    const nav = { wakeLock: { request: async () => (asked++, { release: async () => void freed++ }) } };
    const release = keepAwake(doc as never, nav);
    doc.visibilityState = "hidden";
    for (const f of seen) f();
    expect(asked).toBe(1);
    doc.visibilityState = "visible";
    for (const f of seen) f();
    await Promise.resolve();
    expect(asked).toBe(2);
    release();
    expect([seen.size, freed]).toEqual([0, 1]);
    expect(() => keepAwake(doc as never, {})()).not.toThrow();
  });
});

describe("the list's words", () => {
  const game: Listing = { code: "K7QM2XP4", by: "Ann", map: "compass-rose", mutators: [], people: 2, of: 4, teams: true };
  it("what is played, whose game it is, and how many are there", () => {
    expect(gameText(game)).toEqual({ title: "Compass Rose", line: "Ann's game · 2 of 4 players · teams" });
    const rules = gameText({ ...game, mutators: ["glass", "airwar"], teams: false, by: "Guest 1307", people: 1, of: 2 });
    expect(rules.title).toMatch(/^Compass Rose · .+ · .+/);
    expect(rules.line).toBe("Guest 1307's game · 1 of 2 players");
  });
  it("a random map by its kind, without growing it", () => {
    const t = performance.now();
    for (let i = 0; i < 200; i++) expect(gameText({ ...game, map: `random-desert-${i.toString(36)}` }).title).toBe("🎲 Random map (desert)");
    expect(performance.now() - t).toBeLessThan(200);
  });
});

describe("somebody came in", () => {
  const at = (you: "blue" | "red", ...online: boolean[]) => ({ you, seats: (["blue", "red", "green"] as const).map((side, i) => ({ ...seat(side, online[i] === undefined ? null : `P${i}`), online: !!online[i] })) });
  it("when one more of the others is there than before", () => {
    expect(cameIn(at("blue", true), at("blue", true, true))).toBe(true);
    expect(cameIn(at("blue", true, false), at("blue", true, true))).toBe(true); // (back again)
    expect(cameIn(at("blue", true, true), at("blue", true, true, true))).toBe(true);
  });
  it("not when the page itself just did, somebody leaves, or changes corner", () => {
    expect(cameIn(null, at("red", true, true))).toBe(false);
    expect(cameIn(at("blue", true, true), at("blue", true))).toBe(false);
    expect(cameIn(at("blue", true, true), at("red", true, true))).toBe(false);
    expect(cameIn(at("blue", true, true), { ...at("blue", true), seats: [...at("blue", true).seats.slice(0, 2), { ...seat("green", "P1"), online: true }] })).toBe(false);
  });
});

describe("a guest's name", () => {
  const store = () => {
    const m = new Map<string, string>();
    return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
  };
  it("Guest and a number, the same every time in this browser", () => {
    expect([guestName(() => 0), guestName(() => 0.99999)]).toEqual(["Guest 1000", "Guest 9999"]);
    const s = store(), mine = loadName(s);
    expect(mine).toMatch(/^Guest [1-9]\d{3}$/);
    expect(cleanName(mine)).toBe(mine);
    expect(loadName(s)).toBe(mine);
  });
  it("until they type one; cleared, they are a guest again", () => {
    const s = store();
    expect(saveName("  Ann <b> ", s)).toBe("Ann b");
    expect(loadName(s)).toBe("Ann b");
    expect(saveName("   ", s)).toMatch(/^Guest \d{4}$/);
    expect(loadName(s)).toMatch(/^Guest \d{4}$/);
  });
  it("blocked storage is no trouble", () => {
    const blocked = { getItem: () => { throw new Error("no"); }, setItem: () => { throw new Error("no"); } };
    expect(loadName(blocked)).toMatch(/^Guest/);
    expect(saveName("Ann", blocked)).toBe("Ann");
    expect([loadName(blocked), loadName(null)]).toEqual(["Ann", "Ann"]); // (for as long as the page lasts)
  });
});

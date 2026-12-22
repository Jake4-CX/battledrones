/** What the online lobby says (src/online/lobby-text.ts), and what the menu's opponents make of it. */
import { describe, expect, it } from "vitest";
import { DEFAULT_OPPONENTS, onlineSeats } from "../src/game/opponents";
import { startText, teamsText } from "../src/online/lobby-text";
import type { SeatView } from "../src/online/protocol";

const AI = { difficulty: "normal", style: "any" } as const;
const seat = (side: SeatView["side"], name: string | null, team: SeatView["team"] = null, fill: SeatView["fill"] = AI): SeatView => ({ side, name, team, fill, pick: null, online: true });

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

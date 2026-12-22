import { describe, expect, it } from "vitest";
import { STRATEGIES } from "../src/sim/ai/commander";
import { UNITS } from "../src/sim/balance";
import type { World } from "../src/sim/types";
import { playAll, winners } from "../tools/lab/players";
import { forecast, runQueue, type Job, type Outcome, type Status } from "../tools/lab/queue";
import { settle, type Rule } from "../tools/lab/rules";
import type { Spec } from "../tools/lab/types";
import { applyTune } from "../tools/tune";

/** The test lab's own rules (TEST-LAB.md): when a run is settled, what plays when, what is reused. */

const yes = (n: number) => Array<boolean>(n).fill(true);
const no = (n: number) => Array<boolean>(n).fill(false);
const rule = (r: Partial<Rule<boolean>>): Rule<boolean> => ({ what: "it holds", is: (x) => x, ...r });

describe("a run is settled", () => {
  it("as soon as enough results hold, whatever is still to come", () => {
    const r = [rule({ min: 13 })];
    expect(settle(r, yes(12), 4)).toBe("open");
    expect(settle(r, yes(13), 3)).toBe("yes");
  });

  it("as soon as too few can still hold", () => {
    const r = [rule({ min: 13 })];
    expect(settle(r, no(3), 13)).toBe("open");
    expect(settle(r, no(4), 12)).toBe("no");
  });

  it("under a ceiling only when what is left can't pass it", () => {
    const r = [rule({ max: 8 })];
    expect(settle(r, yes(8), 1)).toBe("open");
    expect(settle(r, [...yes(7), ...no(3)], 1)).toBe("yes");
    expect(settle(r, yes(9), 5)).toBe("no");
  });

  it("no by one rule, whatever the others say, and yes only by all", () => {
    const [low, high] = [rule({ min: 2 }), rule({ max: 1, is: (x) => !x })];
    expect(settle([low, high], [...yes(2), ...no(2)], 5)).toBe("no");
    expect(settle([low, high], yes(3), 5)).toBe("open");
    expect(settle([low, high], [...yes(3), ...no(1)], 0)).toBe("yes");
  });

  it("never yes on nothing: no rules, or no results at all", () => {
    expect(settle([], yes(5), 0)).toBe("open");
    expect(settle([rule({ max: 3 })], [], 0)).toBe("open");
  });
});

/** A job finished by hand: `end[id](outcome)`; `log` says what started and what was stopped. */
function byHand() {
  const end: Record<string, (o: Outcome) => void> = {}, log: string[] = [];
  const job = (id: string, more: Partial<Job> = {}): Job => ({
    id, slots: 1, after: [],
    start: () => {
      log.push(id);
      return { done: new Promise<Outcome>((r) => (end[id] = r)), stop: () => (log.push(`stop ${id}`), end[id]!({ ok: false })) };
    },
    ...more
  });
  return { end, log, job };
}
const tick = () => new Promise((r) => setTimeout(r));
const states = (s: ReadonlyMap<string, Status>) => Object.fromEntries([...s].map(([id, x]) => [id, x.state]));

describe("the queue", () => {
  it("never goes over its slots, and starts the next as one ends", async () => {
    const { end, log, job } = byHand();
    const all = runQueue([job("a"), job("b", { slots: 2 }), job("c")], { slots: 2 });
    expect(log).toEqual(["a", "c"]); // (b needs both; c fits beside a)
    end["a"]!({ ok: true });
    await tick();
    expect(log).toEqual(["a", "c"]);
    end["c"]!({ ok: true });
    await tick();
    expect(log).toEqual(["a", "c", "b"]);
    end["b"]!({ ok: true });
    expect(states(await all)).toEqual({ a: "passed", b: "passed", c: "passed" });
  });

  it("gives a job that wants more than there is the whole of it", async () => {
    const { end, log, job } = byHand();
    const all = runQueue([job("a", { slots: 9 })], { slots: 2 });
    expect(log).toEqual(["a"]);
    end["a"]!({ ok: true });
    await all;
  });

  it("holds a job for those it comes after, and leaves it out when one failed", async () => {
    const { end, log, job } = byHand();
    const all = runQueue([job("build"), job("smoke", { after: ["build"] }), job("later", { after: ["smoke"] }), job("other")], { slots: 4 });
    expect(log).toEqual(["build", "other"]);
    end["build"]!({ ok: false, note: "2 errors" });
    end["other"]!({ ok: true });
    const s = await all;
    expect(states(s)).toEqual({ build: "failed", smoke: "skipped", later: "skipped", other: "passed" });
    expect(s.get("build")!.note).toBe("2 errors");
  });

  it("stops what is playing and leaves out the rest once the run is settled", async () => {
    const { end, log, job } = byHand();
    let settled = false;
    const all = runQueue([job("a"), job("b"), job("c")], { slots: 2, settled: () => settled });
    settled = true;
    end["a"]!({ ok: true });
    expect(states(await all)).toEqual({ a: "passed", b: "stopped", c: "skipped" });
    expect(log).toEqual(["a", "b", "stop b"]);
  });

  it("calls a job that breaks failed, by name, and plays the others", async () => {
    const { end, job } = byHand();
    const all = runQueue(
      [
        job("throws", { start: () => { throw new Error("no such map"); } }),
        job("rejects", { start: () => ({ done: Promise.reject(new Error("crashed")), stop: () => {} }) }),
        job("fine")
      ],
      { slots: 3 }
    );
    end["fine"]!({ ok: true });
    const s = await all;
    expect(states(s)).toEqual({ throws: "failed", rejects: "failed", fine: "passed" });
    expect(s.get("throws")!.note).toBe("no such map");
    expect(s.get("rejects")!.note).toBe("crashed");
  });
});

describe("the expected finish", () => {
  const j = (id: string, secs: number, more: Partial<{ slots: number; after: string[]; playing: boolean }> = {}) => ({ id, secs, slots: 1, after: [], playing: false, ...more });

  it("spreads what is left over the slots", () => {
    expect(forecast([j("a", 10), j("b", 10), j("c", 10)], 2)).toBe(20);
    expect(forecast([j("a", 4, { playing: true }), j("b", 10, { playing: true }), j("c", 10)], 2)).toBe(14);
    expect(forecast([], 8)).toBe(0);
  });

  it("minds what comes after what, and jobs that take more than one slot", () => {
    expect(forecast([j("build", 20), j("tests", 60, { slots: 7 }), j("smoke", 15, { after: ["build"] })], 8)).toBe(60);
    expect(forecast([j("build", 20), j("smoke", 15, { after: ["build"] })], 8)).toBe(35);
    expect(forecast([j("smoke", 15, { after: ["gone"] })], 8)).toBe(15); // (what it waited for is done, and not listed)
  });
});

describe("one AI match", () => {
  const short: Spec = { play: "match", map: "riverlands", seed: 5, who: { blue: "rush", red: "boom" }, minutes: 3 };

  it("is the same every time, and other with another seed", () => {
    const [a, b, c] = [playAll(short), playAll(short), playAll({ ...short, seed: 6 })];
    expect(b).toEqual(a);
    expect(c.hash).not.toBe(a.hash);
  });

  it("stops at its limit with nobody the winner, telling the minute as it goes", () => {
    const told: number[] = [];
    const r = playAll(short, (m) => told.push(m));
    expect(r).toMatchObject({ won: [], min: 3, ended: "cap" });
    expect(told.length).toBeGreaterThan(5);
    expect(told).toEqual([...told].sort((x, y) => x - y));
  });

  it("refuses a map or a style there isn't", () => {
    expect(() => playAll({ ...short, map: "atlantis" })).toThrow(/atlantis/);
    expect(() => playAll({ ...short, who: { blue: "rush", red: "napoleon" as "rush" } })).toThrow(/napoleon/);
    expect(() => playAll({ ...short, who: { blue: "rush" } })).toThrow(/red/);
  });

  it("gives a win to the whole team", () => {
    const w = { winner: "blue", teams: { blue: "a", green: "a", red: "b", purple: "b" }, sides: ["blue", "green", "red", "purple"] };
    expect(winners(w as unknown as World)).toEqual(["blue", "green"]);
    expect(winners({ ...w, winner: "draw" } as unknown as World)).toEqual([]);
    expect(winners({ ...w, winner: null } as unknown as World)).toEqual([]);
  });
});

describe("tuned numbers", () => {
  it("reach the rules, a style and a map, and a wrong name is refused", () => {
    const hp = UNITS.trooper.hp, bar = STRATEGIES.rush.assaultValue;
    try {
      applyTune({ "UNITS.trooper.hp": 7, "STRATEGIES.rush.assaultValue": 1 });
      expect([UNITS.trooper.hp, STRATEGIES.rush.assaultValue]).toEqual([7, 1]);
      expect(() => applyTune({ "UNITS.trooper.hitpoints": 7 })).toThrow("no such tunable: UNITS.trooper.hitpoints");
      expect(() => applyTune({ "MAP.atlantis.seed": 7 })).toThrow("no such tunable");
    } finally {
      applyTune({ "UNITS.trooper.hp": hp, "STRATEGIES.rush.assaultValue": bar });
    }
  });
});

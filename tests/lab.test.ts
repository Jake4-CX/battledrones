import { describe, expect, it } from "vitest";
import { STRATEGIES } from "../src/sim/ai/commander";
import { UNITS } from "../src/sim/balance";
import { mapById } from "../src/sim/maps";
import type { Faction, World } from "../src/sim/types";
import { slower, speedLine } from "../tools/lab/speed";
import { readArgs } from "../tools/lab/args";
import { checks, whyFailed } from "../tools/lab/checks";
import { forPage, liveRun } from "../tools/lab/page-data";
import { play, playAll, winners } from "../tools/lab/players";
import { QUESTIONS, ask, type Asked } from "../tools/lab/questions";
import { forecast, guess, runQueue, type Job, type Outcome, type Status } from "../tools/lab/queue";
import { settle, type Rule } from "../tools/lab/rules";
import { Store, keyOf, type Files, type Saved } from "../tools/lab/store";
import type { Result, RunView, Spec } from "../tools/lab/types";
import { applyTune } from "../tools/tune";

/** The test lab's own rules (TEST-LAB.md): when a run is settled, what plays when, what is reused. */

/** The page and the Vite configuration, as written. */
const pageSources = () => {
  const src = {
    ...import.meta.glob("../tools/lab/page.html", { query: "?raw", import: "default", eager: true }),
    ...import.meta.glob("../vite.config.ts", { query: "?raw", import: "default", eager: true })
  } as Record<string, string>;
  return { html: src["../tools/lab/page.html"]!, config: src["../vite.config.ts"]! };
};
// (tools/lab/page.ts is Node code, outside the browser-typed tsconfig: loaded untyped)
const pageModule = "../tools/lab/page";
const { labPage } = (await import(/* @vite-ignore */ pageModule)) as { labPage(): { apply: string } };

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
  it("goes by last time, then by how far along a job is, then by jobs like it, those still going too", () => {
    expect(guess([{ like: "a", last: 50, spent: 10, part: 0.5 }])).toEqual([50]);
    expect(guess([{ like: "a", last: null, spent: 10, part: 0.25 }])).toEqual([40]);
    // (one short match done says little of the long ones that go on)
    expect(guess([{ like: "a", last: null, took: 30 }, { like: "a", last: null, spent: 45, part: 0.5 }, { like: "a", last: null }, { like: "b", last: null }])).toEqual([30, 90, 60, null]);
    expect(guess([{ like: "a", last: null, spent: 5 }])).toEqual([null]);
  });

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

/** Files in memory, as store.ts sees them. */
function memory(): { files: Files; at: Map<string, string> } {
  const at = new Map<string, string>();
  return {
    at,
    files: {
      read: (p) => at.get(p) ?? null,
      write: (p, text) => void at.set(p, text),
      list: (dir) => [...at.keys()].filter((p) => p.startsWith(`${dir}/`)).map((p) => p.slice(dir.length + 1)),
      remove: (p) => void at.delete(p)
    }
  };
}
const won: Result = { won: ["blue"], min: 12.5, ended: "won", hash: "abcd" };
const run = (id: string, more: Partial<RunView> = {}): RunView => ({
  id, title: "sides", asks: "Is it even?", feature: "woods", commit: "c3fab02", started: 1000, beat: 1000, ended: 61_000, pid: 1,
  jobs: [{ label: "a", state: "done" }, { label: "b", state: "reused" }], rules: [{ what: "it holds", count: 2, min: 1 }], answer: "yes", lines: [], ...more
});

describe("what was played before", () => {
  const spec: Spec = { play: "match", map: "riverlands", seed: 5, who: { blue: "rush", red: "boom" }, minutes: 3 };

  it("is known by the game's code and everything that decides the match, in whatever order it is written", () => {
    const k = keyOf("code", spec);
    expect(keyOf("code", { minutes: 3, who: { red: "boom", blue: "rush" }, seed: 5, map: "riverlands", play: "match" })).toBe(k);
    const others = [keyOf("other code", spec), keyOf("code", { ...spec, seed: 6 }), keyOf("code", { ...spec, tune: { "UNITS.trooper.hp": 200 } }), keyOf("code", { ...spec, tune: { "UNITS.trooper.hp": 201 } }), keyOf("code", { ...spec, who: { blue: "boom", red: "rush" } })];
    expect(new Set([k, ...others]).size).toBe(6);
  });

  it("is found again, with how long it took even after the code changed", () => {
    const { files } = memory(), s = new Store(files);
    expect(s.find("code", spec)).toBeNull();
    s.keep("code", spec, won, 42);
    const later = new Store(files);
    expect(later.find("code", spec)).toEqual(won);
    expect(later.find("new code", spec)).toBeNull();
    expect(later.took(spec)).toBe(42);
    expect(later.took({ ...spec, seed: 6 })).toBeNull();
  });

  it("counts as not played when its file is cut short, empty or something else", () => {
    const { files, at } = memory(), s = new Store(files);
    s.keep("code", spec, won, 42);
    const [path] = [...at.keys()].filter((p) => p.includes("played"));
    const good = at.get(path!)!;
    for (const bad of [good.slice(0, 20), "", "null", "{}", good.replace('["blue"]', '"blue"'), good.replace('"seed":5', '"seed":6')]) {
      at.set(path!, bad);
      expect(s.find("code", spec)).toBeNull();
    }
    for (const p of at.keys()) at.set(p, "{");
    expect(new Store(files).took(spec)).toBeNull();
  });
});

describe("the runs", () => {
  it("are listed newest first, a broken file left out, and only the last 30 kept", () => {
    const { files, at } = memory(), s = new Store(files);
    for (let i = 10; i < 45; i++) s.writeRun(run(`r${i}`));
    at.set(".lab/runs/r99.json", "{");
    expect(s.runs().map((r) => r.id)).toEqual(Array.from({ length: 30 }, (_, i) => `r${44 - i}`));
  });

  it("are kept with the project by feature, one after another, and once each", () => {
    const { files, at } = memory(), s = new Store(files);
    s.save(run("r1"));
    s.save(run("r2", { answer: "no" }));
    s.save(run("r1"));
    const kept = JSON.parse(at.get("reports/tests/woods.json")!) as Saved[];
    expect(kept.map((k) => [k.run, k.answer])).toEqual([["r1", "yes"], ["r2", "no"]]);
    expect(kept[0]).toMatchObject({ asks: "Is it even?", secs: 60, commit: "c3fab02", jobs: "1 done, 1 reused", rules: ["it holds: 2 (at least 1)"] });
    expect(s.saved().map((k) => k.run)).toEqual(["r1", "r2"]);
  });

  it("are not kept without an answer, nor over a file that can't be read", () => {
    const { files, at } = memory(), s = new Store(files);
    expect(() => s.save(run("r1", { ended: undefined, answer: undefined }))).toThrow(/not finished/);
    expect(() => s.save(run("r1", { answer: "broken" }))).toThrow(/no answer/);
    expect(() => s.save(run("r1", { answer: "stopped" }))).toThrow(/no answer/);
    at.set("reports/tests/woods.json", "[{");
    expect(() => s.save(run("r1"))).toThrow(/woods\.json/);
    expect(at.get("reports/tests/woods.json")).toBe("[{");
  });
});

describe("the questions", () => {
  const all = (): [string, Asked][] => QUESTIONS.map((q) => [q.name, ask(q.name, q.perMap ? { map: "highgate" } : {})]);

  it("each play matches that can be played, no two the same", () => {
    for (const [name, a] of all()) {
      expect(a.matches.length, name).toBeGreaterThan(5);
      expect(new Set(a.matches.map((m) => keyOf("", m.spec))).size, name).toBe(a.matches.length);
      expect(new Set(a.matches.map((m) => m.label)).size, name).toBe(a.matches.length);
      for (const { spec, label } of a.matches) {
        const g = play(spec.play === "match" ? { ...spec, minutes: 0.1 } : { play: "match", map: spec.map, seed: 1, minutes: 0.1, who: { blue: "rush", red: "rush", green: "rush", purple: "rush" } });
        expect(() => g.next(), `${name}: ${label}`).not.toThrow();
      }
    }
  });

  it("each have rules that can be met, and can be failed", () => {
    for (const [name, a] of all()) {
      const n = a.matches.length;
      expect(a.rules.length, name).toBeGreaterThan(0);
      for (const r of a.rules) {
        expect(r.min ?? 0, name).toBeLessThanOrEqual(n);
        expect(r.min !== undefined || r.max !== undefined, name).toBe(true);
        if (r.max !== undefined) expect(r.max, name).toBeLessThan(n);
        expect(r.min ?? 1, name).toBeGreaterThan(0);
      }
    }
  });

  it("mirror both ends of the map: the same styles, openers and AI seeds, on two sides or four", () => {
    for (const [map, pairs] of [["highgate", [["blue", "red"]]], ["continent", [["blue", "red"], ["green", "purple"]]]] as const)
      for (const { spec } of ask("sides", { map }).matches) {
        if (spec.play !== "match") throw new Error(spec.play);
        for (const [p, q] of pairs)
          for (const of of [spec.who, spec.openers!, spec.aiSeeds!] as Partial<Record<Faction, unknown>>[]) expect([p, of[p]]).toEqual([p, of[q]]);
      }
  });

  it("never leave a corner of the map with nobody in it", () => {
    for (const [name, a] of all()) for (const { spec } of a.matches) if (spec.play !== "match") expect(mapById(spec.map).players, `${name}: ${spec.map}`).not.toBe(4);
    expect(() => ask("beatable", { map: "compass-rose" })).toThrow(/compass-rose.*four/s);
    expect(() => ask("styles", { map: "continent" })).toThrow(/continent.*four/s);
  });

  it("take tuned numbers into every match, and refuse a name or a map there isn't", () => {
    const tune = { "UNITS.trooper.hp": 200 };
    expect(ask("quick", { tune }).matches.every((m) => m.spec.tune === tune)).toBe(true);
    expect(() => ask("everything", {})).toThrow(/no such question: everything.*continent/s);
    expect(() => ask("sides", {})).toThrow(/--map/);
    expect(() => ask("sides", { map: "atlantis" })).toThrow(/atlantis.*highgate/s);
    expect(() => ask("continent", { map: "highgate" })).toThrow(/continent.*--map/s);
  });
});

describe("the checks", () => {
  const ids = (full: boolean, changed: string[]) => checks(full, changed, "main", 8).jobs.map((j) => j.id);
  const args = (changed: string[]) => checks(true, changed, "main", 8).jobs.find((j) => j.id === "tests")!.args.join(" ");

  it("are types and the touched tests while building, and everything before a merge", () => {
    expect(ids(false, ["src/ui/menus.ts"])).toEqual(["types", "tests"]);
    const quick = checks(false, [], "c3fab02", 8).jobs[1]!.args;
    expect(quick.slice(quick.indexOf("--changed"), quick.indexOf("--changed") + 2)).toEqual(["--changed", "c3fab02"]);
    expect(ids(true, [])).toEqual(["build", "tests", "duel", "online", "smoke-390x844", "smoke-844x390", "smoke-1280x720"]);
    expect(args([])).not.toContain("--changed");
  });

  it("play in a browser only what was built, in the one place the tests leave free", () => {
    for (const j of checks(true, [], "main", 8).jobs.filter((j) => /smoke|duel|online/.test(j.id))) expect(j).toMatchObject({ after: ["build"], slots: 1 });
    expect(checks(true, [], "main", 8).jobs.find((j) => j.id === "tests")!.slots).toBe(7);
  });

  it("leave no test file out: what a change touches is for Vitest to say", () => {
    for (const full of [true, false]) for (const j of checks(full, ["src/sim/rand.ts"], "main", 8).jobs) expect(j.args.join(" ")).not.toContain("--exclude");
  });

  it("stop at the first step of the build that fails, was ended, or never started", () => {
    const js = checks(true, [], "main", 8).jobs.find((j) => j.id === "build")!.args[1]!;
    const run = (...status: (number | null)[]) => {
      const exits: number[] = [], ran: unknown[] = [];
      const process = { execPath: "node", exit: (n: number) => { exits.push(n); throw new Error("exit"); } };
      const spawnSync = (...a: unknown[]) => (ran.push(a), { status: status[ran.length - 1] });
      try { new Function("process", "require", js)(process, () => ({ spawnSync })); } catch { /* (it exited) */ }
      return { exits, ran: ran.length };
    };
    expect(run(0, 0)).toEqual({ exits: [], ran: 2 });
    expect(run(2, 0)).toEqual({ exits: [2], ran: 1 });
    expect(run(null, 0)).toEqual({ exits: [1], ran: 1 });
    expect(run(0, null)).toEqual({ exits: [1], ran: 2 });
  });

  it("say what the types don't cover", () => {
    expect(checks(false, ["tools/lab/lab.ts"], "main", 8).lines.join()).toMatch(/types.*tools/i);
    expect(checks(false, ["src/sim/combat.ts"], "main", 8).lines.join()).not.toMatch(/types/i);
  });

  it("test the pages archive only when it changed: it needs a zip program, which Windows lacks", () => {
    expect(ids(true, ["tools/pages-archive.mjs"])).toContain("pages");
  });

  it("say whether the matches need playing again", () => {
    expect(checks(true, ["src/ui/menus.ts", "SCENERY.md"], "main", 8).lines.join()).toMatch(/no AI matches/i);
    expect(checks(true, ["src/sim/combat.ts"], "main", 8).lines.join()).toMatch(/ask quick/);
  });
});

describe("the page", () => {
  const { html, config } = pageSources();
  it("shows words as words: nothing from a run is read as HTML", () => {
    expect(html).toContain("textContent");
    expect(html).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|document\.write/);
  });
  it("only reads, and is served by the dev server alone", () => {
    expect(html).not.toMatch(/method:|<form|<button/);
    expect(labPage().apply).toBe("serve");
    expect(config).toContain("labPage()");
  });
});

describe("the page is told", () => {
  it("whether a run goes on, has gone silent, or is over, and how much is done", () => {
    const now = 100_000;
    const [live, gone, over] = forPage([run("c", { ended: undefined, answer: undefined, beat: 95_000 }), run("b", { ended: undefined, answer: undefined, beat: 80_000 }), run("a", { beat: 0 })], now).runs;
    expect([live!.is, gone!.is, over!.is]).toEqual(["live", "silent", "over"]);
    expect(live).toMatchObject({ id: "c", done: 2, of: 2 });
  });
  it("every job of the newest run, and of the others only what failed", () => {
    const jobs: RunView["jobs"] = [{ label: "a", state: "done" }, { label: "b", state: "failed", note: "crashed" }];
    const [newest, older] = forPage([run("b", { jobs }), run("a", { jobs })], 0).runs;
    expect(newest!.jobs).toEqual(jobs);
    expect(older).toMatchObject({ jobs: [jobs[1]], done: 2, of: 2, tally: "1 done, 1 failed" });
  });
  it("only one live run at most is what the lab allows", () => {
    expect(liveRun([run("b", { ended: undefined, beat: 95_000 })], 100_000)?.id).toBe("b");
    expect(liveRun([run("b", { ended: undefined, beat: 80_000 }), run("a")], 100_000)).toBeUndefined();
  });
});

describe("why a check failed", () => {
  it("is the first line that says so, not the last of the log", () => {
    const smoke = "menu up\nnode:internal/process:394\n    throw e;\n\npage.tap: TimeoutError: Timeout 30000ms exceeded.\nCall log:\n  name: 'TimeoutError'\n}\n\nNode.js v22.17.0\n";
    expect(whyFailed(smoke)).toBe("page.tap: TimeoutError: Timeout 30000ms exceeded.");
    expect(whyFailed("ok\nFAIL: the match didn't start\nSMOKE FAILED\n")).toBe("FAIL: the match didn't start");
    expect(whyFailed("\u001b[96msrc/a.ts\u001b[0m(3,5): error TS2322: no\nsrc/b.ts(1,1): error TS1: no")).toBe("src/a.ts(3,5): error TS2322: no");
  });
  it("is the last line when none does, and something when the log is empty", () => {
    expect(whyFailed("one\ntwo\n\n")).toBe("two");
    expect(whyFailed("")).toBe("it said nothing");
  });
});

describe("the command line", () => {
  it("is read whole", () => {
    expect(readArgs(["ask", "sides", "--map", "highgate", "--tune", '{"UNITS.trooper.hp":1}', "--jobs", "3", "--all"], {})).toEqual({ what: "ask", which: "sides", map: "highgate", tune: { "UNITS.trooper.hp": 1 }, jobs: 3, all: true, full: false });
    expect(readArgs(["check", "--full"], {})).toMatchObject({ what: "check", full: true });
    expect(readArgs(["ask", "styles", "--map=highgate"], {})).toMatchObject({ map: "highgate" });
    expect(readArgs([], { LAB_JOBS: "4" })).toMatchObject({ what: undefined, jobs: 4 });
  });

  it("is refused when any of it means nothing, or it would answer for something else than was asked", () => {
    for (const bad of [["ask", "quick", "--tun", "{}"], ["ask", "quick", "extra"], ["check", "full"], ["check", "--map", "x"], ["check", "--tune", "{}"], ["ask", "quick", "--full"], ["save", "r1", "--all"], ["ask", "quick", "--map"], ["ask", "quick", "--map", "--all"], ["ask", "quick", "--tune", "{"], ["ask", "quick", "--tune", "[1]"], ["ask", "quick", "--tune", "{}"], ["ask", "quick", "--jobs", "many"], ["ask", "quick", "--jobs", "0"], ["ask"], ["play"]])
      expect(() => readArgs(bad, {}), bad.join(" ")).toThrow();
  });

  it("is refused when npm kept the options for itself", () => {
    expect(() => readArgs(["check"], { npm_config_full: "true" })).toThrow(/npm run lab -- /);
    expect(() => readArgs(["ask", "styles", "{}"], { npm_config_tune: "true" })).toThrow(/npm run lab -- /);
  });
});

describe("speed: this code beside main's", () => {
  const one = { what: "Continent, 400 units", base: 12, here: 3, same: true };
  it("is asked for by name, and takes nothing", () => {
    expect(readArgs(["speed"], {}).what).toBe("speed");
    expect(() => readArgs(["speed", "continent"], {})).toThrow(/continent/);
    expect(() => readArgs(["speed", "--full"], {})).toThrow(/--full/);
  });
  it("says how the two compare, and whether it was the same battle", () => {
    expect(speedLine(one)).toBe("Continent, 400 units: 12.0 ms a step on main, 3.0 ms here (4.0 times as fast). The same battle.");
    expect(speedLine({ ...one, base: 3, here: 3.1 })).toBe("Continent, 400 units: 3.0 ms a step on main, 3.1 ms here (about the same). The same battle.");
    expect(speedLine({ ...one, base: 3, here: 6, same: false })).toBe("Continent, 400 units: 3.0 ms a step on main, 6.0 ms here (2.0 times as SLOW). Not the same battle: the rules changed.");
  });
  it("a sixth slower is a no; the noise of a busy computer isn't", () => {
    expect(slower(one)).toBe(false);
    expect(slower({ ...one, base: 3, here: 3.3 })).toBe(false);
    expect(slower({ ...one, base: 3, here: 3.6 })).toBe(true);
  });
});

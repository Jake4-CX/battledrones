/** What the lab remembers: matches played, runs, and results kept with the project. Files come from outside, so tests use a Map. */
import type { Result, RunView, Spec } from "./types";

export interface Files {
  read(path: string): string | null;
  /** All of it or none: nobody ever reads half a file. */
  write(path: string, text: string): void;
  /** The names of the files in a folder (none when there is no such folder). */
  list(dir: string): string[];
  remove(path: string): void;
}

/** One result kept with the project (reports/tests/<feature>.json). */
export interface Saved {
  run: string;
  feature: string;
  date: string;
  title: string;
  asks: string;
  answer: string;
  rules: string[];
  jobs: string;
  secs: number;
  commit: string;
  lines: string[];
}

const PLAYED = ".lab/played", RUNS = ".lab/runs", TIMES = ".lab/times.json", KEPT = "reports/tests";
const RUNS_KEPT = 30;

/** JSON with every object's keys in order, so the same settings always read the same. */
const steady = (x: unknown): string =>
  JSON.stringify(x, (_, v: unknown) =>
    v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v
  );

/** 128 bits of FNV-1a, in four runs with their own start: names a file, guards nothing. */
function hash(s: string): string {
  let out = "";
  for (let k = 0; k < 4; k++) {
    let h = 0x811c9dc5 ^ Math.imul(k + 1, 0x9e3779b1);
    for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) ^ (h >>> 15);
    out += (h >>> 0).toString(16).padStart(8, "0");
  }
  return out;
}

/** What a match is known by: the code it is played with (a hash of it will do) and everything it was set up with. */
export const keyOf = (code: string, spec: Spec): string => hash(`${code}\n${steady(spec)}`);

export class Store {
  private times: Record<string, number>;

  constructor(private readonly files: Files) {
    const t = this.json(TIMES);
    this.times = t && typeof t === "object" ? (t as Record<string, number>) : {};
  }

  /** The result of this very match, if it was played before. */
  find(code: string, spec: Spec): Result | null {
    const was = this.json(`${PLAYED}/${keyOf(code, spec)}.json`) as { spec?: Spec; result?: Partial<Result> } | null, r = was?.result;
    return r && steady(was.spec) === steady(spec) && Array.isArray(r.won) && typeof r.min === "number" && (r.ended === "won" || r.ended === "cap") ? (r as Result) : null;
  }

  keep(code: string, spec: Spec, result: Result, secs: number): void {
    this.files.write(`${PLAYED}/${keyOf(code, spec)}.json`, JSON.stringify({ spec, secs, result }));
    this.tookNow(spec, secs);
  }

  /** Seconds this job took last time, whatever code it ran on then. */
  took(job: Spec | string): number | null {
    const t = this.times[this.timeKey(job)];
    return typeof t === "number" ? t : null;
  }

  tookNow(job: Spec | string, secs: number): void {
    this.times[this.timeKey(job)] = Math.round(secs * 10) / 10;
    this.files.write(TIMES, JSON.stringify(this.times));
  }

  writeRun(r: RunView): void {
    this.files.write(`${RUNS}/${r.id}.json`, JSON.stringify(r));
    const old = this.files.list(RUNS).filter((f) => f.endsWith(".json")).sort().reverse().slice(RUNS_KEPT);
    for (const f of old) this.files.remove(`${RUNS}/${f}`);
  }

  /** Newest first. */
  runs(): RunView[] {
    const names = this.files.list(RUNS).filter((f) => f.endsWith(".json")).sort().reverse();
    return names.map((f) => this.json(`${RUNS}/${f}`) as RunView | null).filter((r): r is RunView => !!r && Array.isArray(r.jobs));
  }

  /** Keep a run's result with the project; the same run again takes its own place. */
  save(r: RunView): string {
    if (!r.ended) throw new Error(`${r.id} is not finished`);
    if (r.answer === "broken" || r.answer === "stopped" || !r.answer) throw new Error(`${r.id} has no answer to keep (${r.answer ?? "none"})`);
    const path = `${KEPT}/${r.feature}.json`, text = this.files.read(path), was = text === null ? [] : this.json(path);
    if (!Array.isArray(was)) throw new Error(`${path} can't be read: mend it first`);
    const mine: Saved = {
      run: r.id, feature: r.feature, date: new Date(r.started).toISOString().slice(0, 10), title: r.title, asks: r.asks, answer: r.answer,
      rules: r.rules.map(ruleText), jobs: tally(r), secs: Math.round((r.ended - r.started) / 1000), commit: r.commit, lines: r.lines
    };
    const all = was as Saved[], i = all.findIndex((s) => s.run === r.id);
    if (i >= 0) all[i] = mine;
    else all.push(mine);
    this.files.write(path, JSON.stringify(all, null, 2) + "\n");
    return path;
  }

  /** Every result kept with the project. */
  saved(): Saved[] {
    return this.files.list(KEPT).filter((f) => f.endsWith(".json")).sort().flatMap((f) => (this.json(`${KEPT}/${f}`) as Saved[] | null) ?? []);
  }

  private timeKey(job: Spec | string): string {
    return typeof job === "string" ? job : keyOf("", job);
  }

  private json(path: string): unknown {
    try {
      return JSON.parse(this.files.read(path) ?? "null");
    } catch {
      return null; // (cut short: as good as not there)
    }
  }
}

/** "matches ended: 14 (at least 13)" */
export function ruleText(r: RunView["rules"][number]): string {
  const want = [r.min === undefined ? "" : `at least ${r.min}`, r.max === undefined ? "" : `at most ${r.max}`].filter(Boolean).join(", ");
  return `${r.what}: ${r.count}${want ? ` (${want})` : ""}`;
}

/** "12 done, 4 reused" */
export function tally(r: Pick<RunView, "jobs">): string {
  const n: Record<string, number> = {};
  for (const j of r.jobs) n[j.state] = (n[j.state] ?? 0) + 1;
  return Object.entries(n).map(([s, k]) => `${k} ${s}`).join(", ");
}

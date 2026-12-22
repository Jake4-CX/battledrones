/** What the page is told of the runs (page.html shows it). */
import { tally, type Saved } from "./store";
import type { RunView } from "./types";

/** A run writes once a second: this long without a word, and it was ended from outside. */
const SILENT_MS = 10_000;

export interface PageRun extends RunView {
  is: "live" | "silent" | "over";
  /** Jobs with nothing more to come. */
  done: number;
  of: number;
  /** "12 done, 4 reused" */
  tally: string;
}
export interface PageData {
  now: number;
  runs: PageRun[];
  saved: Saved[];
}

export function forPage(runs: readonly RunView[], now: number, saved: readonly Saved[] = []): PageData {
  return {
    now,
    saved: [...saved],
    runs: runs.map((r, i) => ({
      ...r,
      // (30 runs of hundreds of matches, once a second to a phone: the older ones in short)
      jobs: i ? r.jobs.filter((j) => j.state === "failed") : r.jobs,
      tally: tally(r),
      is: r.ended ? "over" : now - r.beat > SILENT_MS ? "silent" : "live",
      done: r.jobs.filter((j) => j.state !== "waiting" && j.state !== "playing").length,
      of: r.jobs.length
    }))
  };
}

/** The run going on now, if any: a second has to wait. */
export const liveRun = (runs: readonly RunView[], now: number): RunView | undefined => forPage(runs, now).runs.find((r) => r.is === "live");

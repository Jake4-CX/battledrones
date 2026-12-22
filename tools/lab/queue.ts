/** What runs when: jobs that share a number of slots (TEST-LAB.md). No Node in here, so tests import it. */

export interface Outcome {
  ok: boolean;
  note?: string;
}
export interface Running {
  done: Promise<Outcome>;
  /** End it now; `done` must settle soon after. */
  stop(): void;
}
export interface Job {
  id: string;
  /** How much of the computer it takes, in threads. */
  slots: number;
  /** Jobs that must have passed first. */
  after: readonly string[];
  start(): Running;
}
/** `skipped`: never started, because the run was settled or something it needed failed. */
export type State = "waiting" | "playing" | "passed" | "failed" | "stopped" | "skipped";
export interface Status {
  state: State;
  note?: string;
}

const over = (s: State): boolean => s !== "waiting" && s !== "playing";

/** Run the jobs in order, as many at once as fit. Resolves when nothing is left; a job that breaks counts as failed. */
export function runQueue(
  jobs: readonly Job[],
  o: { slots: number; settled?: () => boolean; onChange?: (all: ReadonlyMap<string, Status>) => void }
): Promise<ReadonlyMap<string, Status>> {
  const all = new Map<string, Status>(jobs.map((j) => [j.id, { state: "waiting" }]));
  const playing = new Map<string, { slots: number; run: Running }>();
  let stopping = false;
  return new Promise((resolve) => {
    const next = (): void => {
      if (!stopping && o.settled?.()) {
        stopping = true;
        for (const s of all.values()) if (s.state === "waiting") s.state = "skipped";
        for (const p of playing.values()) p.run.stop();
      }
      // (in order, so a chain of jobs that wait for each other falls in one go)
      for (const j of jobs) {
        const me = all.get(j.id)!;
        if (me.state !== "waiting") continue;
        const needs = j.after.map((id) => all.get(id)?.state ?? "passed");
        if (needs.some((s) => over(s) && s !== "passed")) {
          me.state = "skipped";
          continue;
        }
        const slots = Math.min(j.slots, o.slots);
        if (needs.some((s) => !over(s)) || slots > free()) continue;
        start(j, me, slots);
      }
      o.onChange?.(all);
      if ([...all.values()].every((s) => over(s.state))) resolve(all);
    };
    const free = () => o.slots - [...playing.values()].reduce((n, p) => n + p.slots, 0);
    const start = (j: Job, me: Status, slots: number): void => {
      let run: Running;
      try {
        run = j.start();
      } catch (e) {
        run = { done: Promise.reject(e), stop: () => {} };
      }
      me.state = "playing";
      playing.set(j.id, { slots, run });
      const end = (r: Outcome): void => {
        playing.delete(j.id);
        // (one that finished by itself as the run was being stopped still counts)
        me.state = r.ok ? "passed" : stopping ? "stopped" : "failed";
        if (r.note) me.note = r.note;
        next();
      };
      run.done.then(end, (e: unknown) => end({ ok: false, note: e instanceof Error ? e.message : String(e) }));
    };
    next();
  });
}

/** What is known of a job's time, in seconds: what it took, or has spent so far and how far along it is, and what it took last time. */
export interface Known {
  /** Jobs of one kind take about as long as each other. */
  like: string;
  last: number | null;
  took?: number;
  spent?: number;
  part?: number;
}

/** The seconds each of these should take from start to end; null while there is nothing to go by. */
export function guess(jobs: readonly Known[]): (number | null)[] {
  const own = (j: Known): number | null => j.took ?? (j.spent && j.part ? j.spent / j.part : null);
  return jobs.map((j) => {
    const mine = j.took ?? j.last ?? own(j);
    if (mine !== null) return mine;
    const same = jobs.filter((x) => x.like === j.like).map(own).filter((s): s is number => s !== null);
    return same.length ? same.reduce((a, b) => a + b, 0) / same.length : null;
  });
}

export interface Ahead {
  id: string;
  /** Seconds it still needs. */
  secs: number;
  slots: number;
  after: readonly string[];
  playing: boolean;
}

/** Seconds until all of these are done, played the way runQueue plays them. */
export function forecast(jobs: readonly Ahead[], slots: number): number {
  const wait = jobs.filter((j) => !j.playing);
  let on = jobs.filter((j) => j.playing).map((j) => ({ j, at: j.secs }));
  let now = 0;
  for (;;) {
    const open = new Set([...wait.map((j) => j.id), ...on.map((p) => p.j.id)]);
    let free = slots - on.reduce((n, p) => n + Math.min(p.j.slots, slots), 0);
    for (let i = 0; i < wait.length; ) {
      const j = wait[i]!, need = Math.min(j.slots, slots);
      if (need > free || j.after.some((id) => open.has(id))) {
        i++;
        continue;
      }
      free -= need;
      on.push({ j, at: now + j.secs });
      wait.splice(i, 1);
    }
    if (!on.length) return now;
    now = Math.min(...on.map((p) => p.at));
    on = on.filter((p) => p.at > now);
  }
}

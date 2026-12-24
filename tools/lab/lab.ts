// The test lab (TEST-LAB.md): a change's checks, and questions put to AI matches,
// half of the computer at the lowest priority. Watch it at /lab on the dev server.
//   npm run lab                                  what can be asked, and the last runs
//   npm run lab -- check [--full]                types and the touched tests; --full: everything before a merge
//   npm run lab -- ask <question> [--map id] [--tune JSON] [--all]
//   npm run lab -- speed                         crowded battles on this code and on main's: how long a step takes
//   npm run lab -- save [run]                    keep the last finished run (or that one) in reports/tests/
// --jobs N (or LAB_JOBS): how many at once, half of the threads unless said. --all: play every
// match, though the answer is clear.
import { execFileSync, fork, spawn, spawnSync, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import { closeSync, mkdirSync, openSync, readFileSync } from "node:fs";
import { availableParallelism, constants, setPriority } from "node:os";
import { dirname, join, posix, relative } from "node:path";
import { build, type Plugin } from "esbuild";
import { ROOT } from "../arena/files";
import { readArgs } from "./args";
import { checks, whyFailed } from "./checks";
import { diskFiles } from "./files";
import { liveRun } from "./page-data";
import { QUESTIONS, ask } from "./questions";
import { forecast, guess, runQueue, type Job, type Outcome, type Status } from "./queue";
import { settle } from "./rules";
import { CROWDS, slower, speedLine, type Paced } from "./speed";
import { Store, ruleText, tally } from "./store";
import type { JobView, Result, RunView, Spec } from "./types";

/** `it`, or its message and out: a wrong command line is no crash. */
function orOut<T>(it: () => T): T {
  try {
    return it();
  } catch (e) {
    console.error((e as Error).message);
    process.exit(1);
  }
}
const args = orOut(() => readArgs(process.argv.slice(2), process.env));
const store = new Store(diskFiles);
const git = (...args: string[]): string => execFileSync("git", args, { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();

const slots = args.jobs ?? Math.max(1, Math.floor(availableParallelism() / 2));

/** One job of a run as the lab sees it: the queue's job, what the page shows, and how long it should take. */
interface Task {
  job: Job;
  view: JobView;
  /** Jobs of one kind take about as long (queue.ts guess). */
  like: string;
  /** Seconds it took last time. */
  last: number | null;
  began?: number;
}

const say = (s: string): void => console.log(s);
const mmss = (secs: number): string => (secs < 90 ? `${Math.round(secs)} s` : `${Math.round(secs / 60)} min`);
const clock = (ms: number): string => new Date(ms).toTimeString().slice(0, 5);

/** End a process this lab started, with whatever it started itself. */
function end(child: ChildProcess): void {
  if (child.exitCode !== null || child.pid === undefined) return;
  if (process.platform === "win32") spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
  else child.kill("SIGKILL");
}

/** One run at a time: the computer is for its user too. */
function alone(): void {
  const other = liveRun(store.runs(), Date.now());
  if (other) throw new Error(`"${other.title}" is still going (${other.id}): one run at a time. Watch it at /lab on the dev server.`);
}

/** Write the run down once a second, tell the console now and then, and see it to its end. */
async function go(run: RunView, tasks: Task[], settled: () => boolean, answer: (broken: boolean) => RunView["answer"]): Promise<number> {
  // (children inherit it: whatever the user does comes first)
  setPriority(constants.priority.PRIORITY_LOW);
  const write = (): void => {
    const now = Date.now();
    run.beat = now;
    for (const t of tasks) if (t.view.state === "playing" && t.began) t.view.secs = (now - t.began) / 1000;
    const whole = guess(
      tasks.map(({ like, last, view: v }) => ({
        like, last, ...(v.state === "done" && v.secs !== undefined ? { took: v.secs } : v.state === "playing" ? { spent: v.secs ?? 0, part: v.part ?? 0 } : {})
      }))
    );
    const ahead = tasks.flatMap((t, i) => {
      const playing = t.view.state === "playing", all = whole[i]!;
      if (!playing && t.view.state !== "waiting") return [];
      return [{ id: t.job.id, playing, slots: t.job.slots, after: t.job.after, secs: all === null ? null : Math.max(all - (playing ? t.view.secs ?? 0 : 0), playing ? 2 : 0) }];
    });
    run.due = !run.ended && ahead.every((a) => a.secs !== null) ? now + 1000 * forecast(ahead as Parameters<typeof forecast>[0], slots) : undefined;
    store.writeRun(run);
  };
  const progress = (): void => {
    const left = tasks.filter((t) => t.view.state === "waiting" || t.view.state === "playing").length;
    say(`  ${tasks.length - left} of ${tasks.length}${run.due ? `, ${mmss(Math.max(1, (run.due - Date.now()) / 1000))} left (${clock(run.due)})` : ""}${run.rules.length ? `; ${run.rules.map(ruleText).join("; ")}` : ""}`);
  };
  const close = (a: RunView["answer"]): void => {
    run.answer = a;
    run.ended = Date.now();
    write();
  };
  // (a write refused for a moment is made good a second later)
  const writeIfItCan = (): void => {
    try {
      write();
    } catch {
      // (the page shows the last one)
    }
  };
  const byHand = (): void => {
    for (const stop of playing.values()) stop();
    for (const t of tasks) if (t.view.state === "playing" || t.view.state === "waiting") t.view.state = t.view.state === "playing" ? "stopped" : "skipped";
    close("stopped");
    process.exit(130);
  };
  process.on("SIGINT", byHand);
  process.on("SIGTERM", byHand);

  say(`${run.asks}\n  ${tally(run)}, ${slots} at once`);
  write();
  const beat = setInterval(writeIfItCan, 1000), talk = setInterval(progress, 30_000);
  const show = (all: ReadonlyMap<string, Status>): void => {
    for (const t of tasks) {
      const s = all.get(t.job.id);
      if (!s) continue;
      if (s.state === "playing") t.began ??= Date.now();
      const was = t.view.state;
      t.view.state = s.state === "passed" ? "done" : s.state;
      if (s.state === "stopped") t.view.note = "not needed any more";
      else if (s.note) t.view.note = s.note;
      if (was === "playing" && t.view.state !== "playing") {
        t.view.secs = (Date.now() - t.began!) / 1000;
        if (t.view.state === "failed") say(`  FAILED ${t.view.label}: ${t.view.note ?? ""}`);
      }
    }
  };
  const playing = new Map<string, () => void>();
  const kept = (job: Job): Job => ({
    ...job,
    start: () => {
      const run = job.start(), over = () => void playing.delete(job.id);
      playing.set(job.id, run.stop);
      run.done.then(over, over);
      return run;
    }
  });
  await runQueue(tasks.filter((t) => t.view.state === "waiting").map((t) => kept(t.job)), { slots, settled, onChange: show });
  clearInterval(beat);
  clearInterval(talk);
  close(answer(tasks.some((t) => t.view.state === "failed")));
  say(`${run.answer!.toUpperCase()} in ${mmss((run.ended! - run.started) / 1000)}: ${tally(run)}`);
  for (const l of [...run.rules.map(ruleText), ...run.lines]) say(`  ${l}`);
  return run.answer === "yes" ? 0 : 1;
}

/** The game and the match player in one file, and what they are known by: a hash of it. */
async function pack(): Promise<{ file: string; code: string }> {
  const out = await build({ entryPoints: [join(ROOT, "tools/lab/worker.ts")], absWorkingDir: ROOT, bundle: true, platform: "node", format: "esm", target: "node20", write: false, logLevel: "error" });
  const text = out.outputFiles[0]!.text;
  const code = createHash("sha256").update(process.version).update(text).digest("hex").slice(0, 16);
  const file = `.lab/build/${code}.mjs`;
  if (diskFiles.read(file) !== text) diskFiles.write(file, text);
  return { file: join(ROOT, file), code };
}

const newRun = (title: string, asks: string): RunView => {
  const now = Date.now();
  const branch = git("branch", "--show-current") || "detached";
  return {
    id: `${new Date(now).toISOString().slice(0, 19).replaceAll(":", "-")}-${title.split(" ")[0]}`, title, asks,
    feature: branch.replace(/^feature\//, "").replace(/[^\w-]+/g, "-"), commit: git("rev-parse", "--short", "HEAD") + (git("status", "--porcelain") ? "+" : ""),
    started: now, beat: now, pid: process.pid, jobs: [], rules: [], lines: []
  };
};

async function askIt(name: string): Promise<number> {
  const { map, tune } = args;
  const q = ask(name, { ...(map ? { map } : {}), ...(tune ? { tune } : {}) });
  alone();
  const run = newRun([name, map, tune && JSON.stringify(tune)].filter(Boolean).join(" "), q.asks);
  const { file, code } = await pack();
  const played: { spec: Spec; result: Result }[] = [];
  const minutes = (r: Result): string => `${r.won.length ? `${r.won.join(" and ")} won` : "undecided"} at ${r.min.toFixed(1)} min`;
  let left = q.matches.length;
  const tasks = q.matches.map(({ label, spec }, i): Task => {
    const view: JobView = { label, state: "waiting" }, before = store.find(code, spec);
    if (before) {
      view.state = "reused";
      view.note = minutes(before);
      played.push({ spec, result: before });
      left--;
    }
    const start = (): ReturnType<Job["start"]> => {
      const child = fork(file, [], { stdio: "inherit", execArgv: [] }), t0 = Date.now();
      const done = new Promise<Outcome>((ok, bad) => {
        child.on("message", (m: { min?: number; result?: Result; error?: string }) => {
          if (m.min !== undefined) {
            view.note = `minute ${Math.floor(m.min)}`;
            if (spec.play === "match") view.part = m.min / spec.minutes;
          }
          if (m.error === undefined && !m.result) return;
          child.disconnect(); // (it has said all it had to say)
          if (m.error !== undefined) bad(new Error(m.error));
          if (m.result) {
            store.keep(code, spec, m.result, (Date.now() - t0) / 1000);
            played.push({ spec, result: m.result });
            left--;
            count();
            ok({ ok: true, note: minutes(m.result) });
          }
        });
        child.on("error", bad);
        // (after a result or an error this changes nothing)
        child.on("exit", (n, signal) => bad(new Error(`the match ended with no result (${signal ?? n})`)));
      });
      child.send(spec);
      return { done, stop: () => end(child) };
    };
    return { view, job: { id: String(i), slots: 1, after: [], start }, like: spec.map, last: store.took(spec) };
  });
  const count = (): void => {
    run.rules = q.rules.map((r) => ({ what: r.what, count: played.filter((p) => r.is(p.result)).length, ...(r.min === undefined ? {} : { min: r.min }), ...(r.max === undefined ? {} : { max: r.max }) }));
  };
  const now = () => settle(q.rules, played.map((p) => p.result), left);
  run.jobs = tasks.map((t) => t.view);
  count();
  const exit = await go(run, tasks, () => !args.all && !q.lines && now() !== "open", (broken) => {
    run.lines = q.lines && played.length ? q.lines(played) : [];
    if (played.some((p) => p.result.more)) {
      const out = `.lab/out/${run.id}.jsonl`;
      diskFiles.write(out, played.map((p) => JSON.stringify(p.result.more)).join("\n") + "\n");
      say(`  all of it: npx vite-node tools/pacing.ts summary ${out}`);
    }
    return broken ? "broken" : now() === "open" ? "unclear" : (now() as "yes" | "no");
  });
  return exit;
}

async function check(full: boolean): Promise<number> {
  alone();
  const base = git("merge-base", "HEAD", "main");
  const changed = [...git("diff", "--name-only", base).split("\n"), ...git("ls-files", "--others", "--exclude-standard").split("\n")].filter(Boolean);
  const plan = checks(full, changed, base, slots);
  const run = newRun(full ? "check --full" : "check", full ? "Is this ready to merge?" : "Do the types and the touched tests hold?");
  run.lines = plan.lines;
  let counted = ""; // what the tests said last
  const tasks = plan.jobs.map((c): Task => {
    const view: JobView = { label: c.label, state: "waiting" }, timed = `${run.title}: ${c.id}`, log = `.lab/logs/${c.id}.log`;
    const start = (): ReturnType<Job["start"]> => {
      mkdirSync(join(ROOT, ".lab/logs"), { recursive: true });
      const to = openSync(join(ROOT, log), "w"), t0 = Date.now(), tests = c.id === "tests";
      // (the installed Chrome, as no Chromium comes with the project; and the graphics card: drawing without one takes
      // the whole processor whatever its limits, tools/gl.mjs)
      const env = { NO_COLOR: "1", PW_CHANNEL: "chrome", PW_GPU: "1", ...process.env };
      const child = spawn(process.execPath, c.args, { cwd: ROOT, env, stdio: tests ? ["ignore", to, to, "ipc"] : ["ignore", to, to] });
      closeSync(to);
      let failed: string[] = [];
      child.on("message", (m: { files: number; of: number; passed: number; failed: string[] }) => {
        failed = m.failed;
        view.part = m.of ? m.files / m.of : 0;
        view.note = counted = `${m.passed.toLocaleString("en")} passed${m.failed.length ? `, ${m.failed.length} failed` : ""}, ${m.files} of ${m.of} files`;
      });
      const done = new Promise<Outcome>((ok, bad) => {
        child.on("error", bad);
        child.on("close", (n) => {
          if (n === 0) store.tookNow(timed, (Date.now() - t0) / 1000);
          const why = n === 0 ? "" : failed.length ? failed.slice(0, 5).join("; ") : whyFailed(readFileSync(join(ROOT, log), "utf8"));
          ok(n === 0 ? { ok: true } : { ok: false, note: `${why} (${log})` });
        });
      });
      return { done, stop: () => end(child) };
    };
    return { view, job: { id: c.id, slots: c.slots, after: c.after, start }, like: c.id, last: store.took(timed) };
  });
  run.jobs = tasks.map((t) => t.view);
  return go(run, tasks, () => false, (broken) => {
    if (counted || !broken) run.lines = [counted ? `Tests: ${counted}` : "No test touches this change: none was run.", ...run.lines];
    return broken ? "no" : "yes";
  });
}

/** The game as it was at `commit`, while the lab's own files are as they are: esbuild reads src/ out of git. */
function gameAt(commit: string): Plugin {
  const files = new Set(git("ls-tree", "-r", "--name-only", commit, "src").split("\n"));
  return {
    name: "game-at",
    setup(b) {
      b.onResolve({ filter: /^\./ }, (a) => {
        const from = a.namespace === "game-at" ? posix.dirname(a.importer) : relative(ROOT, dirname(a.importer)).replaceAll("\\", "/");
        const path = posix.join(from, a.path);
        if (!path.startsWith("src/")) return undefined;
        const file = [path, `${path}.ts`, `${path}/index.ts`].find((f) => files.has(f));
        return file ? { path: file, namespace: "game-at" } : { errors: [{ text: `${path} is not in ${commit}` }] };
      });
      b.onLoad({ filter: /./, namespace: "game-at" }, (a) => ({ contents: git("show", `${commit}:${a.path}`), loader: "ts" }));
    }
  };
}

async function speed(): Promise<number> {
  alone();
  const commit = git("merge-base", "HEAD", "main");
  if (commit === git("rev-parse", "HEAD") && !git("status", "--porcelain", "src")) {
    console.log("This is main's own code: there is nothing to compare it with.");
    return 0;
  }
  const run = newRun("speed", "Is a step of a crowded battle as quick as on main?");
  const packed = async (name: string, plugins: Plugin[]): Promise<string> => {
    const file = `.lab/build/speed-${name}.mjs`;
    const out = await build({ entryPoints: [join(ROOT, "tools/lab/speed.ts")], absWorkingDir: ROOT, bundle: true, platform: "node", format: "esm", target: "node20", write: false, logLevel: "error", plugins });
    diskFiles.write(file, out.outputFiles[0]!.text);
    return join(ROOT, file);
  };
  const [base, here] = [await packed("base", [gameAt(commit)]), await packed("here", [])];
  const paced: Paced[] = [];
  const tasks = CROWDS.map(({ what }, which): Task => {
    const view: JobView = { label: what, state: "waiting" }, timed = `speed: ${what}`;
    const start = (): ReturnType<Job["start"]> => {
      const child = fork(join(ROOT, "tools/lab/speed-worker.mjs"), [], { stdio: "inherit", execArgv: [] }), t0 = Date.now();
      const done = new Promise<Outcome>((ok, bad) => {
        child.on("message", (m: { part: number } | { error: string } | Omit<Paced, "what">) => {
          if ("part" in m) return void (view.part = m.part);
          child.disconnect();
          if ("error" in m) return bad(new Error(m.error));
          const p = { what, ...m };
          paced.push(p);
          store.tookNow(timed, (Date.now() - t0) / 1000);
          ok({ ok: true, note: `${p.base.toFixed(1)} ms on main, ${p.here.toFixed(1)} ms here` });
        });
        child.on("error", bad);
        child.on("exit", (n, signal) => bad(new Error(`it ended with no result (${signal ?? n})`)));
      });
      child.send({ base, here, which, rounds: 4 });
      return { done, stop: () => end(child) };
    };
    // (one at a time, with nothing beside it: they are timed)
    return { view, job: { id: String(which), slots, after: [], start }, like: what, last: store.took(timed) };
  });
  run.jobs = tasks.map((t) => t.view);
  return go(run, tasks, () => false, (broken) => {
    run.lines = paced.map(speedLine);
    return broken ? "broken" : paced.some(slower) ? "no" : "yes";
  });
}

function save(id: string | undefined): number {
  const r = store.runs().find((x) => (id ? x.id === id : x.ended && x.answer !== "stopped" && x.answer !== "broken"));
  if (!r) throw new Error(id ? `no such run: ${id}` : "no finished run to keep");
  say(`${r.title}: ${r.answer}, kept in ${store.save(r)}`);
  return 0;
}

function about(): number {
  say("npm run lab -- check [--full] | ask <question> [--map id] [--tune JSON] [--all] | speed | save [run]     (TEST-LAB.md)\n\nQuestions:");
  for (const q of QUESTIONS) say(`  ${q.name.padEnd(10)} ${q.about}${q.perMap === "must" ? " (--map)" : ""}`);
  const runs = store.runs().slice(0, 8);
  if (runs.length) say("\nLast runs:");
  for (const r of runs) say(`  ${r.id}  ${r.answer ?? (liveRun([r], Date.now()) ? "going on" : "stopped")}  ${tally(r)}`);
  return 0;
}

try {
  process.exitCode = args.what === "ask" ? await askIt(args.which!) : args.what === "check" ? await check(args.full) : args.what === "speed" ? await speed() : args.what === "save" ? save(args.which) : about();
} catch (e) {
  console.error(e instanceof Error ? e.message : e);
  process.exitCode = 1;
}
process.exit();

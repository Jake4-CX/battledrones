/** What is checked of a change: a little while building, everything before a merge (TEST-LAB.md "Commands"). */

export interface Check {
  id: string;
  label: string;
  /** Arguments for Node. */
  args: string[];
  slots: number;
  after: string[];
}

const VITEST = "node_modules/vitest/vitest.mjs", TSC = "node_modules/typescript/bin/tsc", VITE = "node_modules/vite/bin/vite.js";
/** The sound link's two long test files play minutes of audio: only worth it when something of the link changed. */
const LONG = ["link-rig", "link-modem"];
const OF_THE_LINK = /^(src\/(link|versus)\/|tests\/(link|versus)|radio-probe)/;
const OF_THE_RULES = /^src\/sim\//;
/** Its test packs with a zip program, which Windows lacks. */
const OF_THE_PAGES = /^tools\/(pages-archive|build-pages)/;

/** `changed`: files other than on `base`, by their path in the project. */
export function checks(full: boolean, changed: readonly string[], base: string, slots: number): { jobs: Check[]; lines: string[] } {
  const link = changed.some((f) => OF_THE_LINK.test(f)), rules = changed.some((f) => OF_THE_RULES.test(f));
  const lines: string[] = [];
  const job = (id: string, label: string, args: string[], more: Partial<Check> = {}): Check => ({ id, label, args, slots: 1, after: [], ...more });
  // (the rest of the slots: types or the build run beside it)
  const workers = Math.max(1, slots - 1);
  // (a test with no time limit of its own gets more than Vitest's 5 s: some of the sound link's need 10 at low priority)
  const tests = [VITEST, "run", `--maxWorkers=${workers}`, "--testTimeout=30000", "--reporter=default", "--reporter=./tools/lab/reporter.mjs"];
  if (!link) {
    tests.push(...LONG.flatMap((f) => ["--exclude", `**/${f}*`]));
    if (full) lines.push(`Left out: tests/${LONG.join(" and ")}, long, and nothing of the sound link changed.`);
  }
  lines.push(rules ? "The rules or the AI changed: ask quick, and beatable, styles or sides where they could tell." : "The rules and the AI are as they were: no AI matches needed.");
  if (!full)
    return { lines, jobs: [job("types", "Types", [TSC, "--noEmit", "-p", "."]), job("tests", "Tests the change touches", [...tests, "--changed", base, "--passWithNoTests"], { slots: workers })] };
  // (they wait more than they work, drawing with the graphics card: one at a time beside the tests, the longest first)
  const inBrowser = (id: string, label: string, args: string[]) => job(id, label, args, { after: ["build"] });
  return {
    lines,
    jobs: [
      job("build", "Types and build", ["-e", `for (const a of [[${JSON.stringify(TSC)}, "--noEmit"], [${JSON.stringify(VITE)}, "build"]]) { const r = require("node:child_process").spawnSync(process.execPath, a, { stdio: "inherit" }); if (r.status) process.exit(r.status); }`]),
      job("tests", "All tests", tests, { slots: workers }),
      ...(changed.some((f) => OF_THE_PAGES.test(f)) ? [job("pages", "Pages archive", ["--test", "tools/pages-archive.test.mjs"])] : []),
      inBrowser("duel", "An online duel in two browsers", ["tools/duel-smoke.mjs"]),
      ...["390x844", "844x390", "1280x720"].map((size) => inBrowser(`smoke-${size}`, `A match in the browser, ${size}`, ["tools/smoke.mjs", ...size.split("x")]))
    ]
  };
}

/** The line of its log that says what went wrong. */
export function whyFailed(log: string): string {
  const lines = log.replace(/\u001b\[[\d;]*m/g, "").split("\n").map((l) => l.trim()).filter(Boolean);
  return (lines.find((l) => /\bFAIL\b|\berror TS\d|Error:|^error\b|^not ok/i.test(l)) ?? lines.at(-1) ?? "it said nothing").slice(0, 300);
}

/** `--tune '{"UNITS.trooper.hp":200}'`: exported balance numbers overridden for an A/B run (balance, pacing, beginner, lab). */
import { AIRLIFT } from "../src/sim/ai/airlift";
import { DIFFICULTY, STRATEGIES } from "../src/sim/ai/commander";
import { CONDOR_AI } from "../src/sim/ai/condor";
import { GOLIATH_AI } from "../src/sim/ai/goliath";
import { MENDER_AI } from "../src/sim/ai/menders";
import { RECYCLER_AI } from "../src/sim/ai/recycler";
import { RESEARCH_AI } from "../src/sim/ai/research";
import * as balance from "../src/sim/balance";
import { MAPS } from "../src/sim/maps";

export type Tune = Record<string, unknown>;

/** The tuning a command line asks for. */
export function tuneOf(argv: readonly string[]): Tune | undefined {
  const i = argv.indexOf("--tune");
  return i >= 0 ? (JSON.parse(argv[i + 1] ?? "") as Tune) : undefined;
}

/** Change the numbers themselves, by path ("STRATEGIES.rush.assaultValue", "MAP.archipelago.hqTrickle"): for this process, for good. */
export function applyTune(tune: Tune | undefined): void {
  const roots: Record<string, unknown> = {
    ...balance, STRATEGIES, DIFFICULTY, RESEARCH_AI, RECYCLER_AI, CONDOR_AI, GOLIATH_AI, MENDER_AI, AIRLIFT,
    MAP: Object.fromEntries(MAPS.map((m) => [m.id, m]))
  };
  for (const [path, v] of Object.entries(tune ?? {})) {
    const parts = path.split("."), last = parts.pop()!;
    let o: unknown = roots;
    for (const p of parts) o = (o as Record<string, unknown> | undefined)?.[p];
    if (o === roots || typeof o !== "object" || o === null || !(last in o)) throw new Error(`no such tunable: ${path}`);
    (o as Record<string, unknown>)[last] = v;
  }
}

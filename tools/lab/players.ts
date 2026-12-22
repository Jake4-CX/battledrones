/** The matches the lab can play (TEST-LAB.md). Pure simulation, no Node: tests import it, and worker.ts runs it. */
import { STRATEGIES, createAiState, tickAi } from "../../src/sim/ai/commander";
import { TICK_RATE } from "../../src/sim/balance";
import { worldHash } from "../../src/sim/checksum";
import { createMapWorld, isKnownMapId } from "../../src/sim/maps";
import { pickAiOpener } from "../../src/sim/openers";
import { sidesOf, wonBy } from "../../src/sim/sides";
import { step } from "../../src/sim/sim";
import type { Faction, World } from "../../src/sim/types";
import { playMatch } from "../pacing-match";
import { PROFILES, playerMatch } from "../scripted-player";
import { applyTune } from "../tune";
import type { BeginnerSpec, MatchSpec, Result, Spec, StylesSpec } from "./types";

/** The sides of the team that won. */
export const winners = (w: World): Faction[] => sidesOf(w).filter((f) => wonBy(w, f));

function* match(s: MatchSpec): Generator<number, Result> {
  const who = Object.keys(s.who) as Faction[];
  for (const f of who) if (!(s.who[f]! in STRATEGIES)) throw new Error(`no such style: ${s.who[f]}`);
  const w = createMapWorld(s.map, {
    seed: s.seed, objectives: true, sides: who, ...(s.teams ? { teams: s.teams } : {}),
    openers: Object.fromEntries(who.map((f) => [f, s.openers?.[f] ?? pickAiOpener(s.who[f]!, s.seed, f)]))
  });
  const sides = sidesOf(w);
  for (const f of sides) if (!s.who[f]) throw new Error(`nobody plays ${f} on ${s.map}`);
  const ai = sides.map((f, i) => [f, createAiState(s.who[f]!, s.level ?? "normal", s.aiSeeds?.[f] ?? s.seed + i)] as const);
  while (!w.winner && w.tick < s.minutes * 60 * TICK_RATE) {
    step(w, ai.flatMap(([f, a]) => (w.out?.some((o) => o.faction === f) ? [] : tickAi(w, f, a))));
    if (w.tick % (5 * TICK_RATE) === 0) yield minutes(w);
  }
  return {
    won: winners(w), min: minutes(w), ended: w.winner ? "won" : "cap",
    out: (w.out ?? []).map((o) => ({ side: o.faction, min: o.tick / TICK_RATE / 60 })), hash: worldHash(w)
  };
}
const minutes = (w: World): number => w.tick / TICK_RATE / 60;

/** (these two play in one go: a few seconds, with nothing to tell on the way) */
function* styles(s: StylesSpec): Generator<number, Result> {
  const m = playMatch(s.map, s.blue, s.red, s.seed, s.aiSeed, { mutators: s.mutators ?? [] });
  return { won: m.winner === "draw" ? [] : [m.winner], min: m.min, ended: m.winner === "draw" ? "cap" : "won", more: m };
}
function* beginner(s: BeginnerSpec): Generator<number, Result> {
  const p = PROFILES[s.player];
  if (!p) throw new Error(`no such player: ${s.player}`);
  const m = playerMatch(p, s.map, s.ai, s.level, s.opener, s.seed);
  return { won: m.winner === "draw" ? [] : [m.winner as Faction], min: m.min, ended: m.winner === "draw" ? "cap" : "won" };
}

/** Play it, yielding the match minute reached now and then. Tuned numbers change this process for good. */
export function* play(s: Spec): Generator<number, Result> {
  if (!isKnownMapId(s.map)) throw new Error(`no such map: ${s.map}`);
  applyTune(s.tune);
  return yield* s.play === "match" ? match(s) : s.play === "styles" ? styles(s) : beginner(s);
}

/** Play it to the end in one go. */
export function playAll(s: Spec, tell?: (min: number) => void): Result {
  const g = play(s);
  for (;;) {
    const x = g.next();
    if (x.done) return x.value;
    tell?.(x.value);
  }
}

/** What the test lab passes around (TEST-LAB.md). */
import type { Difficulty, StrategyName } from "../../src/sim/ai/commander";
import type { OpenerId } from "../../src/sim/openers";
import type { MutatorId } from "../../src/sim/rules";
import type { Faction } from "../../src/sim/types";
import type { Tune } from "../tune";

/** AI against AI, any number of sides. Everything that decides the match is in here: it is what a played match is known by. */
export interface MatchSpec {
  play: "match";
  map: string;
  seed: number;
  /** Who plays: blue and red, and green and purple on a four-sided map. */
  who: Partial<Record<Faction, StrategyName>>;
  teams?: Partial<Record<Faction, "a" | "b">>;
  /** Where it ends undecided, in match minutes. */
  minutes: number;
  level?: Difficulty;
  /** Default: what each style picks with this seed. */
  openers?: Partial<Record<Faction, OpenerId>>;
  /** Default: the match's seed, one on for each side. */
  aiSeeds?: Partial<Record<Faction, number>>;
  tune?: Tune;
}
/** One match of the pacing panel, with all it measures (tools/pacing-match.ts). */
export interface StylesSpec {
  play: "styles";
  map: string;
  seed: number;
  aiSeed: number;
  blue: StrategyName;
  red: StrategyName;
  mutators?: MutatorId[];
  tune?: Tune;
}
/** A scripted phone player, blue, against an AI (tools/scripted-player.ts). */
export interface BeginnerSpec {
  play: "beginner";
  map: string;
  seed: number;
  player: string;
  ai: StrategyName;
  level: Difficulty;
  opener: OpenerId;
  tune?: Tune;
}
export type Spec = MatchSpec | StylesSpec | BeginnerSpec;

export interface Result {
  /** Every side of the winning team; nobody in a draw or at the limit. */
  won: Faction[];
  /** How long it took, in match minutes. */
  min: number;
  ended: "won" | "cap";
  /** Sides knocked out, and when. */
  out?: { side: Faction; min: number }[];
  /** The world at the end: the same match gives the same hash. */
  hash?: string;
  /** Whatever else the player measured. */
  more?: unknown;
}

/** How one job of a run stands, as the page shows it. */
export interface JobView {
  label: string;
  state: "waiting" | "playing" | "done" | "reused" | "failed" | "stopped" | "skipped";
  note?: string;
  /** How far along, 0 to 1, when it can tell. */
  part?: number;
  /** Seconds it took, or has taken so far. */
  secs?: number;
}
export interface RuleView {
  what: string;
  count: number;
  min?: number;
  max?: number;
}
/** A run: what the command writes and the page reads. */
export interface RunView {
  id: string;
  title: string;
  /** What it asks, in a sentence. */
  asks: string;
  feature: string;
  commit: string;
  /** Times are milliseconds since 1970. */
  started: number;
  ended?: number;
  /** Last sign of life. */
  beat: number;
  /** When it should be done, playing everything. */
  due?: number;
  pid: number;
  jobs: JobView[];
  rules: RuleView[];
  /** `broken`: something crashed, so there is no answer. `stopped`: ended by hand. */
  answer?: "yes" | "no" | "unclear" | "broken" | "stopped";
  /** More to say about the result, a line each. */
  lines: string[];
}

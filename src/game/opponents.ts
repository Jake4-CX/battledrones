/**
 * Choosing your opponents (OPPONENTS.md): the menu's pick of who sits in each
 * corner, as plain rules. Red always plays; on a four-player map Green and
 * Purple can be left empty. Each AI has a difficulty (the menu's, or its own)
 * and a style (any, or one personality).
 */
import { DIFFICULTY, STRATEGIES, type Difficulty, type StrategyName } from "../sim/ai/commander";
import type { MapDef } from "../sim/maps";
import type { Faction } from "../sim/types";

export type Rival = "red" | "green" | "purple";
export const RIVALS: readonly Rival[] = ["red", "green", "purple"];

export interface Seat {
  /** Plays (Red always does). */
  on: boolean;
  /** Its own difficulty, or "match": the menu's. */
  difficulty: Difficulty | "match";
  /** A personality, or "any": one picked at random, as before. */
  style: StrategyName | "any";
}
export type Opponents = Record<Rival, Seat>;

export const DEFAULT_OPPONENTS: Opponents = {
  red: { on: true, difficulty: "match", style: "any" },
  green: { on: true, difficulty: "match", style: "any" },
  purple: { on: true, difficulty: "match", style: "any" }
};

const DIFFS = Object.keys(DIFFICULTY) as Difficulty[];
const STYLES = Object.keys(STRATEGIES) as StrategyName[];

/** The rivals that play on this map: Red alone on a two-player map; Red and any switched on on a four-player one. */
export const playing = (def: MapDef, o: Opponents): Rival[] => RIVALS.filter((r) => r === "red" || (def.players === 4 && o[r].on));

/** The sides to seat (MatchOptions.sides): undefined on a two-player map, which has no choice. */
export const seatedSides = (def: MapDef, o: Opponents): Faction[] | undefined =>
  def.players === 4 ? (["blue", "red", "green", "purple"] as const).filter((f) => f === "blue" || playing(def, o).includes(f as Rival)) : undefined;

/** The difficulty this AI plays at. */
export const seatDifficulty = (s: Seat, menu: Difficulty): Difficulty => (s.difficulty === "match" ? menu : s.difficulty);

/** What the career files a match under: its easiest opponent's difficulty. */
export const careerDifficulty = (def: MapDef, o: Opponents, menu: Difficulty): Difficulty =>
  DIFFS[Math.min(...playing(def, o).map((r) => DIFFS.indexOf(seatDifficulty(o[r], menu))))]!;

/** Every corner filled (map stars and medals ask for that). */
export const isFullMatch = (def: MapDef, o: Opponents): boolean => def.players !== 4 || playing(def, o).length === 3;

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** "🤖 Hard Ironclad · 🤖 Normal · empty": one entry per rival corner of this map. */
export function opponentsLine(def: MapDef, o: Opponents, menu: Difficulty): string {
  const rivals = def.players === 4 ? RIVALS : (["red"] as const);
  return rivals
    .map((r) => (r !== "red" && !o[r].on ? "empty" : `🤖 ${DIFFICULTY[seatDifficulty(o[r], menu)].label}${o[r].style === "any" ? "" : ` ${cap(o[r].style)}`}`))
    .join(" · ");
}

/** A saved pick, keeping what makes sense of it (an older build's, or none: the defaults). */
export function parseOpponents(raw: unknown): Opponents {
  const out = structuredClone(DEFAULT_OPPONENTS);
  if (!raw || typeof raw !== "object") return out;
  for (const r of RIVALS) {
    const s = (raw as Record<string, unknown>)[r];
    if (!s || typeof s !== "object") continue;
    const { on, difficulty, style } = s as Record<string, unknown>;
    if (r !== "red" && typeof on === "boolean") out[r].on = on;
    if (difficulty === "match" || DIFFS.includes(difficulty as Difficulty)) out[r].difficulty = difficulty as Seat["difficulty"];
    if (style === "any" || STYLES.includes(style as StrategyName)) out[r].style = style as Seat["style"];
  }
  return out;
}

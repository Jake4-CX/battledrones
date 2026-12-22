/**
 * Choosing your opponents (OPPONENTS.md): the menu's pick of who sits in each
 * corner, as plain rules. Red always plays; on a four-player map Green and
 * Purple can be left empty. Each AI has a difficulty (the menu's, or its own)
 * and a style (any, or one personality).
 */
import { DIFFICULTY, STRATEGIES, type Difficulty, type StrategyName } from "../sim/ai/commander";
import type { MapDef } from "../sim/maps";
import { allied, cleanTeams, teamOf } from "../sim/sides";
import type { Faction, TeamId, Teams, World } from "../sim/types";

export type Rival = "red" | "green" | "purple";
/** Where each side sits on a four-player map. */
export const CORNER: Readonly<Record<Faction, string>> = { blue: "bottom left", red: "top right", green: "top left", purple: "bottom right" };
export const RIVALS: readonly Rival[] = ["red", "green", "purple"];

export interface Seat {
  /** Plays (Red always does). */
  on: boolean;
  /** Its own difficulty, or "match": the menu's. */
  difficulty: Difficulty | "match";
  /** A personality, or "any": one picked at random, as before. */
  style: StrategyName | "any";
  /** Its team (TEAMS.md), or null: on its own. */
  team: TeamId | null;
}
/** Every rival corner's seat, and your own team. */
export type Opponents = Record<Rival, Seat> & { you: TeamId | null };

export const DEFAULT_OPPONENTS: Opponents = {
  red: { on: true, difficulty: "match", style: "any", team: null },
  green: { on: true, difficulty: "match", style: "any", team: null },
  purple: { on: true, difficulty: "match", style: "any", team: null },
  you: null
};

const DIFFS = Object.keys(DIFFICULTY) as Difficulty[];
const STYLES = Object.keys(STRATEGIES) as StrategyName[];

/** The rivals that play on this map: Red alone on a two-player map; Red and any switched on on a four-player one. */
export const playing = (def: MapDef, o: Opponents): Rival[] => RIVALS.filter((r) => r === "red" || (def.players === 4 && o[r].on));

/** The sides to seat (MatchOptions.sides): undefined on a two-player map, which has no choice. */
export const seatedSides = (def: MapDef, o: Opponents): Faction[] | undefined =>
  def.players === 4 ? (["blue", "red", "green", "purple"] as const).filter((f) => f === "blue" || playing(def, o).includes(f as Rival)) : undefined;

/** The match's teams (MatchOptions.teams): undefined when every side is for itself. */
export function teamsOf(def: MapDef, o: Opponents): Teams | undefined {
  const pick: Teams = {};
  for (const [f, t] of [["blue", o.you], ["red", o.red.team], ["green", o.green.team], ["purple", o.purple.team]] as const) if (t) pick[f] = t;
  return cleanTeams(seatedSides(def, o) ?? [], pick);
}

/** The sides and teams of the match to come, as the sim's rules read them. */
const setup = (def: MapDef, o: Opponents) => ({ sides: seatedSides(def, o) ?? ["blue", "red"], teams: teamsOf(def, o) }) as unknown as World;

/** Is this rival corner on your team? */
export const isAllySeat = (def: MapDef, o: Opponents, r: Rival): boolean => allied(setup(def, o), "blue", r);

/** "You + Green vs Red + Purple". */
export function teamsLine(def: MapDef, o: Opponents): string {
  const w = setup(def, o);
  const sides = w.sides!;
  if (!w.teams) {
    const t = sides.map((f) => (f === "blue" ? o.you : o[f as Rival].team));
    return sides.length > 2 && t[0] && t.every((x) => x === t[0]) ? "Everyone is on one team, so it's every side for itself" : "Every side for itself";
  }
  const name = (f: Faction) => (f === "blue" ? "You" : f[0]!.toUpperCase() + f.slice(1));
  return sides.filter((f) => teamOf(w, f)[0] === f).map((f) => teamOf(w, f).map(name).join(" + ")).join(" vs ");
}

/** The difficulty this AI plays at. */
export const seatDifficulty = (s: Seat, menu: Difficulty): Difficulty => (s.difficulty === "match" ? menu : s.difficulty);

/** The menu's opponents as an online battle's corners start with them (online/protocol.ts Plan.seats): what plays each if nobody sits there. */
export function onlineSeats(o: Opponents, menu: Difficulty): Record<Faction, { fill: { difficulty: Difficulty; style: Seat["style"] } | null; team: TeamId | null }> {
  const seat = (r: Rival) => ({ fill: r === "red" || o[r].on ? { difficulty: seatDifficulty(o[r], menu), style: o[r].style } : null, team: o[r].team });
  return { blue: { fill: { difficulty: menu, style: "any" }, team: o.you }, red: seat("red"), green: seat("green"), purple: seat("purple") };
}

/** What the career files a match under: its easiest enemy's difficulty. */
export const careerDifficulty = (def: MapDef, o: Opponents, menu: Difficulty): Difficulty =>
  DIFFS[Math.min(...playing(def, o).filter((r) => !isAllySeat(def, o, r)).map((r) => DIFFS.indexOf(seatDifficulty(o[r], menu))))]!;

/** Every corner filled, and every side for itself (map stars and medals ask for that). */
export const isFullMatch = (def: MapDef, o: Opponents): boolean => def.players !== 4 || (playing(def, o).length === 3 && !teamsOf(def, o));

/** "🤖 Hard Ironclad · 🤝 Normal · empty": one entry per rival corner of this map, your allies marked. */
export function opponentsLine(def: MapDef, o: Opponents, menu: Difficulty): string {
  const rivals = def.players === 4 ? RIVALS : (["red"] as const);
  return rivals
    .map((r) => (r !== "red" && !o[r].on ? "empty" : `${isAllySeat(def, o, r) ? "🤝" : "🤖"} ${DIFFICULTY[seatDifficulty(o[r], menu)].label}${o[r].style === "any" ? "" : ` ${STRATEGIES[o[r].style].label}`}`))
    .join(" · ");
}

/** A saved pick, keeping what makes sense of it (an older build's, or none: the defaults). */
export function parseOpponents(raw: unknown): Opponents {
  const out = structuredClone(DEFAULT_OPPONENTS);
  if (!raw || typeof raw !== "object") return out;
  const team = (v: unknown): TeamId | null => (v === "a" || v === "b" ? v : null);
  out.you = team((raw as Record<string, unknown>).you);
  for (const r of RIVALS) {
    const s = (raw as Record<string, unknown>)[r];
    if (!s || typeof s !== "object") continue;
    const { on, difficulty, style } = s as Record<string, unknown>;
    out[r].team = team((s as Record<string, unknown>).team);
    if (r !== "red" && typeof on === "boolean") out[r].on = on;
    if (difficulty === "match" || DIFFS.includes(difficulty as Difficulty)) out[r].difficulty = difficulty as Seat["difficulty"];
    if (style === "any" || STYLES.includes(style as StrategyName)) out[r].style = style as Seat["style"];
  }
  return out;
}

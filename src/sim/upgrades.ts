/**
 * Research upgrades (UPGRADES.md): a side's levels on each track, what they
 * cost and what they do. A level belongs to the side, so it counts at once
 * for everything of that kind it has, on the field or still to come. Each
 * stat is asked for at the one place the rules already work it out (combat,
 * harvesting, repair, fog, movement).
 */
import { BUILDINGS, ECONOMY, TICK_RATE, UNITS, UPGRADES } from "./balance";
import type { BuildingKind, Faction, Track, UnitKind, World } from "./types";

export type { Track } from "./types";

/** Every track, in a fixed order: the world hash and the duel codec go by it, so a change is a protocol change. */
export const TRACKS = [
  "harvester", "scout", "stinger", "flak-crawler", "mortar", "mastodon", "lancer", "wasp", "raptor", "hornet",
  "mender", "trooper", "rocket-squad", "sniper", "condor", "turret", "sam-site", "radar", "crews"
] as const satisfies readonly Track[];

const isTrack = new Set<string>(TRACKS);

/** The track that upgrades `kind`, or null (the Goliath, and buildings without one). */
export const trackOf = (kind: UnitKind | BuildingKind): Track | null => (isTrack.has(kind) ? (kind as Track) : null);

export const maxLevel = (t: Track): number => (t === "crews" ? UPGRADES.crewsCost.length : 3);

/** What researching `t` to `level` (1 and up) costs. */
export function trackCost(t: Track, level: number): number {
  if (t === "crews") return UPGRADES.crewsCost[level - 1]!;
  if (t === "radar") return UPGRADES.radarCost[level - 1]!;
  const price = t === "turret" || t === "sam-site" ? BUILDINGS[t].cost : UNITS[t].cost;
  return Math.round((price * (level + UPGRADES.costBase)) / UPGRADES.costStep) * UPGRADES.costStep;
}

/** Ticks of work in researching a track to `level` (Rapid Fab works through them faster). */
export const researchTicks = (level: number): number => (UPGRADES.baseS + UPGRADES.perLevelS * level) * TICK_RATE;

/** The building that researches `t`: where the unit is trained; defences at the Tech Lab, Crews at the HQ. */
export function researchedAt(t: Track): BuildingKind {
  if (t === "crews") return "hq";
  if (t === "turret" || t === "sam-site" || t === "radar") return "tech-lab";
  return UNITS[t].builtAt;
}

/** `f`'s level on `t` (0: not researched). */
export const levelOf = (w: World, f: Faction, t: Track): number => w.factions[f].upgrades[t] ?? 0;

/** `f`'s level on the track that upgrades `kind` (0 without one). */
function kindLevel(w: World, f: Faction, kind: UnitKind | BuildingKind): number {
  const t = trackOf(kind);
  return t ? levelOf(w, f, t) : 0;
}

/** Damage `f`'s `kind` deals, as a multiple of its base (veterancy multiplies on top). */
export const damageBonus = (w: World, f: Faction, kind: UnitKind | BuildingKind): number => 1 + UPGRADES.dmg * kindLevel(w, f, kind);

/** What damage `f`'s `kind` takes is divided by. */
export const toughness = (w: World, f: Faction, kind: UnitKind | BuildingKind): number => 1 + UPGRADES.tough * kindLevel(w, f, kind);

/** Scrap one of `f`'s harvesters carries per trip. */
export const carryOf = (w: World, f: Faction): number => ECONOMY.harvesterCapacity * (1 + UPGRADES.carry * levelOf(w, f, "harvester"));

/** Scrap one of `f`'s harvesters mines per second. */
export const mineRateOf = (w: World, f: Faction): number => ECONOMY.harvestRate * (1 + UPGRADES.mine * levelOf(w, f, "harvester"));

/** How fast `f`'s Menders repair, as a multiple of the base rate. */
export const repairMult = (w: World, f: Faction): number => 1 + UPGRADES.repair * levelOf(w, f, "mender");

/** Extra tiles of sight `f`'s `kind` has. */
export function sightBonus(w: World, f: Faction, kind: UnitKind | BuildingKind): number {
  if (kind === "scout") return UPGRADES.scoutSight * levelOf(w, f, "scout");
  if (kind === "radar") return UPGRADES.radarSight * levelOf(w, f, "radar");
  return 0;
}

/** How fast `f`'s `kind` moves, as a multiple of its base speed. */
export const speedMult = (w: World, f: Faction, kind: UnitKind): number =>
  kind === "condor" ? 1 + UPGRADES.condorSpeed * levelOf(w, f, "condor") : 1;

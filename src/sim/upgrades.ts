/**
 * Research upgrades (UPGRADES.md): a side's levels on each track, what they
 * cost and what they do. A level belongs to the side, so it counts at once
 * for everything of that kind it has, on the field or still to come. Each
 * stat is asked for at the one place the rules already work it out (combat,
 * harvesting, repair, fog, movement).
 */
import { BUILDINGS, ECONOMY, HQ_LEVELS, RECYCLER, TICK_RATE, UNITS, UPGRADES } from "./balance";
import { isStunned } from "./powers";
import { bannedBy, rulesOf } from "./rules";
import type { Building, BuildingKind, Faction, Research, Track, UnitKind, World } from "./types";
import { hasBuilding } from "./world";

export type { Track } from "./types";

/** Every track, in a fixed order: the world hash and the duel codec go by it, so a change is a protocol change. */
export const TRACKS = [
  "harvester", "scout", "stinger", "flak-crawler", "mortar", "mastodon", "lancer", "wasp", "raptor", "hornet",
  "mender", "trooper", "rocket-squad", "sniper", "condor", "turret", "sam-site", "radar", "hq",
  "recycler"
] as const satisfies readonly Track[];

const isTrack = new Set<string>(TRACKS);

/** The track that upgrades `kind`, or null (the Goliath, and buildings without one). "hq" is the HQ's own level (HQ-LEVELS.md). */
export const trackOf = (kind: UnitKind | BuildingKind): Track | null => (isTrack.has(kind) ? (kind as Track) : null);

export const maxLevel = (t: Track): number => (t === "hq" ? HQ_LEVELS.cost.length : 3);

/** The level of `t` as the player reads it: an HQ starts at Lv 1, everything else at 0. */
export const shownLevel = (t: Track, level: number): number => (t === "hq" ? level + 1 : level);

/** What researching `t` to `level` (1 and up) costs. */
export function trackCost(t: Track, level: number): number {
  if (t === "hq") return HQ_LEVELS.cost[level - 1]!;
  if (t === "radar") return UPGRADES.radarCost[level - 1]!;
  if (t === "recycler") return RECYCLER.cost[level - 1]!;
  const price = t === "turret" || t === "sam-site" ? BUILDINGS[t].cost : UNITS[t].cost;
  return Math.round((price * (level + UPGRADES.costBase)) / UPGRADES.costStep) * UPGRADES.costStep;
}

/** Ticks of work in researching a track to `level` (Rapid Fab works through them faster). */
export const researchTicks = (t: Track, level: number): number =>
  (t === "hq" ? HQ_LEVELS.secs[level - 1]! : UPGRADES.baseS + UPGRADES.perLevelS * level) * TICK_RATE;

/** How far a research has got, 0..1. */
export const researchShare = (r: Research): number => 1 - r.remaining / researchTicks(r.track, r.level);

/** The building that researches `t`: where the unit is trained; defences at the Tech Lab, the HQ's level at the HQ. */
export function researchedAt(t: Track): BuildingKind {
  if (t === "hq" || t === "recycler") return t;
  if (t === "turret" || t === "sam-site" || t === "radar") return "tech-lab";
  return UNITS[t].builtAt;
}

/** `f`'s level on `t` (0: not researched). */
export const levelOf = (w: World, f: Faction, t: Track): number => w.factions[f].upgrades[t] ?? 0;

/** `f`'s HQ level, 1 to 3: the side's, so it outlives the HQ. */
export const hqLevel = (w: World, f: Faction): number => shownLevel("hq", levelOf(w, f, "hq"));

/**
 * Do HQ levels lock anything here? Not where a side has no HQ to level up
 * (Nomads, Goliath Armada), nor in the hand-tuned ops.
 */
export function hqLocks(w: World): boolean {
  const r = rulesOf(w);
  return !r.nomads && !r.armada && !w.ops;
}

/** "Needs HQ Lv 2" while `f`'s HQ is short of `need`, else null. */
export const hqGate = (w: World, f: Faction, need: number): string | null =>
  hqLevel(w, f) >= need || !hqLocks(w) ? null : `Needs HQ Lv ${need}`;

/** `f`'s level on the track that upgrades `kind` (0 without one). */
function kindLevel(w: World, f: Faction, kind: UnitKind | BuildingKind): number {
  const t = trackOf(kind);
  return t && t !== "hq" ? levelOf(w, f, t) : 0; // (the HQ's level is every building's: toughness)
}

/** Damage `f`'s `kind` deals, as a multiple of its base (veterancy multiplies on top). */
export const damageBonus = (w: World, f: Faction, kind: UnitKind | BuildingKind): number => 1 + UPGRADES.dmg * kindLevel(w, f, kind);

/** How much tougher each HQ level past the first makes a side's buildings on this map. */
export const hqTough = (w: World): number => (rulesOf(w).islands ? HQ_LEVELS.toughIslands : HQ_LEVELS.tough);

/** What damage `f`'s `kind` takes is divided by: its own level's, and the HQ's for any building. (A Recycler's own adds none: it stays worth raiding.) */
export const toughness = (w: World, f: Faction, kind: UnitKind | BuildingKind): number =>
  (kind === "recycler" ? 1 : 1 + UPGRADES.tough * kindLevel(w, f, kind)) * (kind in BUILDINGS ? 1 + hqTough(w) * levelOf(w, f, "hq") : 1);

/** Scrap one of `f`'s harvesters carries per trip. */
export const carryOf = (w: World, f: Faction): number => ECONOMY.harvesterCapacity * rulesOf(w).digMult * (1 + UPGRADES.carry * levelOf(w, f, "harvester"));

/** Scrap one of `f`'s harvesters mines per second. */
export const mineRateOf = (w: World, f: Faction): number => ECONOMY.harvestRate * rulesOf(w).digMult * (1 + UPGRADES.mine * levelOf(w, f, "harvester"));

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

// ------------------------------------------------------------- research ---

/** "Needs a Fab Plant", "Needs an Airpad". */
function needs(kind: BuildingKind): string {
  const name = BUILDINGS[kind].name;
  return `Needs ${/^([AEIO]|HQ)/.test(name) ? "an" : "a"} ${name}`;
}

/** `f`'s building that is researching `track`, if any. */
export function researching(w: World, f: Faction, track: Track): Building | null {
  for (const b of w.buildings.values()) if (b.faction === f && b.research?.track === track) return b;
  return null;
}

/** Researching `t` to `level` takes a finished Tech Lab (every Lv 3, the HQ's too). */
const needsLab = (t: Track, level: number): boolean => shownLevel(t, level) >= UPGRADES.techLevel;

/**
 * Why `f` can't start researching the next level of `track` (null: it can),
 * at building `b` when given, whatever it has in the bank. The HUD greys a
 * button with this; researchBlocker adds the price.
 */
export function trackBlocker(w: World, f: Faction, track: Track, b?: Building): string | null {
  const banned = bannedBy(w, track, f);
  if (banned) return banned;
  const next = levelOf(w, f, track) + 1;
  if (next > maxLevel(track)) return "Max level";
  if (researching(w, f, track)) return "Already researching";
  const at = researchedAt(track);
  if (b) {
    if (b.faction !== f || b.kind !== at) return needs(at);
    if (b.site) return "Still being built";
    if (b.research) return "Busy";
  } else if (!hasBuilding(w, f, at)) return needs(at);
  const gate = track === "hq" ? null : hqGate(w, f, next);
  if (gate) return gate;
  return needsLab(track, next) && !hasBuilding(w, f, "tech-lab") ? needs("tech-lab") : null;
}

/** trackBlocker, or "Not enough scrap". */
export function researchBlocker(w: World, f: Faction, track: Track, b?: Building): string | null {
  const why = trackBlocker(w, f, track, b);
  if (why) return why;
  return w.factions[f].scrap < trackCost(track, levelOf(w, f, track) + 1) ? "Not enough scrap" : null;
}

/** Start researching the next level of `track` at `f`'s building: paid in full now. False when it can't. */
export function startResearch(w: World, f: Faction, buildingId: number, track: Track): boolean {
  const b = w.buildings.get(buildingId);
  if (!b || !isTrack.has(track) || researchBlocker(w, f, track, b)) return false;
  const level = levelOf(w, f, track) + 1;
  w.factions[f].scrap -= trackCost(track, level);
  b.research = { track, level, remaining: researchTicks(track, level) };
  return true;
}

/** Call off the research at `f`'s building: refunded in full. */
export function cancelResearch(w: World, f: Faction, buildingId: number): void {
  const b = w.buildings.get(buildingId);
  if (!b?.research || b.faction !== f) return;
  w.factions[f].scrap += trackCost(b.research.track, b.research.level);
  delete b.research;
}

/** Why the research at `b` stands still (null: it doesn't, or there is none). */
export function researchPaused(w: World, b: Building): string | null {
  if (!b.research) return null;
  if (isStunned(w, b.id)) return "Paused: EMP";
  return needsLab(b.research.track, b.research.level) && !hasBuilding(w, b.faction, "tech-lab") ? `Paused: ${needs("tech-lab").toLowerCase().replace("tech lab", "Tech Lab")}` : null;
}

/** Research goes on (not under an EMP, nor a tech level without its Tech Lab); a finished one lifts its side's level. */
export function tickResearch(w: World): void {
  const speed = rulesOf(w).buildSpeed;
  for (const b of w.buildings.values()) {
    const r = b.research;
    if (!r || b.hp <= 0 || researchPaused(w, b)) continue;
    if ((r.remaining -= speed) > 0) continue;
    delete b.research;
    const f = w.factions[b.faction];
    f.upgrades[r.track] = r.level;
    if (r.track === "hq") f.crews = ECONOMY.crews + r.level;
    w.fx.push({ type: "researched", faction: b.faction, track: r.track, level: r.level, buildingId: b.id });
  }
}

/**
 * Where `f` would research `track`: the selected building if it can, else a
 * free finished one, an empty queue first (then the oldest). Null when none
 * is free. `busy` adds buildings with a research order on its way.
 */
export function pickResearchSite(
  w: World, f: Faction, track: Track, selected: number | null, busy: (id: number) => boolean = () => false
): Building | null {
  const at = researchedAt(track);
  let best: Building | null = null;
  for (const b of w.buildings.values()) {
    if (b.faction !== f || b.kind !== at || b.site || b.research || busy(b.id)) continue;
    if (b.id === selected) return b;
    const emptier = !!best && best.queue.length > 0 && b.queue.length === 0;
    const same = !!best && best.queue.length > 0 === b.queue.length > 0;
    if (!best || emptier || (same && b.id < best.id)) best = b;
  }
  return best;
}

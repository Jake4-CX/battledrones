import { BUILDINGS, ECONOMY, GOLIATH, HQ_LEVELS, RECYCLER, TERRAIN, TICK_RATE, UNITS } from "./balance";
import { anchoredGoliaths, goliathTrainer, goliathsOf, hasGoliath, inGoliathRing, isAnchored, overlapsGoliath, trainableAt, unitCost } from "./goliath";
import { moveUnitToward } from "./movement";
import { blocksObjective } from "./objectives";
import { isStunned } from "./powers";
import {
  Terrain,
  type Building,
  type BuildingKind,
  type Command,
  type Faction,
  type QueueItem,
  type Unit,
  type UnitKind,
  type World
} from "./types";
import {
  buildingCenter,
  buildingAtTile,
  distToBuilding,
  domainOf,
  buildingMaxHp,
  hasBuilding,
  hasBuildingOrSite,
  inBounds,
  isResource,
  moveClassOf,
  nearestDropSite,
  passable,
  removeBuilding,
  sideFrame,
  spawnBuilding,
  spawnUnit,
  terrainAt,
  tileIndex,
  invalidatePathsThrough,
  onHomeLand,
  siteTicks,
  sitesOf,
  type DropSite,
  POCKET,
  liveGround
} from "./world";
import { borderMask, openTo } from "./ceasefire";
import { applySpawnRank, bannedBy, incomeOf, rulesOf } from "./rules";
import { atan2, hypot } from "./fmath";
import { NEIGHBOURS, QUARTER, sidesOf, turnTile, turnVec } from "./sides";
import { troopBlocker } from "./troops";
import { cancelResearch, carryOf, hqGate, levelOf, mineRateOf, startResearch, trackCost } from "./upgrades";

// ---------------------------------------------------------- tech rules ----

/** Why this building can't be started right now (null = it can). */
export function buildingBlocker(w: World, faction: Faction, kind: BuildingKind): string | null {
  const stats = BUILDINGS[kind];
  if (kind === "hq") return "Unique";
  const banned = bannedBy(w, kind, faction);
  if (banned) return banned;
  // a Gantry builds nothing but Goliaths: banned with them
  if (kind === "gantry") {
    const noGoliaths = bannedBy(w, "goliath", faction);
    if (noGoliaths) return noGoliaths;
  }
  if (kind === "recycler") {
    // (an op whose income is frozen; not the AI's own handicap, which is never 0)
    if (incomeOf(w, faction) === 0) return "No income in this battle";
    let n = 0;
    for (const b of w.buildings.values()) if (b.faction === faction && b.kind === "recycler") n++;
    if (n >= RECYCLER.max) return `${RECYCLER.max} at most`;
  }
  if (stats.unique && hasBuildingOrSite(w, faction, kind)) return "One per side";
  const gate = hqGate(w, faction, HQ_LEVELS.needs[kind] ?? 1);
  if (gate) return gate;
  if (stats.requires && !stats.requires.some((k) => hasBuilding(w, faction, k)))
    return `Needs ${stats.requires.map((k) => BUILDINGS[k].name).join(" or ")}`;
  const missing = (stats.requiresAll ?? []).filter((k) => !hasBuilding(w, faction, k));
  if (missing.length > 0) return `Needs ${andList(missing.map((k) => BUILDINGS[k].name))}`;
  return null;
}

/** "A", "A and B", "A, B and C". */
const andList = (xs: string[]): string => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);

/** Why this unit can't be queued right now (null = it can). An anchored Goliath stands in for an Assembly Bay. */
export function unitBlocker(w: World, faction: Faction, kind: UnitKind): string | null {
  const stats = UNITS[kind];
  const banned = bannedBy(w, kind, faction);
  if (banned) return banned;
  if (!hasBuilding(w, faction, stats.builtAt) && !(trainableAt(w, kind) && anchoredGoliaths(w, faction).length > 0))
    // (with a Goliath on the move and no HQ, which can never be built: say how to get the button back)
    return trainableAt(w, kind) && hasGoliath(w, faction) && stats.builtAt === "hq"
      ? "Anchor a Goliath"
      : `Needs ${BUILDINGS[stats.builtAt].name}`;
  if (stats.requires && !hasBuilding(w, faction, stats.requires))
    return `Needs ${BUILDINGS[stats.requires].name}`;
  return troopBlocker(w, faction, kind);
}

// ------------------------------------------------------------- commands ----

/**
 * Put down a construction site for `kind` with its top-left at (tx, ty), and
 * pay for it (CONSTRUCTION.md). Null, and nothing paid, if it can't go there.
 */
export function placeSite(w: World, faction: Faction, kind: BuildingKind, tx: number, ty: number): Building | null {
  const f = w.factions[faction];
  const stats = BUILDINGS[kind];
  if (buildingBlocker(w, faction, kind) || f.scrap < stats.cost) return null;
  if (!canPlaceBuilding(w, faction, kind, tx, ty)) return null;
  // out of base range, so in a Goliath's build ring: an outpost (decided now, for good)
  const outpost = !inBaseRange(w, faction, tx + stats.size / 2, ty + stats.size / 2);
  f.scrap -= stats.cost;
  const b = spawnBuilding(w, kind, faction, tx, ty);
  if (outpost) b.outpost = true;
  b.site = { built: 0, placed: w.tick };
  b.hp = stats.hp * ECONOMY.siteStartHp;
  w.fx.push({ type: "sitePlaced", faction, id: b.id });
  // paths that ran across the new footprint must re-plan
  invalidatePathsThrough(w, b);
  return b;
}

/** Call off one of `faction`'s construction sites: refunded in full before it starts, half after. */
export function cancelSite(w: World, faction: Faction, buildingId: number): void {
  const b = w.buildings.get(buildingId);
  if (!b || b.faction !== faction || !b.site) return;
  const cost = BUILDINGS[b.kind].cost;
  w.factions[faction].scrap += b.site.built > 0 ? Math.floor(cost * ECONOMY.siteCancelRefund) : cost;
  w.fx.push({ type: "sold", id: b.id });
  removeBuilding(w, b);
}

export function canPlaceBuilding(
  w: World,
  faction: Faction,
  kind: BuildingKind,
  tx: number,
  ty: number
): boolean {
  const size = BUILDINGS[kind].size;
  // in an anchored Goliath's build ring (an outpost, anything but an HQ): even out on an island
  const ring = kind !== "hq" && inGoliathRing(w, faction, tx, ty, size);
  for (let dy = 0; dy < size; dy++)
    for (let dx = 0; dx < size; dx++) {
      const x = tx + dx;
      const y = ty + dy;
      if (!inBounds(w, x, y)) return false;
      if (!TERRAIN[terrainAt(w, x, y)].buildable) return false;
      if (buildingAtTile(w, x, y)) return false;
      if (!ring && !onHomeLand(w, faction, x, y)) return false; // never out on an island (or across the sea)
      if (!openTo(w, faction, x, y)) return false; // nor over the ceasefire line
    }
  // no ground unit parked inside the footprint, and no Goliath's body over it
  for (const u of w.units.values())
    if (
      domainOf(u) === "ground" &&
      u.x >= tx && u.x < tx + size &&
      u.y >= ty && u.y < ty + size
    )
      return false;
  if (overlapsGoliath(w, tx, ty, size)) return false;
  if (blocksObjective(w, tx, ty, size)) return false; // Uplink platforms and crates stay open ground
  // within build radius of a friendly building (outposts don't count), or in a Goliath's ring
  return ring || inBaseRange(w, faction, tx + size / 2, ty + size / 2);
}

/**
 * Is a footprint centred at (cx, cy) within build radius of `faction`'s base:
 * any of its buildings except outposts (which never count as base)?
 */
export function inBaseRange(w: World, faction: Faction, cx: number, cy: number): boolean {
  for (const b of w.buildings.values())
    if (b.faction === faction && !b.outpost && !b.site && distToBuilding(b, cx, cy) <= ECONOMY.buildRadius) return true;
  return false;
}

/** What selling `b` pays back: a share of its price by its health, plus its queue and its research in full. */
export function sellValue(b: Building): number {
  const stats = BUILDINGS[b.kind];
  const queued = b.queue.reduce((s, q) => s + paidFor(q), 0) + (b.research ? trackCost(b.research.track, b.research.level) : 0);
  return Math.floor(stats.cost * ECONOMY.sellRefund * (b.hp / stats.hp) + queued);
}

export function sellBuilding(w: World, faction: Faction, buildingId: number): void {
  const b = w.buildings.get(buildingId);
  if (!b || b.faction !== faction || b.kind === "hq") return;
  if (b.site) return cancelSite(w, faction, buildingId); // (a site is called off, not sold)
  w.factions[faction].scrap += sellValue(b);
  w.fx.push({ type: "sold", id: b.id });
  removeBuilding(w, b);
}

/** What a queued unit cost (and a cancel refunds): its price when queued. */
export const paidFor = (q: QueueItem): number => q.paid ?? UNITS[q.kind].cost;

/** Most units a producer queues at once (a Gantry: one Goliath on the cradle). */
const queueCap = (kind: UnitKind): number => (kind === "goliath" ? GOLIATH.queueMax : ECONOMY.maxQueue);

/**
 * Why an anchored Goliath can't train `kind` now (null = it can): robot
 * infantry (and under Nomads, Harvesters) only, while anchored, under the
 * usual tech and bans — but no Assembly Bay needed (the Goliath is the barracks).
 */
export function trainBlocker(w: World, g: Unit, kind: UnitKind): string | null {
  if (!g.goliath || !trainableAt(w, kind)) return "Can't train that";
  const banned = bannedBy(w, kind, g.faction);
  if (banned) return banned;
  const req = UNITS[kind].requires;
  if (req && !hasBuilding(w, g.faction, req)) return `Needs ${BUILDINGS[req].name}`;
  if (!isAnchored(g)) return "Anchor to train";
  return troopBlocker(w, g.faction, kind);
}

export function produceUnit(w: World, faction: Faction, buildingId: number, kind: UnitKind): void {
  const f = w.factions[faction];
  const stats = UNITS[kind];
  if (!stats) return;
  const b = w.buildings.get(buildingId);
  if (!b) {
    // an anchored Goliath trains infantry
    const g = goliathTrainer(w, buildingId, faction);
    if (!g || trainBlocker(w, g, kind)) return;
    const q = g.goliath!.queue;
    if (q.length >= ECONOMY.maxQueue || f.scrap < stats.cost) return;
    f.scrap -= stats.cost;
    q.push({ kind, remaining: stats.buildTime * TICK_RATE });
    return;
  }
  if (b.faction !== faction || stats.builtAt !== b.kind || b.site) return; // (a site builds nothing yet)
  if (unitBlocker(w, faction, kind)) return;
  if (b.queue.length >= queueCap(kind)) return;
  const cost = unitCost(w, faction, kind);
  if (f.scrap < cost) return;
  f.scrap -= cost;
  b.queue.push({ kind, remaining: stats.buildTime * TICK_RATE, ...(cost !== stats.cost ? { paid: cost } : {}) });
}

/** Somewhere `kind` can be queued: a building, or an anchored Goliath (infantry). */
export interface Producer {
  id: number;
  queue: QueueItem[];
  /** The Goliath, when it is one (else null: a building). */
  goliath: Unit | null;
}

/**
 * Every producer of `kind` for `faction`, buildings first (in id order), then
 * anchored Goliaths for robot infantry. The HUD's queue counts, the shortest-
 * queue pick and "cancel one" all go through this.
 */
export function producersOf(w: World, faction: Faction, kind: UnitKind): Producer[] {
  const out: Producer[] = [];
  for (const b of w.buildings.values())
    // (a factory still going up trains nothing yet)
    if (b.faction === faction && b.kind === UNITS[kind].builtAt && !b.site) out.push({ id: b.id, queue: b.queue, goliath: null });
  if (trainableAt(w, kind)) for (const g of anchoredGoliaths(w, faction)) out.push({ id: g.id, queue: g.goliath!.queue, goliath: g });
  return out;
}

/**
 * Every queue holding `kind` for `faction`: producersOf's, plus a Goliath's
 * that packed up with squads still queued (paused till it digs in again, and
 * paid for, so the HUD still counts them and can cancel one).
 */
export function queuesOf(w: World, faction: Faction, kind: UnitKind): Producer[] {
  const out = producersOf(w, faction, kind);
  if (trainableAt(w, kind))
    for (const g of goliathsOf(w, faction))
      if (!isAnchored(g) && g.goliath!.queue.some((q) => q.kind === kind)) out.push({ id: g.id, queue: g.goliath!.queue, goliath: g });
  return out;
}

/** Most units producer `p` queues of `kind` (a Gantry: GOLIATH.queueMax). */
export const producerCap = (kind: UnitKind): number => queueCap(kind);

/** A producer's queue: a building's, or an (own) Goliath's training queue. */
function queueOf(w: World, faction: Faction, id: number): QueueItem[] | null {
  const b = w.buildings.get(id);
  if (b) return b.faction === faction ? b.queue : null;
  return goliathTrainer(w, id, faction)?.goliath!.queue ?? null;
}

/** Cancel the most recently queued unit of this kind (refunded what it cost). */
export function cancelProduce(w: World, faction: Faction, buildingId: number, kind: UnitKind): void {
  const queue = queueOf(w, faction, buildingId);
  if (!queue) return;
  for (let i = queue.length - 1; i >= 0; i--)
    if (queue[i]!.kind === kind) {
      const [q] = queue.splice(i, 1);
      w.factions[faction].scrap += paidFor(q!);
      return;
    }
}

export function setRally(w: World, faction: Faction, buildingId: number, x: number, y: number): void {
  const b = w.buildings.get(buildingId);
  if (b) {
    if (b.faction === faction) b.rally = { x, y };
    return;
  }
  const g = goliathTrainer(w, buildingId, faction);
  if (g) g.goliath!.rally = { x, y };
}

// ---------------------------------------------------------------- ticks ----

/**
 * Construction sites go up: each side's oldest `crews` sites make progress
 * (an EMP'd one keeps its crew but stands still), gaining HP as they build
 * (damage taken stays taken). A finished one works from this tick on.
 */
export function tickConstruction(w: World): void {
  const speed = rulesOf(w).buildSpeed;
  for (const faction of sidesOf(w)) {
    const sites = sitesOf(w, faction);
    for (let i = 0; i < sites.length && i < w.factions[faction].crews; i++) {
      const b = sites[i]!;
      // (placed this tick: work starts next tick; knocked down: it's coming down, not up)
      if (b.site!.placed === w.tick || b.hp <= 0 || isStunned(w, b.id)) continue;
      const total = siteTicks(b.kind);
      const full = BUILDINGS[b.kind].hp;
      const work = Math.min(speed, total - b.site!.built);
      b.site!.built += work;
      b.hp += full * (1 - ECONOMY.siteStartHp) * (work / total);
      if (b.site!.built >= total) {
        delete b.site;
        // (its HP went up in fractions: undamaged, it's whole)
        if (b.hp > full - 0.01) b.hp = full;
        w.fx.push({ type: "built", faction, id: b.id });
      } else if (b.hp > buildingMaxHp(b)) b.hp = buildingMaxHp(b);
    }
  }
}

export function tickProduction(w: World): void {
  for (const b of w.buildings.values()) {
    const head = b.queue[0];
    if (!head) continue;
    if (b.research) continue; // researching: the queue waits (upgrades.ts)
    if (isStunned(w, b.id)) continue; // EMP'd: production paused
    // a unit whose tech building was lost pauses (stays queued)
    if (UNITS[head.kind].requires && !hasBuilding(w, b.faction, UNITS[head.kind].requires!)) continue;
    const total = UNITS[head.kind].buildTime * TICK_RATE;
    const before = head.remaining;
    head.remaining -= rulesOf(w).buildSpeed;
    if (head.kind === "goliath") goliathBuildNews(w, b, total, before, head.remaining);
    if (head.remaining > 0) continue;
    b.queue.shift();
    const size = BUILDINGS[b.kind].size;
    // (an outpost rolls out round itself, even out on an island)
    const spot = findSpawnSpot(w, { tx: b.tx, ty: b.ty, size, faction: b.faction }, head.kind, !b.outpost);
    const u = spawnUnit(w, head.kind, b.faction, spot.x, spot.y);
    applySpawnRank(w, u);
    const c = buildingCenter(b);
    u.facing = u.aim = atan2(spot.x - c.x, -(spot.y - c.y));
    w.factions[b.faction].stats.unitsBuilt++;
    w.fx.push({ type: "built", faction: b.faction, id: u.id });
    if (u.goliath) w.fx.push({ type: "goliathRollout", faction: b.faction, id: u.id, buildingId: b.id, x: u.x, y: u.y });
    applyRally(w, u, b.rally);
  }
  // anchored Goliaths train infantry (paused while it walks, packs up or is EMP'd)
  for (const g of w.units.values()) {
    const head = g.goliath?.queue[0];
    if (!head || !isAnchored(g) || isStunned(w, g.id)) continue;
    if (UNITS[head.kind].requires && !hasBuilding(w, g.faction, UNITS[head.kind].requires!)) continue;
    if ((head.remaining -= rulesOf(w).buildSpeed) > 0) continue;
    g.goliath!.queue.shift();
    const size = GOLIATH.footprint;
    // around its feet, even out on an island (no special island rules for a Goliath)
    const spot = findSpawnSpot(w, { tx: g.x - size / 2, ty: g.y - size / 2, size, faction: g.faction }, head.kind, false);
    const u = spawnUnit(w, head.kind, g.faction, spot.x, spot.y);
    applySpawnRank(w, u);
    u.facing = u.aim = atan2(spot.x - g.x, -(spot.y - g.y));
    w.factions[g.faction].stats.unitsBuilt++;
    w.fx.push({ type: "built", faction: g.faction, id: u.id });
    applyRally(w, u, g.goliath!.rally);
  }
}

/** A Gantry's Goliath build ticked from `before` to `after` (of `total`) remaining: public news when it starts and nears the end. */
function goliathBuildNews(w: World, b: Building, total: number, before: number, after: number): void {
  const c = buildingCenter(b);
  const ev = (stage: "started" | "nearlyDone") =>
    w.fx.push({ type: "goliathBuild", faction: b.faction, buildingId: b.id, stage, x: c.x, y: c.y });
  if (before >= total) ev("started");
  const line = total * (1 - GOLIATH.nearlyDone);
  if (before > line && after <= line && after > 0) ev("nearlyDone");
}

/** A producer's footprint (a building's, or the ground an anchored Goliath stands on). */
interface Footprint {
  tx: number;
  ty: number;
  size: number;
  faction: Faction;
}

/**
 * Where a unit made at footprint `b` rolls out: the nearest free tile around
 * it, the back of the base first. `homeOnly`: on an island map, only land
 * joined to the side's HQ (a building's spawn); a Goliath trains anywhere.
 */
function findSpawnSpot(w: World, b: Footprint, kind: UnitKind, homeOnly = true): { x: number; y: number } {
  const size = b.size;
  const mc = moveClassOf(kind);
  // Prefer the back of the base (blue: the south side, where the bay doors
  // face on the art), then ring out. Searched in the side's own frame — red
  // plays the map rotated 180°, so its "south" is north and its scan order
  // runs backwards, and green's and purple's are a quarter turn away — or
  // some sides' units would roll out toward the enemy and others' away from
  // it (part of the old Ashlands red-side bias, and of a green one).
  const q = QUARTER[b.faction];
  const mid = (size - 1) / 2;
  const live = mc === "air" ? null : liveGround(w, mc);
  let shut: { x: number; y: number } | null = null;
  // (a Goliath is too big to step out right at the cradle's edge)
  for (let r = UNITS[kind].radius > 0.6 ? 2 : 1; r <= 4; r++) {
    const ring: { x: number; y: number; pref: number }[] = [];
    for (let i = -r; i <= size + r - 1; i++)
      for (let j = -r; j <= size + r - 1; j++) {
        if (Math.max(j < 0 ? -j : j - size + 1, i < 0 ? -i : i - size + 1) !== r) continue;
        // (j, i) from the footprint's corner in the side's frame, turned about its middle
        const [dx, dy] = turnVec(q, j - mid, i - mid);
        const tx = Math.floor(b.tx) + mid + dx;
        const ty = Math.floor(b.ty) + mid + dy;
        if (!inBounds(w, tx, ty)) continue;
        if (!openTo(w, b.faction, tx, ty)) continue;
        if (mc !== "air" && (!passable(w, tx, ty, mc) || (homeOnly && !onHomeLand(w, b.faction, tx, ty)))) continue;
        ring.push({ x: tx + 0.5, y: ty + 0.5, pref: -i + Math.abs(j - mid) * 0.5 }); // own-frame "south" first
      }
    ring.sort((p, q) => p.pref - q.pref);
    // (where it can walk away from, not a yard closed in by buildings: ROUTES.md)
    const out = mc === "air" ? ring[0] : ring.find((p) => live!.size(live!.labels[tileIndex(w, Math.floor(p.x), Math.floor(p.y))]!) >= POCKET);
    if (out) return { x: out.x, y: out.y };
    shut ??= ring[0] ?? null;
  }
  if (shut) return { x: shut.x, y: shut.y };
  // (boxed in: by the bay doors, but never off the map)
  const [ox, oy] = turnVec(q, 0, -(size / 2 + 1));
  const on = (v: number, max: number) => Math.min(max - 0.5, Math.max(0.5, v));
  return { x: on(b.tx + size / 2 + ox, w.width), y: on(b.ty + size / 2 + oy, w.height) };
}

function applyRally(w: World, u: Unit, rally: { x: number; y: number } | null): void {
  if (!rally) {
    // fresh harvesters go straight to work on the nearest field
    if (u.kind === "harvester") {
      const f = nearestReachableResource(w, u.x, u.y, u.faction);
      if (f) u.order = { type: "harvest", fieldX: f.x, fieldY: f.y, phase: "toField" };
    }
    return;
  }
  const { x, y } = rally;
  if (u.kind === "harvester" && isResource(w, tileIndex(w, Math.floor(x), Math.floor(y)))) {
    u.order = { type: "harvest", fieldX: Math.floor(x), fieldY: Math.floor(y), phase: "toField" };
  } else {
    u.order = { type: "attackMove", x, y };
  }
}

// -------------------------------------------------------------- harvest ----

/**
 * Find the closest scrap/crystal tile with anything remaining, or null.
 * Ties go by scan order, run in `faction`'s own frame (see sideFrame).
 */
export function nearestScrapTile(w: World, x: number, y: number, faction?: Faction): { x: number; y: number } | null {
  const fr = sideFrame(w, faction);
  const p = fr.toFrame({ x, y });
  // (few tiles hold anything: only those are worked out in the side's frame, where ties
  // go to the first in its own reading order)
  let best: { x: number; y: number } | null = null;
  let bestD = Infinity;
  let bestAt = { x: 0, y: 0 };
  for (let i = 0; i < w.scrap.length; i++) {
    if (!isResource(w, i)) continue;
    const tx = i % w.width;
    const ty = (i - tx) / w.width;
    if (faction && !openTo(w, faction, tx, ty)) continue;
    const c = fr.toFrame({ x: tx + 0.5, y: ty + 0.5 });
    const d = hypot(c.x - p.x, c.y - p.y);
    if (d < bestD || (d === bestD && (c.y < bestAt.y || (c.y === bestAt.y && c.x < bestAt.x)))) {
      bestD = d;
      bestAt = c;
      best = { x: tx, y: ty };
    }
  }
  return best;
}

/**
 * Nearest resource tile a ground unit at (x, y) can actually drive to,
 * by breadth-first search over passable tiles (8-way, no corner cutting).
 * Straight-line distance is fooled by rivers and rock-locked tiles.
 * `accept` (optional) skips fields it turns down (the AI keeps to its own
 * side of an island map's bridges).
 */
export function nearestReachableResource(
  w: World,
  x: number,
  y: number,
  faction?: Faction,
  accept?: (tx: number, ty: number) => boolean
): { x: number; y: number } | null {
  const W = w.width;
  // neighbour order in the side's own frame: red's BFS is blue's, turned 180° (green's and purple's a quarter turn)
  const steps = NEIGHBOURS[faction ? QUARTER[faction] : 0]!;
  const start = tileIndex(w, Math.floor(x), Math.floor(y));
  if (start < 0 || start >= W * w.height) return null;
  const border = faction ? borderMask(w) : null; // (a ceasefire: only the fields on its side)
  const bit = border ? border.bit[faction!] : 0;
  const seen = new Uint8Array(W * w.height);
  const queue = new Int32Array(W * w.height);
  let head = 0;
  let tail = 0;
  queue[tail++] = start;
  seen[start] = 1;
  while (head < tail) {
    const cur = queue[head++]!;
    if (isResource(w, cur) && (!accept || accept(cur % W, Math.floor(cur / W)))) return { x: cur % W, y: Math.floor(cur / W) };
    const cx = cur % W;
    const cy = Math.floor(cur / W);
    for (let k = 0; k < 16; k += 2) {
      const dx = steps[k]!;
      const dy = steps[k + 1]!;
      const nx = cx + dx;
      const ny = cy + dy;
      if (nx < 0 || ny < 0 || nx >= W || ny >= w.height) continue;
      const ni = ny * W + nx;
      if (seen[ni] || !passable(w, nx, ny, "ground")) continue;
      if (border && !(border.mask[ni]! & bit)) continue;
      if (dx !== 0 && dy !== 0 && (!passable(w, cx + dx, cy, "ground") || !passable(w, cx, cy + dy, "ground"))) continue;
      seen[ni] = 1;
      queue[tail++] = ni;
    }
  }
  return null;
}

/** Passive HQ income so no side can be left permanently broke. */
export function tickTrickle(w: World): void {
  if ((w.tick + 1) % TICK_RATE !== 0) return; // once per full second
  for (const b of w.buildings.values())
    if (b.kind === "hq") {
      w.factions[b.faction].scrap += (rulesOf(w).hqTrickle ?? ECONOMY.hqTrickle) * incomeOf(w, b.faction);
    }
}

/** Scrap a minute from each of `f`'s Recyclers now: its upgrade and the match's income rules counted. */
export const recyclerRate = (w: World, f: Faction): number =>
  RECYCLER.perMinute * (1 + RECYCLER.perLevel * levelOf(w, f, "recycler")) * incomeOf(w, f);

/** Recyclers pay once a second (not a site, nor under an EMP), and say what they made every RECYCLER.popS. */
export function tickRecyclers(w: World): void {
  if ((w.tick + 1) % TICK_RATE !== 0) return;
  const second = (w.tick + 1) / TICK_RATE;
  for (const b of w.buildings.values()) {
    if (b.kind !== "recycler" || b.site || b.hp <= 0 || isStunned(w, b.id)) continue;
    const rate = recyclerRate(w, b.faction);
    payRecycled(w, b.faction, rate / 60);
    // (each on its own beat, so three side by side don't pop as one)
    if (rate > 0 && (second + b.id * 5) % RECYCLER.popS === 0) {
      const c = buildingCenter(b);
      w.fx.push({ type: "recycled", faction: b.faction, id: b.id, x: c.x, y: c.y, amount: (rate / 60) * RECYCLER.popS });
    }
  }
}

function payRecycled(w: World, f: Faction, amount: number): void {
  w.factions[f].scrap += amount;
  w.factions[f].stats.scrapRecycled += amount;
}

/** `b`, a finished Recycler, was destroyed by `by`'s side: they are paid for it (not on a frozen economy). */
export function payBounty(w: World, b: Building, by: Faction): void {
  if (incomeOf(w, by) === 0) return;
  const amount = BUILDINGS.recycler.cost * RECYCLER.bounty;
  payRecycled(w, by, amount);
  const c = buildingCenter(b);
  w.fx.push({ type: "recycled", faction: by, id: b.id, x: c.x, y: c.y, amount, bounty: true });
}

/** Distance from a point to a drop site's footprint (0 inside). */
function distToSite(s: DropSite, x: number, y: number): number {
  const dx = Math.max(s.tx - x, 0, x - (s.tx + s.size));
  const dy = Math.max(s.ty - y, 0, y - (s.ty + s.size));
  return hypot(dx, dy);
}

/** Ticks a harvester keeps running for home after being shot. */
const FLEE_TICKS = 4 * TICK_RATE;

/** Where a harvester parks to unload at a drop site: just outside the footprint, nearest side. */
function dockPoint(w: World, b: DropSite, x: number, y: number): { x: number; y: number } {
  const q = QUARTER[b.faction];
  if (q === 1 || q === 3) {
    // a quarter-turned side: worked out in its own frame (as blue's), then turned back
    const fr = sideFrame(w, b.faction);
    const [tx, ty] = turnTile(4 - q, w.width, w.height, b.tx, b.ty, b.size);
    const p = fr.toFrame({ x, y });
    return fr.toWorld(dockPoint(w, { ...b, faction: "blue", tx, ty }, p.x, p.y));
  }
  const size = b.size;
  const cx = Math.max(b.tx + 0.5, Math.min(b.tx + size - 0.5, x));
  const cy = Math.max(b.ty + 0.5, Math.min(b.ty + size - 0.5, y));
  // push the clamped point out of the footprint toward the harvester (ties
  // break toward the side's own east/south, so red docks as blue's mirror)
  const c = { x: b.tx + size / 2, y: b.ty + size / 2 };
  const red = b.faction === "red";
  const dx = cx - c.x;
  const dy = cy - c.y;
  const east = dx > 0 || (dx === 0 && !red);
  const south = dy > 0 || (dy === 0 && !red);
  if (Math.abs(dx) >= Math.abs(dy)) return { x: east ? b.tx + size + 0.5 : b.tx - 0.5, y: cy };
  return { x: cx, y: south ? b.ty + size + 0.5 : b.ty - 0.5 };
}

export function tickHarvest(w: World): void {
  for (const u of w.units.values()) {
    if (u.order.type !== "harvest") continue;
    if (isStunned(w, u.id)) continue; // EMP'd: frozen in place
    const o = u.order;
    const perTick = (rate: number) => rate / TICK_RATE;

    // under fire: abandon mining and run for a drop-off until the heat is off
    // (toBase/unloading already head home, so only interrupt field phases)
    if (
      w.tick - u.damagedTick < FLEE_TICKS &&
      (o.phase === "toField" || o.phase === "harvesting")
    ) {
      const home = nearestDropSite(w, u.faction, u.x, u.y, "ground");
      if (home) {
        const d = dockPoint(w, home, u.x, u.y);
        moveUnitToward(w, u, d.x, d.y);
        o.phase = "toField"; // resume mining from scratch once safe
        continue;
      }
    }

    if (o.phase === "toField") {
      // already standing on minable scrap? dig in right here — this also
      // resolves the jam where several harvesters contest one tile centre
      // and separation steering keeps all but one from ever "arriving"
      const curI = tileIndex(w, Math.floor(u.x), Math.floor(u.y));
      if (isResource(w, curI) && hypot(Math.floor(u.x) - o.fieldX, Math.floor(u.y) - o.fieldY) < 4) {
        o.fieldX = Math.floor(u.x);
        o.fieldY = Math.floor(u.y);
        o.phase = "harvesting";
        continue;
      }
      const i = tileIndex(w, o.fieldX, o.fieldY);
      if (!isResource(w, i)) {
        const next = nearestReachableResource(w, u.x, u.y, u.faction);
        if (!next) {
          // (nothing left to dig: a part load goes home first)
          if (u.cargo > 0) o.phase = "toBase";
          else u.order = { type: "idle" };
          continue;
        }
        o.fieldX = next.x;
        o.fieldY = next.y;
      }
      if (moveUnitToward(w, u, o.fieldX + 0.5, o.fieldY + 0.5)) {
        // unreachable fields make moveUnitToward "arrive" instantly — only
        // start digging if we're really there
        // (nor over the ceasefire line from our side of it)
        if (hypot(o.fieldX + 0.5 - u.x, o.fieldY + 0.5 - u.y) < 2.2 && openTo(w, u.faction, o.fieldX, o.fieldY)) o.phase = "harvesting";
        else {
          // that field is cut off — settle for the nearest one we can reach
          const next = nearestReachableResource(w, u.x, u.y, u.faction);
          if (next && (next.x !== o.fieldX || next.y !== o.fieldY)) {
            o.fieldX = next.x;
            o.fieldY = next.y;
            u.path = null;
          } else u.order = { type: "idle" };
        }
      }
    } else if (o.phase === "harvesting") {
      const i = tileIndex(w, o.fieldX, o.fieldY);
      const available = w.scrap[i]!;
      if (available <= 0) {
        o.phase = "toField";
        continue;
      }
      const value = w.terrain[i] === Terrain.Crystal ? ECONOMY.crystalValue : 1;
      const hold = carryOf(w, u.faction);
      const room = (hold - u.cargo) / value;
      // (in whole 256ths, so tiles add up to exactly the same in any order: the two sides of a
      // mirror match read the map from opposite ends)
      const mined = Math.ceil(Math.min(perTick(mineRateOf(w, u.faction)), available, room) * 256) / 256;
      u.cargo += mined * value;
      // (fractions and all: whole numbers here once lost 30% of every field to rounding.
      // The last crumb isn't worth a trip)
      const left = available - mined;
      w.scrap[i] = left < 0.5 ? 0 : left;
      if (u.cargo >= hold - 1e-6) {
        u.cargo = hold;
        o.phase = "toBase";
      }
    } else if (o.phase === "toBase") {
      // (an anchored Goliath counts; once it starts packing up it doesn't, and this reroutes)
      const home = nearestDropSite(w, u.faction, u.x, u.y, "ground");
      if (!home) {
        // a base on the move (a Goliath packing up, walking or on a lift) will dig in again: wait for it, loaded
        if (!hasGoliath(w, u.faction)) u.order = { type: "idle" };
        continue;
      }
      const d = dockPoint(w, home, u.x, u.y);
      if (moveUnitToward(w, u, d.x, d.y) || distToSite(home, u.x, u.y) < 1.2) {
        o.phase = "unloading";
        const c = { x: home.tx + home.size / 2, y: home.ty + home.size / 2 };
        const amount = u.cargo * incomeOf(w, u.faction);
        w.fx.push({ type: "deposit", faction: u.faction, id: u.id, x: c.x, y: c.y, amount });
      }
    } else {
      // unloading
      const transfer = Math.min(perTick(ECONOMY.unloadRate * rulesOf(w).digMult), u.cargo);
      u.cargo -= transfer;
      const f = w.factions[u.faction];
      const mult = incomeOf(w, u.faction);
      f.scrap += transfer * mult;
      f.stats.scrapHarvested += transfer * mult;
      if (u.cargo <= 1e-6) {
        u.cargo = 0;
        o.phase = "toField";
      }
    }
  }
}

export function applyEconomyCommand(w: World, c: Command): void {
  switch (c.type) {
    case "build":
      placeSite(w, c.faction, c.building, c.tx, c.ty);
      break;
    case "cancelBuilding":
      cancelSite(w, c.faction, c.buildingId);
      break;
    case "sell":
      sellBuilding(w, c.faction, c.buildingId);
      break;
    case "produce":
      produceUnit(w, c.faction, c.buildingId, c.unit);
      break;
    case "cancelProduce":
      cancelProduce(w, c.faction, c.buildingId, c.unit);
      break;
    case "research":
      startResearch(w, c.faction, c.buildingId, c.track);
      break;
    case "cancelResearch":
      cancelResearch(w, c.faction, c.buildingId);
      break;
    case "rally":
      setRally(w, c.faction, c.buildingId, c.x, c.y);
      break;
  }
}

export { buildingCenter };

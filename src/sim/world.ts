import { BUILDINGS, ECONOMY, GOLIATH, TERRAIN, TICK_RATE, UNITS, type TerrainInfo } from "./balance";
import { createFog } from "./fog";
import { createObjectiveState } from "./objectives";
import { createPowerState } from "./powers";
import {
  Terrain,
  type Building,
  type BuildingKind,
  type Domain,
  type Faction,
  type FactionState,
  type GoliathState,
  type Unit,
  type UnitKind,
  type World
} from "./types";
import { hypot } from "./fmath";
import { QUARTER, perSide, turnPoint, turnTile, turnVec } from "./sides";

const newFaction = (): FactionState => ({
  scrap: ECONOMY.startingScrap,
  crews: ECONOMY.crews,
  upgrades: {},
  stats: { unitsBuilt: 0, unitsLost: 0, unitsKilled: 0, buildingsLost: 0, buildingsKilled: 0, scrapHarvested: 0, scrapSalvaged: 0, scrapRecycled: 0 },
  incomeMult: 1
});

export function createWorld(width: number, height: number): World {
  return {
    tick: 0,
    width,
    height,
    terrain: new Uint8Array(width * height),
    scrap: new Float64Array(width * height),
    occupancy: new Int32Array(width * height),
    nextId: 1,
    units: new Map(),
    buildings: new Map(),
    projectiles: [],
    wrecks: [],
    powers: createPowerState(),
    objectives: createObjectiveState(),
    factions: perSide(newFaction),
    winner: null,
    fx: [],
    fog: createFog(width, height),
    mapId: "custom",
    biome: "temperate",
    seed: 1
  };
}

export const tileIndex = (w: World, tx: number, ty: number): number =>
  ty * w.width + tx;

export const inBounds = (w: World, tx: number, ty: number): boolean =>
  tx >= 0 && ty >= 0 && tx < w.width && ty < w.height;

export function terrainAt(w: World, tx: number, ty: number): Terrain {
  if (!inBounds(w, tx, ty)) return Terrain.Rock;
  return w.terrain[tileIndex(w, tx, ty)] as Terrain;
}

export function setTerrain(w: World, tx: number, ty: number, t: Terrain): void {
  const i = tileIndex(w, tx, ty);
  if (w.terrain[i] !== t) {
    regionCache.delete(w);
    groundChanged(w);
  }
  w.terrain[i] = t;
  w.scrap[i] =
    t === Terrain.Scrap ? ECONOMY.scrapPerTile : t === Terrain.Crystal ? ECONOMY.crystalPerTile : 0;
}

/** Is this a harvestable tile (scrap or crystal) with anything left? */
export function isResource(w: World, i: number): boolean {
  const t = w.terrain[i];
  return (t === Terrain.Scrap || t === Terrain.Crystal) && w.scrap[i]! > 0;
}

/** Tiles occupied by any building footprint, for pathing/placement. */
export function buildingAtTile(w: World, tx: number, ty: number): Building | null {
  if (!inBounds(w, tx, ty)) return null;
  const id = w.occupancy[tileIndex(w, tx, ty)]!;
  return id ? w.buildings.get(id) ?? null : null;
}

/**
 * Movement class of a unit: decides which terrain it may cross and how fast.
 * "foot" is robot infantry: full speed through Woods and Rough, slowed in
 * Shallows, never on Water or Rock (TERRAIN[t].footSpeed).
 */
export type MoveClass = "ground" | "hover" | "air" | "foot";

export const moveClassOf = (kind: UnitKind): MoveClass =>
  UNITS[kind].domain === "air" ? "air" : UNITS[kind].hover ? "hover" : UNITS[kind].squad ? "foot" : "ground";

/** Can a unit of this movement class stand on the tile? */
export function passable(w: World, tx: number, ty: number, mc: MoveClass): boolean {
  if (!inBounds(w, tx, ty)) return false;
  if (mc === "air") return true;
  const i = tileIndex(w, tx, ty);
  const info = TERRAIN[w.terrain[i] as Terrain];
  if (!(mc === "hover" ? info.hover : mc === "foot" ? info.footSpeed > 0 : info.ground)) return false;
  return w.occupancy[i] === 0;
}

// --------------------------------------------------------------- regions ---

/** Movement classes that walk (air flies anywhere, so it has one region). */
export type LandClass = Exclude<MoveClass, "air">;

const regionCache = new WeakMap<World, Partial<Record<LandClass, Int32Array>>>();

const standsOn = (info: TerrainInfo, mc: LandClass): boolean =>
  mc === "hover" ? info.hover : mc === "foot" ? info.footSpeed > 0 : info.ground;

/**
 * Connected regions of the map per movement class, from terrain alone:
 * two tiles share a label when a unit of that class could walk from one to
 * the other with no building in the way; 0 is terrain it can't stand on.
 * Buildings are left out (they come and go; terrain doesn't once a map is
 * painted), so this answers "is that island cut off?" in one lookup where
 * an A* search would flood the whole landmass first. 4-connected, which is
 * what A*'s no-corner-cutting rule amounts to. Cached per world and dropped
 * whenever a tile's terrain changes.
 */
export function regionLabels(w: World, mc: LandClass): Int32Array {
  let byClass = regionCache.get(w);
  if (!byClass) regionCache.set(w, (byClass = {}));
  const have = byClass[mc];
  if (have) return have;
  const W = w.width;
  const n = W * w.height;
  const labels = new Int32Array(n);
  const stack: number[] = [];
  let next = 0;
  for (let start = 0; start < n; start++) {
    if (labels[start] || !standsOn(TERRAIN[w.terrain[start] as Terrain], mc)) continue;
    const id = ++next;
    labels[start] = id;
    stack.push(start);
    while (stack.length) {
      const i = stack.pop()!;
      const x = i % W;
      for (const j of [i - W, i + W, x > 0 ? i - 1 : -1, x < W - 1 ? i + 1 : -1]) {
        if (j < 0 || j >= n || labels[j] || !standsOn(TERRAIN[w.terrain[j] as Terrain], mc)) continue;
        labels[j] = id;
        stack.push(j);
      }
    }
  }
  byClass[mc] = labels;
  return labels;
}

// ------------------------------------------------------- connected ground ---

/** The ground joined up right now, buildings and all, for one movement class. */
export interface LiveGround {
  /** Per tile: which stretch of ground it belongs to; 0 where the class can't stand. */
  labels: Int32Array;
  /** How many tiles that stretch has. */
  size(label: number): number;
}

/** Ground cut off with fewer tiles than this is a pocket: whoever is in it can't get anywhere. */
export const POCKET = 60;

interface LiveCache {
  /** The grids it was worked out from: a world put back to a saved copy has new ones. */
  occupancy: Int32Array;
  terrain: Uint8Array;
  by: Partial<Record<LandClass, LiveGround>>;
}
const liveCache = new WeakMap<World, LiveCache>();
/** The flood's own stack, grown to the largest map seen. */
let liveStack = new Int32Array(0);

/** Something was put on the ground or taken off it (`occupancy`, `terrain`): whoever writes to them says so. */
export function groundChanged(w: World): void {
  liveCache.delete(w);
}

/**
 * Which ground is joined up at this moment for a movement class (ROUTES.md):
 * regionLabels with every building and dug-in Goliath in the way. Two tiles
 * share a label when there is a route between them, so a search that couldn't
 * succeed need never start. Worked out from the world as it is, on the first
 * question after something came or went.
 */
export function liveGround(w: World, mc: LandClass): LiveGround {
  let c = liveCache.get(w);
  if (!c || c.occupancy !== w.occupancy || c.terrain !== w.terrain) liveCache.set(w, (c = { occupancy: w.occupancy, terrain: w.terrain, by: {} }));
  const have = c.by[mc];
  if (have) return have;
  const W = w.width;
  const n = W * w.height;
  const labels = new Int32Array(n);
  const sizes: number[] = [0];
  if (liveStack.length < n) liveStack = new Int32Array(n);
  const stack = liveStack;
  const { terrain, occupancy } = w;
  const free = (i: number) => labels[i] === 0 && occupancy[i] === 0 && standsOn(TERRAIN[terrain[i] as Terrain], mc);
  for (let start = 0; start < n; start++) {
    if (!free(start)) continue;
    const id = sizes.length;
    let count = 1;
    let top = 0;
    labels[start] = id;
    stack[top++] = start;
    while (top > 0) {
      const i = stack[--top]!;
      const x = i % W;
      if (i >= W && free(i - W)) (labels[i - W] = id), (stack[top++] = i - W), count++;
      if (i + W < n && free(i + W)) (labels[i + W] = id), (stack[top++] = i + W), count++;
      if (x > 0 && free(i - 1)) (labels[i - 1] = id), (stack[top++] = i - 1), count++;
      if (x < W - 1 && free(i + 1)) (labels[i + 1] = id), (stack[top++] = i + 1), count++;
    }
    sizes.push(count);
  }
  const live: LiveGround = { labels, size: (l) => sizes[l] ?? 0 };
  c.by[mc] = live;
  return live;
}

/** Region label of a tile for a movement class (air: 1 anywhere on the map; 0 off it or on impassable terrain). */
export function regionAt(w: World, tx: number, ty: number, mc: MoveClass): number {
  if (!inBounds(w, tx, ty)) return 0;
  if (mc === "air") return 1;
  return regionLabels(w, mc)[tileIndex(w, tx, ty)]!;
}

/** How far short of a tile centre a unit may stop (crowds, arrival slack), for canGetWithin. */
const REACH_SLACK = 0.35;

/**
 * Could a unit of class `mc` standing at (fx, fy) get within `range` of
 * (x, y) on foot or tracks? Air always can. A point in the unit's own region
 * is reachable; otherwise (an island, a target out over the sea) the centre
 * of some tile of that region — where pathing stops — must lie within range
 * of it, with a little slack. `dist` measures from a point to the target
 * (default: to (x, y); a building passes its footprint distance). `now`:
 * with the buildings in the way as they stand (liveGround), not terrain alone.
 */
export function canGetWithin(
  w: World,
  mc: MoveClass,
  fx: number,
  fy: number,
  x: number,
  y: number,
  range: number,
  dist: (px: number, py: number) => number = (px, py) => hypot(px - x, py - y),
  span = 0,
  now = false
): boolean {
  if (mc === "air") return true;
  const labels = now ? liveGround(w, mc).labels : regionLabels(w, mc);
  const at = (px: number, py: number) => (inBounds(w, Math.floor(px), Math.floor(py)) ? labels[tileIndex(w, Math.floor(px), Math.floor(py))]! : 0);
  const reg = at(fx, fy);
  if (!reg) return true; // standing somewhere odd (a bail-out, a building edge): don't second-guess
  if (at(x, y) === reg) return true;
  const R = Math.ceil(range + span);
  const x0 = Math.max(0, Math.floor(x - R));
  const x1 = Math.min(w.width - 1, Math.floor(x + R));
  const y0 = Math.max(0, Math.floor(y - R));
  const y1 = Math.min(w.height - 1, Math.floor(y + R));
  for (let ty = y0; ty <= y1; ty++)
    for (let tx = x0; tx <= x1; tx++)
      if (labels[ty * w.width + tx] === reg && dist(tx + 0.5, ty + 0.5) <= range - REACH_SLACK) return true;
  return false;
}

/**
 * Is tile (tx, ty) on land joined to this side's HQ (bridges, fords and woods
 * count, the sea doesn't: anywhere a squad could walk)? Islands are not. Only an island map asks
 * (Rules.islands); elsewhere, and for a side with no HQ, it is all home.
 */
export function onHomeLand(w: World, faction: Faction, tx: number, ty: number): boolean {
  if (!w.rules?.islands) return true;
  const hq = hqOf(w, faction);
  const s = BUILDINGS.hq.size;
  // (the HQ gone, the land it stood on still counts: Rules.homeTiles)
  const at = hq ? [hq.tx + (s >> 1), hq.ty + (s >> 1)] : w.rules.homeTiles?.[faction];
  if (!at) return true;
  const home = regionAt(w, at[0]!, at[1]!, "foot");
  return !home || regionAt(w, tx, ty, "foot") === home;
}

/** A terrain's speed multiplier for a (non-air) movement class. */
export function terrainMult(info: TerrainInfo, mc: MoveClass): number {
  return mc === "hover" ? info.hoverSpeed : mc === "foot" ? info.footSpeed : info.speed;
}

/** Ground-passability of a tile for tracked/wheeled units (air ignores this). */
export function groundPassable(w: World, tx: number, ty: number): boolean {
  return passable(w, tx, ty, "ground");
}

/** Speed multiplier for a movement class on the tile under (x, y). */
export function terrainSpeed(w: World, x: number, y: number, mc: MoveClass): number {
  if (mc === "air") return 1;
  const info = TERRAIN[terrainAt(w, Math.floor(x), Math.floor(y))];
  return terrainMult(info, mc) || 1;
}

/** Which way a side's new units and turrets face: toward the map centre from its corner, north for blue (its frame's north for the rest). */
export const FACE: Readonly<Record<Faction, number>> = { blue: 0, red: Math.PI, green: Math.PI / 2, purple: Math.PI * 1.5 };

export function spawnUnit(
  w: World,
  kind: UnitKind,
  faction: Faction,
  x: number,
  y: number
): Unit {
  const unit: Unit = {
    id: w.nextId++,
    kind,
    faction,
    x,
    y,
    hp: UNITS[kind].hp,
    facing: FACE[faction],
    aim: FACE[faction],
    order: { type: "idle" },
    path: null,
    pathGoal: null,
    cargo: 0,
    cooldown: 0,
    autoTargetId: null,
    damagedTick: -1000,
    lastAttackerId: null,
    firedTick: -1000,
    xp: 0,
    rank: 0,
    kills: 0
  };
  if (UNITS[kind].capacity) unit.passengers = [];
  if (kind === "goliath") unit.goliath = newGoliathState();
  w.units.set(unit.id, unit);
  return unit;
}

/** A fresh Goliath: walking, every weapon system online (goliath.ts). */
export function newGoliathState(): GoliathState {
  const weapon = () => ({ online: true, reboot: -1, cooldown: 0, targetId: null, firedTick: -1000 });
  return {
    mode: "walking",
    modeTicks: 0,
    weapons: { mortars: weapon(), laser: weapon(), cannons: weapon(), mg: weapon() },
    queue: [],
    rally: null,
    lift: null,
    foot: null
  };
}

/**
 * A unit's domain right now: its kind's, except a Goliath carried off the
 * ground by two Condors (lift.ts), which is an air target until it is set down.
 */
export function domainOf(u: Unit): Domain {
  return u.goliath?.lift?.phase === "carrying" ? "air" : UNITS[u.kind].domain;
}

export function spawnBuilding(
  w: World,
  kind: BuildingKind,
  faction: Faction,
  tx: number,
  ty: number
): Building {
  const building: Building = {
    id: w.nextId++,
    kind,
    faction,
    tx,
    ty,
    hp: BUILDINGS[kind].hp,
    queue: [],
    rally: null,
    facing: FACE[faction],
    cooldown: 0,
    damagedTick: -1000,
    lastAttackerId: null,
    firedTick: -1000
  };
  w.buildings.set(building.id, building);
  stampOccupancy(w, building, building.id);
  return building;
}

/** Remove a building and free its footprint. */
export function removeBuilding(w: World, b: Building): void {
  w.buildings.delete(b.id);
  stampOccupancy(w, b, 0);
  // footprint freed: re-plan the units heading for it (its approach point
  // moved, or a path ended at its edge), and any path that is a detour (it may
  // have gone round this very building); a direct path still works
  const size = BUILDINGS[b.kind].size;
  for (const u of w.units.values()) {
    const g = u.pathGoal;
    if (g && g.x >= b.tx - 2 && g.x <= b.tx + size + 2 && g.y >= b.ty - 2 && g.y <= b.ty + size + 2) u.path = null;
    else if (u.path && u.path.length > 4) {
      const end = u.path[u.path.length - 1]!;
      const dx = Math.abs(end.x - u.x);
      const dy = Math.abs(end.y - u.y);
      if (u.path.length > 1.3 * (Math.max(dx, dy) + 0.4142 * Math.min(dx, dy)) + 3) u.path = null;
    }
  }
}

/**
 * A building now stands on these tiles: re-plan only the paths that cross
 * them or brush past them (a diagonal step beside the new footprint may now
 * cut its corner, which A* never allows).
 */
export function invalidatePathsThrough(w: World, b: Building): void {
  const size = BUILDINGS[b.kind].size;
  const inside = (p: { x: number; y: number }) => p.x >= b.tx - 1 && p.x < b.tx + size + 1 && p.y >= b.ty - 1 && p.y < b.ty + size + 1;
  for (const u of w.units.values()) if (u.path && u.path.some(inside)) u.path = null;
}

function stampOccupancy(w: World, b: Building, id: number): void {
  groundChanged(w);
  const size = BUILDINGS[b.kind].size;
  for (let dy = 0; dy < size; dy++)
    for (let dx = 0; dx < size; dx++)
      if (inBounds(w, b.tx + dx, b.ty + dy)) w.occupancy[tileIndex(w, b.tx + dx, b.ty + dy)] = id;
}

export function buildingCenter(b: Building): { x: number; y: number } {
  const size = BUILDINGS[b.kind].size;
  return { x: b.tx + size / 2, y: b.ty + size / 2 };
}

export const dist = (ax: number, ay: number, bx: number, by: number): number =>
  hypot(bx - ax, by - ay);

/** Distance from a point to a building's footprint (0 if inside). */
export function distToBuilding(b: Building, x: number, y: number): number {
  const size = BUILDINGS[b.kind].size;
  const dx = Math.max(b.tx - x, 0, x - (b.tx + size));
  const dy = Math.max(b.ty - y, 0, y - (b.ty + size));
  return hypot(dx, dy);
}

export function hqOf(w: World, faction: Faction): Building | null {
  for (const b of w.buildings.values())
    if (b.kind === "hq" && b.faction === faction) return b;
  return null;
}

/**
 * Somewhere harvesters unload: a drop-off building's footprint, or the
 * GOLIATH.footprint² of ground an anchored Goliath stands on (goliath.ts).
 */
export interface DropSite {
  /** The building's or the Goliath's id. */
  id: number;
  faction: Faction;
  tx: number;
  ty: number;
  size: number;
}

/**
 * Nearest friendly drop site to a point: a drop-off building, or an anchored
 * Goliath (packing up, it is none). With `mc`, a Goliath or an outpost (which
 * can stand out on an island) only counts if a unit of that class at (x, y)
 * can drive up to it; the base's own drop-offs always count, as they always did.
 */
export function nearestDropSite(w: World, faction: Faction, x: number, y: number, mc?: MoveClass): DropSite | null {
  let best: DropSite | null = null;
  let bestD = Infinity;
  const reaches = (tx: number, ty: number, size: number) =>
    !mc || canGetWithin(w, mc, x, y, tx + size / 2, ty + size / 2, DOCK_REACH, (px, py) => distToFootprint(tx, ty, size, px, py), size);
  for (const b of w.buildings.values()) {
    if (b.faction !== faction || !BUILDINGS[b.kind].dropOff || b.site) continue;
    const size = BUILDINGS[b.kind].size;
    if (b.outpost && !reaches(b.tx, b.ty, size)) continue;
    const d = distToFootprint(b.tx, b.ty, size, x, y);
    if (d < bestD) {
      bestD = d;
      best = { id: b.id, faction, tx: b.tx, ty: b.ty, size };
    }
  }
  const size = GOLIATH.footprint;
  for (const u of w.units.values()) {
    if (u.faction !== faction || u.goliath?.mode !== "anchored" || u.goliath.lift) continue;
    const tx = u.goliath.foot?.tx ?? u.x - size / 2;
    const ty = u.goliath.foot?.ty ?? u.y - size / 2;
    if (!reaches(tx, ty, size)) continue;
    const d = distToFootprint(tx, ty, size, x, y);
    if (d < bestD) {
      bestD = d;
      best = { id: u.id, faction, tx, ty, size };
    }
  }
  return best;
}

/** How close (tiles) to a drop site's footprint a harvester must get to unload (economy.ts tickHarvest). */
const DOCK_REACH = 1.2;

/** Distance from a point to a size² footprint at top-left (tx, ty) (0 inside). */
function distToFootprint(tx: number, ty: number, size: number, x: number, y: number): number {
  const dx = Math.max(tx - x, 0, x - (tx + size));
  const dy = Math.max(ty - y, 0, y - (ty + size));
  return hypot(dx, dy);
}

/** Nearest friendly scrap drop-off building (HQ or depot) to a point. */
export function nearestDropOff(w: World, faction: Faction, x: number, y: number): Building | null {
  let best: Building | null = null;
  let bestD = Infinity;
  for (const b of w.buildings.values()) {
    if (b.faction !== faction || !BUILDINGS[b.kind].dropOff || b.site) continue;
    const d = distToBuilding(b, x, y);
    if (d < bestD) {
      bestD = d;
      best = b;
    }
  }
  return best;
}

/** Does the faction own at least one finished building of this kind? (A construction site doesn't count.) */
export function hasBuilding(w: World, faction: Faction, kind: BuildingKind): boolean {
  for (const b of w.buildings.values()) if (b.faction === faction && b.kind === kind && !b.site) return true;
  return false;
}

/** A finished building or a construction site of this kind (the "one per side" rule counts both). */
export function hasBuildingOrSite(w: World, faction: Faction, kind: BuildingKind): boolean {
  for (const b of w.buildings.values()) if (b.faction === faction && b.kind === kind) return true;
  return false;
}

// ------------------------------------------------------- construction ---

/** Is this building finished (not a construction site)? Only finished buildings work. */
export const isComplete = (b: Building): boolean => !b.site;

/** Ticks of work a `kind` site takes at normal build speed. */
export const siteTicks = (kind: BuildingKind): number => BUILDINGS[kind].buildTime * TICK_RATE;

/** How far a building has gone up, 0..1 (1: finished). */
export const siteProgress = (b: Building): number => (b.site ? Math.min(1, b.site.built / siteTicks(b.kind)) : 1);

/** `faction`'s unfinished construction sites, oldest first (the order crews take them in). */
export function sitesOf(w: World, faction: Faction): Building[] {
  const out: Building[] = [];
  for (const b of w.buildings.values()) if (b.faction === faction && b.site) out.push(b);
  return out.sort((a, b) => a.id - b.id);
}

/**
 * What the HUD shows for a construction site: how far it has gone up (0..1)
 * and its place in line, 0 when a crew is on it, else 1 for next up and so
 * on. Null for a finished building.
 */
export function siteStatus(w: World, b: Building): { share: number; inLine: number } | null {
  if (!b.site) return null;
  const i = sitesOf(w, b.faction).indexOf(b);
  return { share: siteProgress(b), inLine: Math.max(0, i - w.factions[b.faction].crews + 1) };
}

/** The most HP a building can have now: full when finished, else what its progress has raised. */
export function buildingMaxHp(b: Building): number {
  const full = BUILDINGS[b.kind].hp;
  if (!b.site) return full;
  return full * (ECONOMY.siteStartHp + (1 - ECONOMY.siteStartHp) * siteProgress(b));
}

/**
 * Coordinates as seen from one side. Every map is symmetric and each side
 * plays it turned so its HQ sits where blue's does (sides.ts: red 180°, and
 * on a four-player map green and purple a quarter turn either way), so any
 * search whose tie-breaks depend on scan order (grid scans, BFS/A* neighbour
 * order, "prefer the south side") must run in the side's own frame, or the
 * sides make different choices in mirror-image situations (that bias once
 * handed red ~70% of Ashlands mirror games). Identity for blue.
 */
export interface SideFrame {
  /** Quarter turns from blue's frame (sides.ts QUARTER). */
  q: number;
  /** World point → frame point. */
  toFrame(p: { x: number; y: number }): { x: number; y: number };
  /** Frame point → world point. (For blue and red the same turn as toFrame: a half turn is its own inverse.) */
  toWorld(p: { x: number; y: number }): { x: number; y: number };
  /** Top-left world tile of a `size`² footprint whose frame top-left is (fx, fy). */
  tile(fx: number, fy: number, size: number): [number, number];
  /** A step (dx, dy) in the frame, as a world step. */
  vec(dx: number, dy: number): [number, number];
}

const same = (p: { x: number; y: number }) => ({ x: p.x, y: p.y });
const IDENTITY_FRAME: SideFrame = { q: 0, toFrame: same, toWorld: same, tile: (fx, fy) => [fx, fy], vec: (dx, dy) => [dx, dy] };

export function sideFrame(w: World, faction: Faction | undefined): SideFrame {
  const q = faction ? QUARTER[faction] : 0;
  if (q === 0) return IDENTITY_FRAME;
  if (q === 2) {
    const turn = (p: { x: number; y: number }) => ({ x: w.width - p.x, y: w.height - p.y });
    return { q, toFrame: turn, toWorld: turn, tile: (fx, fy, size) => [w.width - fx - size, w.height - fy - size], vec: (dx, dy) => [-dx, -dy] };
  }
  const back = 4 - q;
  return {
    q,
    toFrame: (p) => turnPoint(back, w.width, w.height, p.x, p.y),
    toWorld: (p) => turnPoint(q, w.width, w.height, p.x, p.y),
    tile: (fx, fy, size) => turnTile(q, w.width, w.height, fx, fy, size),
    vec: (dx, dy) => turnVec(q, dx, dy)
  };
}

/**
 * The world tile under point (x, y) as `faction` sees it: floored in the
 * side's own frame, so a point exactly on a tile edge (an Uplink at (28, 28))
 * belongs to the tile on the side's own far side, as it does for blue.
 */
export function frameTileOf(w: World, faction: Faction | undefined, x: number, y: number): [number, number] {
  const q = faction ? QUARTER[faction] : 0;
  if (q === 0) return [Math.floor(x), Math.floor(y)];
  if (q === 2) return [w.width - 1 - Math.floor(w.width - x), w.height - 1 - Math.floor(w.height - y)];
  const f = turnPoint(4 - q, w.width, w.height, x, y);
  return turnTile(q, w.width, w.height, Math.floor(f.x), Math.floor(f.y), 1);
}

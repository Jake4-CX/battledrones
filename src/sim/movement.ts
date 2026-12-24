import { BUILDINGS, TERRAIN, TICK_RATE, UNITS } from "./balance";
import { borderMask, mayBeAt, openTo } from "./ceasefire";
import { canWalk, distToFootprint, goliathReachAt, isLifted } from "./goliath";
import { crushes, isInfantry, tickCrush } from "./infantry";
import { closeNear, movedNear, openNear, unitsNear } from "./near";
import { Terrain, type Faction, type Unit, type World } from "./types";
import { domainOf, frameTileOf, inBounds, liveGround, moveClassOf, passable, regionAt, regionLabels, terrainAt, terrainSpeed, type LandClass, type MoveClass } from "./world";
import { NEIGHBOURS, QUARTER, allied, turnVec } from "./sides";
import { atan2, cos, hypot, sin } from "./fmath";
import { speedMult } from "./upgrades";

const ARRIVE_DIST = 0.25;
/** How far short of a tile's centre a unit may stop and still be in range from it. */
const FIRING_SLACK = 0.35;
/** How long (ticks) a unit leaves alone a target it found it can't get in range of. */
export const IGNORE_TICKS = 30;
/** Consume en-route waypoints loosely — tight radii livelock grouped units. */
const WAYPOINT_DIST = 0.7;
/** Fastest terrain speed multiplier (roads) — keeps the A* heuristic admissible. */
const MAX_TERRAIN_SPEED = Math.max(...Object.values(TERRAIN).map((t) => Math.max(t.speed, t.hoverSpeed, t.footSpeed)));

/**
 * Arrival radius at a final destination, growing with the crowd already
 * parked there: N units can't all touch the same point (separation keeps
 * them ~0.7 apart), so each neighbour near the goal widens "arrived", up to
 * CROWDED tiles.
 */
const CROWDED = 2;
function arrivalRadius(w: World, u: Unit, gx: number, gy: number): number {
  let crowd = 0;
  for (const o of unitsNear(w, gx, gy, 0.9)) {
    if (o.id === u.id || UNITS[o.kind].domain !== UNITS[u.kind].domain) continue;
    if (hypot(o.x - gx, o.y - gy) < 0.9) crowd++;
  }
  return Math.min(CROWDED, ARRIVE_DIST + 0.4 * crowd);
}

/**
 * Cost of entering a tile of each terrain (slow ground costs more), by movement class.
 * (From balance.ts alone: this runs while modules load, and world.ts may still be on its way.)
 */
const STEP_COST = Object.fromEntries(
  (["ground", "foot", "hover", "air"] as const).map((mc) => [
    mc,
    Float64Array.from({ length: Math.max(...Object.keys(TERRAIN).map(Number)) + 1 }, (_, t) => {
      const info = TERRAIN[t as Terrain];
      return info ? 1 / ((mc === "hover" ? info.hoverSpeed : mc === "foot" ? info.footSpeed : info.speed) || 1) : 1;
    })
  ])
) as Record<MoveClass, Float64Array>;

/** A* working arrays, grown to the largest map seen and reused by every search. */
let scratch: { g: Float32Array; from: Int32Array; seen: Uint32Array; shut: Uint32Array; gen: number } | null = null;
/** Its open list: a binary heap of tiles by estimated cost, grown as needed. */
let heapF = new Float64Array(4096);
let heapI = new Int32Array(4096);

/** How many searches ran, tiles they closed, and spots tried for a goal out of reach, ever: for tests and measuring (nothing in the sim reads it). */
export const SEARCH = { runs: 0, tiles: 0, probes: 0 };

/**
 * 8-directional A* over the tile grid, weighted by terrain speed (roads are
 * preferred, mud avoided; vehicles can't enter woods). Returns tile-centre waypoints.
 * It only looks at ground joined to where it starts, buildings and all
 * (liveGround): a goal that isn't is swapped for the nearest spot that is, so
 * no search floods the map to find there is no way (ROUTES.md).
 */
export function findPath(
  w: World,
  fromX: number,
  fromY: number,
  toX: number,
  toY: number,
  mc: MoveClass = "ground",
  faction?: Faction
): { x: number; y: number }[] | null {
  // (a ceasefire: only its own side of the line is open to it)
  const border = faction ? borderMask(w) : null;
  const bit = border ? border.bit[faction!] : 0;
  const pass = (x: number, y: number) => passable(w, x, y, mc) && (!border || (border.mask[y * w.width + x]! & bit) !== 0);
  // scan orders run in the side's own frame (red's is blue's turned 180°, green's
  // and purple's a quarter turn), so equal-cost ties resolve as mirror images for
  // every side (see sideFrame)
  const q = faction ? QUARTER[faction] : 0;
  // the tile under a point, floored in that frame too: a point on a tile edge
  // (e.g. an Uplink at (28, 28)) belongs to the tile on the side's own far side
  const [sx, sy] = frameTileOf(w, faction, fromX, fromY);
  let [gx, gy] = frameTileOf(w, faction, toX, toY);
  if (!inBounds(w, gx, gy)) {
    gx = Math.max(0, Math.min(w.width - 1, gx));
    gy = Math.max(0, Math.min(w.height - 1, gy));
  }
  // Only tiles in our own connected region can be reached (an island, or the
  // far shore of a sea, can't): world.ts regionLabels, from terrain alone.
  const region = mc === "air" ? 0 : regionAt(w, sx, sy, mc);
  // (the part of it joined up right now; 0 standing somewhere odd, on a building's edge: then terrain has to do)
  const live = mc === "air" || !inBounds(w, sx, sy) ? null : liveGround(w, mc).labels;
  const here = live ? live[sy * w.width + sx]! : 0;
  const land = region ? regionLabels(w, mc as LandClass) : null;
  const labels = here ? live : land;
  const part = here || region;
  const ok = (x: number, y: number) => pass(x, y) && (!labels || labels[y * w.width + x] === part);
  // If the goal tile itself is blocked or cut off, walk to the nearest tile
  // we can reach around it (spiral search, small radius), preferring ones
  // nearer to us; nothing in reach gives up at once instead of flooding.
  // (a vehicle sent into the middle of a wood looks farther: it drives to the trees' edge; so does
  // anyone sent over the ceasefire line, or at a spot on their own land that buildings close off)
  if (!ok(gx, gy)) {
    const over = border && !(border.mask[gy * w.width + gx]! & bit);
    const shut = here !== 0 && land![gy * w.width + gx] === region;
    const reach = over || shut || (mc !== "foot" && terrainAt(w, gx, gy) === Terrain.Forest) ? Math.max(w.width, w.height) : 6;
    let found: { x: number; y: number } | null = null;
    for (let r = 1; r <= reach && !found; r++) {
      let bestD = Infinity;
      for (let i = -r; i <= r; i++)
        // (the ring's edge alone: its first and last rows, and both ends of the rest)
        for (let j = -r; j <= r; j += i === -r || i === r ? 1 : 2 * r) {
          const [dx, dy] = turnVec(q, j, i);
          SEARCH.probes++;
          if (!inBounds(w, gx + dx, gy + dy) || !ok(gx + dx, gy + dy)) continue;
          const d = hypot(gx + dx - sx, gy + dy - sy);
          if (d < bestD) {
            bestD = d;
            found = { x: gx + dx, y: gy + dy };
          }
        }
    }
    if (!found) return null;
    gx = found.x;
    gy = found.y;
  }
  if (sx === gx && sy === gy) return [{ x: gx + 0.5, y: gy + 0.5 }];

  const W = w.width;
  const H = w.height;
  const n = W * H;
  // scratch arrays shared by every search (a generation stamp marks the
  // entries this search has written, so nothing needs clearing)
  if (!scratch || scratch.g.length < n) scratch = { g: new Float32Array(n), from: new Int32Array(n), seen: new Uint32Array(n), shut: new Uint32Array(n), gen: 0 };
  const sc = scratch;
  if (++sc.gen >= 0xffffffff) {
    sc.seen.fill(0);
    sc.shut.fill(0);
    sc.gen = 1;
  }
  const gen = sc.gen;
  const startIdx = sy * W + sx;
  const goalIdx = gy * W + gx;
  sc.seen[startIdx] = gen;
  sc.g[startIdx] = 0;
  // (the hot loop of the whole sim: no closures over the heap, no objects per step)
  let size = 0;
  const push = (f: number, idx: number) => {
    if (size === heapF.length) {
      const f2 = new Float64Array(size * 2);
      f2.set(heapF);
      heapF = f2;
      const i2 = new Int32Array(size * 2);
      i2.set(heapI);
      heapI = i2;
    }
    let i = size++;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (heapF[p]! <= f) break;
      heapF[i] = heapF[p]!;
      heapI[i] = heapI[p]!;
      i = p;
    }
    heapF[i] = f;
    heapI[i] = idx;
  };
  // Down to the bottom along the smaller children first, then the last one climbs back up to its place: it
  // nearly always belongs near the bottom, so that is half the comparing. Everything ends up exactly where
  // sinking it from the top would put it, ties and all (the left child first, and it above its equals).
  const pop = (): number => {
    const hf = heapF;
    const hi = heapI;
    const top = hi[0]!;
    size--;
    const f = hf[size]!;
    const idx = hi[size]!;
    let i = 0;
    for (let l = 1; l < size; l = 2 * i + 1) {
      const m = l + 1 < size && hf[l + 1]! < hf[l]! ? l + 1 : l;
      hf[i] = hf[m]!;
      hi[i] = hi[m]!;
      i = m;
    }
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (hf[p]! < f) break;
      hf[i] = hf[p]!;
      hi[i] = hi[p]!;
      i = p;
    }
    hf[i] = f;
    hi[i] = idx;
    return top;
  };
  const h = (x: number, y: number) => {
    const dx = x < gx ? gx - x : x - gx;
    const dy = y < gy ? gy - y : y - gy;
    return (dx > dy ? dx + 0.4142 * dy : dy + 0.4142 * dx) / MAX_TERRAIN_SPEED;
  };
  push(h(sx, sy), startIdx);

  const steps = NEIGHBOURS[q]!;
  const costs = STEP_COST[mc];
  const { g: gs, seen, shut, from } = sc;
  const free = here ? live : null;
  const { terrain } = w;
  const mask = border ? border.mask : null;
  SEARCH.runs++;
  while (size > 0) {
    const cur = pop();
    if (cur === goalIdx) {
      const path: { x: number; y: number }[] = [];
      for (let idx = goalIdx; idx !== startIdx; idx = from[idx]!)
        path.push({ x: (idx % W) + 0.5, y: Math.floor(idx / W) + 0.5 });
      path.reverse();
      return path;
    }
    if (shut[cur] === gen) continue;
    shut[cur] = gen;
    SEARCH.tiles++;
    const cx = cur % W;
    const cy = (cur - cx) / W;
    const g0 = gs[cur]!;
    for (let k = 0; k < 16; k += 2) {
      const dx = steps[k]!;
      const dy = steps[k + 1]!;
      const nx = cx + dx;
      const ny = cy + dy;
      if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
      const nIdx = ny * W + nx;
      // (a closed tile is done with, whatever it costs: the cheapest test first)
      if (shut[nIdx] === gen) continue;
      const diagonal = dx !== 0 && dy !== 0;
      const g = g0 + (diagonal ? 1.4142 : 1) * costs[terrain[nIdx]!]!;
      if (seen[nIdx] === gen && g >= gs[nIdx]!) continue;
      // (no diagonal corner-cutting past blocked orthogonals)
      if (free) {
        if (free[nIdx] !== here || (mask !== null && (mask[nIdx]! & bit) === 0)) continue;
        if (diagonal && (free[cy * W + nx] === 0 || free[ny * W + cx] === 0)) continue;
      } else {
        if (!pass(nx, ny)) continue;
        if (diagonal && (!passable(w, cx + dx, cy, mc) || !passable(w, cx, cy + dy, mc))) continue;
      }
      seen[nIdx] = gen;
      gs[nIdx] = g;
      from[nIdx] = cur;
      push(g + h(nx, ny), nIdx);
    }
  }
  return null; // unreachable
}

/** Tiles per tick this unit moves at its current position. */
export function unitStepSpeed(w: World, u: Unit): number {
  return (UNITS[u.kind].speed / TICK_RATE) * speedMult(w, u.faction, u.kind) * terrainSpeed(w, u.x, u.y, moveClassOf(u.kind));
}

/** A goal at least this far off (tiles) may be reached along a teammate's route. */
const FOLLOW_FROM = 12;
/** …when that teammate is this close, joining its route this many tiles ahead of it. */
const FOLLOW_NEAR = 5;
const FOLLOW_AHEAD = 5;

/**
 * The way to (x, y) along the route of a teammate close by that is going
 * there already (ROUTES.md): a short search onto it, then the rest of it. A
 * wave sent across the map searches it once, not once per unit. Null: nobody
 * near is, or getting onto their route is a way round.
 */
function followRoute(w: World, u: Unit, x: number, y: number, mc: LandClass, slack: number): { path: { x: number; y: number }[]; goal: { x: number; y: number } } | null {
  let lead: Unit | null = null;
  let leadD = FOLLOW_NEAR;
  for (const o of unitsNear(w, u.x, u.y, FOLLOW_NEAR)) {
    if (o === u || o.faction !== u.faction || !o.path || !o.pathGoal || o.path.length < 2 * FOLLOW_AHEAD) continue;
    if (moveClassOf(o.kind) !== mc || hypot(o.pathGoal.x - x, o.pathGoal.y - y) > slack) continue;
    const d = hypot(o.x - u.x, o.y - u.y);
    if (d < leadD) {
      lead = o;
      leadD = d;
    }
  }
  if (!lead) return null;
  const on = lead.path![FOLLOW_AHEAD - 1]!;
  const { labels } = liveGround(w, mc);
  const label = (px: number, py: number) => (inBounds(w, Math.floor(px), Math.floor(py)) ? labels[Math.floor(py) * w.width + Math.floor(px)]! : 0);
  if (label(on.x, on.y) === 0 || label(on.x, on.y) !== label(u.x, u.y)) return null;
  const onto = findPath(w, u.x, u.y, on.x, on.y, mc, u.faction);
  // (a wall between them: the way onto its route would be a way round, or back past here)
  if (!onto || onto.length > 1.3 * hypot(on.x - u.x, on.y - u.y) + 2) return null;
  const rest = lead.path!.slice(FOLLOW_AHEAD);
  const beside = (p: { x: number; y: number }) => Math.abs(p.x - u.x) < 1.5 && Math.abs(p.y - u.y) < 1.5;
  if (rest.some((p) => beside(p) || onto.some((o, i) => i < onto.length - 1 && o.x === p.x && o.y === p.y))) return null;
  return { path: [...onto, ...rest], goal: { ...lead.pathGoal! } };
}

/**
 * Advance a unit one tick toward (x, y). Ground units follow an A* path
 * (computed/cached here); air units fly straight. Returns true on arrival.
 */
export function moveUnitToward(w: World, u: Unit, x: number, y: number): boolean {
  const mc = moveClassOf(u.kind);
  const speed = unitStepSpeed(w, u);
  if (mc === "air") {
    const d = hypot(x - u.x, y - u.y);
    if (d <= speed || (d <= CROWDED && d <= arrivalRadius(w, u, x, y))) {
      return true;
    }
    u.facing = atan2(x - u.x, -(y - u.y));
    const nx = u.x + ((x - u.x) / d) * speed;
    const ny = u.y + ((y - u.y) / d) * speed;
    if (!mayBeAt(w, u, nx, ny)) return true; // the ceasefire line: this far and no farther
    u.x = nx;
    u.y = ny;
    movedNear(w, u);
    return false;
  }

  // ground: (re)plan when the goal changed or the path is exhausted/blocked
  // (the farther off a target on the move, the more it may drift first: the way there is the same)
  const far = hypot(x - u.x, y - u.y);
  const slack = Math.max(0.6, Math.min(4, far / 6));
  if (!u.path || !u.pathGoal || hypot(u.pathGoal.x - x, u.pathGoal.y - y) > slack) {
    const along = far > FOLLOW_FROM ? followRoute(w, u, x, y, mc, slack) : null;
    u.path = along ? along.path : findPath(w, u.x, u.y, x, y, mc, u.faction);
    u.pathGoal = along ? along.goal : { x, y };
    if (!u.path) return true; // unreachable: give up (caller goes idle)
  }
  let wp = u.path[0];
  while (wp) {
    const off = hypot(wp.x - u.x, wp.y - u.y);
    if (off > CROWDED || off > (u.path.length > 1 ? WAYPOINT_DIST : arrivalRadius(w, u, wp.x, wp.y))) break;
    u.path.shift();
    wp = u.path[0];
  }
  if (!wp) {
    // (at the end of a route to where it was: the rest of the way next)
    const there = hypot(u.pathGoal.x - x, u.pathGoal.y - y) <= 0.6;
    u.path = null;
    u.pathGoal = null;
    return there;
  }
  if (!passable(w, Math.floor(wp.x), Math.floor(wp.y), mc)) {
    // world changed under the path (new building etc.) — replan next tick
    u.path = null;
    return false;
  }
  const d = hypot(wp.x - u.x, wp.y - u.y);
  const step = Math.min(speed, d);
  u.facing = atan2(wp.x - u.x, -(wp.y - u.y));
  u.x += ((wp.x - u.x) / d) * step;
  u.y += ((wp.y - u.y) / d) * step;
  movedNear(w, u);
  return false;
}

/** How close a unit needs to get to attack target `id` (a Goliath: its weapons still up that can hit it). */
function reachFor(w: World, u: Unit, id: number): number {
  if (!u.goliath) return UNITS[u.kind].range;
  const t = w.units.get(id);
  return goliathReachAt(u, t ? domainOf(t) : "ground");
}

/** The live label of the tile under a point (0: off the map, or nobody of this class can stand there). */
function stretchAt(w: World, labels: Int32Array, x: number, y: number): number {
  const tx = Math.floor(x);
  const ty = Math.floor(y);
  return inBounds(w, tx, ty) ? labels[ty * w.width + tx]! : 0;
}

/**
 * Is target `id` cut off from the ground `u` stands on right now (a walled
 * yard, the far shore)? A building is reached at the edge of its footprint.
 */
function cutOff(w: World, u: Unit, id: number, mc: LandClass): boolean {
  const { labels } = liveGround(w, mc);
  const here = stretchAt(w, labels, u.x, u.y);
  if (here === 0) return false; // (standing somewhere odd: don't second-guess)
  const b = w.buildings.get(id);
  if (!b) {
    const t = w.units.get(id);
    return !!t && domainOf(t) === "ground" && stretchAt(w, labels, t.x, t.y) !== here && !t.goliath;
  }
  const size = BUILDINGS[b.kind].size;
  for (let k = -1; k <= size; k++)
    for (const [x, y] of [[b.tx + k, b.ty - 1], [b.tx + k, b.ty + size], [b.tx - 1, b.ty + k], [b.tx + size, b.ty + k]] as const)
      if (stretchAt(w, labels, x, y) === here) return false;
  return true;
}

/**
 * Where to hit a target that is cut off (cutOff): the nearest tile of `u`'s
 * own ground in range of it, or null when there is none. The spot it is on
 * its way to already is kept while it will do.
 */
function firingSpot(w: World, u: Unit, id: number, p: { x: number; y: number }, mc: LandClass): { x: number; y: number } | null {
  const { labels } = liveGround(w, mc);
  const here = stretchAt(w, labels, u.x, u.y);
  const b = w.buildings.get(id);
  const size = b ? BUILDINGS[b.kind].size : 0;
  const range = reachFor(w, u, id) - FIRING_SLACK;
  const minRange = UNITS[u.kind].minRange ?? 0;
  const good = (x: number, y: number) => {
    const d = b ? distToFootprint(b.tx, b.ty, size, x, y) : hypot(x - p.x, y - p.y);
    return d <= range && d >= minRange && stretchAt(w, labels, x, y) === here && openTo(w, u.faction, x, y);
  };
  if (u.path && u.pathGoal && good(u.pathGoal.x, u.pathGoal.y)) return u.pathGoal;
  const q = QUARTER[u.faction];
  const [cx, cy] = frameTileOf(w, u.faction, p.x, p.y);
  const r = Math.ceil(range + size);
  let best: { x: number; y: number } | null = null;
  let bestD = Infinity;
  for (let i = -r; i <= r; i++)
    for (let j = -r; j <= r; j++) {
      const [dx, dy] = turnVec(q, j, i);
      const x = cx + dx + 0.5;
      const y = cy + dy + 0.5;
      const d = hypot(x - u.x, y - u.y);
      if (d < bestD && good(x, y)) {
        best = { x, y };
        bestD = d;
      }
    }
  return best;
}

/** Where to drive to reach a building: the nearest point of its footprint. */
export function approachPoint(
  w: World,
  u: Unit,
  targetId: number
): { x: number; y: number } | null {
  const t = w.units.get(targetId);
  if (t) return { x: t.x, y: t.y };
  const b = w.buildings.get(targetId);
  if (!b) return null;
  const size = BUILDINGS[b.kind].size;
  return {
    x: Math.max(b.tx + 0.5, Math.min(b.tx + size - 0.5, u.x)),
    y: Math.max(b.ty + 0.5, Math.min(b.ty + size - 0.5, u.y))
  };
}

/**
 * Where each ground vehicle stands. sim.ts takes this at the start of a tick,
 * before harvesting, combat or movement move anything, so separation can tell
 * a vehicle that drove this tick from a parked one.
 */
export function vehicleSpots(w: World): Map<number, { x: number; y: number }> {
  const out = new Map<number, { x: number; y: number }>();
  for (const u of w.units.values())
    if (UNITS[u.kind].domain === "ground" && !isInfantry(u.kind)) out.set(u.id, { x: u.x, y: u.y });
  return out;
}

/**
 * Per-tick movement for move / attack-move orders (combat may pause it),
 * then separation, then crushing: a Mastodon that drove this tick rolls over
 * the enemy squads under it (infantry.ts). `spots` is vehicleSpots from the
 * start of the tick (squads only step aside for a vehicle that drove).
 */
export function tickMovement(w: World, pausedIds: Set<number>, spots: Map<number, { x: number; y: number }> = new Map()): void {
  openNear(w); // (until it's closed, only moveUnitToward and nudge move anybody: near.ts)
  /** Where each crusher stood before it moved (to tell who actually drove). */
  const crushers: { u: Unit; x: number; y: number }[] = [];
  for (const u of w.units.values()) if (crushes(u.kind)) crushers.push({ u, x: u.x, y: u.y });
  for (const u of w.units.values()) {
    const o = u.order;
    if (pausedIds.has(u.id)) continue;
    if (!canWalk(u)) continue; // a Goliath digging in, anchored, packing up or on a lift (its order waits)
    if (o.type === "move" || o.type === "attackMove") {
      if (moveUnitToward(w, u, o.x, o.y)) u.order = { type: "idle" };
    } else if (o.type === "attack") {
      const p = approachPoint(w, u, o.targetId);
      if (!p) {
        u.order = { type: "idle" };
        continue;
      }
      const minRange = UNITS[u.kind].minRange ?? 0;
      const d = hypot(p.x - u.x, p.y - u.y);
      // (it waited at the ceasefire line, with nowhere to go: the line is open now)
      if (u.path?.length === 0 && openTo(w, u.faction, p.x, p.y)) u.path = null;
      const mc = moveClassOf(u.kind);
      const cut = mc !== "air" && cutOff(w, u, o.targetId, mc);
      const at = (cut && firingSpot(w, u, o.targetId, p, mc)) || p;
      if (minRange > 0 && d < minRange) {
        // artillery: back off out of minimum range instead of closing in
        const k = (minRange + 0.8) / Math.max(d, 0.01);
        moveUnitToward(w, u, p.x + (u.x - p.x) * k, p.y + (u.y - p.y) * k);
      } else if (!moveUnitToward(w, u, at.x, at.y)) {
        continue; // (on its way)
      } else if (!openTo(w, u.faction, p.x, p.y)) {
        // waiting at the ceasefire line, whatever its target stands on: it has arrived (no new search
        // every tick), and goes in when it's over
        u.path = [];
        u.pathGoal = { x: p.x, y: p.y };
      } else if (d > reachFor(w, u, o.targetId)) {
        // (combat pauses it once in range.) Got as close as the ground allows and still out of
        // range of a target across the water, or shut in by buildings: give it up, so the unit
        // fights what it can reach (the walls round it, say)
        const here = regionAt(w, Math.floor(u.x), Math.floor(u.y), mc);
        if (cut || (here && regionAt(w, Math.floor(p.x), Math.floor(p.y), mc) !== here)) {
          u.ignore = { id: o.targetId, until: w.tick + IGNORE_TICKS };
          u.order = { type: "idle" };
        }
      }
    }
  }
  const moved = crushers.filter((c) => c.u.x !== c.x || c.u.y !== c.y).map((c) => c.u);
  const driving = new Set<number>();
  for (const [id, p] of spots) {
    const u = w.units.get(id);
    if (u && (u.x !== p.x || u.y !== p.y)) driving.add(id);
  }
  separate(w, driving);
  if (moved.length > 0) tickCrush(w, moved);
  closeNear();
}

const KIND_INDEX: Record<string, number> = Object.fromEntries(Object.keys(UNITS).map((k, i) => [k, i]));

const WIDEST = Math.max(...Object.values(UNITS).map((s) => s.radius));
/** How far a unit may be pushed before its neighbours are looked up again (tiles). */
const SPARE = 1;
const placedByLift = (u: Unit): boolean => u.order.type === "lift" || isLifted(u);

/**
 * Gentle separation so same-domain units don't stack. Robot infantry give
 * way: a squad and a FRIENDLY vehicle that drove this tick (`driving`) part
 * by moving only the squad (it steps aside), and a squad and an ENEMY
 * vehicle don't part at all (tanks roll through squads — and Mastodons crush
 * them). Squads among themselves, vehicles among themselves, and a squad
 * and a PARKED friendly vehicle share the push as usual (a squad walking up
 * to one shoulders it aside, as a second vehicle would — else it would be
 * pinned there, short of its goal, for good).
 *
 * A dug-in Goliath (anchoring, anchored or packing up) is never pushed:
 * whatever it meets takes the whole push (its footprint is in the occupancy
 * grid, so paths already go round it). A walking one parts like any unit. A
 * Goliath on a lift and its Condors are placed by the lift (lift.ts), so
 * they sit separation out.
 */
function separate(w: World, driving: Set<number>): void {
  for (const a of w.units.values()) {
    if (placedByLift(a)) continue;
    // each pair once, in the world's order: every push moves somebody, so the order decides where all end up
    const reach = Math.max(1.2, UNITS[a.kind].radius + WIDEST) + SPARE;
    for (let from: Unit | null = a; from; ) {
      const { x, y } = a;
      const others = unitsNear(w, x, y, reach, from);
      from = null;
      for (const b of others) {
        part(w, a, b, driving);
        if (Math.abs(a.x - x) <= SPARE && Math.abs(a.y - y) <= SPARE) continue;
        from = b; // (pushed far enough to have met others: look again from here on)
        break;
      }
    }
  }
}

/** One pair of separate: push them apart when they stand too close. */
function part(w: World, a: Unit, b: Unit, driving: Set<number>): void {
  if (UNITS[b.kind].domain !== UNITS[a.kind].domain || placedByLift(b)) return;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const reach = Math.max(1.2, UNITS[a.kind].radius + UNITS[b.kind].radius);
  if (Math.abs(dx) > reach || Math.abs(dy) > reach) return;
  const ia = isInfantry(a.kind);
  const ib = isInfantry(b.kind);
  if (ia !== ib && !allied(w, a.faction, b.faction)) return; // enemy vehicle and squad: drive through
  const d = hypot(dx, dy);
  const minD = Math.max(0.7, UNITS[a.kind].radius + UNITS[b.kind].radius);
  if (d >= minD) return;
  const push = (minD - d) / 2;
  let ux: number;
  let uy: number;
  if (d < 1e-3) {
    // perfectly coincident (e.g. spawned at the same tile centre): no
    // direction to push along, so derive one deterministically — for a
    // side's own pair from kinds and the clock, turned 180° for red (a
    // quarter turn for green and purple), so mirror-image pairs split as
    // mirror images
    const angle =
      a.faction === b.faction
        ? ((KIND_INDEX[a.kind]! * 7 + KIND_INDEX[b.kind]! * 13 + w.tick) % 16) * (Math.PI / 8) +
          (a.faction === "red" ? Math.PI : a.faction === "green" ? Math.PI / 2 : a.faction === "purple" ? Math.PI * 1.5 : 0)
        : ((a.id * 7 + b.id * 13) % 16) * (Math.PI / 8);
    ux = sin(angle);
    uy = -cos(angle);
  } else {
    ux = dx / d;
    uy = dy / d;
  }
  const planted = (u: Unit) => !!u.goliath && !canWalk(u);
  if (planted(a) && planted(b)) return; // (two dug in never budge: their footprints can't overlap anyway)
  if (planted(a) !== planted(b)) {
    // a dug-in Goliath doesn't budge: the other takes the whole push
    if (planted(a)) nudge(w, b, ux * push * 2, uy * push * 2);
    else nudge(w, a, -ux * push * 2, -uy * push * 2);
    return;
  }
  if (ia !== ib && driving.has(ia ? b.id : a.id)) {
    // a squad steps aside for a friendly vehicle on the move: it takes the whole push
    const [veh, squad, sx, sy] = ia ? [b, a, -ux, -uy] : [a, b, ux, uy];
    const s = stepAside(veh, sx, sy);
    nudge(w, squad, s.x * push * 2, s.y * push * 2);
    return;
  }
  nudge(w, a, -ux * push, -uy * push);
  nudge(w, b, ux * push, uy * push);
}

/**
 * Which way a squad in a vehicle's way gives ground: straight away from it,
 * or — when it stands in front — sideways off the vehicle's line of travel,
 * to whichever side it is already on (dead ahead: the vehicle's right, which
 * turns with the vehicle, so mirror-image pairs part as mirror images).
 * (dx, dy) is the unit vector from the vehicle to the squad.
 */
function stepAside(v: Unit, dx: number, dy: number): { x: number; y: number } {
  const fx = sin(v.facing);
  const fy = -cos(v.facing);
  if (dx * fx + dy * fy <= 0) return { x: dx, y: dy }; // beside or behind it: just back off
  const rx = -fy; // the vehicle's right hand
  const ry = fx;
  const side = dx * rx + dy * ry;
  const s = side < -1e-6 ? -1 : 1;
  return { x: rx * s, y: ry * s };
}

/** Ground units keep this far (tiles) inside the map's edge (their models stand around the centre). */
const EDGE = 0.4;

function nudge(w: World, u: Unit, dx: number, dy: number): void {
  const m = UNITS[u.kind].domain === "air" ? 0.05 : EDGE;
  const nx = Math.min(w.width - m, Math.max(m, u.x + dx));
  const ny = Math.min(w.height - m, Math.max(m, u.y + dy));
  const mc = moveClassOf(u.kind);
  if (!passable(w, Math.floor(nx), Math.floor(ny), mc) || !mayBeAt(w, u, nx, ny)) return;
  // never across a corner into another region (a one-tile pocket of water, an island): A* can't
  // take that step back, so the unit would be stranded
  if (mc !== "air") {
    const from = regionAt(w, Math.floor(u.x), Math.floor(u.y), mc);
    if (from && regionAt(w, Math.floor(nx), Math.floor(ny), mc) !== from) return;
  }
  u.x = nx;
  u.y = ny;
  movedNear(w, u);
}

import { BUILDINGS } from "./balance";
import { setupObjectives, type UplinkDef } from "./objectives";
import { applyOpener, spawnStartUnits, type OpenerId } from "./openers";
import { Terrain, type Biome, type Faction, type Teams, type UnitKind, type World } from "./types";
import { createWorld, inBounds, regionLabels, setTerrain, spawnBuilding, spawnUnit, terrainAt } from "./world";
import { setupSurvival, type SurvivalOptions } from "./modes/survival";
import { applyMutators, applySpawnRank, bannedBy, makeRules, rulesOf, type MutatorId } from "./rules";
import { setupOp } from "./ops";
import { dropPoint, stowAboard } from "./transport";
import { setupLifeline } from "./lifeline";
import { nomadStart } from "./goliath";
import { armadaStart } from "./lift";
import { cos, hypot, sin } from "./fmath";
import { isRandomMapId, randomMapDef } from "./mapgen";
import { cleanTeams, sidesOf, FACTIONS, QUARTER, perSide, turnPoint, turnTile } from "./sides";

/**
 * Skirmish maps, in map-picker order (the classic Proving Grounds first, to
 * learn on). A 2-player map is point-symmetric (rotated 180° about the
 * centre), so both sides get identical terrain; a four-player map (`players:
 * 4`) is symmetric under a quarter turn, one side in each corner (sides.ts),
 * so all four do. Maps are painted
 * procedurally from a fixed seed with simple shape primitives — the same
 * definition feeds the simulation and (via tools/export-maps.ts) the
 * offline terrain renderer that paints the matching ground art.
 */

export interface MapDef {
  id: string;
  name: string;
  biome: Biome;
  size: number;
  /** One-line flavour for the map picker. */
  blurb: string;
  /** Blue HQ top-left tile; red is mirrored (on a four-player map every side's is blue's, turned). */
  hq: [number, number];
  /** Four sides, one per corner, the map symmetric under a quarter turn (default 2: blue and red). */
  players?: 2 | 4;
  seed: number;
  paint(p: Painter): void;
  /**
   * Capturable Uplink relays (objectives.ts), in tiles: each point and its
   * mirror image get one (a point at the exact centre is its own mirror).
   * An entry can carry its own rules: an island relay only infantry can take.
   */
  uplinks: UplinkDef[];
  /** Supply-drop sites (blue-side, tiles); every drop lands a crate at one and at its mirror. */
  dropSites: Pt[];
  /**
   * Units both sides start with on top of the classic harvester and Trooper
   * Squad (skirmish only). They join the rules' startUnits, so the AI plans
   * around them and Airborne doesn't hand out a second Condor; a Condor the
   * map gives is free (Unit.free).
   */
  startUnits?: UnitKind[];
  /** The starting Trooper Squad begins aboard the starting Condor. */
  squadAboard?: boolean;
  /** Islands only a Condor reaches: no buildings or Drop Pods off a side's home land (Rules.islands). */
  islands?: boolean;
  /** A side with no Condor gets a free one, with a squad if it's short (lifeline.ts). */
  lifeline?: boolean;
  /** HQ trickle on this map, scrap/s (default ECONOMY.hqTrickle). */
  hqTrickle?: number;
  /** Mutators that would break this map: left out of its matches, greyed out on the menu. */
  bannedMutators?: MutatorId[];
  /** Why they're banned, for the menu ("island Uplinks need Condors and infantry"). */
  banReason?: string;
  /** …or one for each, where they differ. */
  banReasons?: Partial<Record<MutatorId, string>>;
  /** Scrap and crystal in every field here, as a multiple of the usual. */
  fieldMult?: number;
  /** Multiplier on the army limit here (TROOP-LIMIT.md). */
  armyMult?: number;
  /** The Final Assault starts at this time, in seconds (final-assault.ts, CONTINENT.md). Default: never. */
  finalAssault?: number;
  /** Offered for Last Stand? (default yes) */
  lastStand?: boolean;
  /** Some of it stands a storey up, behind cliffs, with ramps to it (HIGH-GROUND.md). */
  high?: true;
  /** Career ★★ "win within" time on this map, in seconds (default STAR_SECS). */
  starSecs?: number;
  /** A generated map (mapgen.ts): its seed, layout and finished terrain grid. */
  random?: RandomMapInfo;
}

/** What mapgen.ts records about a generated map. */
export interface RandomMapInfo {
  /** The 32-bit seed it was grown from, and that seed as the short code players share. */
  seed: number;
  code: string;
  /** The layout archetype it rolled (mapgen.ts LAYOUTS), e.g. "crossing". */
  layout: string;
  /** The finished terrain (row-major size×size Terrain codes, HQ ground cleared), for runtime painting. */
  terrain: Uint8Array;
}

/** Why a mutator can't be played on this map (null: it can). */
export function mapBansMutator(def: MapDef, id: MutatorId): string | null {
  return def.bannedMutators?.includes(id) ? `Not on ${def.name}: ${def.banReasons?.[id] ?? def.banReason ?? "island Uplinks need Condors and infantry"}` : null;
}

// ---------------------------------------------------------------- noise ---

function hash(x: number, y: number, seed: number): number {
  let h = (x * 374761393 + y * 668265263 + seed * 1442695041) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** Smooth 2D value noise in [0, 1). */
export function valueNoise(x: number, y: number, seed: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const fx = x - xi;
  const fy = y - yi;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const a = hash(xi, yi, seed);
  const b = hash(xi + 1, yi, seed);
  const c = hash(xi, yi + 1, seed);
  const d = hash(xi + 1, yi + 1, seed);
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
}

// -------------------------------------------------------------- painter ---

type Pt = [number, number];

/** High land this near (tiles, centre to centre) to land well below it is cliff. */
const CLIFF = 1.5;
/** ...well below: under this level (a ramp's top runs into the high ground, no cliff between). */
const CLIFF_UNDER = 0.7;

/** Paints terrain shapes, always mirrored through the map centre (on a four-player map, copied a quarter turn at a time). */
export class Painter {
  /** `quarters`: a four-player map, every tile goes down four times, turned. */
  constructor(public w: World, public seed: number, private readonly quarters = false) {}

  /** How high each tile stands, 0 (the low land) to 1 (a storey up), in between on ramps; null while there's no high ground. */
  levels: Float32Array | null = null;
  /** The ramps' tiles: they're never cliff. */
  private ramps = new Set<number>();

  /** Set a tile's level, and its mirror's. */
  private level(tx: number, ty: number, v: number, ramp = false): void {
    const { width: W, height: H } = this.w;
    const L = (this.levels ??= new Float32Array(W * H));
    for (let q = 0; q < 4; q += this.quarters ? 1 : 2) {
      const [x, y] = turnTile(q, W, H, tx, ty);
      if (!inBounds(this.w, x, y)) continue;
      L[y * W + x] = v;
      if (ramp) this.ramps.add(y * W + x);
    }
  }

  /** High ground (HIGH-GROUND.md): a disc of land a storey up, its edge wobbling like a blob's. */
  raise(cx: number, cy: number, r: number, wobble = 0.15): void {
    const R = Math.ceil(r * (1 + wobble) + 1);
    for (let ty = Math.floor(cy - R); ty <= cy + R; ty++)
      for (let tx = Math.floor(cx - R); tx <= cx + R; tx++)
        if (hypot(tx + 0.5 - cx, ty + 0.5 - cy) <= r * (1 + wobble * 2 * this.n(tx, ty, 0.17))) this.level(tx, ty, 1);
  }

  /**
   * A straight ramp cut into high ground, from its foot at `low` (on the edge) up to its head at `high`:
   * a road up the middle, and rough ground beside it, which nothing can be built on. Raise the land first.
   */
  ramp(low: Pt, high: Pt, width: number): void {
    const len = hypot(high[0] - low[0], high[1] - low[1]);
    const ux = (high[0] - low[0]) / len;
    const uy = (high[1] - low[1]) / len;
    const R = Math.ceil(len + width);
    for (let ty = Math.floor(low[1] - R); ty <= low[1] + R; ty++)
      for (let tx = Math.floor(low[0] - R); tx <= low[0] + R; tx++) {
        const dx = tx + 0.5 - low[0];
        const dy = ty + 0.5 - low[1];
        const along = dx * ux + dy * uy;
        const aside = Math.abs(dy * ux - dx * uy);
        // (shoulders beside it from near the foot up, so its sides are cliffs even where the edge falls short)
        if (aside > width / 2 && aside <= width / 2 + CLIFF && along >= len / 8 && along <= len + 1 && !this.ramps.has(ty * this.w.width + tx)) this.level(tx, ty, 1);
        // (its foot opens onto low land, whatever the edge does there)
        if (aside > width / 2 || along < -3 || along > len) continue;
        this.level(tx, ty, Math.max(0, along / len), along >= 0);
        if (along >= 0) this.set(tx, ty, aside <= 1 ? Terrain.Road : Terrain.Rough);
      }
  }

  /** The cliffs: high land near land well below it turns to rock. Call it once, after everything else is painted. */
  cliffs(): void {
    const L = this.levels;
    if (!L) return;
    const { width: W, height: H } = this.w;
    const R = Math.ceil(CLIFF);
    for (let ty = 0; ty < H; ty++)
      for (let tx = 0; tx < W; tx++) {
        const i = ty * W + tx;
        if (L[i]! < 1 || this.ramps.has(i)) continue;
        let edge = false;
        for (let dy = -R; dy <= R && !edge; dy++)
          for (let dx = -R; dx <= R && !edge; dx++)
            edge = hypot(dx, dy) <= CLIFF && inBounds(this.w, tx + dx, ty + dy) && L[(ty + dy) * W + tx + dx]! < CLIFF_UNDER;
        if (edge) setTerrain(this.w, tx, ty, Terrain.Rock);
      }
  }

  private n(x: number, y: number, scale = 0.35): number {
    return valueNoise(x * scale, y * scale, this.seed) - 0.5;
  }

  /** Paint one tile and its mirror. `only` restricts which terrain may be overwritten. */
  set(tx: number, ty: number, t: Terrain, only?: Terrain[]): void {
    const { w } = this;
    if (this.quarters) {
      for (let q = 0; q < 4; q++) {
        const [x, y] = turnTile(q, w.width, w.height, tx, ty);
        if (!inBounds(w, x, y)) continue;
        if (only && !only.includes(terrainAt(w, x, y))) continue;
        setTerrain(w, x, y, t);
      }
      return;
    }
    for (const [x, y] of [
      [tx, ty],
      [w.width - 1 - tx, w.height - 1 - ty]
    ] as Pt[]) {
      if (!inBounds(w, x, y)) continue;
      if (only && !only.includes(terrainAt(w, x, y))) continue;
      setTerrain(w, x, y, t);
    }
  }

  /** Organic blob: a disc whose edge wobbles with noise. */
  blob(cx: number, cy: number, r: number, t: Terrain, wobble = 0.35, only?: Terrain[]): void {
    const R = Math.ceil(r * (1 + wobble) + 1);
    for (let ty = Math.floor(cy - R); ty <= cy + R; ty++)
      for (let tx = Math.floor(cx - R); tx <= cx + R; tx++) {
        const d = hypot(tx + 0.5 - cx, ty + 0.5 - cy);
        if (d <= r * (1 + wobble * 2 * this.n(tx, ty))) this.set(tx, ty, t, only);
      }
  }

  /** Thick, gently wobbling polyline (rivers, ridges, roads). */
  stroke(pts: Pt[], width: number, t: Terrain, wobble = 0.25, only?: Terrain[]): void {
    for (let i = 0; i < pts.length - 1; i++) {
      const [x0, y0] = pts[i]!;
      const [x1, y1] = pts[i + 1]!;
      const len = hypot(x1 - x0, y1 - y0);
      const steps = Math.ceil(len * 3);
      for (let s = 0; s <= steps; s++) {
        const x = x0 + ((x1 - x0) * s) / steps;
        const y = y0 + ((y1 - y0) * s) / steps;
        const r = (width / 2) * (1 + wobble * 2 * this.n(x * 1.7, y * 1.7));
        const R = Math.ceil(r + 1);
        for (let ty = Math.floor(y - R); ty <= y + R; ty++)
          for (let tx = Math.floor(x - R); tx <= x + R; tx++)
            if (hypot(tx + 0.5 - x, ty + 0.5 - y) <= r) this.set(tx, ty, t, only);
      }
    }
  }

  /** Axis-aligned rectangle (inclusive). */
  rect(x0: number, y0: number, x1: number, y1: number, t: Terrain, only?: Terrain[]): void {
    for (let ty = y0; ty <= y1; ty++) for (let tx = x0; tx <= x1; tx++) this.set(tx, ty, t, only);
  }

  /** Scatter small blobs of `t` with the given density over a region. */
  scatter(x0: number, y0: number, x1: number, y1: number, count: number, r: number, t: Terrain, only?: Terrain[]): void {
    for (let i = 0; i < count; i++) {
      const x = x0 + hash(i, 17, this.seed) * (x1 - x0);
      const y = y0 + hash(i, 91, this.seed) * (y1 - y0);
      this.blob(x, y, r * (0.6 + hash(i, 5, this.seed) * 0.8), t, 0.4, only);
    }
  }
}

const G = Terrain.Ground;
const OPEN = [Terrain.Ground, Terrain.Rough, Terrain.Forest];
const LAND = [Terrain.Ground, Terrain.Rough, Terrain.Forest, Terrain.Rock];

// ------------------------------------------------------------------ maps ---

export const MAPS: MapDef[] = [
  {
    id: "proving-grounds",
    name: "Proving Grounds",
    biome: "temperate",
    size: 48,
    blurb: "The classic: rock ridges, one contested field. Learn the ropes here.",
    hq: [4, 40],
    seed: 5,
    uplinks: [[35.5, 35.5]], // the open corners either side of the ridge
    dropSites: [[20.5, 28.5], [30.5, 30.5], [8.5, 22.5]], // below the ridge gap, the south shoulder, the west flank
    paint() {
      /* painted by createClassicTerrain (kept tile-exact for the test suite) */
    }
  },
  {
    id: "riverlands",
    name: "Riverlands",
    biome: "temperate",
    size: 56,
    blurb: "A wide river splits the valley. One bridge, two muddy fords.",
    hq: [4, 48],
    seed: 11,
    uplinks: [[28, 28], [45.5, 45.5]], // the bridge at the centre and the two fords
    dropSites: [[24.5, 33.5], [16.5, 21.5], [34.5, 44.5]], // the bridgehead, the west bank by the ford, the south expansion
    paint(p) {
      // meandering river from the NW corner to the centre (mirrored to SE)
      const river: Pt[] = [[-2, 1], [5, 6], [11, 13], [17, 16], [23, 23], [28, 28]];
      p.stroke(river, 4.2, Terrain.Water, 0.2);
      // banks: reeds and mud along the water, woods behind
      p.stroke(river, 7, Terrain.Rough, 0.35, [G]);
      p.blob(12, 27, 3.4, Terrain.Forest, 0.45, OPEN);
      p.blob(27, 42, 3.8, Terrain.Forest, 0.45, OPEN);
      p.blob(3, 21, 3, Terrain.Forest, 0.45, OPEN);
      p.blob(39, 51, 3.2, Terrain.Forest, 0.45, OPEN);
      p.blob(18, 52, 2.2, Terrain.Forest, 0.45, OPEN);
      // rocky outcrops shaping the approaches
      p.blob(21, 45, 2.2, Terrain.Rock, 0.4, OPEN);
      p.blob(8, 33, 1.6, Terrain.Rock, 0.4, OPEN);
      p.blob(33, 35, 1.8, Terrain.Rock, 0.3, OPEN);
      // crossings: a stone bridge at the centre, shallow fords near the ends
      p.stroke([[23, 32], [32, 23]], 2.2, Terrain.Bridge, 0, [Terrain.Water]);
      p.stroke([[23, 32], [32, 23]], 2.2, Terrain.Road, 0, [G, Terrain.Rough, Terrain.Forest]);
      p.stroke([[8, 14], [13, 9]], 3, Terrain.Shallows, 0.1, [Terrain.Water]);
      // roads from each HQ to the bridge
      p.stroke([[6, 49], [11, 46], [16, 40], [21, 35], [23.5, 32]], 2, Terrain.Road, 0, OPEN);
      // resources: home field, natural expansion, contested crystals
      p.blob(13, 44, 2.1, Terrain.Scrap, 0.25);
      p.blob(5, 36, 1.7, Terrain.Scrap, 0.25);
      p.blob(19, 30, 1.5, Terrain.Crystal, 0.2);
      p.blob(34, 46, 1.6, Terrain.Scrap, 0.25);
    }
  },
  {
    id: "dune-sea",
    name: "Dune Sea",
    biome: "desert",
    size: 56,
    blurb: "Open sands between towering mesas. Three lanes, rich wrecks.",
    hq: [4, 48],
    seed: 23,
    uplinks: [[41.5, 41.5]], // out on the two open flanks (the oasis holds the centre)
    dropSites: [[24.5, 31.5], [31.5, 36.5], [22.5, 35.5]], // the oasis approaches and the near crystals
    paint(p) {
      // two great mesas flank the central corridor
      p.blob(17, 23, 6.2, Terrain.Rough, 0.3, [G]);
      p.blob(17, 23, 4.8, Terrain.Rock, 0.3);
      p.blob(9, 13, 3, Terrain.Rough, 0.3, [G]);
      p.blob(9, 13, 2, Terrain.Rock, 0.35);
      p.blob(25, 45, 2.6, Terrain.Rough, 0.3, [G]);
      p.blob(25, 45, 1.7, Terrain.Rock, 0.35);
      // oases: a central pool with palms, and corner springs
      p.blob(27.5, 27.5, 3.6, Terrain.Forest, 0.3, [G, Terrain.Rough]);
      p.blob(27.5, 27.5, 2.1, Terrain.Water, 0.2);
      p.blob(4, 4, 3.2, Terrain.Forest, 0.35, [G]);
      p.blob(3, 3, 2, Terrain.Water, 0.3);
      // dusty tracks along the central corridor, swinging round the oasis
      p.stroke([[6, 49], [12, 44], [18, 38], [22, 34], [25, 32.5], [31, 31]], 2, Terrain.Road, 0, OPEN);
      // resources
      p.blob(13, 44, 2.1, Terrain.Scrap, 0.25);
      p.blob(4, 35, 1.8, Terrain.Scrap, 0.25);
      p.blob(8, 24, 1.5, Terrain.Scrap, 0.25);
      p.blob(22, 35, 1.5, Terrain.Crystal, 0.2);
      p.blob(34, 44, 1.5, Terrain.Crystal, 0.2);
      // scree fields slow the flanks
      p.scatter(30, 36, 50, 54, 5, 1.6, Terrain.Rough, [G]);
    }
  },
  {
    id: "frostbite",
    name: "Frostbite",
    biome: "arctic",
    size: 48,
    blurb: "A frozen sea in the middle. Short, brutal and hover-friendly.",
    hq: [4, 40],
    seed: 37,
    uplinks: [[35.5, 35.5]], // the two lanes around the frozen sea, by the lane crystals
    dropSites: [[9.5, 13.5], [29.5, 35.5], [12.5, 22.5]], // a lane crystal, the south lane, the western shallows
    paint(p) {
      // central icy sea — ground armies must skirt it
      p.blob(23.5, 23.5, 9.5, Terrain.Water, 0.18);
      p.blob(23.5, 23.5, 11.5, Terrain.Shallows, 0.2, [G]);
      // snowy pine woods
      p.blob(15, 38, 2.4, Terrain.Forest, 0.4, OPEN);
      p.blob(5, 26, 3, Terrain.Forest, 0.45, OPEN);
      p.blob(26, 44, 2.6, Terrain.Forest, 0.45, OPEN);
      p.blob(2, 12, 2.4, Terrain.Forest, 0.45, OPEN);
      // ridges near the bases
      p.stroke([[12, 30], [9, 31], [7, 33]], 1.8, Terrain.Rock, 0.3, OPEN);
      p.blob(34, 41, 1.8, Terrain.Rock, 0.4, OPEN);
      // slush in the lanes
      p.blob(8, 8, 3, Terrain.Rough, 0.4, [G]);
      p.blob(20, 42, 2, Terrain.Rough, 0.4, [G]);
      // plowed road
      p.stroke([[6, 41], [11, 42], [18, 43], [24, 44]], 1.8, Terrain.Road, 0, OPEN);
      // resources: home field, contested crystal in each lane
      p.blob(11, 36, 2, Terrain.Scrap, 0.25);
      p.blob(9, 9, 1.6, Terrain.Crystal, 0.2);
      p.blob(3, 31, 1.4, Terrain.Scrap, 0.25);
    }
  },
  {
    id: "ashlands",
    name: "Ashlands",
    biome: "volcanic",
    size: 64,
    blurb: "Lava rivers carve three plateaus. Bridges are choke points; air rules.",
    hq: [5, 55],
    seed: 53,
    uplinks: [[44.5, 44.5]], // the outer plateaus, past the bridges
    dropSites: [[27.5, 33.5], [12.5, 30.5], [32.5, 40.5]], // the central plateau, the west plateau, below the south bridge
    paint(p) {
      // a lava river between the blue plateau and the central one (mirrored)
      const lava: Pt[] = [[-2, 12], [8, 21], [16, 27], [26, 38], [36, 46], [44, 55], [52, 66]];
      p.stroke(lava, 3.6, Terrain.Water, 0.25);
      p.stroke(lava, 6.5, Terrain.Rough, 0.4, [G]);
      // metal bridges across
      p.stroke([[9, 26], [14, 21]], 2.2, Terrain.Bridge, 0, [Terrain.Water]);
      p.stroke([[9, 26], [14, 21]], 2.2, Terrain.Road, 0, OPEN);
      p.stroke([[30, 47], [35, 42]], 2.2, Terrain.Bridge, 0, [Terrain.Water]);
      p.stroke([[30, 47], [35, 42]], 2.2, Terrain.Road, 0, OPEN);
      // plated roads from the HQ to both bridges
      p.stroke([[7, 56], [10, 48], [11, 36], [11.5, 24]], 2, Terrain.Road, 0, OPEN);
      p.stroke([[8, 57], [18, 53], [28, 50], [32, 45]], 2, Terrain.Road, 0, OPEN);
      // obsidian spires and dead woods
      p.blob(20, 58, 2.2, Terrain.Rock, 0.4, OPEN);
      p.blob(3, 42, 2.4, Terrain.Rock, 0.4, OPEN);
      p.blob(31.5, 31.5, 2.2, Terrain.Rock, 0.3, OPEN);
      p.blob(22, 31, 2.4, Terrain.Forest, 0.45, OPEN);
      p.blob(16, 44, 2.8, Terrain.Forest, 0.45, OPEN);
      p.blob(4, 5, 3, Terrain.Forest, 0.45, OPEN);
      // resources: home, safe expansion, contested crystal on the centre plateau
      p.blob(14, 51, 2.2, Terrain.Scrap, 0.25);
      p.blob(4, 32, 1.8, Terrain.Scrap, 0.25);
      p.blob(24, 24, 1.6, Terrain.Crystal, 0.2, LAND);
      p.blob(17, 12, 1.8, Terrain.Scrap, 0.25, LAND);
    }
  },
  {
    id: "blackwood",
    name: "Blackwood",
    biome: "temperate",
    size: 84,
    hq: [6, 74],
    seed: 131,
    starSecs: 720,
    blurb: "Deep woods, a few roads. Tanks keep to the tracks; squads come through the trees.",
    uplinks: [[42, 42], [17, 18]],
    dropSites: [[27.5, 42.5], [33.5, 72.5], [13.5, 33.5]],
    paint(p) {
      p.rect(0, 0, 83, 83, Terrain.Forest);
      const glade = (x: number, y: number, r: number, w = 0.22) => p.blob(x, y, r, G, w, [Terrain.Forest]);
      const track = (pts: Pt[], w = 4.6) => {
        p.stroke(pts, w, G, 0.3, [Terrain.Forest]);
        p.stroke(pts, 1.9, Terrain.Road, 0, OPEN);
      };
      // the base, its two expansions, the corner glades and the heart of the wood
      glade(11, 73, 12); glade(33, 73, 7.5); glade(11, 49, 7.5); glade(17, 18, 8); glade(27, 43, 6); glade(42, 42, 9, 0.15);
      // the straight way, through two glades to the centre
      track([[15, 68], [21, 60], [24, 52], [27, 44], [34, 42], [42, 42]]);
      // the western way: past an expansion to the corner glade, then along the top to red's expansion
      track([[9, 70], [10, 60], [11, 49], [14, 34], [17, 19], [33, 13], [51, 11]]);
      // to the southern expansion, and a short cut from it to the straight way
      track([[13, 76], [24, 76], [33, 73]]); track([[33, 70], [32, 60], [28, 50], [27, 45]], 3.8);
      // a cross track between the two expansions' ways
      track([[12, 46], [20, 43], [27, 43]], 3.6);
      // standing stones, pools and mud in the clearings
      p.blob(38.5, 38.5, 1.5, Terrain.Rock, 0.4, OPEN);
      p.blob(20, 14, 1.6, Terrain.Rock, 0.4, OPEN);
      p.blob(37, 69, 1.3, Terrain.Rock, 0.4, OPEN);
      p.blob(21, 32, 3, Terrain.Water, 0.3, [Terrain.Forest]);
      p.blob(40, 60, 2.6, Terrain.Water, 0.3, [Terrain.Forest]);
      p.blob(31, 46, 1.6, Terrain.Rough, 0.4, [G]);
      p.blob(14, 52, 1.8, Terrain.Rough, 0.4, [G]);
      p.blob(17, 68, 2.1, Terrain.Scrap, 0.25);
      p.blob(35, 75, 2, Terrain.Scrap, 0.25);
      p.blob(8, 48, 1.9, Terrain.Scrap, 0.25);
      p.blob(26, 38.5, 1.7, Terrain.Crystal, 0.2, LAND);
      p.blob(19, 79, 1.8, Terrain.Scrap, 0.25);
      p.blob(14, 15, 1.9, Terrain.Scrap, 0.25);
    }
  },
  {
    id: "highgate",
    name: "Highgate",
    biome: "desert",
    size: 84,
    hq: [6, 74],
    seed: 157,
    starSecs: 720,
    blurb: "Walled bases with two gates each. The crystals are outside.",
    uplinks: [[42, 42], [20, 21]],
    dropSites: [[30.5, 47.5], [16.5, 36.5], [47.5, 66.5]],
    paint(p) {
      // the great wall round the base, scree at its foot, and its two gates
      const wall: Pt[] = [[-2, 47], [9, 47], [19, 50], [28, 56], [34, 65], [36, 75], [36, 86]];
      p.stroke(wall, 7, Terrain.Rough, 0.3, [G]);
      p.stroke(wall, 4.4, Terrain.Rock, 0.28, OPEN);
      p.stroke([[14, 54], [14, 42]], 6.5, G, 0, LAND);
      p.stroke([[29, 71], [42, 71]], 6.5, G, 0, LAND);
      // mesas out in the sands: one before each gate, a pair guarding the middle
      for (const [x, y, r] of [[22, 37, 3.4], [47, 60, 3.2], [7, 30, 2.6], [33, 33, 2.8], [30, 10, 3.2], [13, 8, 2.2]] as const) {
        p.blob(x, y, r + 1.3, Terrain.Rough, 0.3, [G]);
        p.blob(x, y, r, Terrain.Rock, 0.3, OPEN);
      }
      // palms round two springs
      p.blob(4, 14, 3.4, Terrain.Forest, 0.35, [G]);
      p.blob(3, 13, 1.8, Terrain.Water, 0.3);
      p.blob(40, 52, 2.2, Terrain.Forest, 0.4, [G]);
      // roads: out of each gate, and on to the middle
      p.stroke([[9, 72], [13, 62], [14, 50], [15, 42], [23, 44], [33, 43], [42, 42]], 2, Terrain.Road, 0, OPEN);
      p.stroke([[11, 76], [22, 73], [33, 71], [41, 70], [42, 60], [42.5, 50], [42, 42]], 2, Terrain.Road, 0, OPEN);
      // two fields inside the walls; the rest, and every crystal, outside
      p.blob(17, 67, 2.2, Terrain.Scrap, 0.25);
      p.blob(25, 79, 2, Terrain.Scrap, 0.25);
      p.blob(8, 38, 1.9, Terrain.Scrap, 0.25);
      p.blob(36, 48, 1.9, Terrain.Crystal, 0.2, LAND);
      p.blob(20, 14, 1.8, Terrain.Crystal, 0.2, LAND);
      p.scatter(24, 20, 50, 34, 4, 1.5, Terrain.Rough, [G]);
    }
  },
  {
    id: "whitecliff",
    name: "Whitecliff",
    biome: "arctic",
    size: 80,
    hq: [6, 70],
    high: true,
    seed: 211,
    starSecs: 720,
    blurb: "Bases up on the cliffs, two ramps each. The riches lie down in the valley.",
    uplinks: [[40, 40], [21, 24]],
    dropSites: [[33.5, 46.5], [12.5, 35.5], [45.5, 65.5]],
    paint(p) {
      // the base's cliff top, and a shelf of high ground in the corner that's nobody's
      p.raise(9, 71, 26, 0.12);
      p.raise(11, 11, 10.5, 0.14);
      // two ways down from the base, one from the shelf
      p.ramp([13, 43.5], [13, 52.5], 7);
      p.ramp([36.5, 67], [27.5, 67], 7);
      p.ramp([19.5, 19.5], [13.5, 13.5], 6);
      // a frozen stream winds down the valley, forded in the middle and bridged on the way to each shelf
      const stream: Pt[] = [[-2, 27], [8, 28], [17, 31], [25, 32.5], [32, 36], [40, 40]];
      p.stroke(stream, 5.6, Terrain.Rough, 0.35, [G]);
      p.stroke(stream, 2.8, Terrain.Water, 0.2, [G, Terrain.Rough]);
      p.blob(40, 40, 5.5, G, 0.12, [Terrain.Rough, Terrain.Water]);
      p.stroke([[29, 38], [33, 33]], 3.4, Terrain.Shallows, 0.1, [Terrain.Water]);
      p.stroke([[16, 26], [15, 36]], 2.4, Terrain.Bridge, 0, [Terrain.Water]);
      // pines and stones down in the valley, a few pines up on the tops
      p.blob(24, 40, 2.8, Terrain.Forest, 0.45, OPEN);
      p.blob(5, 36, 2.4, Terrain.Forest, 0.45, OPEN);
      p.blob(43, 55, 2.6, Terrain.Forest, 0.45, OPEN);
      p.blob(52, 74, 2.8, Terrain.Forest, 0.45, OPEN);
      p.blob(3, 57, 2.2, Terrain.Forest, 0.4, [G]);
      p.blob(22, 76, 2, Terrain.Forest, 0.4, [G]);
      p.blob(34, 24, 2, Terrain.Rock, 0.4, OPEN);
      p.blob(32, 52, 1.8, Terrain.Rock, 0.4, OPEN);
      p.blob(46, 68, 1.7, Terrain.Rock, 0.35, OPEN);
      // roads: down each ramp and on to the middle; to the shelf over the bridge
      p.stroke([[9, 68], [13, 60], [13, 52]], 2, Terrain.Road, 0, [G]);
      p.stroke([[11, 71], [20, 68], [28, 67]], 2, Terrain.Road, 0, [G]);
      p.stroke([[13, 44], [14.5, 37], [16, 26], [19.5, 19.5]], 2, Terrain.Road, 0, OPEN);
      p.stroke([[14, 39], [22, 45], [31, 44], [40, 40]], 2, Terrain.Road, 0, OPEN);
      p.stroke([[36, 67], [41, 62], [39, 52], [40, 40]], 2, Terrain.Road, 0, OPEN);
      // a home field and a smaller one up top; the shelf's; the rest, and the crystals, down below
      p.blob(16, 77, 2.2, Terrain.Scrap, 0.25);
      p.blob(5, 61, 1.8, Terrain.Scrap, 0.25);
      p.blob(8, 8, 2, Terrain.Scrap, 0.25);
      p.blob(26, 48, 2, Terrain.Scrap, 0.25);
      p.blob(50, 63, 1.8, Terrain.Scrap, 0.25);
      p.blob(30, 40.5, 1.8, Terrain.Crystal, 0.2, LAND);
    }
  },
  {
    id: "tableland",
    name: "Tableland",
    biome: "desert",
    size: 80,
    hq: [6, 70],
    high: true,
    seed: 223,
    starSecs: 720,
    blurb: "One great mesa between you. Hold the top, or go the long way round.",
    uplinks: [[40, 40], [11, 12]],
    dropSites: [[35.5, 44.5], [10.5, 30.5], [28.5, 60.5]],
    paint(p) {
      // the mesa: long across the way between the bases
      p.raise(40, 40, 15, 0.14);
      p.raise(29, 29, 9.5, 0.16);
      p.raise(23.5, 24.5, 6.5, 0.18);
      // two ramps up it for each side
      p.ramp([21, 41], [30.5, 38], 7);
      p.ramp([37.5, 58], [39, 48], 7);
      // scree at its foot and lone rocks out in the sands
      p.scatter(8, 38, 34, 62, 5, 1.6, Terrain.Rough, [G]);
      for (const [x, y, r] of [[14, 40, 2.2], [27, 53, 2.6], [45, 67, 2.2], [6, 24, 2], [24, 8, 2.4]] as const) {
        p.blob(x, y, r + 1.2, Terrain.Rough, 0.3, [G]);
        p.blob(x, y, r, Terrain.Rock, 0.3, [G, Terrain.Rough]);
      }
      // palms round a spring by each base, a few on the far flank
      p.blob(27, 73, 3.2, Terrain.Forest, 0.35, [G]);
      p.blob(28, 74, 1.7, Terrain.Water, 0.3, [G, Terrain.Forest]);
      p.blob(3, 47, 2.4, Terrain.Forest, 0.4, [G]);
      p.blob(14, 5, 2.2, Terrain.Forest, 0.4, [G]);
      // roads: up each ramp to the middle, and round the mesa's end
      p.stroke([[9, 68], [12, 57], [16, 46], [21, 41]], 2, Terrain.Road, 0, OPEN);
      p.stroke([[11, 71], [22, 67], [33, 63], [37.5, 58]], 2, Terrain.Road, 0, OPEN);
      p.stroke([[30, 38], [35, 38.5], [40, 40]], 2, Terrain.Road, 0, [G]);
      p.stroke([[39, 48.5], [39.5, 44], [40, 40]], 2, Terrain.Road, 0, [G]);
      p.stroke([[14, 51], [9, 40], [10, 26], [11, 12], [22, 13], [36, 9], [48, 10.5], [58, 10], [68, 8]], 2, Terrain.Road, 0, OPEN);
      // a home field, one more near the base, one out on the flank; the crystals up on the mesa
      p.blob(17, 66, 2.2, Terrain.Scrap, 0.25);
      p.blob(19, 76, 1.9, Terrain.Scrap, 0.25);
      p.blob(5, 34, 2, Terrain.Scrap, 0.25);
      p.blob(44, 74, 2, Terrain.Scrap, 0.25);
      p.blob(33, 32, 1.9, Terrain.Crystal, 0.2, LAND);
      p.blob(44, 36, 1.5, Terrain.Scrap, 0.2, LAND);
    }
  },
  {
    id: "compass-rose",
    name: "Compass Rose",
    biome: "arctic",
    size: 72,
    blurb: "Four players, one in each corner. Frozen streams split the quadrants.",
    // blue's corner, bottom left; green's top left, red's top right, purple's bottom right (sides.ts)
    hq: [5, 64],
    players: 4,
    seed: 89,
    // painted in blue's quarter (bottom left); the Painter turns every stroke onto the other three.
    // Each relay is copied four ways: the centre one is its own copy (one relay), and each bridge's
    // sits between two neighbours (this one between blue and green, its copies round the compass)
    uplinks: [[36, 36], [18, 34.5]],
    dropSites: [[24.5, 50.5], [30.5, 40.5], [10.5, 41.5]], // mid-quarter, the gap to the centre, by the ford
    lastStand: false,
    bannedMutators: ["robotlove"],
    banReason: "Robot Love needs exactly two sides",
    starSecs: 900,
    paint(p) {
      // a frozen stream in from the west edge's midpoint (blue's and green's border): its copies
      // run in from the other three edges, offset like a pinwheel, and stop short of the centre
      const stream: Pt[] = [[-2, 33], [6, 34.5], [13, 33.6], [20, 34.6], [26, 34.4], [29.6, 35.6]];
      p.stroke(stream, 3.4, Terrain.Water, 0.2);
      p.stroke(stream, 6.2, Terrain.Rough, 0.35, [G]);
      // the centre: an open plateau (the relay), slush round it, four rich crystals
      p.blob(36, 36, 5.2, G, 0.15, [Terrain.Rough]);
      p.blob(36, 36, 9.5, Terrain.Rough, 0.3, [G]);
      p.blob(36, 36, 6.5, G, 0.12, [Terrain.Rough]);
      p.rect(33, 38, 33, 38, Terrain.Crystal);
      // crossings: a timber bridge mid-stream, a shallow ford out by the edge
      p.stroke([[18, 30], [18, 39]], 2.2, Terrain.Bridge, 0, [Terrain.Water]);
      p.stroke([[18, 30], [18, 39]], 2.2, Terrain.Road, 0, [G, Terrain.Rough, Terrain.Forest]);
      p.stroke([[5, 30.5], [5, 38.5]], 3, Terrain.Shallows, 0.1, [Terrain.Water]);
      // snowy pine woods and rock outcrops shaping the approaches
      p.blob(21, 57, 2.6, Terrain.Forest, 0.45, OPEN);
      p.blob(10, 49.5, 2.2, Terrain.Forest, 0.45, OPEN);
      p.blob(30, 63, 2.3, Terrain.Forest, 0.45, OPEN);
      p.blob(25.5, 41.5, 1.7, Terrain.Forest, 0.4, OPEN);
      p.blob(2.5, 60, 2, Terrain.Forest, 0.45, OPEN);
      p.blob(17, 45.5, 1.8, Terrain.Rock, 0.4, OPEN);
      p.blob(28.5, 53.5, 1.7, Terrain.Rock, 0.35, OPEN);
      p.blob(13.5, 68.5, 1.3, Terrain.Rock, 0.4, OPEN);
      p.scatter(20, 44, 32, 52, 3, 1.3, Terrain.Rough, [G]);
      // plowed roads from the HQ to the bridge and toward the centre
      p.stroke([[8, 63], [12, 56], [16, 47], [18, 39]], 1.8, Terrain.Road, 0, OPEN);
      p.stroke([[9, 65], [18, 57], [25, 49.5], [30.5, 42.5]], 1.8, Terrain.Road, 0, OPEN);
      // resources: a home field, a second one out by the ford, contested crystals toward the centre
      p.blob(14, 60, 2.1, Terrain.Scrap, 0.25);
      p.blob(6, 45, 1.8, Terrain.Scrap, 0.25);
      p.blob(24.5, 45.5, 1.4, Terrain.Crystal, 0.2);
    }
  },
  {
    id: "ring-of-fire",
    name: "Ring of Fire",
    biome: "volcanic",
    size: 88,
    hq: [6, 78],
    players: 4,
    seed: 173,
    starSecs: 900,
    blurb: "Four players round a lake of lava. Four bridges lead to the riches on its island.",
    uplinks: [[44, 44], [16.5, 44.5]],
    dropSites: [[29.5, 58.5], [36.5, 66.5], [14.5, 55.5]],
    lastStand: false,
    bannedMutators: ["robotlove"],
    banReason: "Robot Love needs exactly two sides",
    paint(p) {
      const C = 44;
      // blue's quarter of a circle round the lake (from due south to due west; the Painter turns it onto the rest)
      const ring = (r: number): Pt[] =>
        Array.from({ length: 9 }, (_, i): Pt => {
          const a = Math.PI / 2 + (i / 8) * (Math.PI / 2);
          return [C + r * cos(a), C + r * sin(a)];
        });
      // the lake, its scorched shore, the island
      p.blob(C, C, 17.5, Terrain.Rough, 0.2, [G]);
      p.blob(C, C, 15.5, Terrain.Water, 0.14);
      p.blob(C, C, 7, G, 0.12, [Terrain.Water]);
      // a tongue of lava in from each edge, bridged out by the rim
      p.stroke([[-2, 44], [5, 45], [11, 43.8]], 3.6, Terrain.Water, 0.25);
      p.stroke([[-2, 44], [5, 45], [11, 43.8]], 6, Terrain.Rough, 0.35, [G]);
      p.stroke([[5, 40.5], [5, 49.5]], 2.4, Terrain.Bridge, 0, [Terrain.Water]);
      p.stroke([[5, 40], [5, 50]], 2, Terrain.Road, 0, OPEN);
      // the bridge to the island, the ring road, and the road home
      p.stroke([[44, 61.5], [44, 49]], 2.6, Terrain.Bridge, 0, [Terrain.Water]);
      p.stroke([[44, 64], [44, 47.5]], 2, Terrain.Road, 0, OPEN);
      p.stroke(ring(20.5), 2.2, Terrain.Road, 0, OPEN);
      p.stroke([[11, 77], [19, 69], [26, 62], [29.5, 58.5]], 2, Terrain.Road, 0, OPEN);
      p.stroke([[8, 74], [6, 62], [5, 50]], 2, Terrain.Road, 0, OPEN);
      // obsidian spires and dead woods
      p.blob(22, 56, 2.2, Terrain.Rock, 0.4, OPEN);
      p.blob(34, 72, 2.4, Terrain.Rock, 0.4, OPEN);
      p.blob(12, 62, 2, Terrain.Rock, 0.4, OPEN);
      p.blob(27, 77, 3, Terrain.Forest, 0.45, OPEN);
      p.blob(3, 66, 2.4, Terrain.Forest, 0.45, OPEN);
      p.blob(17, 51, 2.2, Terrain.Forest, 0.4, OPEN);
      // home, an expansion each side, riches on the island
      p.blob(17, 75, 2.2, Terrain.Scrap, 0.25);
      p.blob(9, 56, 1.9, Terrain.Scrap, 0.25);
      p.blob(38, 80, 1.9, Terrain.Scrap, 0.25);
      p.blob(26, 66, 1.4, Terrain.Crystal, 0.2, LAND);
      p.rect(40, 47, 41, 48, Terrain.Crystal);
    }
  },
  {
    id: "continent",
    name: "Continent",
    biome: "temperate",
    size: 250,
    hq: [22, 222],
    players: 4,
    seed: 211,
    starSecs: 3000,
    blurb: "Four nations, a long march apart. From 40:00 the Final Assault: attacks hit buildings harder every minute.",
    uplinks: [[125, 125], [52, 125]],
    dropSites: [[90.5, 160.5], [50.5, 160.5], [90.5, 205.5]],
    lastStand: false,
    // (what makes its matches end, in 45 to 60 minutes: CONTINENT.md)
    fieldMult: 0.3,
    armyMult: 2,
    finalAssault: 2400,
    bannedMutators: ["robotlove", "richfields", "ludicrous"],
    banReasons: {
      robotlove: "Robot Love needs exactly two sides",
      richfields: "its fields are set so that long matches end",
      ludicrous: "its fields are set so that long matches end"
    },
    paint(p) {
      // a great river in from each edge's middle, with three crossings
      const river: Pt[] = [[-2, 120], [18, 126], [40, 121], [62, 128], [84, 122], [98, 126]];
      p.stroke(river, 8, Terrain.Water, 0.25);
      p.stroke(river, 13, Terrain.Rough, 0.35, [G]);
      for (const x of [30, 74]) { p.stroke([[x, 112], [x, 138]], 3, Terrain.Bridge, 0, [Terrain.Water]); p.stroke([[x, 110], [x, 140]], 2.4, Terrain.Road, 0, OPEN); }
      p.stroke([[52, 112], [52, 138]], 8, Terrain.Shallows, 0.1, [Terrain.Water]);
      // the heartland: a ring of mountains broken by four passes, riches inside
      p.blob(125, 125, 34, Terrain.Rough, 0.2, [G]); p.blob(125, 125, 30, Terrain.Rock, 0.16, OPEN); p.blob(125, 125, 22, G, 0.15, [Terrain.Rock]);
      p.stroke([[88, 162], [108, 142], [118, 132]], 9, G, 0.1, LAND);
      // mountain ridges and great woods break up each nation's land
      p.stroke([[4, 176], [24, 180], [42, 176]], 7, Terrain.Rock, 0.35, OPEN);
      p.stroke([[74, 246], [70, 226], [74, 208]], 7, Terrain.Rock, 0.35, OPEN);
      p.stroke([[56, 176], [63, 168], [71, 170]], 5, Terrain.Rock, 0.35, OPEN);
      for (const [x, y, r] of [[16, 152, 9], [44, 150, 7], [98, 188, 10], [104, 232, 8], [60, 200, 7], [30, 198, 5], [88, 150, 6], [110, 168, 5], [12, 204, 4]] as const)
        p.blob(x, y, r, Terrain.Forest, 0.45, OPEN);
      for (const [x, y, r] of [[92, 218, 5], [36, 164, 4], [114, 206, 4]] as const) { p.blob(x, y, r, Terrain.Water, 0.3, OPEN); p.blob(x, y, r + 2, Terrain.Rough, 0.3, [G]); }
      p.scatter(10, 140, 118, 240, 16, 3, Terrain.Rough, [G]);
      // highways: to both bridges, to the pass
      p.stroke([[28, 220], [34, 206], [50, 190], [50, 170], [32, 152], [30, 138]], 2.4, Terrain.Road, 0, LAND);
      p.stroke([[50, 186], [66, 188], [78, 190], [86, 172], [98, 152], [112, 138]], 2.4, Terrain.Road, 0, LAND);
      p.stroke([[78, 182], [78, 160], [74, 140]], 2.4, Terrain.Road, 0, LAND);
      // eleven fields each: two at home, then farther and farther out
      for (const [x, y, r] of [[36, 228, 3], [20, 210, 2.6], [54, 234, 2.8], [12, 188, 2.6], [58, 214, 2.4], [20, 164, 2.8], [88, 234, 2.8], [62, 156, 2.6], [104, 212, 2.6]] as const)
        p.blob(x, y, r, Terrain.Scrap, 0.25, LAND);
      for (const [x, y, r] of [[94, 170, 2.4], [112, 130, 2.6]] as const)
        p.blob(x, y, r, Terrain.Crystal, 0.2, LAND);
    }
  },
  {
    id: "archipelago",
    name: "Archipelago",
    biome: "tropical",
    size: 108,
    blurb: "Island Uplinks only troops can take: fly them in by Condor. Two bridges.",
    hq: [14, 88],
    seed: 71,
    // island relays: infantry only, paid while crewed; the richer ones sit
    // farther from every shore (home islands lie off each side's own coast)
    uplinks: [
      { at: [54, 54], infantryOnly: true, income: 5, charge: 0.04 }, // the centre island
      { at: [6.5, 35], infantryOnly: true, income: 2.5, charge: 0.025 }, // blue's home isle in the NW gulf (red's in the SE)
      { at: [35, 8.5], infantryOnly: true, income: 2.5, charge: 0.025 }, // red's home isle in the NW gulf (blue's in the SE)
      { at: [18, 18.5], infantryOnly: true, income: 3.5, charge: 0.03 } // the outer isle, out in the gulf
    ],
    dropSites: [[36, 56], [28, 70], [58, 82]], // bridge 1's landing, the inland flank, bridge 2's landing
    startUnits: ["condor"],
    squadAboard: true,
    lifeline: true,
    islands: true,
    hqTrickle: 3,
    bannedMutators: ["airwar"],
    lastStand: false,
    starSecs: 720,
    paint(p) {
      const S = p.w.width;
      const V = S * Math.SQRT2; // the long diagonal, NW corner (0) to SE corner (V)
      const deep = Terrain.Deep;
      // the sea: a channel along the NW–SE diagonal between the two coasts —
      // necked at the two bridges, a lagoon round the centre island — opening
      // into a wide gulf in each empty corner
      const halfWidth = (v: number): number => {
        const dv = Math.abs(v - V / 2);
        if (dv <= 4) return 14;
        if (dv <= 12) return 14 - ((dv - 4) / 8) * 5;
        return 9;
      };
      for (let ty = 0; ty < S; ty++)
        for (let tx = 0; tx < S; tx++) {
          const x = tx + 0.5;
          const y = ty + 0.5;
          const u = (x - y) / Math.SQRT2;
          const v = (x + y) / Math.SQRT2;
          const dv = Math.abs(v - V / 2);
          // ragged coasts, kept straight where the bridges cross
          const calm = dv > 13 && dv < 21 ? 0.15 : 1;
          const rag = (valueNoise(x * 0.18, y * 0.18, p.seed) - 0.5) * 4 * calm;
          const h = halfWidth(v) + rag;
          // the NW gulf (the Painter mirrors it into the SE): a bay 40 tiles
          // round the corner, its shore swung in and out by broad headlands
          // and coves, fading out short of the necks so they keep their shape
          const gulf =
            40 -
            hypot(x - 8, y - 8) +
            (valueNoise(x * 0.06, y * 0.06, p.seed + 12) - 0.5) * 10 +
            rag -
            Math.max(0, 28 - dv) * 1.5;
          if (Math.abs(u) < h || gulf > 0) p.set(tx, ty, deep);
          else if (Math.abs(u) < h + 1.3 || gulf > -1.3) p.set(tx, ty, Terrain.Water, [G]); // a shelf of shallow water off every coast
        }
      // the islands, each a few overlapping lobes (the first holds the relay):
      // a shelf of water, a walkable top at least 4 tiles round each relay
      const island = (lobes: [number, number, number][], wobble = 0.16) => {
        for (const [cx, cy, r] of lobes) p.blob(cx, cy, r + 1.4, Terrain.Water, wobble, [deep]);
        for (const [cx, cy, r] of lobes) p.blob(cx, cy, r, G, wobble, [deep, Terrain.Water]);
      };
      island([[54, 54, 5.2]], 0.12); // the centre island
      island([[18, 18.5, 5.2], [13.8, 14, 2.9], [22.2, 22.4, 2.2]]); // the outer isle: the biggest, long and ragged
      island([[6.5, 35, 4.9], [3.8, 30.6, 2], [10.4, 37.6, 2.2]]); // blue's home isle
      island([[35, 8.5, 5], [33.4, 13.4, 2.3]]); // red's home isle: rounder
      // island cover: woods for squads to hold in, scree to dodge round
      p.blob(52.5, 56.5, 1.6, Terrain.Forest, 0.4, [G]);
      p.blob(13.6, 13.8, 2, Terrain.Forest, 0.4, [G]);
      p.blob(22.4, 22.6, 1.2, Terrain.Rough, 0.4, [G]);
      p.blob(10.6, 37.8, 1.5, Terrain.Forest, 0.4, [G]);
      p.blob(37.6, 5.6, 1.4, Terrain.Forest, 0.4, [G]);
      p.blob(33.2, 13.6, 1.2, Terrain.Rough, 0.3, [G]);
      // and the scenery between them: reef shoals, and sea stacks no unit can stand on
      const stack = (cx: number, cy: number, r: number) => {
        p.blob(cx, cy, r + 1.2, Terrain.Water, 0.3, [deep]);
        p.blob(cx, cy, r, Terrain.Rock, 0.3, [deep, Terrain.Water]);
      };
      p.blob(28.5, 29.5, 2.4, Terrain.Water, 0.4, [deep]);
      p.blob(4.5, 4.5, 2, Terrain.Water, 0.4, [deep]);
      stack(9.5, 2.8, 0.9);
      stack(4, 11.5, 0.7);
      stack(2.6, 20, 0.8);
      stack(31, 35, 0.9);
      // the two bridges (one stroke: the Painter mirrors it), straight across the necks
      p.stroke([[33.4, 50.6], [50.6, 33.4]], 2.4, Terrain.Bridge, 0, [deep, Terrain.Water]);
      // roads from the HQ to both bridgeheads
      p.stroke([[16, 88], [22, 78], [27, 66], [31, 56], [33.6, 50.4]], 2, Terrain.Road, 0, OPEN);
      p.stroke([[18, 90], [30, 88], [42, 84], [52, 79], [57.6, 74.4]], 2, Terrain.Road, 0, OPEN);
      // the mainland: woods, rock outcrops and mud shaping the lanes
      p.blob(36, 74, 3.2, Terrain.Forest, 0.45, OPEN);
      p.blob(20, 56, 3, Terrain.Forest, 0.45, OPEN);
      p.blob(46, 94, 2.8, Terrain.Forest, 0.45, OPEN);
      p.blob(8, 56, 2.4, Terrain.Forest, 0.45, OPEN);
      p.blob(6, 100, 2.6, Terrain.Forest, 0.45, OPEN);
      p.blob(28, 80, 1.8, Terrain.Rock, 0.4, OPEN);
      p.blob(42, 64, 2, Terrain.Rock, 0.35, OPEN);
      p.blob(12, 66, 1.6, Terrain.Rock, 0.4, OPEN);
      p.blob(56, 90, 1.7, Terrain.Rock, 0.4, OPEN);
      p.blob(30, 102, 1.5, Terrain.Rock, 0.4, OPEN);
      p.scatter(22, 60, 40, 72, 4, 1.4, Terrain.Rough, [G]);
      // resources are scarce: one home field and a crystal patch by bridge 1
      p.rect(21, 91, 23, 93, Terrain.Scrap); // 9 tiles, 13,500 scrap
      p.rect(29, 58, 30, 58, Terrain.Crystal); // 2 rich tiles out by the bridge
    }
  }
];

/** A map by id: a built-in one, or a generated one ("random-<biome>-<code>", mapgen.ts); else the first map. */
export const mapById = (id: string): MapDef =>
  MAPS.find((m) => m.id === id) ?? (isRandomMapId(id) ? randomMapDef(id) : null) ?? MAPS[0]!;

/** Is this a map id the game can build: a built-in map, or a well-formed generated one? */
export const isKnownMapId = (id: string): boolean => MAPS.some((m) => m.id === id) || (isRandomMapId(id) && randomMapDef(id) !== null);

/** The original MVP map layout, tile for tile. */
function createClassicTerrain(w: World): void {
  const S = w.width;
  const mirror = (tx: number, ty: number): Pt => [S - 1 - tx, S - 1 - ty];
  const both = (tx: number, ty: number, t: Terrain) => {
    if (inBounds(w, tx, ty)) setTerrain(w, tx, ty, t);
    const [mx, my] = mirror(tx, ty);
    if (inBounds(w, mx, my)) setTerrain(w, mx, my, t);
  };
  // Central ridge with two gaps (chokepoints), running NW–SE across the middle.
  for (let i = -14; i <= 14; i++) {
    const tx = 24 + i;
    const ty = 24 - Math.round(i * 0.35);
    if (Math.abs(i) === 5 || Math.abs(i) === 6) continue; // the gaps
    both(tx, ty, Terrain.Rock);
    both(tx, ty + 1, Terrain.Rock);
  }
  // Rock clusters shielding each base's flank.
  for (const [cx, cy] of [
    [14, 30],
    [30, 42]
  ] as const)
    for (let dy = -1; dy <= 1; dy++)
      for (let dx = -1; dx <= 1; dx++)
        if (Math.abs(dx) + Math.abs(dy) < 2) both(cx + dx, cy + dy, Terrain.Rock);
  // Home scrap field near the blue base (mirrored for red).
  for (let ty = 36; ty <= 38; ty++) for (let tx = 12; tx <= 14; tx++) both(tx, ty, Terrain.Scrap);
  // Contested central field (self-mirroring around the centre).
  for (let ty = 22; ty <= 25; ty++)
    for (let tx = 22; tx <= 25; tx++)
      if (w.terrain[ty * S + tx] === Terrain.Ground) setTerrain(w, tx, ty, Terrain.Scrap);
  // Side fields on the open western flank (mirrored: red's on the east):
  // the second field each side expands to once the home field runs dry,
  // out on the lane that skirts the ridge, so holding it takes an army.
  for (let ty = 27; ty <= 29; ty++) for (let tx = 3; tx <= 5; tx++) both(tx, ty, Terrain.Scrap);
}

/**
 * Per-match setup beyond the map itself. Every field is optional and the
 * defaults reproduce the classic skirmish start exactly (tests rely on it).
 */
export interface MatchOptions {
  /** Match seed for deterministic randomness (see rand.ts). Default: the map's seed. */
  seed?: number;
  /** Last Stand: no red base; a wave director attacks blue instead (modes/survival.ts). */
  survival?: SurvivalOptions;
  /** Match mutators for both sides (rules.ts). */
  mutators?: MutatorId[];
  /** Ops: play this scenario (ops.ts) — its own rules, enemy, setup and goals. */
  op?: string;
  /** Quick-start opener per side (see openers.ts). Default: the classic start. */
  openers?: Partial<Record<Faction, OpenerId>>;
  /** Uplink relays and supply drops (objectives.ts). Default: off (the classic skirmish). */
  objectives?: boolean;
  /**
   * A four-player map's sides (OPPONENTS.md): blue and red always, green and
   * purple when they play. Each keeps its own corner; an empty one stays
   * empty. Two sides are a duel in every rule. Default: all four. Ignored on a
   * two-player map.
   */
  sides?: readonly Faction[];
  /** A four-player map's teams (TEAMS.md). Default, and whenever they leave nobody to fight: every side for itself. */
  teams?: Teams;
}

/** Paint a map's terrain; returns the levels of its high ground, if it has any. */
function paintMap(w: World, def: MapDef): Float32Array | null {
  const p = new Painter(w, def.seed, def.players === 4);
  def.paint(p);
  clearBase(w, def);
  p.cliffs();
  closePockets(w);
  return p.levels;
}

const highCache = new Map<string, Float32Array | null>();

/**
 * How high each tile of a map stands (HIGH-GROUND.md): row by row, 0 the low land to 1 a storey up, in
 * between on ramps; null for a flat map. For drawing only: no rule asks, so it isn't part of the World.
 */
export function highGround(id: string): Float32Array | null {
  const def = MAPS.find((m) => m.id === id);
  if (!def?.high) return null;
  let l = highCache.get(id);
  if (l === undefined) highCache.set(id, (l = paintMap(createWorld(def.size, def.size), def)));
  return l;
}

/**
 * Build a ready-to-play world for a map: terrain, HQs, a starting harvester
 * and a starting Trooper Squad per side.
 */
export function createMapWorld(id: string, opts: MatchOptions = {}): World {
  const def = mapById(id);
  const w = createWorld(def.size, def.size);
  // a four-player map seats four sides; Last Stand and an op on one play blue against red (its terrain is the same)
  const four = def.players === 4 && !opts.survival && !opts.op;
  if (four) {
    const seats = FACTIONS.filter((f) => !opts.sides || opts.sides.includes(f) || f === "blue" || f === "red");
    // (two: a duel, which is what no side list means)
    if (seats.length > 2) w.sides = seats;
    const teams = cleanTeams(seats, opts.teams);
    if (teams) w.teams = teams;
  }
  w.mapId = def.id;
  w.biome = def.biome;
  w.seed = (opts.seed ?? def.seed) >>> 0;
  if (def.id === "proving-grounds") createClassicTerrain(w);
  else if (def.random) {
    const g = def.random.terrain;
    for (let i = 0; i < g.length; i++) setTerrain(w, i % def.size, Math.floor(i / def.size), g[i] as Terrain);
  }
  else paintMap(w, def);
  const [hx, hy] = def.hq;
  const hs = BUILDINGS.hq.size;
  if (four) return setupFourCorners(w, def, opts);
  const rx = def.size - hx - hs;
  const ry = def.size - hy - hs;
  spawnBuilding(w, "hq", "blue", hx, hy);
  spawnBuilding(w, "hq", "red", rx, ry);
  // starting harvester just east of each HQ (mirrored: west of red's)
  spawnUnit(w, "harvester", "blue", hx + hs + 1.5, hy + 1.5);
  spawnUnit(w, "harvester", "red", rx - 1.5, ry + 1.5);
  // every side also starts with a Trooper Squad, on the HQ's other flank
  // (west of blue's, east of red's: the mirror image, snapped onto ground a
  // squad can stand on in the side's own frame)
  const squads = (["blue", "red"] as const).map((f) => {
    const at = f === "blue" ? { x: hx - 1.5, y: hy + 1.5 } : { x: def.size - hx + 1.5, y: def.size - hy - 1.5 };
    const p = dropPoint(w, f, at.x, at.y) ?? at;
    return spawnUnit(w, "trooper", f, p.x, p.y);
  });
  const mutators = (opts.mutators ?? []).filter((m) => !mapBansMutator(def, m));
  if (mutators.length) applyMutators(w, mutators);
  const skirmish = !opts.survival && !opts.op;
  if (rulesOf(w).ceasefire) w.rules!.homes = { blue: [hx + hs / 2, hy + hs / 2], red: [rx + hs / 2, ry + hs / 2] };
  if (skirmish) applyMapRules(w, def);
  fillFields(w);
  if (rulesOf(w).islands) {
    // home land outlives the HQ (it falls, or Nomads never builds one): world.ts onHomeLand
    const tile = (x: number, y: number): [number, number] => [x + (hs >> 1), y + (hs >> 1)];
    w.rules!.homeTiles = { blue: tile(hx, hy), red: tile(rx, ry) };
  }
  if (skirmish && rulesOf(w).nomads) nomadStart(w); // (the HQs become anchored Goliaths)
  // Goliath Armada: nothing but four Goliaths in the air, each under two Condors (no squad, no opener)
  const armada = skirmish && !!rulesOf(w).armada;
  if (armada) armadaStart(w);
  const starters = armada ? [] : squads;
  for (const u of starters) applySpawnRank(w, u); // (Veterans: it rolls out ranked like every combat unit)
  // Airborne: a Condor and the other two squads, parked round the starting one
  // (the island map's Condor too)
  const extra = rulesOf(w).startUnits;
  if (extra.length)
    for (const u of starters) {
      const ids = spawnStartUnits(w, u.faction, extra, u);
      const condor = ids.map((id) => w.units.get(id)!).find((c) => c.kind === "condor");
      if (condor && skirmish && def.startUnits?.includes("condor")) {
        condor.free = true; // the map's, not bought
        if (def.squadAboard) stowAboard(w, condor, u);
      }
    }
  if (skirmish && def.lifeline) setupLifeline(w);
  // openers and map objectives belong to the skirmish; Last Stand and Ops set up their own
  if (skirmish) {
    for (const f of ["blue", "red"] as const) {
      const o = opts.openers?.[f];
      if (o && !armada) applyOpener(w, f, o);
    }
    if (opts.objectives) setupObjectives(w, def.uplinks, def.dropSites);
  }
  if (opts.survival) setupSurvival(w, opts.survival);
  if (opts.op) setupOp(w, opts.op);
  return w;
}

/**
 * A four-player map's start (createMapWorld): an HQ in each corner, blue's at
 * `def.hq` and every other side's blue's turned (sides.ts), each with the
 * classic harvester and Trooper Squad placed as blue's are, turned; then the
 * mutators, openers and objectives as in a duel. Every per-side step runs in
 * canonical side order (blue, red, green, purple), the order ids are handed out in.
 * Skirmish only: Last Stand and the ops are 2-player.
 */
function setupFourCorners(w: World, def: MapDef, opts: MatchOptions): World {
  const S = def.size;
  const [hx, hy] = def.hq;
  const hs = BUILDINGS.hq.size;
  const turned = (f: Faction, x: number, y: number) => turnPoint(QUARTER[f], S, S, x, y);
  for (const f of sidesOf(w)) {
    const [tx, ty] = turnTile(QUARTER[f], S, S, hx, hy, hs);
    spawnBuilding(w, "hq", f, tx, ty);
  }
  // the starting harvester just east of blue's HQ, and every side's in the same spot turned
  for (const f of sidesOf(w)) {
    const p = turned(f, hx + hs + 1.5, hy + 1.5);
    spawnUnit(w, "harvester", f, p.x, p.y);
  }
  // the Trooper Squad on the HQ's other flank (snapped onto ground a squad can stand on, in the side's own frame)
  const squads = sidesOf(w).map((f) => {
    const at = turned(f, hx - 1.5, hy + 1.5);
    const p = dropPoint(w, f, at.x, at.y) ?? at;
    return spawnUnit(w, "trooper", f, p.x, p.y);
  });
  const mutators = (opts.mutators ?? []).filter((m) => !mapBansMutator(def, m));
  if (mutators.length) applyMutators(w, mutators);
  if (rulesOf(w).ceasefire)
    w.rules!.homes = perSide((f) => {
      const p = turned(f, hx + hs / 2, hy + hs / 2);
      return [p.x, p.y];
    });
  applyMapRules(w, def);
  fillFields(w);
  if (rulesOf(w).nomads) nomadStart(w);
  const armada = !!rulesOf(w).armada;
  if (armada) armadaStart(w);
  const starters = armada ? [] : squads;
  for (const u of starters) applySpawnRank(w, u);
  const extra = rulesOf(w).startUnits;
  if (extra.length) for (const u of starters) spawnStartUnits(w, u.faction, extra, u);
  for (const f of sidesOf(w)) {
    const o = opts.openers?.[f];
    if (o && !armada) applyOpener(w, f, o);
  }
  if (opts.objectives) setupObjectives(w, def.uplinks, def.dropSites);
  return w;
}

/** The map's own match rules (skirmish): its start units, HQ trickle, free Condors, fields, army limit and Final Assault. */
function applyMapRules(w: World, def: MapDef): void {
  const own = [def.hqTrickle, def.fieldMult, def.armyMult, def.finalAssault].some((v) => v !== undefined);
  if (!def.startUnits?.length && !own && !def.lifeline && !def.islands) return;
  const r = w.rules ? { ...w.rules } : makeRules([]);
  w.rules = r;
  // (Goliath Armada: the Goliaths' Condors are all a side starts with)
  const extra = r.armada ? [] : (def.startUnits ?? []).filter((k) => !bannedBy(w, k));
  r.startUnits = [...r.startUnits, ...extra.filter((k) => !r.startUnits.includes(k))];
  if (def.hqTrickle !== undefined) r.hqTrickle = def.hqTrickle;
  r.fieldMult *= def.fieldMult ?? 1;
  r.armyMult *= def.armyMult ?? 1;
  if (def.finalAssault !== undefined) r.finalAssault = def.finalAssault;
  if (def.lifeline && !bannedBy(w, "condor")) r.lifeline = true;
  if (def.islands) r.islands = true;
}

/** Rich and Ludicrous Fields, and a map's own amount: every tile that holds anything holds that many times as much. */
function fillFields(w: World): void {
  const k = rulesOf(w).fieldMult;
  if (k !== 1) for (let i = 0; i < w.scrap.length; i++) w.scrap[i] = w.scrap[i]! * k;
}

/** A clearing this small (tiles) that only woods shut in fills with trees. */
const POCKET = 6;

/**
 * Vehicles can't cross woods, so whatever was built, dropped or unloaded in a
 * tiny clearing in there could never leave: those fill with trees. Only plain
 * ground does (nobody loses a field), and only where it's the woods that shut
 * it in: a nook in the rock stays. Whole clearings at a time, so a symmetric
 * map stays symmetric.
 */
export function closePockets(w: World): void {
  const labels = regionLabels(w, "ground");
  const W = w.width;
  const size = new Map<number, number>();
  for (const l of labels) if (l) size.set(l, (size.get(l) ?? 0) + 1);
  const wooded = new Set<number>();
  const keep = new Set<number>();
  for (let i = 0; i < labels.length; i++) {
    const l = labels[i]!;
    if (!l || size.get(l)! >= POCKET) continue;
    if (w.terrain[i] !== Terrain.Ground && w.terrain[i] !== Terrain.Rough) keep.add(l);
    const x = i % W;
    for (const j of [i - W, i + W, x > 0 ? i - 1 : -1, x < W - 1 ? i + 1 : -1]) if (w.terrain[j] === Terrain.Forest) wooded.add(l);
  }
  for (let i = 0; i < labels.length; i++) if (wooded.has(labels[i]!) && !keep.has(labels[i]!)) setTerrain(w, i % W, Math.floor(i / W), Terrain.Forest);
}

/** Guarantee open, buildable ground around each HQ. */
export function clearBase(w: World, def: MapDef): void {
  const [hx, hy] = def.hq;
  const cx = hx + 1.5;
  const cy = hy + 1.5;
  const keep = new Set<Terrain>([Terrain.Road, Terrain.Scrap, Terrain.Crystal]);
  for (let ty = 0; ty < w.height; ty++)
    for (let tx = 0; tx < w.width; tx++) {
      const d = hypot(tx + 0.5 - cx, ty + 0.5 - cy);
      if (d > 5.2) continue;
      const copies: Pt[] = def.players === 4
        ? [0, 1, 2, 3].map((q) => turnTile(q, w.width, w.height, tx, ty))
        : [
            [tx, ty],
            [w.width - 1 - tx, w.height - 1 - ty]
          ];
      for (const [x, y] of copies)
        if (!keep.has(terrainAt(w, x, y))) setTerrain(w, x, y, Terrain.Ground);
    }
}

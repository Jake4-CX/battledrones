/**
 * What the build bar offers, and the queue along the top of the screen, as
 * plain rules (src/ui/hud.ts draws them). The bar opens on whatever is
 * selected: the HQ builds, a factory trains, each upgrades its own; nothing
 * selected, no bar. The queue strip is the way back from anywhere on the map:
 * every item in it names the buildings to open.
 */
import { UNITS, TICK_RATE } from "../sim/balance";
import type { BuildView } from "../game/controller";
import { anchoredGoliaths, goliathsOf, isAnchored, trainableAt } from "../sim/goliath";
import type { Building, BuildingKind, Faction, Research, Track, UnitKind, World } from "../sim/types";
import { TRACKS, researchShare, researchedAt, trackOf } from "../sim/upgrades";
import { hasBuilding, siteProgress, sitesOf } from "../sim/world";

/** Structures, in build-bar order. */
export const BUILDABLE: BuildingKind[] = ["fab-plant", "airpad", "assembly-bay", "tech-lab", "depot", "recycler", "turret", "sam-site", "radar", "gantry"];
/** Units by the building that trains them, in build-bar order. */
export const TRAINS: Partial<Record<BuildingKind, UnitKind[]>> = {
  hq: ["harvester"],
  "fab-plant": ["stinger", "flak-crawler", "mortar", "mastodon", "lancer"],
  "assembly-bay": ["trooper", "rocket-squad", "sniper"],
  airpad: ["scout", "wasp", "raptor", "hornet", "mender", "condor"],
  gantry: ["goliath"]
};
export const ALL_UNITS: UnitKind[] = Object.values(TRAINS).flat();
/** The factories, in the order the queue strip lists them. */
export const FACTORIES: BuildingKind[] = ["fab-plant", "assembly-bay", "airpad", "gantry"];

export type PageId = "build" | "train" | "upgrade";
/** One tab of a menu: its buttons, as "b:turret" (build), "u:stinger" (train), "r:stinger" (research). */
export interface MenuPage {
  id: PageId;
  keys: string[];
}
export interface Menu {
  /** Whose menu it is: another one starts on its first page. */
  id: string;
  pages: MenuPage[];
}

/** The menu for `f`'s selection; null when it offers nothing (no bar). */
export function menuFor(w: World, f: Faction, sel: { building: number | null; units: ReadonlySet<number> }): Menu | null {
  const b = sel.building !== null ? w.buildings.get(sel.building) : undefined;
  if (b) {
    if (b.faction !== f || b.site) return null;
    const pages: MenuPage[] = [];
    const trains = (TRAINS[b.kind] ?? []).map((k) => `u:${k}`);
    if (b.kind === "hq") pages.push({ id: "build", keys: BUILDABLE.map((k) => `b:${k}`) });
    if (trains.length > 0) pages.push({ id: "train", keys: trains });
    // (a defence offers its own upgrade, though it's the Tech Lab that researches it)
    const own = trackOf(b.kind);
    const tracks = TRACKS.filter((t) => researchedAt(t) === b.kind || t === own);
    // (the HQ's own level first: the rest waits for it)
    if (b.kind === "hq") tracks.sort((x, y) => Number(y === "hq") - Number(x === "hq"));
    else if (trains.length > 0) tracks.sort((x, y) => trains.indexOf(`u:${x}`) - trains.indexOf(`u:${y}`));
    if (tracks.length > 0) pages.push({ id: "upgrade", keys: tracks.map((t) => `r:${t}`) });
    return pages.length > 0 ? { id: `b${b.id}`, pages } : null;
  }
  // Goliaths alone: an anchored one is a base (GOLIATH.md); with no HQ, so is any
  const gs = [...sel.units].map((id) => w.units.get(id));
  if (gs.length === 0 || !gs.every((u) => u?.goliath && u.faction === f)) return null;
  const dugIn = gs.some((u) => isAnchored(u!));
  const pages: MenuPage[] = [];
  if (dugIn) {
    const kinds = [...TRAINS["assembly-bay"]!];
    if (trainableAt(w, "harvester")) kinds.unshift("harvester");
    pages.push({ id: "train", keys: kinds.map((k) => `u:${k}`) });
  }
  if (dugIn || !hasBuilding(w, f, "hq")) pages.push({ id: "build", keys: BUILDABLE.map((k) => `b:${k}`) });
  return pages.length > 0 ? { id: `g${gs.map((u) => u!.id).join(",")}`, pages } : null;
}

/**
 * Does the menu stay on its open tab as the selection goes from buildings
 * `was` to `now`? The same menu, or one opened on some of the same buildings
 * (one added, one taken out); any other starts on its first tab, and so does
 * a site's on finishing: it had none till then.
 */
export const keepsTab = (open: Pick<Menu, "id"> | null, next: Pick<Menu, "id">, was: ReadonlySet<number>, now: ReadonlySet<number>): boolean =>
  !!open && (open.id === next.id || [...now].some((id) => was.has(id)));

/** What several selected buildings are doing between them, for their panel (MULTI-SELECT.md). */
export interface GroupWork {
  /** What they train, by kind: how many, and how far the one furthest along is (0..1). */
  queue: { kind: UnitKind; n: number; share: number }[];
  /** Their researches, the furthest along first. */
  research: { id: number; r: Research }[];
}

export function groupWork(w: World, ids: Iterable<number>): GroupWork {
  const queue = new Map<UnitKind, { kind: UnitKind; n: number; share: number }>();
  const research: GroupWork["research"] = [];
  for (const id of ids) {
    const b = w.buildings.get(id);
    if (!b) continue;
    b.queue.forEach((q, i) => {
      const e = queue.get(q.kind) ?? { kind: q.kind, n: 0, share: 0 };
      e.n++;
      if (i === 0) e.share = Math.max(e.share, 1 - q.remaining / (UNITS[q.kind].buildTime * TICK_RATE));
      queue.set(q.kind, e);
    });
    if (b.research) research.push({ id, r: b.research });
  }
  return { queue: [...queue.values()], research: research.sort((a, b) => researchShare(b.r) - researchShare(a.r) || a.id - b.id) };
}

/** Which of these buildings gives up a `kind` when one is cancelled: the longest queue that has one (null: none has). */
export function cancelAt(w: World, ids: Iterable<number>, kind: UnitKind, view: BuildView): number | null {
  let best: number | null = null;
  let most = 0;
  for (const id of ids) {
    const q = w.buildings.get(id)?.queue;
    if (!q || q.filter((x) => x.kind === kind).length + view.extra(id, kind) <= 0) continue;
    const n = q.length + view.extra(id);
    if (n > most) [best, most] = [id, n];
  }
  return best;
}

/** One entry of the queue strip. */
export interface StripItem {
  /** "at:fab-plant" (the building itself, free), "train:stinger", "research:hq", "site:turret". */
  key: string;
  type: "at" | "train" | "research" | "site";
  /** Whose picture it shows. */
  kind: UnitKind | BuildingKind;
  track?: Track;
  /** The building kind it belongs to (the idle and ⚔ marks go on a factory's first item). */
  home: BuildingKind | "goliath";
  /** How many (0: none, a plain shortcut). */
  count: number;
  /** How far the first one is, 0..1; null for a shortcut. */
  share: number | null;
  /** What a tap opens, best first. */
  ids: number[];
}

/**
 * `f`'s queue strip: the HQ, then factory by factory what it trains and
 * researches (its own picture too while one of the kind is free), then the
 * Tech Lab's research, then the sites. `view` counts orders on their way.
 */
export function queueStrip(w: World, f: Faction, view: BuildView): StripItem[] {
  const out: StripItem[] = [];
  const mine = [...w.buildings.values()].filter((b) => b.faction === f && !b.site && !view.closed(b.id)).sort((a, b) => a.id - b.id);
  const producers = [
    ...mine.map((b) => ({ id: b.id, queue: b.queue, held: !!b.research })),
    ...goliathsOf(w, f).map((g) => ({ id: g.id, queue: g.goliath!.queue, held: false }))
  ];
  const train = (kind: UnitKind, home: StripItem["home"]) => {
    let count = 0;
    const at: { id: number; share: number }[] = [];
    for (const p of producers) {
      const n = p.queue.filter((q) => q.kind === kind).length + view.extra(p.id, kind);
      if (n <= 0) continue;
      count += n;
      const head = p.queue[0];
      at.push({ id: p.id, share: head?.kind === kind ? 1 - head.remaining / (UNITS[kind].buildTime * TICK_RATE) : 0 });
    }
    if (count <= 0) return;
    at.sort((a, b) => b.share - a.share || a.id - b.id);
    out.push({ key: `train:${kind}`, type: "train", kind, home, count, share: Math.max(0, at[0]!.share), ids: at.map((a) => a.id) });
  };
  const research = (home: BuildingKind) => {
    for (const b of mine)
      if (b.kind === home && b.research)
        out.push({
          key: `research:${b.research.track}`, type: "research", kind: b.research.track,
          track: b.research.track, home, count: 1, share: researchShare(b.research), ids: [b.id]
        });
  };
  const free = (b: Building) => b.queue.length === 0 && view.extra(b.id) <= 0 && !view.busy(b.id);

  const hq = mine.filter((b) => b.kind === "hq");
  if (hq.length > 0) out.push({ key: "at:hq", type: "at", kind: "hq", home: "hq", count: 0, share: null, ids: hq.map((b) => b.id) });
  else {
    // (no HQ: the Goliaths are the base, the dug-in ones first)
    const dug = new Set(anchoredGoliaths(w, f).map((g) => g.id));
    const ids = goliathsOf(w, f).map((g) => g.id).sort((a, b) => Number(dug.has(b)) - Number(dug.has(a)) || a - b);
    if (ids.length > 0) out.push({ key: "at:goliath", type: "at", kind: "goliath", home: "goliath", count: 0, share: null, ids });
  }
  train("harvester", "hq");
  research("hq");
  for (const kind of FACTORIES) {
    const ids = mine.filter((b) => b.kind === kind && free(b)).map((b) => b.id);
    if (ids.length > 0) out.push({ key: `at:${kind}`, type: "at", kind, home: kind, count: 0, share: null, ids });
    for (const u of TRAINS[kind]!) train(u, kind);
    research(kind);
  }
  // (the Tech Lab trains nothing: its shortcut is how you reach the defences' upgrades)
  const labs = mine.filter((b) => b.kind === "tech-lab" && free(b)).map((b) => b.id);
  if (labs.length > 0) out.push({ key: "at:tech-lab", type: "at", kind: "tech-lab", home: "tech-lab", count: 0, share: null, ids: labs });
  research("tech-lab");
  research("recycler");
  const sites = new Map<BuildingKind, Building[]>();
  for (const b of sitesOf(w, f)) sites.set(b.kind, [...(sites.get(b.kind) ?? []), b]);
  for (const kind of BUILDABLE) {
    const at = sites.get(kind) ?? [];
    const count = view.sites(kind);
    if (count <= 0 || at.length === 0) continue;
    out.push({ key: `site:${kind}`, type: "site", kind, home: "hq", count, share: siteProgress(at[0]!), ids: at.map((b) => b.id) });
  }
  return out;
}

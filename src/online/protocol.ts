/**
 * What a page and the game server say to each other (ONLINE.md). Engine-free:
 * the server reads and checks messages with this same code.
 *
 * One WebSocket per page, one JSON text per message. A page makes a battle
 * (create) or enters one by its code (hello), again on every reconnect, saying
 * what it holds so the server sends on from there. In the lobby it says what
 * its person picks; in the battle its orders (numbered, resent after a lost
 * connection), how far it has played, and its world's check numbers.
 *
 * The turn log is the match: a sequence of events, each an order (stamped with
 * its seat's side by the server, whatever the page sent), a seat changing hands
 * (an AI takes it over, or gives it back), or the end of a tick. Every page
 * plays tick n once it holds tick n's end, with the same orders and the same
 * AIs, so every world stays the same.
 */
import { MUTATOR_IDS, type MutatorId } from "../sim/rules";
import { OPENER_IDS, type OpenerId } from "../sim/openers";
import { STRATEGIES, DIFFICULTY, type Difficulty, type StrategyName } from "../sim/ai/commander";
import { FACTIONS, isFaction } from "../sim/sides";
import type { BuildingKind, Command, Faction, PowerKind, TeamId, Teams, Track, UnitKind } from "../sim/types";
import { TRACKS } from "../sim/upgrades";
import { parseRandomMapId } from "../sim/mapgen";
import { MAPS, isKnownMapId } from "../sim/maps";

/** Bump when the messages or the turn log change meaning. */
export const PROTO = 4;

/** A message of log events is filled up to this (characters); the server takes at most MAX_IN from a page. */
export const MAX_MESSAGE = 8000;
export const MAX_IN = 16_384;
/** A copy of the battle (REJOIN.md) goes in parts of this many characters, at most this many of them. */
export const PART = 12_000;
export const MAX_PARTS = 64;
/** The most units one order may name: longer lists are split over several. */
export const MAX_UNITS = 200;
/** The most characters of a name. */
export const MAX_NAME = 16;

// ------------------------------------------------------------ the link ---

/** Battle codes: Crockford base32 (no I, L, O, U), 8 characters, 40 bits: hard enough to guess that the link is the way in. */
export const CODE_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
export const CODE_LENGTH = 8;
const CODE_RE = /^[0-9A-HJKMNP-TV-Z]{8}$/;
export const isCode = (x: unknown): x is string => typeof x === "string" && CODE_RE.test(x);
/** A person's key: what gives their seat back to them. Made by their browser, never shown to the others. */
const KEY_RE = /^[a-z0-9]{16,40}$/;
export const isKey = (x: unknown): x is string => typeof x === "string" && KEY_RE.test(x);

/** The battle's invite link: this page with `#play=<code>`. */
export const battleUrl = (loc: Pick<Location, "origin" | "pathname">, code: string): string => `${loc.origin}${loc.pathname}#play=${code}`;

/** The code in an invite link's fragment, or null. Lower case is read as upper. */
export function parseBattle(hash: string): string | null {
  const code = /^#play=([0-9a-z]{8})$/i.exec(hash.trim())?.[1]?.toUpperCase();
  return isCode(code) ? code : null;
}

// ------------------------------------------------------------ setup ---

/** The AI that plays a corner nobody sits in: how good, and its style ("any": picked at Start). */
export interface Fill {
  difficulty: Difficulty;
  style: StrategyName | "any";
}

/** What the page that makes a battle asks for: the menu's map, rules and opponents. */
export interface Plan {
  map: string;
  mutators: MutatorId[];
  /** Corners not named: a Normal AI of any style, on no team. `fill` null: nobody plays it (green and purple only). */
  seats: Partial<Record<Faction, { fill: Fill | null; team: TeamId | null }>>;
}

/** Who plays a seat: a person, or an AI (its style, difficulty and seed, so every page runs the same one). */
export type SeatPlan =
  | { side: Faction; kind: "human"; name: string }
  | { side: Faction; kind: "ai"; strategy: StrategyName; difficulty: Difficulty; seed: number };

/** Everything every page needs to set the same match up (sim/setup.ts setupWorld, and the commanders). */
export interface BattleSetup {
  /** A match id: a rejoining page knows it was in this one. */
  id: string;
  map: string;
  seed: number;
  mutators: MutatorId[];
  openers: Partial<Record<Faction, OpenerId>>;
  /** The corners that play, in canonical order: blue and red, and any of green and purple. */
  seats: SeatPlan[];
  /** Who is on which team (TEAMS.md); absent: every side for itself. */
  teams?: Teams;
  /** The AI that takes over a seat its person leaves (the same on every page). */
  standIn: { strategy: StrategyName; difficulty: Difficulty; seed: number };
}

// ------------------------------------------------------------ the turn log ---

/**
 * One event of the turn log: an order (stamped with its side), a seat changing
 * hands ({ ai: side, on }: an AI takes it over, or gives it back to its
 * person), or the end of tick n (a number).
 */
export type LogEvent = Command | { ai: Faction; on: boolean } | number;

export const isTickEnd = (e: LogEvent): e is number => typeof e === "number";
export const isControl = (e: LogEvent): e is { ai: Faction; on: boolean } => typeof e === "object" && "ai" in e;

// ------------------------------------------------------------ messages ---

/** A corner as the lobby shows it. */
export interface SeatView {
  side: Faction;
  /** What plays it if nobody sits here (null: nobody does). */
  fill: Fill | null;
  team: TeamId | null;
  /** Who sits here (null: it's free). */
  name: string | null;
  /** Their number here, by when they came, whatever corner or name they have (null: it's free). */
  who: number | null;
  /** The starting build they picked (null: not yet). */
  pick: OpenerId | null;
  /** Their page is connected right now, and in the lobby. */
  online: boolean;
}

/** Why a battle is over for a page: another build of the game, begun without it, every corner taken, no such battle, the server full, worlds that drifted apart, put out of the lobby by whoever leads, or too many battles open from its address. */
export const END_WHY = ["version", "started", "full", "gone", "busy", "split", "removed", "many"] as const;
export type EndWhy = (typeof END_WHY)[number];

export type ServerMsg =
  | { t: "lobby"; proto: number; code: string; you: Faction; leader: Faction; seats: SeatView[]; map: string; mutators: MutatorId[]; open: boolean }
  /** The battle begins, or goes on for a page that came back without it: play `you`. The log comes from event `from` on; if that isn't 0, a copy of the battle at that point comes first. */
  | { t: "start"; you: Faction; setup: BattleSetup; from: number }
  /** Turn-log events from index `from` on, and the last order number of this page's the server holds. */
  | { t: "ev"; from: number; e: LogEvent[]; ack: number }
  | { t: "pong"; at: number }
  /** Make a copy of your battle right after this tick, and send it. */
  | { t: "keep"; tick: number }
  /** A copy of the battle after tick `tick`, when its log held `have` events and its world had the number `h`: `n` parts follow. */
  | { t: "copy"; tick: number; have: number; h: string; n: number }
  | { t: "part"; i: number; d: string }
  /** The battle's clock waits for this seat's page (loading, or fallen behind); null: it goes on. */
  | { t: "hold"; side: Faction | null }
  /** This page is back from a decided battle that others are still playing out: the lobby opens when they're done. */
  | { t: "wait" }
  | { t: "end"; why: EndWhy };

export type ClientMsg =
  /** `open`: anyone may join it from the list (PUBLIC-GAMES.md), not only whoever has the link. */
  | { t: "create"; proto: number; build: string; name: string; key: string; page: string; plan: Plan; open?: true }
  /** `page`: this page alone (its orders are numbered by itself); `have`: turn-log events this page holds of `match` (−1: none, a fresh page); `plain`: no copy of it, please (one broke this page). */
  | { t: "hello"; proto: number; build: string; name: string; key: string; page: string; code: string; match: string | null; have: number; plain?: true }
  | { t: "name"; name: string }
  | { t: "pick"; opener: OpenerId }
  /** Move to this corner. */
  | { t: "sit"; side: Faction }
  | { t: "team"; side: Faction; team: TeamId | null }
  | { t: "fill"; side: Faction; fill: Fill | null }
  | { t: "open"; on: boolean }
  /** Put this person (SeatView.who) out of the lobby, for good. */
  | { t: "remove"; who: number }
  | { t: "start" }
  /** The battle is loaded here. `copies`: this browser can make copies of it. */
  | { t: "ready"; copies?: true }
  /** Part `i` of `n` of the copy asked for (keep). */
  | { t: "copy"; tick: number; i: number; n: number; d: string }
  /** This page is far behind: a copy, if there is one further on. */
  | { t: "jump" }
  /** The copy sent is no use here: the log from event `have` on instead. */
  | { t: "whole"; have: number }
  /** Orders numbered from `seq`, in the order given. */
  | { t: "cmd"; seq: number; c: Command[] }
  /** Events held and the tick played to. */
  | { t: "at"; have: number; tick: number }
  /** The check number of this page's world after tick `tick`. */
  | { t: "hash"; tick: number; h: string }
  /** The battle was decided here at tick `tick`. */
  | { t: "over"; tick: number }
  | { t: "ping"; at: number }
  | { t: "bye" };

// ------------------------------------------------------------ the list ---

/** A game waiting for players, as the list shows it (PUBLIC-GAMES.md "The list"). */
export interface Listing {
  code: string;
  /** Who leads it. */
  by: string;
  map: string;
  mutators: MutatorId[];
  /** Corners taken by people, of those that play. */
  people: number;
  of: number;
  /** Somebody is on a team there. */
  teams: boolean;
}

/** What /play/list answers. */
export interface GameList {
  games: Listing[];
  /** Battles being fought. */
  fighting: number;
}

/** The most games the list names. */
export const MAX_LIST = 50;

// ------------------------------------------------------------ validation ---

const COMMAND_TYPES = new Set<Command["type"]>([
  "move", "attackMove", "attack", "harvest", "stop", "produce", "cancelProduce", "build", "cancelBuilding",
  "sell", "rally", "calldown", "board", "unload", "anchor", "packUp", "lift", "resign",
  "research", "cancelResearch"
]);
const UNIT_KINDS = new Set<string>([
  "harvester", "scout", "stinger", "flak-crawler", "mortar", "mastodon", "lancer", "wasp", "raptor", "hornet", "mender",
  "trooper", "rocket-squad", "sniper", "condor", "goliath"
]);
const BUILDING_KINDS = new Set<string>(["hq", "fab-plant", "airpad", "tech-lab", "depot", "turret", "sam-site", "radar", "assembly-bay", "gantry", "recycler"]);
const TRACK_SET = new Set<string>(TRACKS);
const POWERS = new Set<string>(["barrage", "emp", "droppod", "hammer"]);

const num = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x) && Math.abs(x) < 1e6;
/** An integer as the wire carries them: ids, ticks, seqs and 32-bit seeds. */
const int = (x: unknown): x is number => Number.isInteger(x) && Math.abs(x as number) <= 0x7fffffff;
const ids = (x: unknown, max = 200): x is number[] => Array.isArray(x) && x.length <= max && x.every(int);

/**
 * A page's order as the sim may take it: a known type with fields of the
 * right shapes, stamped with `side` (whatever it claimed), or null. The sim
 * checks what it means (whose units, what can be built where) itself.
 */
export function sanitizeCommand(raw: unknown, side: Faction): Command | null {
  if (!raw || typeof raw !== "object") return null;
  const c = raw as Record<string, unknown>;
  const type = c.type as Command["type"];
  if (!COMMAND_TYPES.has(type)) return null;
  const base = { faction: side };
  switch (type) {
    case "move":
    case "attackMove":
    case "harvest":
      return ids(c.unitIds) && num(c.x) && num(c.y) ? { type, ...base, unitIds: c.unitIds.slice(), x: c.x, y: c.y } : null;
    case "attack":
      return ids(c.unitIds) && int(c.targetId) ? { type, ...base, unitIds: c.unitIds.slice(), targetId: c.targetId } : null;
    case "stop":
    case "anchor":
    case "packUp":
      return ids(c.unitIds) ? { type, ...base, unitIds: c.unitIds.slice() } : null;
    case "produce":
    case "cancelProduce":
      return int(c.buildingId) && UNIT_KINDS.has(c.unit as string) ? { type, ...base, buildingId: c.buildingId, unit: c.unit as UnitKind } : null;
    case "build":
      return BUILDING_KINDS.has(c.building as string) && int(c.tx) && int(c.ty)
        ? { type, ...base, building: c.building as BuildingKind, tx: c.tx, ty: c.ty }
        : null;
    case "research":
      return int(c.buildingId) && TRACK_SET.has(c.track as string) ? { type, ...base, buildingId: c.buildingId, track: c.track as Track } : null;
    case "cancelResearch":
    case "cancelBuilding":
      return int(c.buildingId) ? { type, ...base, buildingId: c.buildingId } : null;
    case "resign":
      return { type, ...base };
    case "sell":
      return int(c.buildingId) ? { type, ...base, buildingId: c.buildingId } : null;
    case "rally":
      return int(c.buildingId) && num(c.x) && num(c.y) ? { type, ...base, buildingId: c.buildingId, x: c.x, y: c.y } : null;
    case "calldown":
      return POWERS.has(c.power as string) && num(c.x) && num(c.y) ? { type, ...base, power: c.power as PowerKind, x: c.x, y: c.y } : null;
    case "board":
      return ids(c.unitIds) && int(c.carrierId) ? { type, ...base, unitIds: c.unitIds.slice(), carrierId: c.carrierId } : null;
    case "unload":
      if (!ids(c.unitIds)) return null;
      if (c.x === undefined && c.y === undefined) return { type, ...base, unitIds: c.unitIds.slice() };
      return num(c.x) && num(c.y) ? { type, ...base, unitIds: c.unitIds.slice(), x: c.x, y: c.y } : null;
    case "lift":
      return ids(c.unitIds, 8) && int(c.goliathId) ? { type, ...base, unitIds: c.unitIds.slice(), goliathId: c.goliathId } : null;
    default:
      return null;
  }
}

/**
 * Split an order naming more than MAX_UNITS units into several naming at
 * most that many each, the same order (the sim applies a move unit by unit).
 * `first`: ids to keep in the first piece, in front (a lifted Goliath and its
 * Condors must be named together: sim/lift.ts routeLiftCommand).
 */
export function splitOrder(c: Command, first: ReadonlySet<number> = new Set()): Command[] {
  if (!("unitIds" in c) || c.unitIds.length <= MAX_UNITS) return [c];
  const all = [...c.unitIds.filter((id) => first.has(id)), ...c.unitIds.filter((id) => !first.has(id))];
  const out: Command[] = [];
  for (let i = 0; i < all.length; i += MAX_UNITS) out.push({ ...c, unitIds: all.slice(i, i + MAX_UNITS) } as Command);
  return out;
}

/**
 * Split items into runs that each fit one message of at most MAX_MESSAGE
 * characters, given `overhead` of message around them (the items' JSON joined
 * by commas). Every run holds at least one item (one over the limit goes
 * alone: splitOrder keeps orders small enough not to be).
 */
export function chunk<T>(items: readonly T[], overhead: number): T[][] {
  const out: T[][] = [];
  let part: T[] = [];
  let size = overhead;
  for (const it of items) {
    const n = JSON.stringify(it).length + 1;
    if (part.length > 0 && size + n > MAX_MESSAGE) {
      out.push(part);
      part = [];
      size = overhead;
    }
    part.push(it);
    size += n;
  }
  if (part.length > 0) out.push(part);
  return out;
}

const parse = (text: string): Record<string, unknown> | null => {
  if (text.length > 65_536) return null;
  try {
    const v = JSON.parse(text) as unknown;
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
};

const opener = (x: unknown): x is OpenerId => typeof x === "string" && (OPENER_IDS as readonly string[]).includes(x);
const has = <T extends object>(o: T, k: unknown): k is keyof T => typeof k === "string" && Object.hasOwn(o, k);
const team = (x: unknown): x is TeamId | null => x === null || x === "a" || x === "b";
const mutator = (x: unknown): x is MutatorId => (MUTATOR_IDS as readonly unknown[]).includes(x);
/** The rules of a match: each at most once. */
const rules = (x: unknown): x is MutatorId[] => Array.isArray(x) && x.length <= MUTATOR_IDS.length && x.every(mutator) && new Set(x).size === x.length;
/** A name as every page may show it: nothing invisible, nothing that turns the text about, no markup. */
export const cleanName = (x: unknown): string => (typeof x === "string" ? x.replace(/[\p{Cc}\p{Cf}\p{Cs}\p{Co}\u115f\u1160\u2800\u3164\uffa0<>&"]/gu, "").trim().slice(0, MAX_NAME).trim() : "");
/** A part of a packed copy (zip.ts). */
const isPart = (x: unknown): x is string => typeof x === "string" && x.length > 0 && x.length <= PART && /^[A-Za-z0-9+/=]+$/.test(x);
const pageId = (x: unknown): string => (typeof x === "string" ? x.slice(0, 40) : "");
const build = (x: unknown): x is string => typeof x === "string" && x.length > 0 && x.length <= 40;

/** undefined: not one. */
function readFill(x: unknown): Fill | null | undefined {
  if (x === null) return null;
  if (!x || typeof x !== "object") return undefined;
  const f = x as Record<string, unknown>;
  return has(DIFFICULTY, f.difficulty) && (f.style === "any" || has(STRATEGIES, f.style)) ? { difficulty: f.difficulty, style: f.style as Fill["style"] } : undefined;
}

/** Is there such a map? (By a random one's id alone: growing it takes tens of milliseconds, and the server has no use for it.) */
const namesMap = (x: unknown): x is string => typeof x === "string" && (MAPS.some((m) => m.id === x) || parseRandomMapId(x) !== null);

function readPlan(x: unknown): Plan | null {
  if (!x || typeof x !== "object") return null;
  const p = x as Record<string, unknown>;
  if (!namesMap(p.map) || !rules(p.mutators)) return null;
  if (!p.seats || typeof p.seats !== "object") return null;
  const seats: Plan["seats"] = {};
  for (const f of FACTIONS) {
    const s = (p.seats as Record<string, unknown>)[f] as Record<string, unknown> | undefined;
    if (s === undefined) continue;
    const fill = s ? readFill(s.fill) : undefined;
    if (!s || fill === undefined || !team(s.team)) return null;
    seats[f] = { fill, team: s.team };
  }
  return { map: p.map, mutators: p.mutators, seats };
}

/** A page's message as the server may act on it (orders still to sanitize per side), or null. */
export function readClientMsg(text: string): ClientMsg | null {
  if (text.length > MAX_IN) return null;
  const m = parse(text);
  if (!m) return null;
  switch (m.t) {
    case "create": {
      const plan = readPlan(m.plan);
      return int(m.proto) && build(m.build) && isKey(m.key) && plan ? { t: "create", proto: m.proto, build: m.build, name: cleanName(m.name), key: m.key, page: pageId(m.page), plan, ...(m.open === true ? { open: true } : {}) } : null;
    }
    case "hello":
      return int(m.proto) && build(m.build) && isKey(m.key) && isCode(m.code) && int(m.have) && (m.match === null || typeof m.match === "string")
        ? { t: "hello", proto: m.proto, build: m.build, name: cleanName(m.name), key: m.key, page: pageId(m.page), code: m.code, match: m.match === null ? null : (m.match as string).slice(0, 40), have: m.have, ...(m.plain === true ? { plain: true } : {}) }
        : null;
    case "name":
      return typeof m.name === "string" ? { t: "name", name: cleanName(m.name) } : null;
    case "pick":
      return opener(m.opener) ? { t: "pick", opener: m.opener } : null;
    case "sit":
      return isFaction(m.side) ? { t: "sit", side: m.side } : null;
    case "team":
      return isFaction(m.side) && team(m.team) ? { t: "team", side: m.side, team: m.team } : null;
    case "fill": {
      const fill = readFill(m.fill);
      return isFaction(m.side) && fill !== undefined ? { t: "fill", side: m.side, fill } : null;
    }
    case "open":
      return typeof m.on === "boolean" ? { t: "open", on: m.on } : null;
    case "remove":
      return int(m.who) ? { t: "remove", who: m.who } : null;
    case "cmd":
      return int(m.seq) && m.seq >= 0 && Array.isArray(m.c) && m.c.length <= 256 ? { t: "cmd", seq: m.seq, c: m.c as Command[] } : null;
    case "at":
      return int(m.have) && int(m.tick) ? { t: "at", have: m.have, tick: m.tick } : null;
    case "hash":
      return int(m.tick) && typeof m.h === "string" && m.h.length <= 16 ? { t: "hash", tick: m.tick, h: m.h } : null;
    case "over":
      return int(m.tick) ? { t: "over", tick: m.tick } : null;
    case "ping":
      return num(m.at) ? { t: "ping", at: m.at } : null;
    case "ready":
      return m.copies === true ? { t: "ready", copies: true } : { t: "ready" };
    case "copy":
      return int(m.tick) && int(m.i) && int(m.n) && m.i >= 0 && m.i < m.n && m.n <= MAX_PARTS && isPart(m.d) ? { t: "copy", tick: m.tick, i: m.i, n: m.n, d: m.d } : null;
    case "whole":
      return int(m.have) && m.have >= 0 ? { t: "whole", have: m.have } : null;
    case "start":
    case "jump":
    case "bye":
      return { t: m.t };
    default:
      return null;
  }
}

const seatPlan = (x: unknown): SeatPlan | null => {
  if (!x || typeof x !== "object") return null;
  const s = x as Record<string, unknown>;
  if (!isFaction(s.side)) return null;
  if (s.kind === "human") return { side: s.side, kind: "human", name: cleanName(s.name) };
  if (s.kind === "ai" && has(STRATEGIES, s.strategy) && has(DIFFICULTY, s.difficulty) && int(s.seed))
    return { side: s.side, kind: "ai", strategy: s.strategy, difficulty: s.difficulty, seed: s.seed };
  return null;
};

function readSetup(x: unknown): BattleSetup | null {
  if (!x || typeof x !== "object") return null;
  const s = x as Record<string, unknown>;
  if (typeof s.id !== "string" || typeof s.map !== "string" || !isKnownMapId(s.map) || !int(s.seed)) return null;
  if (!Array.isArray(s.mutators) || !s.mutators.every(mutator)) return null;
  const openers: Partial<Record<Faction, OpenerId>> = {};
  if (!s.openers || typeof s.openers !== "object") return null;
  for (const [f, o] of Object.entries(s.openers as Record<string, unknown>)) if (isFaction(f) && opener(o)) openers[f] = o;
  if (!Array.isArray(s.seats)) return null;
  const seats: SeatPlan[] = [];
  for (const x of s.seats) {
    const p = seatPlan(x);
    if (!p || seats.some((q) => q.side === p.side)) return null;
    seats.push(p);
  }
  if (!["blue", "red"].every((f) => seats.some((p) => p.side === f))) return null;
  let teams: Teams | undefined;
  if (s.teams !== undefined) {
    if (!s.teams || typeof s.teams !== "object") return null;
    teams = {};
    for (const [f, t] of Object.entries(s.teams as Record<string, unknown>)) {
      if (!isFaction(f) || (t !== "a" && t !== "b")) return null;
      teams[f] = t;
    }
  }
  const st = s.standIn as Record<string, unknown> | undefined;
  if (!st || !has(STRATEGIES, st.strategy) || !has(DIFFICULTY, st.difficulty) || !int(st.seed)) return null;
  return {
    id: s.id.slice(0, 40), map: s.map, seed: s.seed, mutators: s.mutators as MutatorId[], openers, seats, ...(teams ? { teams } : {}),
    standIn: { strategy: st.strategy, difficulty: st.difficulty, seed: st.seed }
  };
}

const logEvent = (x: unknown): LogEvent | null => {
  if (int(x)) return x;
  if (!x || typeof x !== "object") return null;
  const o = x as Record<string, unknown>;
  if ("ai" in o) return isFaction(o.ai) && typeof o.on === "boolean" ? { ai: o.ai, on: o.on } : null;
  // an order: the server stamped and checked it; check it again here (a page acts only on well-formed ones)
  return isFaction(o.faction) ? sanitizeCommand(o, o.faction) : null;
};

/** The server's message as a page may act on it, or null. */
export function readServerMsg(text: string): ServerMsg | null {
  const m = parse(text);
  if (!m) return null;
  switch (m.t) {
    case "lobby": {
      if (!int(m.proto) || !isCode(m.code) || !isFaction(m.you) || !isFaction(m.leader) || typeof m.map !== "string" || !isKnownMapId(m.map)) return null;
      if (!Array.isArray(m.seats) || !Array.isArray(m.mutators) || !m.mutators.every(mutator)) return null;
      const seats: SeatView[] = [];
      for (const v of m.seats as unknown[]) {
        const s = v as Record<string, unknown> | null;
        const fill = s ? readFill(s.fill) : undefined;
        if (!s || !isFaction(s.side) || fill === undefined || !team(s.team)) return null;
        seats.push({ side: s.side, fill, team: s.team, name: s.name === null ? null : cleanName(s.name), who: int(s.who) ? s.who : null, pick: opener(s.pick) ? s.pick : null, online: s.online === true });
      }
      return { t: "lobby", proto: m.proto, code: m.code, you: m.you, leader: m.leader, seats, map: m.map, mutators: m.mutators, open: m.open === true };
    }
    case "start": {
      const setup = readSetup(m.setup);
      return setup && isFaction(m.you) && int(m.from) && m.from >= 0 ? { t: "start", you: m.you, setup, from: m.from } : null;
    }
    case "ev": {
      if (!int(m.from) || m.from < 0 || !Array.isArray(m.e) || !int(m.ack)) return null;
      const e = (m.e as unknown[]).map(logEvent);
      return e.every((x) => x !== null) ? { t: "ev", from: m.from, e: e as LogEvent[], ack: m.ack } : null;
    }
    case "pong":
      return num(m.at) ? { t: "pong", at: m.at } : null;
    case "keep":
      return int(m.tick) ? { t: "keep", tick: m.tick } : null;
    case "copy":
      return int(m.tick) && int(m.have) && m.have >= 0 && typeof m.h === "string" && int(m.n) && m.n > 0 && m.n <= MAX_PARTS ? { t: "copy", tick: m.tick, have: m.have, h: m.h, n: m.n } : null;
    case "part":
      return int(m.i) && m.i >= 0 && isPart(m.d) ? { t: "part", i: m.i, d: m.d } : null;
    case "hold":
      return m.side === null || isFaction(m.side) ? { t: "hold", side: m.side } : null;
    case "wait":
      return { t: "wait" };
    case "end":
      return (END_WHY as readonly unknown[]).includes(m.why) ? { t: "end", why: m.why as EndWhy } : null;
    default:
      return null;
  }
}

/** The server's list as a page may show it, or null. (A game that makes no sense is left out.) */
export function readList(x: unknown): GameList | null {
  if (!x || typeof x !== "object") return null;
  const { games, fighting } = x as Record<string, unknown>;
  if (!Array.isArray(games) || !int(fighting)) return null;
  const read = (g: unknown): Listing | null => {
    if (!g || typeof g !== "object") return null;
    const { code, by, map, mutators, people, of, teams } = g as Record<string, unknown>;
    if (!isCode(code) || typeof by !== "string" || !namesMap(map) || !rules(mutators) || !int(people) || !int(of)) return null;
    return { code, by: cleanName(by), map, mutators, people, of, teams: teams === true };
  };
  return { games: games.slice(0, MAX_LIST).map(read).filter((g) => g !== null), fighting };
}

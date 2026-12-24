/**
 * One battle on the game server (ONLINE.md "A battle on the server"): its
 * lobby, then its turn log, then its lobby again for a rematch. It never plays
 * the battle: it puts everyone's orders in one sequence, ten ticks a second,
 * and remembers it, so any page can be sent what it missed. No sockets, timers
 * or clock of its own: whoever holds it hands it links and calls pump() a few
 * dozen times a second (battles.ts; the tests drive it by hand).
 *
 * A person is their key: it keeps their corner through reloads, lost
 * connections and Leave. In the battle each person's seat is played by an AI
 * while they are away (an event in the log, so every page switches on the
 * same tick).
 */
import { DIFFICULTY, STRATEGIES, type Difficulty, type StrategyName } from "../sim/ai/commander";
import { MAPS } from "../sim/maps";
import { allowedOpener, pickAiOpener, type OpenerId } from "../sim/openers";
import { makeRules, strategyFits } from "../sim/rules";
import { DUO, FACTIONS, cleanTeams } from "../sim/sides";
import type { Command, Faction, TeamId, Teams, World } from "../sim/types";
import {
  PROTO, chunk, sanitizeCommand, splitOrder,
  type BattleSetup, type ClientMsg, type EndWhy, type Fill, type Listing, type LogEvent, type Plan, type SeatPlan, type ServerMsg
} from "./protocol";

export const TICK_MS = 100;
/** The clock starts once every page has loaded the battle, or after this long. */
export const LOAD_MS = 20_000;
/** Not heard from for this long: an AI plays the seat. */
export const DROP_MS = 12_000;
/** This many ticks behind: everyone waits for them… */
export const LAG_TICKS = 40;
/** …for at most this long at a time, then the battle goes on. */
export const STALL_MAX_MS = 8000;
/** This many ticks behind is as good as gone: an AI plays the seat, and nobody waits. */
export const GONE_TICKS = 300;
/** The seat goes back to its person within this many ticks of the clock. */
export const RETURN_TICKS = 12;
/** Pages check their worlds against each other every this many ticks (match.ts HASH_EVERY). */
const CHECK_EVERY = 100;
/** A page is asked for a copy of the battle this often (ticks), and given this long to send it (REJOIN.md). */
const COPY_EVERY = 200;
export const COPY_WAIT_MS = 60_000;
/** Once the battle is decided for those waiting in the lobby, a page still catching up on it has this long. */
const FINISH_MS = 30_000;
/** In the lobby, somebody away this long loses their corner to a newcomer who finds no other. */
const AWAY_MS = 120_000;
/** In a public game, somebody who came after whoever leads: they may only have looked in. */
const GUEST_AWAY_MS = 20_000;
/** Orders of one seat that may wait for a tick; more than that is no person. */
const QUEUE_MAX = 256;
/**
 * What a seat's orders may add to the log, counted in units named (and a few for the order itself): a whole army
 * ordered about for minutes on end, then this much a second. The log is kept for as long as the battle.
 */
const ORDERS_SAVED = 60_000;
const ORDERS_A_SECOND = 600;
/** Characters waiting for a page that doesn't take them, before it is let go (it may connect again). */
const LINK_DEAD = 4_000_000;
/** Characters on their way to a page before it is sent more of the log. */
const LINK_FULL = 256 * 1024;

/** A page's connection. */
export interface Link {
  send(text: string): void;
  close(code: number, why: string): void;
  /** Characters sent and not yet gone out. */
  buffered(): number;
}

/** The close codes a page doesn't come back from by itself (socket.ts says what each means). */
export const CLOSE = { replaced: 4001, ended: 4004, flood: 4008, busy: 4013, slow: 4503 } as const;

/** A copy of the battle after a tick, as a page packed it: the server can't read it. */
interface Kept {
  tick: number;
  /** The log's length then. */
  have: number;
  /** The check number the pages settled on. */
  h: string;
  parts: readonly string[];
}

interface Corner {
  side: Faction;
  fill: Fill | null;
  team: TeamId | null;
}

interface Person {
  key: string;
  /** Their number here, by when they came. */
  who: number;
  name: string;
  side: Faction;
  pick: OpenerId;
  link: Link | null;
  /** When we last heard from them. */
  heard: number;
  /** Their page shows the lobby (after a battle: not while it shows the report). */
  inLobby: boolean;
  // --- in a battle
  /** Their page has loaded it. */
  ready: boolean;
  /** They left (Leave, or put out for a world that differs); their key still lets them back. */
  left: boolean;
  /** Log events sent on this connection. */
  sent: number;
  /** The tick their page has played to. */
  tick: number;
  /** Which of their pages this is, the next order number expected of it, and of others they had (each counts its own). */
  page: string;
  seq: number;
  seqs: Map<string, number>;
  /** Their orders for the next tick, and what more they may add to the log (ORDERS_SAVED) as of when. */
  queue: Command[];
  spare: number;
  spareAt: number;
  /** Their browser can make copies of the battle; the tick of the last one asked for. */
  copies: boolean;
  asked: number;
  /** The copy on its way to them, and its next part (the log waits behind it). */
  parcel: { of: Kept; next: number } | null;
  /** The last copy given to this page, and whether it may still say that it's no use (once). */
  given: Kept | null;
  mayRefuse: boolean;
  /** An AI plays their seat. */
  standIn: boolean;
  lagSince: number | null;
  lagWaived: boolean;
  /** The tick their page saw the battle decided on (null: not yet), and whether a new page of theirs waits for the lobby. */
  over: number | null;
  waiting: boolean;
}

export interface RoomOptions {
  code: string;
  /** The game's build: every page's must be the same. */
  build: string;
  plan: Plan;
  /** On the list of games, for anyone to join (PUBLIC-GAMES.md). */
  open?: boolean;
  /** The address it was made from (null: not known). */
  from?: string | null;
  /** Milliseconds, never backwards. */
  now: () => number;
  /** 0 to 1. */
  random: () => number;
}

export class Room {
  readonly code: string;
  readonly build: string;
  phase: "lobby" | "battle" = "lobby";
  /** Since when nobody has been connected (null: somebody is). */
  emptySince: number | null;
  /** When this lobby or battle began. */
  since: number;
  readonly from: string | null;
  private open: boolean;
  /** The keys of those put out of the lobby. */
  private readonly removed = new Set<string>();
  private came = 0;
  private readonly map: string;
  private readonly plan: Plan;
  private readonly now: () => number;
  private readonly random: () => number;
  private readonly corners: Corner[];
  /** In the order they came. */
  private people: Person[] = [];
  // --- the battle
  private setup: BattleSetup | null = null;
  private battles = 0;
  private log: LogEvent[] = [];
  /** What the log's orders add up to, as ORDERS_SAVED counts. */
  private logSize = 0;
  private ticks = 0;
  /** When the next tick ends (null: the clock isn't running). */
  private nextAt: number | null = null;
  private loadBy = 0;
  private readonly controls: { ai: Faction; on: boolean }[] = [];
  private holding: Faction | null = null;
  private decidedAt: number | null = null;
  /** Check numbers told so far, by tick and seat, and those settled: the number and how many agreed on it. */
  private readonly told = new Map<number, Map<Faction, string>>();
  private readonly settled = new Map<number, { h: string; by: number }>();
  /** The newest copy of the battle, and the one asked for (`have`: −1 until that tick has ended). */
  private kept: Kept | null = null;
  private due: { from: Person; tick: number; since: number; have: number; n: number; parts: string[] } | null = null;

  constructor(o: RoomOptions) {
    this.code = o.code;
    this.build = o.build;
    this.plan = o.plan;
    this.map = o.plan.map;
    this.open = !!o.open;
    this.from = o.from ?? null;
    this.now = o.now;
    this.random = o.random;
    this.since = this.emptySince = this.now();
    const sides = MAPS.find((m) => m.id === this.map)?.players === 4 ? FACTIONS : DUO;
    this.corners = sides.map((side) => {
      const want = o.plan.seats[side];
      const fill: Fill = { difficulty: "normal", style: "any" };
      return { side, fill: want ? want.fill ?? (this.mayBeEmpty(side) ? null : fill) : fill, team: sides.length > 2 ? want?.team ?? null : null };
    });
  }

  /** Since when it may give way to another on a full server: a lobby nobody is in, or a battle everybody left (null: it may not). */
  get idleSince(): number | null {
    return this.phase === "lobby" || this.people.every((p) => p.left) ? this.emptySince : null;
  }

  /** Nobody has a corner here, nor a battle to come back to. */
  get deserted(): boolean {
    return this.phase === "lobby" && !this.people.length;
  }

  /** Is somebody playing a battle here right now? */
  get fought(): boolean {
    return this.phase === "battle" && this.people.some((p) => this.playing(p));
  }

  /** This game as the list shows it; null while there is nothing to join. */
  listing(): Listing | null {
    const leader = this.leader();
    if (this.phase !== "lobby" || !this.open || !leader?.inLobby) return null;
    const taken = (c: Corner) => {
      const p = this.sitter(c.side);
      return !!p && !this.longGone(p);
    };
    const playing = this.corners.filter((c) => c.fill || taken(c));
    const people = playing.filter(taken).length;
    if (people === playing.length) return null;
    return {
      code: this.code, by: leader.name, map: this.map, mutators: this.plan.mutators, people, of: playing.length,
      teams: playing.some((c) => c.team)
    };
  }

  /** How much there is to remember of the battle: ticks, orders and the units they name. */
  get size(): number {
    return this.ticks + this.logSize;
  }

  /** Ticks ended so far. */
  sealed(): number {
    return this.ticks;
  }

  // ------------------------------------------------------------- people ---

  /** A page comes in, or comes back: null, or why it can't. */
  enter(link: Link, hello: { name: string; key: string; page: string; match: string | null; have: number; plain?: boolean }): EndWhy | null {
    if (this.removed.has(hello.key)) return "removed";
    let p = this.people.find((x) => x.key === hello.key);
    const holds = this.setup !== null && hello.match === this.setup.id && hello.have >= 0;
    // (a page of an earlier battle, still on its report: it has no part in this one until its person asks for the rematch)
    if (this.phase === "battle" && !holds && hello.match !== null) return "gone";
    if (this.phase === "battle" && !holds && this.isOver()) this.toLobby();
    if (this.phase === "battle" && !p) return "started";
    // (a page that still shows a battle this one has moved on from: its report, or the end of a log it can't get any more)
    const stale = this.phase === "lobby" && hello.match !== null;
    if (stale && (!p || p.over === null)) return "gone";
    if (!p) {
      const side = this.freeCorner();
      if (!side) return "full";
      p = {
        key: hello.key, who: ++this.came, name: "", side, pick: "industry", link: null, heard: 0, inLobby: false,
        ready: false, left: false, sent: 0, tick: 0, page: hello.page, seq: 0, seqs: new Map(), queue: [], spare: ORDERS_SAVED, spareAt: this.now(),
        copies: false, asked: -1, parcel: null, given: null, mayRefuse: false, standIn: false, lagSince: null, lagWaived: false, over: null, waiting: false
      };
      this.people.push(p);
    }
    if (p.link && p.link !== link) p.link.close(CLOSE.replaced, "opened again elsewhere");
    this.turnTo(p, hello.page);
    // (whatever was on its way to or from the page they had is lost)
    p.parcel = p.given = null;
    if (this.due?.from === p) this.due = null;
    p.link = link;
    p.heard = this.now();
    p.name = hello.name || p.name || `Player ${this.people.indexOf(p) + 1}`;
    this.emptySince = null;
    if (this.phase === "lobby") {
      p.inLobby = !stale;
      this.showLobby();
      return null;
    }
    if (!holds && p.over !== null && !this.lying(p)) {
      p.waiting = true;
      this.tell(p, { t: "wait" });
      return null;
    }
    p.left = false;
    if (holds) p.sent = Math.min(hello.have, this.log.length);
    else {
      // (a fresh page: it plays the battle from the newest copy, or else from the start, and numbers its orders from 0)
      const kept = hello.plain ? null : this.kept;
      const from = kept?.have ?? 0;
      Object.assign(p, { ready: false, copies: false, sent: from, tick: 0, seq: 0, queue: [], over: null, waiting: false });
      this.tell(p, { t: "start", you: p.side, setup: this.setup!, from });
      if (kept) this.sendCopy(p, kept);
    }
    if (this.holding) this.tell(p, { t: "hold", side: this.holding });
    this.flush(p);
    return null;
  }

  /** Which page of theirs it is now: another numbers its orders by itself. */
  private turnTo(p: Person, page: string): void {
    if (p.page === page) return;
    p.seqs.set(p.page, p.seq);
    if (p.seqs.size > 16) p.seqs.delete(p.seqs.keys().next().value!);
    p.page = page;
    p.seq = p.seqs.get(page) ?? 0;
  }

  /** The page's connection is gone. */
  lost(link: Link): void {
    const p = this.at(link);
    if (!p) return;
    p.link = null;
    p.inLobby = false;
    if (this.phase === "lobby") this.showLobby();
  }

  receive(link: Link, m: ClientMsg): void {
    const p = this.at(link);
    if (!p) return;
    p.heard = this.now();
    switch (m.t) {
      case "ping":
        return this.tell(p, { t: "pong", at: m.at });
      case "bye":
        return this.bye(p);
      case "name":
        p.name = m.name || p.name;
        return this.showLobby();
      case "pick":
      case "sit":
      case "team":
      case "fill":
      case "open":
      case "remove":
      case "start":
        if (this.phase === "lobby" && p.inLobby) this.choose(p, m);
        return;
      default:
        if (this.phase === "battle" && !p.waiting) this.inBattle(p, m);
        // (a copy of a battle that has since ended was no use to it, and there is no log any more)
        else if (m.t === "whole") this.putOut(p, "gone", p.left);
    }
  }

  /** End it for everyone here (the server is closing, or it has gone on for too long). */
  end(why: EndWhy): void {
    for (const p of this.people) this.putOut(p, why);
  }

  // -------------------------------------------------------------- lobby ---

  private choose(p: Person, m: Extract<ClientMsg, { t: "pick" | "sit" | "team" | "fill" | "open" | "remove" | "start" }>): void {
    const leads = this.leader() === p;
    if (m.t === "pick") p.pick = m.opener;
    else if (m.t === "start") {
      if (leads) this.start();
      return;
    } else if (m.t === "open") {
      if (!leads) return;
      this.open = m.on;
    } else if (m.t === "remove") {
      const who = this.people.find((x) => x.who === m.who);
      // (nobody puts out a person who came before them and whose phone is locked for a moment)
      if (!leads || !who || who.who <= p.who) return;
      this.removed.add(who.key);
      this.people = this.people.filter((x) => x !== who);
      this.putOut(who, "removed");
    } else {
      const corner = this.corners.find((c) => c.side === m.side);
      if (!corner) return;
      const sitter = this.sitter(m.side);
      if (m.t === "sit") {
        if (sitter || (!corner.fill && this.open && !leads)) return;
        p.side = m.side;
      } else if (m.t === "team") {
        if (this.corners.length < 3 || (sitter ? sitter !== p : !leads)) return;
        corner.team = m.team;
      } else {
        if (!leads || (m.fill === null && !this.mayBeEmpty(m.side))) return;
        corner.fill = m.fill;
      }
    }
    this.showLobby();
  }

  /** Blue and red always play (sim/maps.ts MatchOptions.sides). */
  private mayBeEmpty(side: Faction): boolean {
    return side !== "blue" && side !== "red";
  }

  private sitter(side: Faction): Person | undefined {
    return this.people.find((p) => p.side === side);
  }

  /** Away so long that a newcomer may have their corner. */
  private longGone(p: Person): boolean {
    const leader = this.leader();
    const guest = this.open && !!leader?.inLobby && p.who > leader.who;
    return !p.link && this.now() - p.heard >= (guest ? GUEST_AWAY_MS : AWAY_MS);
  }

  /** The corner a newcomer gets: one that plays anyway, then one marked empty (not in a public game: it is kept smaller), then that of whoever has been away longest. */
  private freeCorner(): Faction | null {
    const free = this.corners.filter((c) => !this.sitter(c.side));
    const c = free.find((x) => x.fill) ?? (this.open ? undefined : free[0]);
    if (c) return c.side;
    const away = this.people.filter((p) => this.longGone(p)).sort((a, b) => a.heard - b.heard)[0];
    if (!away) return null;
    this.people = this.people.filter((p) => p !== away);
    return away.side;
  }

  /** Who starts the battle and sets the empty corners: whoever came first of those here. */
  private leader(): Person | undefined {
    return this.people.find((p) => p.inLobby) ?? this.people[0];
  }

  private showLobby(): void {
    const leader = this.leader();
    if (this.phase !== "lobby" || !leader) return;
    const seats = this.corners.map((c) => {
      const p = this.sitter(c.side);
      return { side: c.side, fill: c.fill, team: c.team, name: p?.name ?? null, who: p?.who ?? null, pick: p?.pick ?? null, online: !!p?.inLobby };
    });
    const here = this.people.filter((p) => p.inLobby);
    for (const p of here)
      this.tell(p, { t: "lobby", proto: PROTO, code: this.code, you: p.side, leader: leader.side, seats, map: this.map, mutators: this.plan.mutators, open: this.open });
    // (somebody who doesn't take what they're sent was let go just now: the others see them away)
    if (here.some((p) => !p.inLobby)) this.showLobby();
  }

  private start(): void {
    const { mutators } = this.plan;
    const rules = makeRules(mutators);
    const rnd = () => (this.random() * 0x7fffffff) | 0;
    const style = (d: Difficulty, want: Fill["style"]): StrategyName => {
      if (want !== "any" && strategyFits(STRATEGIES[want], rules)) return want;
      const pool = DIFFICULTY[d].pool.filter((s) => strategyFits(STRATEGIES[s], rules));
      return pool[Math.floor(this.random() * pool.length)] ?? "balanced";
    };
    const seats: SeatPlan[] = [];
    const teams: Teams = {};
    for (const c of this.corners) {
      const p = this.sitter(c.side);
      if (p) seats.push({ side: c.side, kind: "human", name: p.name });
      else if (c.fill) seats.push({ side: c.side, kind: "ai", strategy: style(c.fill.difficulty, c.fill.style), difficulty: c.fill.difficulty, seed: rnd() });
      else continue;
      if (c.team) teams[c.side] = c.team;
    }
    const seed = rnd();
    const openers: BattleSetup["openers"] = {};
    for (const s of seats) {
      const want = s.kind === "ai" ? pickAiOpener(s.strategy, seed, s.side) : this.sitter(s.side)!.pick;
      // (what a side may start with is a matter of the rules alone: no world is needed to tell)
      const ok = allowedOpener({ rules } as World, s.side, want);
      if (ok) openers[s.side] = ok;
    }
    const allies = cleanTeams(seats.map((s) => s.side), teams);
    this.setup = {
      id: `${this.code}-${++this.battles}-${rnd().toString(36)}`, map: this.map, seed, mutators: mutators.slice(), openers, seats,
      ...(allies ? { teams: allies } : {}),
      // (it plays for a person: Normal, with no income handicap either way)
      standIn: { strategy: style("normal", "any"), difficulty: "normal", seed: rnd() }
    };
    // (whoever is still on the last battle's report comes in through its Rematch; an AI plays until then)
    for (const p of this.people) if (p.link && !p.inLobby) this.putOut(p, "gone");
    this.phase = "battle";
    this.since = this.now();
    this.loadBy = this.now() + LOAD_MS;
    this.log = [];
    this.logSize = 0;
    this.ticks = 0;
    this.nextAt = this.holding = this.decidedAt = null;
    this.controls.length = 0;
    this.told.clear();
    this.settled.clear();
    this.kept = this.due = null;
    for (const p of this.people) {
      Object.assign(p, { inLobby: false, ready: false, left: false, sent: 0, tick: 0, seq: 0, queue: [], copies: false, asked: -1, parcel: null, given: null, mayRefuse: false, standIn: false, lagSince: null, lagWaived: false, over: null, waiting: false });
      p.seqs.clear();
      this.tell(p, { t: "start", you: p.side, setup: this.setup, from: 0 });
      if (!p.link) this.hand(p, true);
    }
  }

  /** The battle is over: the lobby again, everyone in the corner they had. */
  private toLobby(): void {
    this.phase = "lobby";
    this.since = this.now();
    // (a page still playing the end of it gets all that's left)
    for (const p of this.people) if (p.link && !p.waiting) this.flush(p, Infinity);
    this.setup = this.kept = this.due = null;
    this.log = [];
    this.people = this.people.filter((p) => !p.left);
    for (const p of this.people) {
      p.inLobby = p.waiting;
      p.waiting = false;
      p.parcel = null;
    }
    this.showLobby();
  }

  // ------------------------------------------------------------- battle ---

  private inBattle(p: Person, m: ClientMsg): void {
    switch (m.t) {
      case "ready":
        p.ready = true;
        p.copies = !!m.copies;
        return;
      case "copy":
        return this.takePart(p, m);
      case "jump":
        if (!this.kept || p.parcel || p.given === this.kept || this.kept.tick <= p.tick + CHECK_EVERY) return;
        p.sent = Math.max(p.sent, this.kept.have);
        return this.sendCopy(p, this.kept);
      case "whole":
        if (!p.mayRefuse) return;
        p.mayRefuse = false;
        p.parcel = null;
        p.sent = Math.min(m.have, this.log.length);
        return;
      case "at":
        p.tick = Math.min(Math.max(p.tick, m.tick), this.ticks);
        return;
      case "cmd": {
        // in order: the part not had yet (after a lost connection they come again), nothing past a gap
        if (m.seq > p.seq) return;
        const fresh = m.c.slice(p.seq - m.seq);
        p.seq += fresh.length;
        for (const raw of fresh) {
          const c = sanitizeCommand(raw, p.side);
          if (c && p.queue.length < QUEUE_MAX && this.affords(p, c)) p.queue.push(...splitOrder(c));
        }
        return;
      }
      case "over":
        if (m.tick <= this.ticks) p.over ??= m.tick;
        return;
      case "hash":
        this.check(p, m.tick, m.h);
        return;
    }
  }

  /** May this order go into the log? Always for a person's; not for a flood of huge ones. */
  private affords(p: Person, c: Command): boolean {
    const cost = 8 + ("unitIds" in c ? c.unitIds.length : 0);
    const now = this.now();
    p.spare = Math.min(ORDERS_SAVED, p.spare + ((now - p.spareAt) / 1000) * ORDERS_A_SECOND);
    p.spareAt = now;
    if (cost > p.spare) return false;
    p.spare -= cost;
    this.logSize += cost;
    return true;
  }

  private bye(p: Person): void {
    p.link = null;
    p.inLobby = false;
    p.left = true;
    if (this.phase === "battle") return;
    this.people = this.people.filter((x) => x !== p);
    this.showLobby();
  }

  /** Someone whose page is there and playing. */
  private playing(p: Person): boolean {
    return !!p.link && !p.left && !p.waiting && p.over === null;
  }

  /** They said the battle was decided on a tick somebody else has played past: it wasn't. */
  private lying(p: Person): boolean {
    return p.over !== null && this.people.some((q) => q !== p && q.over === null && q.tick > p.over!);
  }

  /** Has everyone there seen the end (or had long enough to)? */
  private isOver(): boolean {
    for (const p of this.people)
      if (this.lying(p)) {
        p.over = null;
        // (a page of theirs that waits for the lobby goes back into the battle)
        if (p.waiting && p.link) this.enter(p.link, { name: p.name, key: p.key, page: p.page, match: null, have: -1 });
      }
    if (!this.people.some((p) => p.over !== null)) {
      this.decidedAt = null;
      return false;
    }
    this.decidedAt ??= this.now();
    return !this.people.some((p) => this.playing(p)) || this.now() - this.decidedAt > FINISH_MS;
  }

  /** Call a few dozen times a second. */
  pump(): void {
    const now = this.now();
    if (this.people.some((p) => p.link)) this.emptySince = null;
    else this.emptySince ??= now;
    if (this.phase !== "battle") return;
    if (this.isOver()) {
      // (somebody may still be playing the end of it)
      for (const p of this.people) if (p.link && !p.waiting) this.flush(p);
      if (this.people.some((p) => p.waiting)) this.toLobby();
      return;
    }
    const there = this.people.filter((p) => this.playing(p));
    if (!there.length) {
      this.nextAt = null; // (it stops here until somebody comes back)
      return;
    }
    const slow = this.waitingFor(there, now);
    if (slow !== this.holding) {
      this.holding = slow;
      for (const p of there) this.tell(p, { t: "hold", side: slow });
    }
    if (slow) this.nextAt = null;
    else {
      this.nextAt ??= now + TICK_MS;
      // (a server that was held up doesn't make up for it)
      if (now - this.nextAt > 1000) this.nextAt = now;
      while (now >= this.nextAt) {
        this.seal(now);
        this.nextAt += TICK_MS;
      }
    }
    for (const p of there) this.flush(p);
  }

  private behind(p: Person): number {
    return this.ticks - p.tick;
  }

  private gone(p: Person, now: number): boolean {
    return p.left || now - p.heard > DROP_MS || this.behind(p) > GONE_TICKS;
  }

  /** Whose page the clock waits for: one still loading at the start, or one that has fallen behind. */
  private waitingFor(there: Person[], now: number): Faction | null {
    if (this.ticks === 0 && now < this.loadBy) return there.find((p) => !p.ready)?.side ?? null;
    let slow: Faction | null = null;
    for (const p of there) {
      const counts = !p.standIn && !this.gone(p, now);
      if (!counts || this.behind(p) <= (p.lagSince === null ? LAG_TICKS : LAG_TICKS / 2)) {
        p.lagSince = null;
        p.lagWaived = false;
        continue;
      }
      p.lagSince ??= now;
      if (now - p.lagSince > STALL_MAX_MS) p.lagWaived = true;
      if (!p.lagWaived) slow ??= p.side;
    }
    return slow;
  }

  /** End a tick: seats that change hands, every order that has come in, its end. */
  private seal(now: number): void {
    for (const p of this.people) {
      const gone = this.gone(p, now);
      if (gone && !p.standIn) this.hand(p, true);
      else if (!gone && p.standIn && p.link && p.ready && this.behind(p) <= RETURN_TICKS) this.hand(p, false);
    }
    this.log.push(...this.controls.splice(0));
    for (const side of FACTIONS) {
      const p = this.sitter(side);
      if (!p) continue;
      // (while an AI plays the seat, its person's late orders go nowhere)
      if (!p.standIn) this.log.push(...p.queue);
      p.queue.length = 0;
    }
    this.log.push(this.ticks++);
    if (this.due?.tick === this.ticks) this.due.have = this.log.length;
    if (this.ticks % COPY_EVERY === 1) this.askForCopy(now);
  }

  // ------------------------------------------------------------- copies ---

  /** Ask the next page in turn for a copy of its world at the next check, unless one is still coming in. */
  private askForCopy(now: number): void {
    const due = this.due;
    const allHere = !!due?.n && due.parts.length >= due.n;
    if (due && !allHere && now - due.since < COPY_WAIT_MS && due.from.link && !due.from.standIn) return;
    const [p] = this.people
      .filter((q) => this.playing(q) && q.ready && q.copies && !q.standIn && this.behind(q) <= LAG_TICKS / 2)
      .sort((a, b) => a.asked - b.asked);
    this.due = null;
    if (!p) return;
    const tick = Math.ceil(this.ticks / CHECK_EVERY) * CHECK_EVERY;
    p.asked = tick;
    this.due = { from: p, tick, since: now, have: -1, n: 0, parts: [] };
    this.tell(p, { t: "keep", tick });
  }

  private takePart(p: Person, m: Extract<ClientMsg, { t: "copy" }>): void {
    const due = this.due;
    if (due?.from !== p || m.tick !== due.tick || m.i !== due.parts.length || m.i >= m.n || (due.n && m.n !== due.n)) return;
    due.n = m.n;
    due.parts.push(m.d);
    this.keepCopy();
  }

  /** The copy asked for is all here, and the pages agree on that tick: it's the one to hand out. */
  private keepCopy(): void {
    const due = this.due;
    const right = due && this.settled.get(due.tick);
    if (!right || due.have < 0 || !due.n || due.parts.length < due.n) return;
    this.kept = { tick: due.tick, have: due.have, h: right.h, parts: due.parts };
    this.due = null;
  }

  /** Send them this copy; what they get of the log comes after it. */
  private sendCopy(p: Person, of: Kept): void {
    this.tell(p, { t: "copy", tick: of.tick, have: of.have, h: of.h, n: of.parts.length });
    p.parcel = { of, next: 0 };
    p.given = of;
    p.mayRefuse = true;
  }

  private hand(p: Person, toAi: boolean): void {
    p.standIn = toAi;
    this.controls.push({ ai: p.side, on: toAi });
    // (nobody waits for their word on the worlds any more)
    if (toAi) for (const tick of [...this.told.keys()]) this.count(tick);
  }

  /** Send a page the log it doesn't have, as fast as its connection takes it. */
  private flush(p: Person, limit = LINK_FULL): void {
    while (p.link && p.parcel && p.link.buffered() < limit) {
      const { of, next } = p.parcel;
      this.tell(p, { t: "part", i: next, d: of.parts[next]! });
      p.parcel = next + 1 < of.parts.length ? { of, next: next + 1 } : null;
    }
    while (p.link && !p.parcel && p.sent < this.log.length && p.link.buffered() < limit)
      for (const e of chunk(this.log.slice(p.sent, p.sent + 4000), 48)) {
        this.tell(p, { t: "ev", from: p.sent, e, ack: p.seq - 1 });
        p.sent += e.length;
      }
  }

  /** A page's check number for a tick: all the same, or the odd ones out go. */
  private check(p: Person, tick: number, h: string): void {
    if (tick <= 0 || tick > this.ticks || tick % CHECK_EVERY !== 0) return;
    const done = this.settled.get(tick);
    if (done) {
      if (done.h === h) return;
      if (done.by > 1) this.putOut(p, "split");
      else this.split();
      return;
    }
    let told = this.told.get(tick);
    if (!told) this.told.set(tick, (told = new Map()));
    if (told.has(p.side)) return;
    told.set(p.side, h);
    this.count(tick);
  }

  /** Is this tick's number settled by what the pages have said? */
  private count(tick: number): void {
    const told = this.told.get(tick);
    if (!told) return;
    const count = new Map<string, number>();
    for (const x of told.values()) count.set(x, (count.get(x) ?? 0) + 1);
    const [top, by] = [...count].sort((a, b) => b[1] - a[1])[0]!;
    const voters = this.people.filter((x) => told.has(x.side) || (this.playing(x) && !x.standIn)).length;
    if (count.size === 1 ? by < voters : by * 2 <= voters && told.size < voters) return; // (more to come)
    this.told.delete(tick);
    if (count.size > 1 && by * 2 <= voters) return this.split();
    this.settled.set(tick, { h: top, by });
    for (const x of this.people) if (told.has(x.side) && told.get(x.side) !== top) this.putOut(x, "split");
    this.keepCopy();
  }

  /** The worlds differ and nobody can say whose is right: no result for anyone, and the lobby for whoever comes back. */
  private split(): void {
    this.end("split");
    for (const p of this.people) p.left = false;
    this.toLobby();
  }

  // ------------------------------------------------------------- inside ---

  private at(link: Link): Person | undefined {
    return this.people.find((p) => p.link === link);
  }

  private tell(p: Person, m: ServerMsg): void {
    if (!p.link) return;
    // (the log is only sent as fast as it's taken: flush)
    if (m.t !== "ev" && p.link.buffered() > LINK_DEAD) {
      p.link.close(CLOSE.slow, "not reading");
      p.link = null;
      p.inLobby = false;
      return;
    }
    p.link.send(JSON.stringify(m));
  }

  private putOut(p: Person, why: EndWhy, left = true): void {
    if (this.due?.from === p) this.due = null;
    this.tell(p, { t: "end", why });
    p.link?.close(CLOSE.ended, why);
    p.link = null;
    p.inLobby = false;
    p.left = left;
  }
}



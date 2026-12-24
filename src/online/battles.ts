/**
 * Every battle on one game server (ONLINE.md "Limits"): makes them, finds them
 * by their code, forgets them, and stands between a page's connection and its
 * battle. No sockets or timers of its own: server/serve.ts gives it both.
 */
import { CODE_ALPHABET, CODE_LENGTH, MAX_IN, MAX_LIST, PROTO, readClientMsg, type EndWhy, type GameList } from "./protocol";
import { CLOSE, Room, type Link } from "./room";

/** A battle nobody is connected to is kept this long. */
export const EMPTY_MS = 600_000;
/** On a full server, a lobby nobody has been in for this long, or a battle everybody left, makes room for a new one. */
const SPARE_MS = 60_000;
/** A battle whose history grows past this is no game (Room.size: some 50 MB; hours of four busy people come to a tenth). */
const SIZE_MAX = 6_000_000;
/** The longest a lobby or a battle goes on. */
export const LONGEST_MS = 6 * 3_600_000;
/** A connection that says nothing useful for this long is closed. */
export const SILENT_MS = 15_000;
/** Messages a page may send a second, and in one burst. */
const RATE = 40;
const BURST = 120;

export interface BattlesOptions {
  /** The most battles at once. */
  max: number;
  /** The most of them made from one address (0 or none: no limit). */
  perAddress?: number;
  /** Milliseconds, never backwards. */
  now?: () => number;
}

/** What a connection tells its battle. */
export interface Session {
  message(text: string): void;
  closed(): void;
}

function newCode(): string {
  // (32 divides 256: & 31 is unbiased)
  return Array.from(crypto.getRandomValues(new Uint8Array(CODE_LENGTH)), (b) => CODE_ALPHABET[b & 31]).join("");
}

export class Battles {
  private readonly rooms = new Map<string, Room>();
  /** Connections that haven't come into a battle yet, and since when. */
  private readonly strangers = new Map<Link, number>();
  /** The games on the list, in its order. */
  private listed: string[] = [];
  private readonly max: number;
  private readonly perAddress: number;
  private readonly now: () => number;

  constructor(o: BattlesOptions) {
    this.max = o.max;
    this.perAddress = o.perAddress ?? 0;
    this.now = o.now ?? (() => performance.now());
  }

  get count(): number {
    return this.rooms.size;
  }

  /** Is this battle here, and is it in its lobby or being fought? */
  status(code: string): "lobby" | "battle" | null {
    return this.rooms.get(code)?.phase ?? null;
  }

  /** The games a page of this build can join (PUBLIC-GAMES.md), the longest on the list first: one that comes back to it goes to its end. */
  list(build: string): GameList {
    const rooms = [...this.rooms.values()];
    const open = new Map(rooms.map((r) => [r.code, r.listing()] as const).filter(([, g]) => g));
    this.listed = [...new Set([...this.listed.filter((c) => open.has(c)), ...open.keys()])];
    const games = this.listed.filter((c) => this.rooms.get(c)!.build === build).map((c) => open.get(c)!);
    return { games: games.slice(0, MAX_LIST), fighting: rooms.filter((r) => r.fought).length };
  }

  /** Every battle's clock. Call a few dozen times a second. */
  pump(): void {
    const now = this.now();
    for (const [link, since] of this.strangers)
      if (now - since > SILENT_MS) {
        this.strangers.delete(link);
        link.close(CLOSE.ended, "said nothing");
      }
    for (const room of this.rooms.values()) {
      if (!this.safely(room, () => room.pump())) continue;
      const empty = room.emptySince !== null && now - room.emptySince > EMPTY_MS;
      if (empty || room.deserted || room.size > SIZE_MAX || now - room.since > LONGEST_MS) this.drop(room);
    }
  }

  /** Is there room for one more battle, or why not? */
  private noPlace(from: string | null): "busy" | "many" | null {
    const theirs = (r: Room) => r.from === from;
    if (this.perAddress && from !== null && !this.fits(this.perAddress, theirs)) return "many";
    return this.fits(this.max, () => true) ? null : "busy";
  }

  /** Fewer than `max` of these battles, if need be without one everyone has been away from for a while. */
  private fits(max: number, these: (r: Room) => boolean): boolean {
    const rooms = [...this.rooms.values()].filter(these);
    if (rooms.length < max) return true;
    const now = this.now();
    const [longest] = rooms
      .filter((r) => r.idleSince !== null && now - r.idleSince >= SPARE_MS)
      .sort((a, b) => a.idleSince! - b.idleSince!);
    if (longest) this.drop(longest);
    return !!longest;
  }

  private drop(room: Room): void {
    this.rooms.delete(room.code);
    room.end("gone");
  }

  /** A fault in one battle ends that battle, not the server and everybody else's. False: it did. */
  private safely(room: Room, act: () => void): boolean {
    try {
      act();
      return true;
    } catch (e) {
      console.error(`battle ${room.code}:`, e);
      try {
        this.drop(room);
      } catch {
        /* (it is off the list either way) */
      }
      return false;
    }
  }

  /** The server is closing. */
  close(): void {
    for (const room of this.rooms.values()) room.end("gone");
    this.rooms.clear();
  }

  /** A page has connected, from this address (null: not known). */
  connect(link: Link, from: string | null = null): Session {
    let room: Room | null = null;
    let over = false;
    let tokens = BURST;
    let at = this.now();
    this.strangers.set(link, at);
    const leave = () => {
      const mine = room;
      if (mine) this.safely(mine, () => mine.lost(link));
    };
    const shut = (code: number, why: string) => {
      over = true;
      this.strangers.delete(link);
      link.close(code, why);
      leave();
    };
    const refuse = (why: EndWhy) => {
      link.send(JSON.stringify({ t: "end", why }));
      shut(why === "busy" ? CLOSE.busy : CLOSE.ended, why);
    };
    return {
      message: (text) => {
        if (over) return;
        const now = this.now();
        tokens = Math.min(BURST, tokens + ((now - at) / 1000) * RATE) - 1;
        at = now;
        if (tokens < 0 || text.length > MAX_IN) return shut(CLOSE.flood, "too much at once");
        const m = readClientMsg(text);
        if (!m) return;
        if (room) {
          const mine = room;
          if (m.t !== "create" && m.t !== "hello") this.safely(mine, () => mine.receive(link, m));
          return;
        }
        if (m.t !== "create" && m.t !== "hello") return;
        if (m.proto !== PROTO) return refuse("version");
        let into: Room | undefined;
        if (m.t === "hello") {
          into = this.rooms.get(m.code);
          if (!into) return refuse("gone");
          if (into.build !== m.build) return refuse("version");
        } else {
          const no = this.noPlace(from);
          if (no) return refuse(no);
          let code = newCode();
          while (this.rooms.has(code)) code = newCode();
          into = new Room({ code, build: m.build, plan: m.plan, open: !!m.open, from, now: this.now, random: Math.random });
          this.rooms.set(code, into);
        }
        const there = into;
        let why: EndWhy | null = null;
        const who = { name: m.name, key: m.key, page: m.page, match: m.t === "hello" ? m.match : null, have: m.t === "hello" ? m.have : -1, plain: m.t === "hello" && !!m.plain };
        if (!this.safely(there, () => void (why = there.enter(link, who)))) return refuse("gone");
        if (why) return refuse(why);
        room = there;
        this.strangers.delete(link);
      },
      closed: () => {
        over = true;
        this.strangers.delete(link);
        leave();
      }
    };
  }
}

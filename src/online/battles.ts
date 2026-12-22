/**
 * Every battle on one game server (ONLINE.md "Limits"): makes them, finds them
 * by their code, forgets them, and stands between a page's connection and its
 * battle. No sockets or timers of its own: server/serve.ts gives it both.
 */
import { CODE_ALPHABET, CODE_LENGTH, MAX_IN, PROTO, readClientMsg, type EndWhy } from "./protocol";
import { CLOSE, Room, type Link } from "./room";

/** A battle nobody is connected to is kept this long. */
export const EMPTY_MS = 600_000;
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
  private readonly max: number;
  private readonly now: () => number;

  constructor(o: BattlesOptions) {
    this.max = o.max;
    this.now = o.now ?? (() => performance.now());
  }

  get count(): number {
    return this.rooms.size;
  }

  /** Is this battle here, and is it in its lobby or being fought? */
  status(code: string): "lobby" | "battle" | null {
    return this.rooms.get(code)?.phase ?? null;
  }

  /** Every battle's clock. Call a few dozen times a second. */
  pump(): void {
    const now = this.now();
    for (const [link, since] of this.strangers)
      if (now - since > SILENT_MS) {
        this.strangers.delete(link);
        link.close(CLOSE.ended, "said nothing");
      }
    for (const [code, room] of this.rooms) {
      room.pump();
      const empty = room.emptySince !== null && now - room.emptySince > EMPTY_MS;
      if (!empty && now - room.since <= LONGEST_MS) continue;
      room.end("gone");
      this.rooms.delete(code);
    }
  }

  /** The server is closing. */
  close(): void {
    for (const room of this.rooms.values()) room.end("gone");
    this.rooms.clear();
  }

  /** A page has connected. */
  connect(link: Link): Session {
    let room: Room | null = null;
    let over = false;
    let tokens = BURST;
    let at = this.now();
    this.strangers.set(link, at);
    const shut = (code: number, why: string) => {
      over = true;
      this.strangers.delete(link);
      link.close(code, why);
      room?.lost(link);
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
        if (room) return m.t === "create" || m.t === "hello" ? undefined : room.receive(link, m);
        if (m.t !== "create" && m.t !== "hello") return;
        if (m.proto !== PROTO) return refuse("version");
        let into: Room | undefined;
        if (m.t === "hello") {
          into = this.rooms.get(m.code);
          if (!into) return refuse("gone");
          if (into.build !== m.build) return refuse("version");
        } else {
          if (this.rooms.size >= this.max) return refuse("busy");
          let code = newCode();
          while (this.rooms.has(code)) code = newCode();
          into = new Room({ code, build: m.build, plan: m.plan, now: this.now, random: Math.random });
          this.rooms.set(code, into);
        }
        const why = into.enter(link, { name: m.name, key: m.key, match: m.t === "hello" ? m.match : null, have: m.t === "hello" ? m.have : -1 });
        if (why) return refuse(why);
        room = into;
        this.strangers.delete(link);
      },
      closed: () => {
        over = true;
        this.strangers.delete(link);
        room?.lost(link);
      }
    };
  }
}

/**
 * One person's page in an online battle (ONLINE.md): it makes a battle or
 * enters one, says what its person picks in the lobby, and once the battle
 * starts plays the turn log as it arrives. It says hello on every connection
 * with what it already holds, so the server sends on from there; its orders
 * are numbered, and those the server hasn't acknowledged go again then.
 * Engine-free: the socket and the clock come in through options.
 */
import type { OpenerId } from "../sim/openers";
import type { Command, Faction, TeamId } from "../sim/types";
import { BattleMatch } from "./match";
import { PROTO, chunk, readServerMsg, splitOrder, type ClientMsg, type EndWhy, type Fill, type Plan, type ServerMsg } from "./protocol";
import { newKey } from "./saved";
import { GameSocket, browserTimers, type CloseWhy, type NetTimers, type SocketLike } from "./socket";

/** How often the page says how far it has played, and pings. */
const BEAT_MS = 500;
/** No word from the server for this long: the connection is as good as gone (the HUD says so). */
export const QUIET_MS = 3000;

export type ClientOptions = {
  /** The server's WebSocket. */
  url: string;
  /** This page's build: every page of a battle must be the same. */
  build: string;
  name: string;
  /** What gives this person their seat back (saved.ts). */
  key: string;
  socket?: (url: string) => SocketLike;
  now?: () => number;
  timers?: NetTimers;
} & ({ code: string } | { plan: Plan });

export type LobbyState = Extract<ServerMsg, { t: "lobby" }>;

export class OnlineClient {
  /** The battle's code (null until the server has made one). */
  code: string | null;
  readonly key: string;
  /** This page alone: another page of the same person numbers its orders by itself. */
  private readonly page = newKey();
  phase: "joining" | "lobby" | "playing" | "ended" = "joining";
  /** The lobby as the server last showed it. */
  lobby: LobbyState | null = null;
  match: BattleMatch | null = null;
  /** The corner this page plays, once the battle starts. */
  side: Faction | null = null;
  ended: EndWhy | CloseWhy | null = null;
  /** Back from a decided battle that others still play out. */
  waiting = false;
  /** Whose page the battle's clock waits for. */
  holding: Faction | null = null;
  /** Round trip to the server (ms). */
  rtt: number | null = null;
  onChange: (() => void) | null = null;
  /** The battle starts (or goes on, for a page that came back): `match` and `side` are set. */
  onStart: (() => void) | null = null;
  private readonly o: ClientOptions;
  private readonly clock: () => number;
  private readonly timers: NetTimers;
  private readonly beating: unknown;
  private readonly socket: GameSocket;
  private name: string;
  private heard: number;
  /** Orders given and not acknowledged, the first of them number `base`. */
  private unacked: Command[] = [];
  private base = 0;
  /** The battle is loaded here; the tick it was decided on here. */
  private loaded = false;
  private overAt: number | null = null;

  constructor(o: ClientOptions) {
    this.o = o;
    this.code = "code" in o ? o.code : null;
    this.key = o.key;
    this.name = o.name;
    this.clock = o.now ?? (() => performance.now());
    this.timers = o.timers ?? browserTimers;
    this.heard = this.clock();
    this.socket = new GameSocket({
      url: o.url,
      onMessage: (text) => this.receive(text),
      onOpen: () => this.hello(),
      onEnd: (why) => this.end(why),
      now: this.clock,
      timers: this.timers,
      ...(o.socket ? { socket: o.socket } : {})
    });
    this.beating = this.timers.setInterval(() => this.beat(), BEAT_MS);
  }

  /** Is there a connection, and word on it? */
  connected(): boolean {
    return this.socket.open && this.clock() - this.heard < QUIET_MS;
  }

  // -------------------------------------------------------------- lobby ---

  setName(name: string): void {
    this.name = name;
    this.post({ t: "name", name });
  }
  setPick(opener: OpenerId): void {
    this.post({ t: "pick", opener });
  }
  sit(side: Faction): void {
    this.post({ t: "sit", side });
  }
  setTeam(side: Faction, team: TeamId | null): void {
    this.post({ t: "team", side, team });
  }
  setFill(side: Faction, fill: Fill | null): void {
    this.post({ t: "fill", side, fill });
  }
  start(): void {
    this.post({ t: "start" });
  }

  // ------------------------------------------------------------- battle ---

  /** The battle is on screen here: the clock needn't wait for this page. */
  ready(): void {
    this.loaded = true;
    this.post({ t: "ready" });
  }

  orders(cmds: readonly Command[]): void {
    if (!cmds.length || this.phase === "ended") return;
    const fresh = cmds.flatMap((c) => splitOrder(c));
    const seq = this.base + this.unacked.length;
    this.unacked.push(...fresh);
    this.sendOrders(fresh, seq);
  }

  /** This page's world after tick `tick` has this check number. */
  check(tick: number, h: string): void {
    this.post({ t: "hash", tick, h });
  }

  /** The battle was decided here on tick `tick`. */
  decided(tick: number): void {
    this.overAt = tick;
    this.post({ t: "over", tick });
  }

  // ------------------------------------------------------------ leaving ---

  /** Leave: an AI plays the seat, which stays this person's. */
  leave(): void {
    this.post({ t: "bye" });
    this.close();
  }

  close(): void {
    this.phase = "ended";
    this.onChange = this.onStart = null;
    this.timers.clearInterval(this.beating);
    // (a moment for the last word to go out)
    this.timers.setTimeout(() => this.socket.close(), 200);
  }

  // ------------------------------------------------------------- inside ---

  private post(m: ClientMsg): void {
    this.socket.send(JSON.stringify(m));
  }

  private hello(): void {
    const { build } = this.o;
    const who = { proto: PROTO, build, name: this.name, key: this.key, page: this.page };
    const m = this.match;
    if (this.code) this.post({ t: "hello", ...who, code: this.code, match: m?.setup.id ?? null, have: m ? m.log.length : -1 });
    else if ("plan" in this.o) this.post({ t: "create", ...who, plan: this.o.plan });
    if (!m) return;
    if (this.loaded) this.post({ t: "ready" });
    if (this.overAt !== null) this.post({ t: "over", tick: this.overAt });
    this.sendOrders(this.unacked, this.base);
  }

  private sendOrders(cmds: readonly Command[], seq: number): void {
    // (the envelope: {"t":"cmd","seq":123456,"c":[…]})
    for (const c of chunk(cmds, 36)) {
      this.post({ t: "cmd", seq, c });
      seq += c.length;
    }
  }

  private beat(): void {
    const m = this.match;
    if (m) this.post({ t: "at", have: m.log.length, tick: m.world.tick });
    this.post({ t: "ping", at: this.clock() });
  }

  private receive(text: string): void {
    const m = readServerMsg(text);
    if (!m || this.phase === "ended") return;
    this.heard = this.clock();
    switch (m.t) {
      case "lobby":
        if (m.proto !== PROTO) return this.end("version");
        this.code = m.code;
        if (this.phase === "playing") return;
        this.lobby = m;
        this.waiting = false;
        this.phase = "lobby";
        this.onChange?.();
        return;
      case "wait":
        this.waiting = true;
        this.onChange?.();
        return;
      case "start":
        if (this.phase === "playing") return;
        this.match = new BattleMatch(m.setup);
        this.side = m.you;
        this.phase = "playing";
        this.onStart?.();
        return;
      case "ev": {
        const have = this.match?.log.length;
        // (in order: what's held already is skipped; past a gap there is nothing to do with it)
        if (have === undefined || m.from > have) return;
        const acked = m.ack + 1 - this.base;
        if (acked > 0) {
          this.unacked.splice(0, acked);
          this.base += acked;
        }
        if (!this.match!.append(m.e.slice(have - m.from))) this.end("split");
        return;
      }
      case "hold":
        this.holding = m.side;
        return;
      case "pong":
        this.rtt = Math.max(0, this.clock() - m.at);
        return;
      case "end":
        this.end(m.why);
        return;
    }
  }

  private end(why: EndWhy | CloseWhy): void {
    if (this.phase === "ended") return;
    this.phase = "ended";
    this.ended = why;
    this.timers.clearInterval(this.beating);
    this.socket.close();
    this.onChange?.();
  }
}

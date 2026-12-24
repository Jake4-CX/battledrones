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
import type { SceneMemory } from "./copy";
import { BattleMatch } from "./match";
import { MAX_PARTS, PART, PROTO, chunk, readServerMsg, splitOrder, type ClientMsg, type EndWhy, type Fill, type Plan, type ServerMsg } from "./protocol";
import { newKey } from "./saved";
import { GameSocket, browserTimers, type CloseWhy, type NetTimers, type SocketLike } from "./socket";
import { browserZip, type Zip } from "./zip";

/** How often the page says how far it has played, and pings. */
const BEAT_MS = 500;
/** No word from the server for this long: the connection is as good as gone (the HUD says so). */
export const QUIET_MS = 3000;

/** A page this far behind asks for a copy of the battle again after this long at the earliest. */
const JUMP_AGAIN_MS = 10_000;
/** The next part of a copy goes out this often, while less than this much waits before it. */
const PART_MS = 50;
const PART_ROOM = 4000;
/** Parts under way at once (the browser doesn't say what waits in the network's own buffers: the server's answer does). */
const PARTS_OUT = 2;

/** A copy of the battle coming in (REJOIN.md). */
interface Loading {
  match: BattleMatch;
  side: Faction;
  /** The page has nothing to show until it's here. */
  fresh: boolean;
  head: Extract<ServerMsg, { t: "copy" }> | null;
  parts: string[];
  /** The log past the copy, as it came. */
  early: Extract<ServerMsg, { t: "ev" }>[];
}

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
  /** What packs a copy of the battle (null: this browser can't). */
  zip?: Zip | null;
  /** A copy of this battle broke the last page: play it from the start. */
  noCopy?: boolean;
} & ({ code: string } | { plan: Plan; /** On the list of games, for anyone to join. */ open?: boolean });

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
  /** The match moved on to a copy of the battle: what the page that made it remembered, for the screen. */
  onMoved: ((memory: SceneMemory | null) => void) | null = null;
  /** The same, for a page that starts from one. */
  memory: SceneMemory | null = null;
  /** The server wants a copy of the battle as it is after this tick. */
  keepAt: number | null = null;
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
  private readonly zip: Zip | null;
  private loading: Loading | null = null;
  private jumpedAt = -Infinity;
  /** The copy going out, and which connection this is (one made for another is of no use). */
  private sending: { tick: number; parts: string[]; next: number; timer: unknown; out: number[] } | null = null;
  private links = 0;

  constructor(o: ClientOptions) {
    this.o = o;
    this.code = "code" in o ? o.code : null;
    this.key = o.key;
    this.name = o.name;
    this.zip = o.zip === undefined ? browserZip() : o.zip;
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
  /** Anyone may join from the list, or only whoever has the link. */
  setOpen(on: boolean): void {
    this.post({ t: "open", on });
  }
  /** Put whoever sits there out of the lobby. */
  remove(side: Faction): void {
    this.post({ t: "remove", side });
  }
  start(): void {
    this.post({ t: "start" });
  }

  // ------------------------------------------------------------- battle ---

  /** The battle is on screen here: the clock needn't wait for this page. */
  ready(): void {
    this.loaded = true;
    this.sayReady();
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

  /** The copy the server wanted (keepAt), as match.copy packed it. It goes out bit by bit, behind nothing. */
  sendCopy(tick: number, text: string): void {
    this.keepAt = null;
    if (!this.zip || this.sending) return;
    const link = this.links;
    this.zip.pack(text, (data) => {
      if (!data || link !== this.links || this.sending || this.phase === "ended" || data.length > PART * MAX_PARTS) return;
      const parts = Array.from({ length: Math.ceil(data.length / PART) }, (_, i) => data.slice(i * PART, (i + 1) * PART));
      this.sending = { tick, parts, next: 0, out: [], timer: this.timers.setInterval(() => this.sendPart(), PART_MS) };
    });
  }

  /** This page is far behind: move on to a copy of the battle, if the server has one. */
  catchUp(): void {
    if (!this.zip || this.o.noCopy || this.loading || !this.connected() || this.clock() - this.jumpedAt < JUMP_AGAIN_MS) return;
    this.jumpedAt = this.clock();
    this.post({ t: "jump" });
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
    this.onChange = this.onStart = this.onMoved = null;
    this.timers.clearInterval(this.beating);
    this.stopCopies();
    // (a moment for the last word to go out)
    this.timers.setTimeout(() => this.socket.close(), 200);
  }

  // ------------------------------------------------------------- inside ---

  private post(m: ClientMsg): void {
    this.socket.send(JSON.stringify(m));
  }

  private sayReady(): void {
    this.post(this.zip ? { t: "ready", copies: true } : { t: "ready" });
  }

  private sendPart(): void {
    const s = this.sending;
    if (!s || this.socket.waiting > PART_ROOM || s.out.length >= PARTS_OUT) return;
    this.post({ t: "copy", tick: s.tick, i: s.next, n: s.parts.length, d: s.parts[s.next]! });
    const at = this.clock();
    s.out.push(at);
    this.post({ t: "ping", at });
    if (++s.next < s.parts.length) return;
    this.timers.clearInterval(s.timer);
    this.sending = null;
  }

  /** Copies on their way in or out are no more. */
  private stopCopies(): void {
    if (this.sending) this.timers.clearInterval(this.sending.timer);
    this.sending = this.loading = this.keepAt = null;
  }

  private hello(): void {
    this.links++;
    this.stopCopies();
    const { build } = this.o;
    const who = { proto: PROTO, build, name: this.name, key: this.key, page: this.page };
    const m = this.match;
    if (this.code) this.post({ t: "hello", ...who, code: this.code, match: m?.setup.id ?? null, have: m ? m.have : -1, ...(this.o.noCopy ? { plain: true } : {}) });
    else if ("plan" in this.o) this.post({ t: "create", ...who, plan: this.o.plan, ...(this.o.open ? { open: true } : {}) });
    if (!m) return;
    if (this.loaded) this.sayReady();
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
    if (m) this.post({ t: "at", have: m.have, tick: m.world.tick });
    this.post({ t: "ping", at: this.clock() });
  }

  private receive(text: string): void {
    const m = readServerMsg(text);
    if (!m || this.phase === "ended") return;
    this.heard = this.clock();
    this.take(m);
  }

  private take(m: ServerMsg): void {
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
        if (m.from === 0) return this.begin(new BattleMatch(m.setup), m.you);
        this.loading = { match: new BattleMatch(m.setup), side: m.you, fresh: true, head: null, parts: [], early: [] };
        return;
      case "keep":
        this.keepAt = m.tick;
        return;
      case "copy":
        if (!this.loading && this.match) this.loading = { match: this.match, side: this.side!, fresh: false, head: null, parts: [], early: [] };
        if (this.loading) this.loading.head = m;
        return;
      case "part": {
        const l = this.loading;
        if (!l?.head || m.i !== l.parts.length) return;
        l.parts.push(m.d);
        if (l.parts.length < l.head.n) return;
        if (this.zip) this.zip.unpack(l.parts.join(""), (text) => this.unpacked(l, text));
        else this.unpacked(l, null);
        return;
      }
      case "ev": {
        const have = this.match?.have;
        // (in order: what's held already is skipped; past a gap there is nothing to do with it, unless a copy is about to fill it)
        if (have === undefined || m.from > have) return void this.loading?.early.push(m);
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
        if (this.sending) this.sending.out = this.sending.out.filter((at) => at > m.at);
        this.rtt = Math.max(0, this.clock() - m.at);
        return;
      case "end":
        this.end(m.why);
        return;
    }
  }

  private begin(match: BattleMatch, side: Faction): void {
    this.match = match;
    this.side = side;
    this.phase = "playing";
    this.onStart?.();
  }

  /** The copy is here: on to it, or, if it is no use, to the log as before. */
  private unpacked(l: Loading, text: string | null): void {
    if (this.loading !== l || this.phase === "ended") return;
    this.loading = null;
    const copy = text === null ? null : l.match.jump(text, l.head!); // (null, and nothing changed, for one that's no use)
    if (!copy) this.post({ t: "whole", have: l.match.have });
    if (l.fresh) {
      this.memory = copy?.scene ?? null;
      this.begin(l.match, l.side);
    } else if (copy) this.onMoved?.(copy.scene);
    for (const m of l.early) this.take(m);
  }

  private end(why: EndWhy | CloseWhy): void {
    if (this.phase === "ended") return;
    this.stopCopies();
    this.phase = "ended";
    this.ended = why;
    this.timers.clearInterval(this.beating);
    this.socket.close();
    this.onChange?.();
  }
}

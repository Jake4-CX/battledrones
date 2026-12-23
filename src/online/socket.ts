/**
 * A WebSocket to the game server that comes back by itself. A close the server
 * didn't mean as final (a network change, a phone that slept, the server
 * restarting) reconnects after 0.25, 0.5, 1, 2, then every 4 s. What was sent
 * in between is lost: the page says hello again on every connection (onOpen),
 * and what matters is sent again from there. A connection that brought
 * messages and has then been silent for STALE_MS is replaced once (one the
 * network dropped without a word looks open for minutes).
 */
/** What a GameSocket uses of a WebSocket (the browser's, or a test's). */
export interface SocketLike {
  readonly readyState: number;
  /** Bytes sent and not yet gone out. */
  readonly bufferedAmount?: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  onopen: ((ev: unknown) => void) | null;
  onclose: ((ev: { code: number; reason: string }) => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
  onerror: ((ev: unknown) => void) | null;
}

export interface NetTimers {
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(h: unknown): void;
  setInterval(fn: () => void, ms: number): unknown;
  clearInterval(h: unknown): void;
}

export const browserTimers: NetTimers = {
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (h) => clearTimeout(h as number),
  setInterval: (fn, ms) => setInterval(fn, ms),
  clearInterval: (h) => clearInterval(h as number)
};

/** Why a connection is over for good. "nobody": there is no game server at that address. */
export type CloseWhy = "elsewhere" | "ended" | "flood" | "busy" | "nobody";
/** The server's final close codes (room.ts CLOSE). */
const FINAL: Readonly<Record<number, CloseWhy>> = { 4001: "elsewhere", 4004: "ended", 4008: "flood", 4013: "busy" };

/** The first connection must open within this long. */
export const OPEN_TIMEOUT_MS = 8000;
export const RETRY_MS = [250, 500, 1000, 2000, 4000] as const;
export const STALE_MS = 6000;
const OPEN = 1;

export interface GameSocketOptions {
  url: string;
  onMessage: (data: string) => void;
  /** Every connection that opens, the first and each reconnect. */
  onOpen: () => void;
  /** It is over for good. */
  onEnd: (why: CloseWhy) => void;
  socket?: (url: string) => SocketLike;
  now?: () => number;
  timers?: NetTimers;
}

export class GameSocket {
  private readonly o: GameSocketOptions;
  private readonly clock: () => number;
  private readonly timers: NetTimers;
  private readonly openTimer: unknown;
  private readonly watchTimer: unknown;
  private retryTimer: unknown = null;
  private ws: SocketLike | null = null;
  private opened = false;
  private isOpen = false;
  private closed = false;
  private retries = 0;
  private lastIn: number | null = null;
  /** A stale connection was replaced: not again until a message arrives. */
  private staleTried = false;

  constructor(o: GameSocketOptions) {
    this.o = o;
    this.clock = o.now ?? (() => performance.now());
    this.timers = o.timers ?? browserTimers;
    this.openTimer = this.timers.setTimeout(() => !this.opened && this.end("nobody"), OPEN_TIMEOUT_MS);
    this.watchTimer = this.timers.setInterval(() => this.watch(), 1000);
    this.connect();
  }

  get open(): boolean {
    return this.isOpen;
  }

  /** Bytes still on their way out. */
  get waiting(): number {
    return this.ws?.bufferedAmount ?? 0;
  }

  /** One message. Lost while there is no open connection. */
  send(data: string): void {
    if (this.isOpen && this.ws?.readyState === OPEN) this.ws.send(data);
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.timers.clearTimeout(this.retryTimer);
    this.timers.clearTimeout(this.openTimer);
    this.timers.clearInterval(this.watchTimer);
    this.drop(1000, "bye");
  }

  private connect(): void {
    if (this.closed) return;
    let ws: SocketLike;
    try {
      ws = this.o.socket ? this.o.socket(this.o.url) : (new WebSocket(this.o.url) as unknown as SocketLike);
    } catch {
      return this.end("nobody");
    }
    this.ws = ws;
    ws.onopen = () => {
      if (ws !== this.ws) return;
      this.isOpen = this.opened = true;
      this.retries = 0;
      this.lastIn = null;
      this.o.onOpen();
    };
    ws.onmessage = (ev) => {
      if (ws !== this.ws || typeof ev.data !== "string") return;
      this.lastIn = this.clock();
      this.staleTried = false;
      this.o.onMessage(ev.data);
    };
    ws.onclose = (ev) => {
      if (ws !== this.ws) return;
      this.ws = null;
      this.isOpen = false;
      const why = FINAL[ev.code];
      if (why) this.end(why);
      else this.retry();
    };
    // (an error is always followed by a close)
    ws.onerror = () => undefined;
  }

  private retry(): void {
    if (this.closed) return;
    const wait = RETRY_MS[Math.min(this.retries++, RETRY_MS.length - 1)]!;
    this.retryTimer = this.timers.setTimeout(() => this.connect(), wait);
  }

  private watch(): void {
    if (!this.isOpen || this.lastIn === null || this.staleTried || this.clock() - this.lastIn < STALE_MS) return;
    this.staleTried = true;
    this.drop(4500, "stale");
    this.retry();
  }

  /** Let the current connection go without hearing from it again. */
  private drop(code: number, reason: string): void {
    const ws = this.ws;
    this.ws = null;
    this.isOpen = false;
    if (!ws) return;
    ws.onopen = ws.onmessage = ws.onclose = ws.onerror = null;
    try {
      ws.close(code, reason);
    } catch {
      /* already closing */
    }
  }

  private end(why: CloseWhy): void {
    if (this.closed) return;
    this.close();
    this.o.onEnd(why);
  }
}

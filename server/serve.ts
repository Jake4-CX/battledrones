/**
 * The game server (ONLINE.md "The server"): the built game over HTTP, and its
 * online battles over WebSockets at /play. server/main.ts runs it by itself;
 * server/dev.ts puts the battles into the Vite dev server.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { extname, join, resolve, sep } from "node:path";
import type { Duplex } from "node:stream";
import { promisify } from "node:util";
import { gzip } from "node:zlib";
import { WebSocketServer, type WebSocket } from "ws";
import { Battles } from "../src/online/battles";
import { MAX_IN } from "../src/online/protocol";
import { addressOf } from "./address";

const pack = promisify(gzip);
/** How often every battle's clock is looked at. */
const PUMP_MS = 20;
/** A connection is asked for a sign of life this often, and dropped if it gave none since the last time. */
const ALIVE_MS = 20_000;

export interface BattleOptions {
  /** The most battles at once. */
  max?: number;
  /** The most of them made from one address (0: no limit). */
  perAddress?: number;
  /** A proxy of ours stands in front, and says in X-Forwarded-For who connects. */
  proxy?: boolean;
  /** Other sites whose pages may connect (`https://drones.example`): the server's own always may. */
  origins?: readonly string[];
}

export interface BattleHost {
  readonly battles: Battles;
  /** Answer a plain request about battles (/play/<code>, /play/list, /play/health): false if it isn't one. */
  answer(req: IncomingMessage, res: ServerResponse): boolean;
  close(): void;
}

/** Is this a page's connection to its battle? */
const forBattle = (req: IncomingMessage): boolean => pathOf(req).endsWith("/play");
const pathOf = (req: IncomingMessage): string => (req.url ?? "/").split(/[?#]/)[0]!;

/** ?build=…: which build of the game asks. */
const buildOf = (req: IncomingMessage): string => new URLSearchParams((req.url ?? "").split("?")[1] ?? "").get("build") ?? "";

/** Only the game's own pages: another site's could play in somebody's name. (Browsers always say where a page is from; tools don't.) */
function ownPage(req: IncomingMessage, origins: readonly string[]): boolean {
  const from = req.headers.origin;
  if (from === undefined || origins.includes(from)) return true;
  try {
    const host = new URL(from).host;
    // (behind a proxy, the address the browser asked for is in x-forwarded-host)
    return host === req.headers.host || host === req.headers["x-forwarded-host"];
  } catch {
    return false;
  }
}

/** Battles at /play on an HTTP server that is already there. */
export function attachBattles(http: Server, o: BattleOptions = {}): BattleHost {
  const max = o.max ?? 200;
  const battles = new Battles({ max, perAddress: o.perAddress ?? 10 });
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_IN * 4 });
  const alive = new WeakSet<WebSocket>();

  const upgrade = (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    // (Node leaves the connection to us from here: one that breaks with nobody listening would end the whole server)
    socket.on("error", () => socket.destroy());
    if (!forBattle(req)) return; // (the dev server has a socket of its own)
    const refuse = !ownPage(req, o.origins ?? []) ? "403 Forbidden" : wss.clients.size >= max * 4 + 100 ? "503 Service Unavailable" : null;
    if (refuse) return void socket.end(`HTTP/1.1 ${refuse}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`, () => socket.destroy());
    wss.handleUpgrade(req, socket, head, (ws) => {
      alive.add(ws);
      const session = battles.connect({
        send: (text) => ws.readyState === ws.OPEN && ws.send(text),
        close: (code, why) => ws.close(code, why),
        buffered: () => ws.bufferedAmount
      }, addressOf(req.socket.remoteAddress, String(req.headers["x-forwarded-for"] ?? ""), !!o.proxy));
      ws.on("message", (data, binary) => {
        alive.add(ws);
        if (!binary) session.message(String(data));
      });
      ws.on("pong", () => alive.add(ws));
      ws.on("close", () => session.closed());
      ws.on("error", () => undefined); // (a close follows)
    });
  };
  http.on("upgrade", upgrade);

  const pumping = setInterval(() => battles.pump(), PUMP_MS);
  const checking = setInterval(() => {
    for (const ws of wss.clients) {
      if (!alive.delete(ws)) ws.terminate();
      else ws.ping();
    }
  }, ALIVE_MS);

  return {
    battles,
    answer(req, res) {
      const what = /\/play\/([0-9A-Za-z]+)$/.exec(pathOf(req))?.[1];
      if (!what || req.method !== "GET") return false;
      const phase = battles.status(what.toUpperCase());
      const body = what === "list" ? battles.list(buildOf(req)) : what === "health" ? { battles: battles.count, players: wss.clients.size, max } : phase ? { phase } : null;
      res.writeHead(body ? 200 : 404, { "Content-Type": "application/json", "Cache-Control": "no-store" });
      res.end(JSON.stringify(body));
      return true;
    },
    close() {
      clearInterval(pumping);
      clearInterval(checking);
      http.off("upgrade", upgrade);
      battles.close();
      for (const ws of wss.clients) ws.terminate();
      wss.close();
    }
  };
}

// ------------------------------------------------------------- the game ---

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json",
  ".webmanifest": "application/manifest+json", ".svg": "image/svg+xml", ".txt": "text/plain; charset=utf-8",
  ".png": "image/png", ".webp": "image/webp", ".jpg": "image/jpeg", ".ico": "image/x-icon", ".mp3": "audio/mpeg", ".ogg": "audio/ogg", ".wasm": "application/wasm"
};
const PACKED = new Set([".html", ".js", ".css", ".json", ".webmanifest", ".svg", ".txt"]);
/** Built files whose name changes with what's in them: assets/main-Ab3_dE9x.js. */
const FOR_GOOD = /[/\\]assets[/\\][^/\\]+-[\w-]{8}\.(js|css)$/;

/** The files under `root`, as a request handler. */
function files(root: string) {
  const top = resolve(root) + sep;
  const packed = new Map<string, Buffer>();
  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const fail = (status: number, headers: Record<string, string> = {}) => void res.writeHead(status, { "Content-Type": "text/plain", ...headers }).end(status === 405 ? "Method not allowed" : "Not found");
    if (req.method !== "GET" && req.method !== "HEAD") return fail(405, { Allow: "GET, HEAD" });
    let path: string;
    try {
      path = decodeURIComponent(pathOf(req));
    } catch {
      return fail(400);
    }
    const file = resolve(join(top, path.endsWith("/") ? `${path}index.html` : path));
    if (path.includes("\0") || !file.startsWith(top)) return fail(404);
    const info = await stat(file).catch(() => null);
    if (!info?.isFile()) return fail(404);
    const ext = extname(file).toLowerCase();
    const tag = `W/"${info.size.toString(36)}-${Math.round(info.mtimeMs).toString(36)}"`;
    const headers: Record<string, string> = {
      "Content-Type": TYPES[ext] ?? "application/octet-stream",
      "Cache-Control": FOR_GOOD.test(file) ? "public, max-age=31536000, immutable" : "no-cache",
      "X-Content-Type-Options": "nosniff",
      ETag: tag
    };
    if (req.headers["if-none-match"] === tag) return void res.writeHead(304, headers).end();
    let body: Buffer;
    if (PACKED.has(ext)) {
      headers.Vary = "Accept-Encoding";
      if (info.size > 1024 && /\bgzip\b/.test(String(req.headers["accept-encoding"] ?? ""))) {
        const id = file + tag;
        body = packed.get(id) ?? (await pack(await readFile(file)));
        packed.set(id, body);
        headers["Content-Encoding"] = "gzip";
      } else body = await readFile(file);
    } else body = await readFile(file);
    headers["Content-Length"] = String(body.length);
    res.writeHead(200, headers).end(req.method === "HEAD" ? undefined : body);
  };
}

export interface GameServerOptions extends BattleOptions {
  /** The built game (dist/). */
  root: string;
  port: number;
  host?: string;
}

export interface GameServer {
  readonly port: number;
  readonly battles: Battles;
  close(): Promise<void>;
}

/** The whole server: resolves once it is listening. */
export async function gameServer(o: GameServerOptions): Promise<GameServer> {
  const serveFile = files(o.root);
  const http = createServer((req, res) => {
    if (play.answer(req, res)) return;
    serveFile(req, res).catch((e: unknown) => {
      console.error(e);
      if (!res.headersSent) res.writeHead(500);
      res.end();
    });
  });
  const play = attachBattles(http, o);
  http.on("upgrade", (req, socket) => forBattle(req) || socket.destroy());
  await new Promise<void>((done, fail) => http.once("error", fail).listen(o.port, o.host ?? "0.0.0.0", done));
  return {
    port: (http.address() as { port: number }).port,
    battles: play.battles,
    close: () => {
      play.close();
      http.closeAllConnections();
      return new Promise((done) => http.close(() => done()));
    }
  };
}

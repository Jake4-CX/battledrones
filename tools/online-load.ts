// How many online battles the game server carries (ONLINE.md "Measured"): the built server in a process of its
// own, and here four pretend players to a battle, who send what a page sends: a beat twice a second, a check number
// every 10 s, an order a second, and in turn a copy of the battle (REJOIN.md) of a usual size. Nothing is simulated on either side, as on the real server.
//
// For each number of battles: the server's processor time (100% is one core) and memory, how late the ticks reach
// the players, and what goes out to each of them.
// Usage: npm run build && npm run build:server && npx vite-node tools/online-load.ts [battles…] [--secs=30]
import { spawn } from "node:child_process";
import { constants, setPriority } from "node:os";
import { join } from "node:path";
import { WebSocket } from "ws";
import { PROTO } from "../src/online/protocol";

const ROOT = join(import.meta.dirname ?? "tools", "..");
const args = process.argv.slice(2);
const counts = args.filter((a) => /^\d+$/.test(a)).map(Number);
const SECS = Number(args.find((a) => a.startsWith("--secs="))?.slice(7) ?? 30);
const PORT = 8399;
/** 60,000 characters: ten minutes into a battle of four (late on the largest map it is three times that). */
const COPY = Array.from({ length: 5 }, () => "A".repeat(12_000));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
setPriority(constants.priority.PRIORITY_LOW);

const report = `import(${JSON.stringify(new URL(`file:///${join(ROOT, "dist-server/server.mjs").replaceAll("\\", "/")}`).href)});
  process.on("message", () => process.send({ cpu: process.cpuUsage(), rss: process.memoryUsage().rss }));`;
const server = spawn(process.execPath, ["--input-type=module", "-e", report], {
  cwd: ROOT, stdio: ["ignore", "inherit", "inherit", "ipc"], env: { ...process.env, PORT: String(PORT), HOST: "127.0.0.1", MAX_BATTLES: "2000", PER_ADDRESS: "0" }
});
setPriority(server.pid!, constants.priority.PRIORITY_LOW);
const usage = () => new Promise<{ cpu: { user: number; system: number }; rss: number }>((r) => { server.once("message", r as never); server.send("?"); });

let bytes = 0;
let measuring = false;
/** Milliseconds between the last ticks of one arrival and the next, less what the ticks in it are worth. */
let late: number[] = [];

class Player {
  ws!: WebSocket;
  code = "";
  you = "";
  ticks = 0;
  have = 0;
  /** When tick 0 would have come, by the earliest arrival yet. */
  private zero = Infinity;
  private seq = 0;
  private keepAt = -1;
  private timer: ReturnType<typeof setInterval> | null = null;
  constructor(readonly n: number) {}
  open(first: object): Promise<void> {
    this.ws = new WebSocket(`ws://127.0.0.1:${PORT}/play`);
    return new Promise((ok, bad) => {
      this.ws.on("error", bad);
      this.ws.on("open", () => this.say({ proto: PROTO, build: "load", name: `P${this.n}`, key: `load${this.n}`.padEnd(20, "0"), page: "load", ...first }));
      this.ws.on("message", (data) => {
        const text = String(data);
        if (measuring) bytes += text.length;
        const m = JSON.parse(text);
        if (m.t === "lobby") { this.code = m.code; this.you = m.you; ok(); }
        else if (m.t === "start") { this.say({ t: "ready", copies: true }); this.play(); }
        else if (m.t === "keep") this.keepAt = m.tick;
        else if (m.t === "ev") this.events(m);
        else if (m.t === "end") bad(new Error(`ended: ${m.why}`));
      });
    });
  }
  say(m: object): void {
    if (this.ws.readyState === this.ws.OPEN) this.ws.send(JSON.stringify(m));
  }
  private events(m: { from: number; e: unknown[] }): void {
    const now = performance.now();
    for (const e of m.e.slice(this.have - m.from)) if (typeof e === "number") {
      this.ticks++;
      if (this.ticks % 100 === 0) this.say({ t: "hash", tick: this.ticks, h: "abcd1234" });
      if (this.ticks === this.keepAt) COPY.forEach((d, i) => setTimeout(() => this.say({ t: "copy", tick: this.keepAt, i, n: COPY.length, d }), i * 50));
    }
    this.have = Math.max(this.have, m.from + m.e.length);
    this.zero = Math.min(this.zero, now - this.ticks * 100);
    if (measuring) late.push(now - this.ticks * 100 - this.zero);
  }
  private play(): void {
    let beat = Math.floor(Math.random() * 2);
    setTimeout(() => {
      this.timer = setInterval(() => {
        this.say({ t: "at", have: this.have, tick: this.ticks });
        this.say({ t: "ping", at: Math.round(performance.now()) });
        if (beat++ % 2) this.say({ t: "cmd", seq: this.seq++, c: [{ type: "move", faction: this.you, unitIds: [11, 12, 13, 14, 15, 16], x: 20.5, y: 31.25 }] });
      }, 500);
    }, Math.random() * 500);
  }
  close(): void {
    if (this.timer) clearInterval(this.timer);
    this.say({ t: "bye" });
    this.ws.close();
  }
}

for (let i = 0; ; i++) {
  if (await fetch(`http://127.0.0.1:${PORT}/play/health`).then((r) => r.ok, () => false)) break;
  if (i > 50) throw new Error("the server didn't start");
  await sleep(100);
}
const players: Player[] = [];
let battles = 0;
for (const want of counts.length ? counts : [50, 100, 200]) {
  for (; battles < want; battles++) {
    const four = [0, 1, 2, 3].map(() => new Player(players.length + Math.floor(Math.random() * 1e9)));
    await four[0]!.open({ t: "create", plan: { map: "compass-rose", mutators: [], seats: {} } });
    for (const p of four.slice(1)) await p.open({ t: "hello", code: four[0]!.code, match: null, have: -1 });
    four[0]!.say({ t: "start" });
    players.push(...four);
  }
  await sleep(2000);
  bytes = 0; late = []; measuring = true;
  const a = await usage(), t = performance.now(), ticks = players.map((p) => p.ticks);
  await sleep(SECS * 1000);
  measuring = false;
  const b = await usage(), secs = (performance.now() - t) / 1000;
  late.sort((x, y) => x - y);
  const at = (q: number) => late[Math.floor(q * (late.length - 1))]!.toFixed(0);
  const rate = players.map((p, i) => (p.ticks - ticks[i]!) / secs);
  console.log(`${want} battles, ${players.length} players: processor ${(((b.cpu.user + b.cpu.system - a.cpu.user - a.cpu.system) / 1e6 / secs) * 100).toFixed(1)}% of a core, memory ${(b.rss / 1048576).toFixed(0)} MB, ` +
    `ticks a second ${Math.min(...rate).toFixed(2)}–${Math.max(...rate).toFixed(2)}, late ${at(0.5)} ms (99%: ${at(0.99)} ms), ${(bytes / players.length / secs / 1024).toFixed(2)} KB/s to each`);
}
for (const p of players) p.close();
await sleep(300);
server.kill();
process.exit();

/** Two worlds in lockstep over PacketAir, an AI on each: what versus-lockstep.test.ts and versus-lockstep-b.test.ts play. */
import { expect } from "vitest";
import { endOf, replay, type BattleRecord } from "../src/arena/record";
import { parseRecord } from "../src/game/replay";
import { PacketAir, type PacketAirOptions } from "../src/link/packet-air";
import { type LinkTransport, type ModemMode, type OutFrame } from "../src/link/transport";
import { createAiState, tickAi, type AiState, type StrategyName } from "../src/sim/ai/commander";
import { worldHash } from "../src/sim/checksum";
import { allowedOpener, pickAiOpener, type OpenerId } from "../src/sim/openers";
import { hash32 } from "../src/sim/rand";
import type { MutatorId } from "../src/sim/rules";
import { setupWorld, type MatchSetup } from "../src/sim/setup";
import { step } from "../src/sim/sim";
import type { Command, Faction, World } from "../src/sim/types";
import { Lockstep } from "../src/versus/lockstep";

export const MAP = { width: 56, height: 56 };

/** Every frame list a lockstep hands out: at most K frames, keys ascending, each frame within capacity. */
export function checkList(ls: Lockstep, frames: readonly OutFrame[]): void {
  expect(frames.length).toBeGreaterThan(0);
  expect(frames.length).toBeLessThanOrEqual(ls.segmentsMax);
  frames.forEach((f, i) => {
    expect(f.nbits).toBeLessThanOrEqual(ls.capacity);
    if (i > 0) expect(f.key).toBeGreaterThan(frames[i - 1]!.key);
  });
}

// ------------------------------------------------- two worlds over the air ---

export interface Phone {
  side: Faction;
  w: World;
  /** null: a human, whose orders the scenario injects through `extra`. */
  ai: AiState | null;
  ls: Lockstep;
  link: LinkTransport;
  acc: number;
  last: number;
  next: number;
  frameMs: number;
  sent: number;
  /** The trail after each tick stepped. */
  trails: number[];
  /** [tick, worldHash] every 100 ticks, as a battle record keeps them. */
  hashes: [number, string][];
  /** Extra orders the scenario injects, drained with the AI's. */
  extra: Command[];
  paused: boolean;
  sawPeerPaused: boolean;
  maxFrame: number;
  desyncAt: number | null;
  /** The most orders queued, and the longest an order waited in the queue (ticks), seen after any update before the end. */
  maxQueued: number;
  maxQueuedTicks: number;
  /** The most frames handed to the transport at once. */
  maxSegments: number;
}

export interface Run {
  air: PacketAir;
  setup: MatchSetup;
  blue: Phone;
  red: Phone;
}

export interface Scenario {
  map: string;
  seed: number;
  mutators?: MutatorId[];
  /** Blue's and red's AI; null for a human. */
  strategies?: [StrategyName | null, StrategyName | null];
  delay?: number;
  /** Each phone steps at most this far. */
  ticks: number;
  air?: PacketAirOptions;
  /** Every 2 ms of air time. */
  every?: (r: Run) => void;
  /** After a phone steps a tick. */
  afterStep?: (p: Phone, tick: number, r: Run) => void;
  /** Run until this holds (default: both phones at `ticks`, or over). */
  until?: (r: Run) => boolean;
  /** Changes made to both worlds alike before the match starts (folded into the setup hash). */
  prepare?: (w: World) => void;
  /** K for both phones (default: segmentsFor(delay)). */
  segmentsMax?: number;
  /** Blue's and red's own transmit modes, set as the match starts (modes are per direction; default `air.mode` both ways). */
  modes?: [ModemMode, ModemMode];
  /** Each phone gives its Lockstep its own transmit period (setPacketMs) from the mode its link sends in, as the session does. */
  packetMs?: boolean;
}

/** PacketAir's packet period in each mode (ms). */
export const PERIOD_MS: Record<ModemMode, number> = { fast: 100, robust: 200 };

/** Two phones, each with its own world, AI and Lockstep, joined by PacketAir; each phone's AI orders only its own side. */
export function duel(s: Scenario): Run {
  const [bs, rs] = s.strategies ?? ["balanced", "rush"];
  const mutators = s.mutators ?? [];
  const probe = setupWorld({ map: s.map, seed: s.seed, mutators, openers: {} });
  const openers: Partial<Record<Faction, OpenerId>> = {};
  for (const [side, strat] of [["blue", bs], ["red", rs]] as const) {
    const o = allowedOpener(probe, side, pickAiOpener(strat ?? "balanced", s.seed, side));
    if (o) openers[side] = o;
  }
  const setup: MatchSetup = { map: s.map, seed: s.seed, mutators, openers };
  const air = new PacketAir({ seed: s.seed, mode: "fast", clockOffsetMs: [0, 987_654], ...s.air });
  air.a.setSessionKey(4242, 777);
  air.b.setSessionKey(4242, 777);
  if (s.modes) {
    air.a.setMode(s.modes[0]);
    air.b.setMode(s.modes[1]);
  }
  const phone = (side: Faction, link: LinkTransport, strat: StrategyName | null, frameMs: number, phase: number): Phone => {
    const w = setupWorld(setup);
    s.prepare?.(w);
    return {
      side, w, link, frameMs,
      // (normal difficulty only: tickAi writes incomeMult, and normal's is the default both worlds have)
      ai: strat && createAiState(strat, "normal", hash32(s.seed, side === "blue" ? 1 : 2)),
      ls: new Lockstep({
        local: side, delay: s.delay ?? 5, mapWidth: w.width, mapHeight: w.height, capacity: link.capacity(), setupHash: parseInt(worldHash(w), 16),
        now: () => link.now(), segmentsMax: s.segmentsMax
      }),
      acc: 0, last: 0, next: phase, sent: 0, trails: [], hashes: [], extra: [], paused: false, sawPeerPaused: false, maxFrame: 0, desyncAt: null,
      maxQueued: 0, maxQueuedTicks: 0, maxSegments: 0
    };
  };
  const r: Run = { air, setup, blue: phone("blue", air.a, bs, 16, 3), red: phone("red", air.b, rs, 11, 0) };
  const done = s.until ?? ((r: Run) => [r.blue, r.red].every((p) => p.w.tick >= s.ticks || p.ls.over()));
  const limit = s.ticks * 100 * 3 + 60_000;
  while (!done(r) && air.now() < limit) {
    air.advance(2);
    s.every?.(r);
    for (const p of [r.blue, r.red]) update(p, r, s);
  }
  expect(air.now(), "the scenario ran out of time").toBeLessThan(limit);
  return r;
}

/** One phone's frame: take the packets, step the ticks the clock allows (stalling when the peer's turn is missing), send a new frame. */
export function update(p: Phone, r: Run, s: Scenario): void {
  const now = r.air.now();
  if (now < p.next) return;
  const dt = now - p.last;
  p.last = now;
  p.next = now + p.frameMs;
  for (const pk of p.link.poll()) p.ls.receive(pk.bits, pk.nbits, pk.at);
  if (s.packetMs) p.ls.setPacketMs(PERIOD_MS[p.link.stats().txMode]);
  if (!p.paused) p.acc += dt * p.ls.speed();
  for (let n = 0; p.acc >= 100 && n < 8 && p.w.tick < s.ticks; n++) {
    const t = p.w.tick;
    const cmds = p.ls.commandsFor(t, () => [...(p.ai ? tickAi(p.w, p.side, p.ai) : []), ...p.extra.splice(0)]);
    if (!cmds) {
      p.acc = 99.9; // (GameScene: hold the pose, no catch-up burst)
      break;
    }
    step(p.w, cmds);
    p.ls.afterStep(t, parseInt(worldHash(p.w), 16), p.w.winner ? { winner: p.w.winner, resigned: p.w.resigned } : null);
    p.trails[t] = p.ls.trail();
    if (p.w.tick % 100 === 0) p.hashes.push([p.w.tick, worldHash(p.w)]);
    p.acc -= 100;
    s.afterStep?.(p, t, r);
    if (p.w.winner) break; // (GameScene stops stepping a decided world)
  }
  const st = p.ls.status();
  if (!p.ls.over()) {
    p.maxQueued = Math.max(p.maxQueued, st.queued);
    p.maxQueuedTicks = Math.max(p.maxQueuedTicks, st.queuedTicks);
  }
  if (st.stalled && st.peerPaused) p.sawPeerPaused = true;
  if (st.desync && p.desyncAt === null) p.desyncAt = p.w.tick;
  const f = p.ls.frames();
  if (f.version !== p.sent) {
    checkList(p.ls, f.frames);
    p.link.send(f.frames); // (throws past capacity)
    p.sent = f.version;
    for (const g of f.frames) p.maxFrame = Math.max(p.maxFrame, g.nbits);
    p.maxSegments = Math.max(p.maxSegments, f.frames.length);
  }
}

/** The first tick below `n` whose trails differ (−1: none). */
export function firstDiff(r: Run, n: number): number {
  for (let t = 0; t < n; t++) if (r.blue.trails[t] === undefined || r.blue.trails[t] !== r.red.trails[t]) return t;
  return -1;
}

/** The match as a battle record, from the turns one phone stepped. */
export function recordOf(r: Run, p: Phone): BattleRecord {
  const w = p.w;
  return {
    v: 1, commit: null, sim: null, created: "2026-10-19T00:00:00.000Z",
    map: r.setup.map, mutators: r.setup.mutators, seed: r.setup.seed, round: 1, maxTicks: w.tick, openers: r.setup.openers,
    seats: { blue: { player: "sound-duel:host" }, red: { player: "sound-duel:guest" } },
    frames: "own", turns: p.ls.turns(), radio: [], hashes: p.hashes, log: [], tick: w.tick,
    end: w.winner ? endOf(w.tick, w.winner, w.resigned) : null, usage: {}
  };
}

export function expectReplays(r: Run, p: Phone): void {
  const rec = parseRecord(JSON.stringify(recordOf(r, p)));
  const res = replay(rec);
  expect(res.divergedAt).toBeNull();
  expect(res.checked).toBe(p.hashes.length);
  expect(worldHash(res.world)).toBe(worldHash(p.w));
}

export const FIVE_MINUTES = 3000;

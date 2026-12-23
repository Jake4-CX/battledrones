/**
 * An online battle as every page plays it (ONLINE.md "The turn
 * log"): the world set up from the agreed BattleSetup, the turn log, and the
 * commanders. Engine-free and deterministic: two pages holding the same log
 * step the same orders on every tick, so their worlds stay the same.
 *
 * Tick n's orders are its logged ones (people's, stamped with their side)
 * plus whatever the commanders playing a seat order this tick (tickAi, run
 * here on every page at the same tick, from the same seed), each side's in
 * canonical side order. A control event in tick n's entry hands a seat to a
 * stand-in commander (its person left) or back (they returned), from tick n.
 */
import { DIFFICULTY, STRATEGIES, createAiState, tickAi, type AiState } from "../sim/ai/commander";
import type { BattleRecord, SeatInfo } from "../arena/record";
import { becomeWorld } from "../game/restore";
import { giveMemory, memoryOf } from "../sim/ai/memory";
import { worldHash } from "../sim/checksum";
import { setupWorld } from "../sim/setup";
import { sidesOf } from "../sim/sides";
import type { Command, Faction, World } from "../sim/types";
import { packData, readData, sceneFits, type BattleCopy, type SceneMemory } from "./copy";
import { isControl, isTickEnd, type BattleSetup, type LogEvent } from "./protocol";

declare const __SIM_HASH__: string | undefined;
/** A world hash every this many ticks: the record's trail (arena/record.ts HASH_EVERY, not imported: the arena loads on demand). */
export const HASH_EVERY = 100;

/** Where a tick's events sit in the battle's log: [start, end) and the index of its end marker. */
interface TickSpan {
  start: number;
  end: number;
}

const isRecord = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && Object.getPrototypeOf(x) === Object.prototype;

/** Has it what `mine` has: the same kinds of things under the same names, grids of the same size? */
function fits(mine: unknown, theirs: unknown): boolean {
  if (mine === null || typeof mine !== "object") return mine === null || mine === undefined || typeof theirs === typeof mine;
  if (!theirs || typeof theirs !== "object" || Object.getPrototypeOf(theirs) !== Object.getPrototypeOf(mine)) return false;
  if (ArrayBuffer.isView(mine)) return (theirs as Uint8Array).length === (mine as Uint8Array).length;
  return !isRecord(mine) || Object.entries(mine).every(([k, v]) => fits(v, (theirs as Record<string, unknown>)[k]));
}

export class BattleMatch {
  readonly world: World;
  readonly setup: BattleSetup;
  /** The turn log as held here: from the start, or from the copy this page moved to. */
  readonly log: LogEvent[] = [];
  /** The first event and the first tick held in `log` and `spans` (0, unless it moved to a copy). */
  private firstEvent = 0;
  private firstTick = 0;
  /** Each sealed tick's events in the log, from `firstTick` on. */
  private readonly spans: TickSpan[] = [];
  /** The commanders playing a seat now: the setup's AI seats, and stand-ins for people who left. */
  private readonly ais = new Map<Faction, AiState>();
  /** The orders each tick was stepped with (the replay's turns), and the hash trail every HASH_EVERY ticks. */
  private readonly turns: [number, Faction, Command[]][] = [];
  private readonly hashes: [number, string][] = [];
  /** It has played the battle from the start (not from a copy). */
  whole = true;
  private readonly created = new Date().toISOString();
  /** The orders handed out for the tick being stepped (afterStep logs them). */
  private stepping: Command[] | null = null;
  private stepTick = -1;

  constructor(setup: BattleSetup) {
    this.setup = setup;
    this.world = setupWorld({ map: setup.map, seed: setup.seed, mutators: setup.mutators, openers: setup.openers, sides: setup.seats.map((p) => p.side), ...(setup.teams ? { teams: setup.teams } : {}) });
    for (const p of setup.seats) if (p.kind === "ai") this.ais.set(p.side, createAiState(p.strategy, p.difficulty, p.seed));
  }

  /** Ticks sealed in the log so far (tick n is playable once n < sealed()). */
  sealed(): number {
    return this.firstTick + this.spans.length;
  }

  /** How many of the battle's log events it has been given, those before a copy included. */
  get have(): number {
    return this.firstEvent + this.log.length;
  }

  /** Is this side played by a commander now (an AI seat, or a stand-in)? */
  aiPlays(f: Faction): boolean {
    return this.ais.has(f);
  }

  /**
   * Append events to the log (as they arrive, in order). Tick ends
   * must come in order, one per tick; anything else is a broken log (false).
   */
  append(events: readonly LogEvent[]): boolean {
    for (const e of events) {
      if (isTickEnd(e)) {
        if (e !== this.sealed()) return false;
        const start = this.spans.length ? this.spans[this.spans.length - 1]!.end + 1 : this.firstEvent;
        this.spans.push({ start, end: this.have });
      }
      this.log.push(e);
    }
    return true;
  }

  /**
   * Tick `tick`'s orders, every side's, in canonical side order: people's from
   * the log, the commanders' from tickAi (run now: call once per tick, right
   * before the step). Null while the tick isn't sealed.
   */
  commandsFor(tick: number): Command[] | null {
    if (this.stepTick === tick && this.stepping) return this.stepping;
    const span = this.spans[tick - this.firstTick];
    if (!span || tick !== this.world.tick) return null;
    const people: Command[] = [];
    for (let i = span.start; i < span.end; i++) {
      const e = this.log[i - this.firstEvent]!;
      if (isTickEnd(e)) continue;
      if (isControl(e)) this.control(e.ai, e.on);
      else people.push(e);
    }
    const w = this.world;
    const out: Command[] = [];
    for (const f of sidesOf(w)) {
      const ai = this.ais.get(f);
      if (ai) out.push(...tickAi(w, f, ai));
      else for (const c of people) if (c.faction === f) out.push(c);
    }
    this.stepping = out;
    this.stepTick = tick;
    return out;
  }

  /** After each step: the record's turns and hash trail. Returns the hash at a check tick (else null). */
  afterStep(w: World): string | null {
    const cmds = this.stepTick === w.tick - 1 ? this.stepping ?? [] : [];
    this.stepping = null;
    const t = w.tick - 1;
    for (const f of sidesOf(w)) {
      const theirs = cmds.filter((c) => c.faction === f);
      if (theirs.length) this.turns.push([t, f, theirs]);
    }
    if (w.tick % HASH_EVERY !== 0) return null;
    const h = worldHash(w);
    this.hashes.push([w.tick, h]);
    return h;
  }

  /** This page's hash trail so far: [tick, hash] every HASH_EVERY ticks (tools read it to compare pages). */
  trail(): readonly [number, string][] {
    return this.hashes;
  }

  /**
   * The battle as it stands after the last step, for another page to carry on
   * from (REJOIN.md). `scene`: what the screen remembers of it.
   */
  copy(scene: SceneMemory | null): string {
    const { world } = this;
    const c: BattleCopy = {
      tick: world.tick,
      // (the events of the last tick have been shown)
      world: { ...world, fx: [] },
      ais: [...this.ais].map(([f, s]) => [f, s, memoryOf(s)]),
      scene
    };
    return packData(c);
  }

  /**
   * Move on to a copy another page made of this battle after tick `at.tick`,
   * when its log held `at.have` events and its world had the number `at.h`.
   * Null, with nothing changed: it isn't that, or it isn't ahead.
   */
  jump(text: string, at: { tick: number; have: number; h: string }): BattleCopy | null {
    const c = this.read(text, at);
    if (!c) return null;
    const skip = at.have - this.firstEvent;
    // (the log held past the copy stays: it must agree on where the copy's tick ends)
    const last = this.spans[at.tick - this.firstTick - 1];
    if (last ? last.end + 1 !== at.have : this.have > at.have) return null;
    this.log.splice(0, skip);
    this.spans.splice(0, at.tick - this.firstTick);
    this.firstEvent = at.have;
    this.firstTick = at.tick;
    becomeWorld(this.world, c.world);
    this.ais.clear();
    for (const [f, s, memory] of c.ais) {
      giveMemory(s, memory);
      this.ais.set(f, s);
    }
    this.stepping = null;
    this.turns.length = this.hashes.length = 0;
    this.whole = false;
    return c;
  }

  /** The battle record (Copy replay JSON): the setup, every side's orders as stepped (commanders' too), the hash trail. Null: it hasn't seen it all. */
  record(): BattleRecord | null {
    if (!this.whole) return null;
    const w = this.world;
    const seats = Object.fromEntries(
      this.setup.seats.map((p) => [p.side, { player: p.kind === "ai" ? `ai:${p.strategy}:${p.difficulty}` : `online:${p.name}` } satisfies SeatInfo])
    ) as BattleRecord["seats"];
    const income: Partial<Record<Faction, number>> = {};
    for (const p of this.setup.seats) if (p.kind === "ai" && DIFFICULTY[p.difficulty].incomeMult !== 1) income[p.side] = DIFFICULTY[p.difficulty].incomeMult;
    const end = w.winner
      ? { tick: w.tick, winner: w.winner === "draw" ? null : w.winner, reason: w.resigned ? ("resign" as const) : ("hq" as const) }
      : null;
    return {
      v: 1,
      commit: null,
      sim: typeof __SIM_HASH__ === "undefined" ? null : __SIM_HASH__,
      created: this.created,
      map: this.setup.map,
      mutators: this.setup.mutators.slice(),
      seed: this.setup.seed,
      round: 1,
      maxTicks: w.tick,
      openers: { ...this.setup.openers },
      ...(w.teams ? { teams: { ...w.teams } } : {}),
      seats,
      frames: "own",
      turns: this.turns.map(([t, f, c]) => [t, f, c]),
      radio: [],
      hashes: this.hashes.slice(),
      log: [],
      tick: w.tick,
      end,
      usage: {},
      // (the AI seats' income handicap: a replay steps their orders without them, as arena/match.ts records it)
      ...(Object.keys(income).length ? { income } : {})
    };
  }

  // ------------------------------------------------------------- inside ---

  /** A copy of this very battle at that tick, or null. */
  private read(text: string, at: { tick: number; h: string }): BattleCopy | null {
    try {
      const c = readData(text) as BattleCopy;
      const mine = this.world as unknown as Record<string, unknown>;
      const theirs = c.world as unknown as Record<string, unknown>;
      if (c.tick !== at.tick || theirs.tick !== at.tick || at.tick <= this.world.tick || c.world.winner) return null;
      for (const k of ["mapId", "biome", "seed", "width", "height"]) if (theirs[k] !== mine[k]) return null;
      for (const k of ["sides", "teams", "rules"]) if (JSON.stringify(theirs[k]) !== JSON.stringify(mine[k])) return null;
      // (what this world has, that one has, and grids of the same size)
      for (const [k, v] of Object.entries(mine)) {
        if (v === null || typeof v !== "object") continue;
        const x = theirs[k];
        if (!x || Object.getPrototypeOf(x) !== Object.getPrototypeOf(v)) return null;
        if (ArrayBuffer.isView(v) && (x as Uint8Array).length !== (v as Uint8Array).length) return null;
      }
      for (const f of sidesOf(this.world)) if (!fits(this.world.fog[f], c.world.fog[f]) || !fits(this.world.factions[f], c.world.factions[f])) return null;
      const seats = new Set<Faction>(this.setup.seats.map((s) => s.side));
      for (const [f, s, memory] of c.ais) {
        if (!seats.delete(f) || !Object.hasOwn(STRATEGIES, s.strategy.name) || !Object.hasOwn(DIFFICULTY, s.difficulty) || !isRecord(memory)) return null;
        // (how each style plays is known here)
        s.strategy = STRATEGIES[s.strategy.name];
      }
      if (c.scene && !sceneFits(c.scene)) return null;
      return worldHash(c.world) === at.h ? c : null;
    } catch {
      return null;
    }
  }

  /** A seat changes hands from this tick: a stand-in commander takes over, or gives it back. */
  private control(f: Faction, on: boolean): void {
    if (!on) {
      // (a setup's AI seat is never handed to anyone; the person plays on at their own income, whatever the commander had)
      if (this.setup.seats.find((p) => p.side === f)?.kind === "human" && this.ais.delete(f)) this.world.factions[f].incomeMult = 1;
      return;
    }
    if (this.ais.has(f)) return;
    const s = this.setup.standIn;
    const seat = this.setup.seats.findIndex((p) => p.side === f);
    this.ais.set(f, createAiState(s.strategy, s.difficulty, (s.seed + seat * 7919) | 0));
  }
}

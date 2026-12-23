/**
 * The feed of an online battle (ONLINE.md "The turn log"): the MatchFeed
 * GameScene plays it through. Every page steps the same turn log (match.ts) as
 * the game server sends it (client.ts).
 *
 *   feed = new OnlineFeed({ client })      (once client.onStart)
 *   main.ts: begin(false, () => duelSetup(…), feed)
 *
 * Each tick it sends this page's orders to the server, which seals them into a
 * tick, and hands the scene the next tick's orders, every side's, or null to
 * hold while the log hasn't reached it. After each step at a check tick the
 * server hears this world's check number.
 *
 * Where the design is silent:
 *  - the pause menu doesn't stop the battle (live): others are playing it. Its
 *    ways out are Resign (your side is knocked out, the others play on) and
 *    Leave (an AI takes over, and the seat stays yours);
 *  - a page catches up on a log it holds but hasn't played (a rejoin, or back
 *    from the background) at up to CATCH_UP_MAX× speed, and trims its pace
 *    around 1× to keep a couple of ticks in hand;
 *  - a page whose connection is over plays out the log it holds, then ends;
 *  - every order this page sends is in flight (Controller.inFlight) until a
 *    step applies it, or for SETTLE_TICKS at most (the server drops a seat's
 *    late orders while an AI plays it).
 */
import type { BattleRecord } from "../arena/record";
import type { Controller } from "../game/controller";
import type { AbortReason, MatchFeed } from "../game/GameScene";
import { STRATEGIES } from "../sim/ai/commander";
import type { Command, Faction, PerSide, World } from "../sim/types";
import type { DuelHud } from "../ui/hud";
import { SIDE_NAME } from "../game/side-style";
import { fullscreen } from "../ui/fullscreen";
import type { OnlineClient } from "./client";
import type { SceneMemory } from "./copy";
import type { BattleMatch } from "./match";
import { splitOrder, type BattleSetup } from "./protocol";
import { browserStores, distrust, forget } from "./saved";

/** An order drained this many ticks ago and not stepped yet never will be: it stops counting as on its way. */
const SETTLE_TICKS = 150;
/** "Waiting for…" shows after this long with nothing to step. */
const WAIT_SHOW_MS = 600;
/** A page far behind the log plays it this much faster at most (8 ticks a frame caps it anyway). */
const CATCH_UP_MAX = 60;

/** A page this many ticks behind the log it holds moves on to a copy of the battle instead of playing it all (REJOIN.md). */
const JUMP_BEHIND = 600;
/** An error on the page this soon (ticks) after it moved to a copy is taken for the copy's fault. */
const TRIAL_TICKS = 100;

/** What the feed needs of the scene: GameScene, or a stand-in in tests. */
export interface OnlineScene {
  readonly ctrl: Controller;
  abort(reason: AbortReason, info?: string): void;
  /** A line in the alert ticker. */
  alert(msg: string): void;
  /** What the screen remembers of the battle besides the world, for a copy of it. */
  memory(): SceneMemory;
  /** The world has moved on to a copy: here is what the page that made it remembered. */
  moved(memory: SceneMemory | null): void;
}

/** The browser around the feed (tests pass their own pieces). */
export interface FeedEnv {
  document: Document | null;
  /** Back to the menu, or into the rematch. */
  reload(): void;
  /** Take the battle's link out of the address bar (on the way to the menu). */
  leaveLink(): void;
  /** Done with this battle: the menu doesn't offer it again. */
  forget(code: string): void;
  /** The next page plays this battle from the start, without a copy. */
  distrust(code: string): void;
  /** Hear of errors on the page; what's returned stops that. */
  onError(fn: () => void): () => void;
  setTimeout(fn: () => void, ms: number): unknown;
  now(): number;
}

export interface OnlineFeedOptions {
  /** Its battle has started (match and side are set). */
  client: OnlineClient;
  env?: Partial<FeedEnv>;
}

function browserEnv(): FeedEnv {
  return {
    document: typeof document === "undefined" ? null : document,
    reload: () => fullscreen.reload(),
    leaveLink: () => history.replaceState(history.state, "", location.pathname + location.search),
    forget: (code) => forget(code, browserStores()),
    distrust: (code) => distrust(code, browserStores()),
    onError: (fn) => {
      // (without an error in it, it's the browser grumbling about a layout, or some other site's script)
      const on = (e: ErrorEvent) => void (e.error && fn());
      window.addEventListener("error", on);
      return () => window.removeEventListener("error", on);
    },
    setTimeout: (fn, ms) => setTimeout(fn, ms),
    now: () => performance.now()
  };
}

/** Who plays a seat, for the labels: a person's name, or the commander's personality. */
export const seatLabel = (s: BattleSetup["seats"][number]): string => (s.kind === "human" ? s.name : `${STRATEGIES[s.strategy].label} AI`);

export class OnlineFeed implements MatchFeed {
  readonly world: World;
  readonly local: Faction;
  readonly labels: PerSide<string>;
  readonly opponent: string;
  readonly live = true;
  readonly duel: DuelHud;
  readonly match: BattleMatch;
  readonly client: OnlineClient;
  private readonly env: FeedEnv;
  private scene: OnlineScene | null = null;
  private stepping: Command[] = [];
  private aborted: AbortReason | null = null;
  private resigned = false;
  private leaving = false;
  /** Since when there has been nothing to step (null: there is). */
  private stalledSince: number | null = null;
  /** The seats an AI played at the last step, to say when one changes hands. */
  private standIns = new Set<Faction>();
  private status: HTMLElement | null = null;
  /** Just moved to a copy: until which tick, and how to stop listening for errors. */
  private trial: { until: number; stop: () => void } | null = null;
  private statusText = "";

  constructor({ client, env }: OnlineFeedOptions) {
    const { match, side } = client;
    if (!match || !side) throw new Error("OnlineFeed: no battle yet");
    this.client = client;
    this.match = match;
    this.world = match.world;
    this.local = side;
    this.env = { ...browserEnv(), ...env };
    const { seats } = match.setup;
    this.labels = Object.fromEntries(seats.map((s) => [s.side, seatLabel(s)])) as PerSide<string>;
    this.opponent = seats.length > 2 ? "your friends" : seatLabel(seats.find((s) => s.side !== side)!);
    this.duel = {
      opponent: this.opponent,
      delayMs: () => Math.round(client.rtt ?? 0),
      resign: () => this.resign(),
      leave: () => this.exit(false),
      exits: () => ({ resignAndLeave: false, leave: true }),
      resigning: () => this.resigned || this.isOut(),
      rematch: () => this.exit(true),
      menu: () => this.exit(false),
      actions: () => [],
      practice: false,
      online: true,
      names: this.labels,
      asks: {
        resign: seats.length > 2 ? "Resign? Your side is knocked out and the others play on." : `Resign? ${this.opponent} wins.`,
        leave: "Leave the battle? An AI takes over your side until you're back.",
        leaveButton: "Leave (an AI takes over)"
      }
    };
  }

  // ------------------------------------------------------- MatchFeed ---

  attach(scene: OnlineScene): void {
    this.scene = scene;
    const feed = this;
    const { client } = this;
    if (!this.match.whole) {
      this.tryOut();
      scene.moved(client.memory);
    }
    client.memory = null;
    client.onMoved = (memory) => {
      this.stepping = [];
      this.stalledSince = null;
      this.tryOut();
      scene.moved(memory);
    };
    // debug/testing handle (tools/online-smoke.mjs; harmless in production)
    if (this.env.document)
      (globalThis as Record<string, unknown>).__online = {
        feed: this,
        get tick() {
          return feed.world.tick;
        },
        trail: () => feed.match.trail(),
        sealed: () => feed.match.sealed()
      };
    const root = this.env.document?.getElementById("hud");
    if (root) {
      const el = this.env.document!.createElement("div");
      el.className = "online-status";
      el.hidden = true;
      el.setAttribute("role", "status");
      root.appendChild(el);
      this.status = el;
    }
    this.client.ready();
  }

  commands(tick: number): Command[] | null {
    const scene = this.scene;
    if (!scene || this.aborted || this.leaving) return null;
    const drained = this.prepare(scene.ctrl.drainCommands());
    if (drained.length) this.client.orders(drained);
    const cmds = this.match.commandsFor(tick);
    if (!cmds) {
      // (the connection is over for good: nothing more will come)
      const why = this.client.ended;
      if (why) this.abort(why === "elsewhere" || why === "split" ? why : "server");
      this.stalledSince ??= this.env.now();
      return null;
    }
    this.stalledSince = null;
    this.stepping = cmds;
    return cmds;
  }

  afterTick(w: World): void {
    const hash = this.match.afterStep(w);
    if (hash !== null) this.client.check(w.tick, hash);
    if (w.tick === this.client.keepAt && !w.winner) this.makeCopy(w.tick);
    if (this.trial && w.tick >= this.trial.until) this.trial = (this.trial.stop(), null);
    const ctrl = this.scene?.ctrl;
    ctrl?.landed(this.stepping.filter((c) => c.faction === this.local));
    ctrl?.settled(w.tick - 1 - SETTLE_TICKS);
    this.stepping = [];
    this.noteStandIns();
    if (w.winner) this.client.decided(w.tick);
  }

  frame(): void {
    if (this.client.ended === "split") this.abort("split");
    if (this.match.sealed() - this.world.tick > JUMP_BEHIND && !this.world.winner) this.client.catchUp();
    this.showStatus();
  }

  keyframe(): World | null {
    return null;
  }

  /** Catch up on log it holds, and keep a couple of ticks in hand. */
  speed(): number {
    const ahead = this.match.sealed() - this.world.tick;
    // (the seat is its person's again within a dozen ticks: no dawdling on the way there)
    if (ahead > 12) return Math.min(CATCH_UP_MAX, Math.max(4, ahead / 5));
    if (ahead > 8) return 1.5;
    if (ahead > 4) return 1.1;
    return ahead <= 1 ? 0.95 : 1;
  }

  battleRecord(): BattleRecord | null {
    return this.match.record();
  }

  /** How it ended with no result (null: it didn't). */
  get abortReason(): AbortReason | null {
    return this.aborted;
  }

  // ------------------------------------------------------------ inside ---

  /** Long unit lists split for the wire, a lifted Goliath kept with its Condors (sim/lift.ts). */
  private prepare(cmds: readonly Command[]): Command[] {
    const out: Command[] = [];
    for (const c of cmds) {
      const first = new Set<number>();
      if ("unitIds" in c)
        for (const id of c.unitIds) {
          const lift = this.world.units.get(id)?.goliath?.lift;
          if (lift) for (const x of [id, ...lift.carriers]) first.add(x);
        }
      out.push(...splitOrder(c, first));
    }
    return out;
  }

  private makeCopy(tick: number): void {
    try {
      this.client.sendCopy(tick, this.match.copy(this.scene?.memory() ?? null));
    } catch (e) {
      this.client.keepAt = null; // (the battle goes on; another page may manage)
      console.warn("no copy of the battle:", e);
    }
  }

  /** The battle has moved to a copy somebody else made. If the page breaks on it, it loads again and plays from the start. */
  private tryOut(): void {
    this.trial?.stop();
    const stop = this.env.onError(() => {
      stop();
      if (!this.client.code || this.leaving) return;
      this.leaving = true;
      this.env.distrust(this.client.code);
      this.env.reload();
    });
    this.trial = { until: this.world.tick + TRIAL_TICKS, stop };
  }

  private isOut(): boolean {
    return !!this.world.out?.some((o) => o.faction === this.local);
  }

  /** A seat changed hands this tick: say so (a person dropped and an AI stands in, or they're back). */
  private noteStandIns(): void {
    for (const s of this.match.setup.seats) {
      if (s.kind !== "human") continue;
      const now = this.match.aiPlays(s.side);
      if (now === this.standIns.has(s.side)) continue;
      if (now) this.standIns.add(s.side);
      else this.standIns.delete(s.side);
      if (this.world.out?.some((o) => o.faction === s.side)) continue; // (nothing left to play)
      const who = s.side === this.local ? "You" : `${s.name} (${SIDE_NAME[s.side]})`;
      this.scene?.alert(
        now
          ? s.side === this.local
            ? "Your link dropped: an AI plays your side until you're back"
            : `${who} dropped: an AI plays for them until they're back`
          : s.side === this.local
            ? "You're back in command"
            : `${who} is back`
      );
    }
  }

  private abort(reason: AbortReason): void {
    if (this.aborted || this.world.winner) return; // (decided already: the result stands)
    this.aborted = reason;
    this.scene?.ctrl.dropInFlight();
    this.scene?.abort(reason);
  }

  private resign(): void {
    const scene = this.scene;
    if (!scene || this.resigned || this.aborted || this.world.winner || this.isOut()) return;
    scene.ctrl.enqueue({ type: "resign", faction: this.local });
    scene.ctrl.locked = true;
    scene.ctrl.placing = null;
    scene.ctrl.clearSelection();
    this.resigned = true;
  }

  /** Leave, Menu or Rematch: the server hears it, then the page reloads: into the lobby through its link, or the menu. */
  private exit(rematch: boolean): void {
    if (this.leaving) return;
    this.leaving = true;
    const env = this.env;
    const done = !!this.world.winner || !!this.aborted;
    if (rematch) this.client.close();
    else {
      this.client.leave();
      env.leaveLink();
      // (a battle left half way stays on offer: the menu's "Back to your battle")
      if (done && this.client.code) env.forget(this.client.code);
    }
    env.setTimeout(() => env.reload(), 400);
  }

  private showStatus(): void {
    const el = this.status;
    if (!el) return;
    const text = this.statusLine();
    if (text === this.statusText) return;
    this.statusText = text;
    el.textContent = text;
    el.hidden = text === "";
  }

  /** What the page waits for, if anything ("" if not). */
  statusLine(): string {
    if (this.aborted || this.leaving || this.world.winner) return "";
    const c = this.client;
    const behind = this.match.sealed() - this.world.tick;
    if (c.phase !== "ended" && !c.connected()) return "Connection lost: reconnecting…";
    if (this.match.aiPlays(this.local) && !this.isOut()) return "Catching up: an AI plays your side meanwhile";
    if (behind > 30) return "Catching up…";
    if (c.holding && c.holding !== this.local) return `Waiting for ${this.labels[c.holding]} (${SIDE_NAME[c.holding]})…`;
    const s = this.stalledSince;
    return s !== null && this.env.now() - s > WAIT_SHOW_MS ? "Waiting for the server…" : "";
  }
}

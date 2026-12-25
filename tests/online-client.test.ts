/**
 * Whole online battles (ONLINE.md): pages with their real client and feed, the
 * server's own battles, and a network between them with latency that can be
 * cut, all on fake time. Every page steps the turn log as GameScene would, and
 * "people" are AIs driving their seat's orders on their own page, so the
 * orders cross the wire.
 */
import { describe, expect, it, vi } from "vitest";
import { recordSetup, replay } from "../src/arena/record";
import { chronicleOf, type Chronicle } from "../src/game/chronicle";
import { Controller, setLocalSide } from "../src/game/controller";
import { Battles } from "../src/online/battles";
import { OnlineClient } from "../src/online/client";
import { OnlineFeed, type FeedEnv } from "../src/online/feed";
import { packData, readData, type BattleCopy } from "../src/online/copy";
import type { Plan } from "../src/online/protocol";
import { DROP_MS } from "../src/online/room";
import { distrust, distrusts, forget, isShutOut, letGo, myKey, remember, savedKey, seatOver, shutOut, type Stores, unfinished } from "../src/online/saved";
import type { NetTimers, SocketLike } from "../src/online/socket";
import type { Zip } from "../src/online/zip";
import { createAiState, tickAi, type AiState } from "../src/sim/ai/commander";
import { worldHash } from "../src/sim/checksum";
import { step } from "../src/sim/sim";
import type { Command } from "../src/sim/types";

// ------------------------------------------------------------ fakes ---

function fakeTime() {
  let t = 1000;
  let seq = 0;
  const due = new Map<number, { at: number; fn: () => void; every: number | null }>();
  const timers: NetTimers = {
    setTimeout: (fn, ms) => (due.set(++seq, { at: t + ms, fn, every: null }), seq),
    clearTimeout: (h) => void due.delete(h as number),
    setInterval: (fn, ms) => (due.set(++seq, { at: t + ms, fn, every: ms }), seq),
    clearInterval: (h) => void due.delete(h as number)
  };
  const advance = (ms: number) => {
    const end = t + ms;
    for (;;) {
      let next: [number, { at: number; fn: () => void; every: number | null }] | null = null;
      for (const e of due) if (e[1].at <= end && (!next || e[1].at < next[1].at)) next = e;
      if (!next) break;
      const [id, d] = next;
      t = d.at;
      if (d.every === null) due.delete(id);
      else d.at += Math.max(1, d.every);
      d.fn();
    }
    t = end;
  };
  return { now: () => t, timers, advance };
}
type Time = ReturnType<typeof fakeTime>;

/** The server, and the network to it: `down` holds the pages whose connection is cut. */
class Net {
  battles: Battles;
  readonly down = new Set<string>();
  readonly open = new Map<string, FakeWs>();
  latency = 40;
  /** What the pages say goes through this (null: it is lost), and is counted. */
  meddle: (who: string, text: string) => string | null = (_who, text) => text;
  /** What each of them said, and when it arrived. */
  /** What a page packs into a copy goes through this first. */
  spoil: (text: string) => string = (t) => t;
  readonly said: { who: string; t: string; at: number }[] = [];
  /** Characters a second a page's connection takes (its sends queue up behind that). */
  readonly upload = new Map<string, number>();
  constructor(readonly time: Time) {
    this.battles = new Battles({ max: 10, now: time.now });
    time.timers.setInterval(() => this.battles.pump(), 25);
  }
  socket = (who: string) => (): SocketLike => new FakeWs(this, who);
  cut(who: string): void {
    this.down.add(who);
    this.open.get(who)?.closeBy(1006);
  }
  mend(who: string): void {
    this.down.delete(who);
  }
  /** The server restarts: every battle forgotten. */
  restart(): void {
    this.battles = new Battles({ max: 10, now: this.time.now });
    for (const ws of [...this.open.values()]) ws.closeBy(1006);
  }
}

class FakeWs implements SocketLike {
  readyState = 0;
  onopen: SocketLike["onopen"] = null;
  onclose: SocketLike["onclose"] = null;
  onmessage: SocketLike["onmessage"] = null;
  onerror: SocketLike["onerror"] = null;
  private session: ReturnType<Battles["connect"]> | null = null;
  constructor(private readonly net: Net, private readonly who: string) {
    this.later(() => {
      if (this.readyState !== 0) return;
      if (net.down.has(who)) return this.closeBy(1006);
      net.open.set(who, this);
      this.readyState = 1;
      this.session = net.battles.connect({
        send: (text) => this.later(() => this.readyState === 1 && this.onmessage?.({ data: text })),
        close: (code) => this.later(() => this.closeBy(code)),
        buffered: () => 0
      });
      this.onopen?.({});
    });
  }
  private later(fn: () => void): void {
    this.net.time.timers.setTimeout(fn, this.net.latency);
  }
  /** When the last of what was sent will have gone out. */
  private free = 0;
  get bufferedAmount(): number {
    return (Math.max(0, this.free - this.net.time.now()) / 1000) * (this.net.upload.get(this.who) ?? Infinity) || 0;
  }
  send(data: string): void {
    const text = this.net.meddle(this.who, data);
    if (text === null) return;
    this.free = Math.max(this.free, this.net.time.now()) + (data.length / (this.net.upload.get(this.who) ?? Infinity)) * 1000;
    this.net.said.push({ who: this.who, t: (JSON.parse(data) as { t: string }).t, at: this.free + this.net.latency });
    this.net.time.timers.setTimeout(() => this.session?.message(text), this.free - this.net.time.now() + this.net.latency);
  }
  close(): void {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.later(() => this.session?.closed());
  }
  /** The server or the network closed it. */
  closeBy(code: number): void {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.session?.closed();
    this.onclose?.({ code, reason: "" });
  }
}

// ------------------------------------------------------------ pages ---

/** The browser's compression, near enough: beside the game, and done a moment later. */
const zipOver = (net: Net): Zip => ({
  pack: (text, done) => void net.time.timers.setTimeout(() => done(btoa(net.spoil(text))), 60),
  unpack: (data, done) =>
    void net.time.timers.setTimeout(() => {
      try {
        done(atob(data));
      } catch {
        done(null);
      }
    }, 60)
});

/** A person's page: its client, and once the battle starts its feed, scene and the "person" giving orders. */
class Page {
  client!: OnlineClient;
  feed: OnlineFeed | null = null;
  ctrl: Controller | null = null;
  starts = 0;
  alerts: string[] = [];
  aborts: string[] = [];
  hashes = new Map<number, string>();
  reloads = 0;
  story: Chronicle | null = null;
  /** Copies its battle was moved to. */
  moves: number[] = [];
  zips = true;
  /** A battle it had trouble opening from a copy (saved.ts), and who hears of errors on the page. */
  wary: string | null = null;
  private onError: (() => void) | null = null;
  crashes = 0;
  constructor(readonly net: Net, readonly name: string, private readonly person: AiState | null = null) {}
  go(into: { plan: Plan } | { code: string }): this {
    this.feed = this.ctrl = this.onError = null;
    const noCopy = "code" in into && this.wary === into.code;
    this.wary = null;
    this.client = new OnlineClient({
      ...into, noCopy, url: "ws://test/play", build: "b", name: this.name, key: this.name.toLowerCase().padEnd(16, "k"),
      socket: this.net.socket(this.name), now: this.net.time.now, timers: this.net.time.timers, zip: this.zips ? zipOver(this.net) : null
    });
    this.client.onStart = () => {
      this.starts++;
      setLocalSide(this.client.side!);
      const env: Partial<FeedEnv> = {
        document: null, reload: () => void this.reloads++, leaveLink: () => undefined, forget: () => undefined,
        distrust: (code) => void (this.wary = code), onError: (fn) => ((this.onError = fn), () => void (this.onError = null)),
        setTimeout: (fn, ms) => this.net.time.timers.setTimeout(fn, ms), now: this.net.time.now
      };
      this.feed = new OnlineFeed({ client: this.client, env });
      this.ctrl = new Controller(this.feed.world);
      this.ctrl.trackInFlight();
      const world = this.feed.world;
      const story = (this.story = chronicleOf(world));
      this.feed.attach({
        ctrl: this.ctrl, abort: (r) => this.aborts.push(r), alert: (m) => this.alerts.push(m),
        memory: () => ({ chronicle: story.snapshot(), scores: [["blue", world.tick]] }),
        moved: (m) => {
          this.moves.push(world.tick);
          expect(m!.scores).toEqual([["blue", world.tick]]);
          story.restore(m!.chronicle);
        }
      });
      setLocalSide("blue");
    };
    return this;
  }
  /** One frame; an error in it is one on the page, as in a browser. */
  frame(): void {
    try {
      this.play();
    } catch (e) {
      if (!this.onError) throw e;
      this.crashes++;
      this.onError();
    }
  }
  /** 100 ms, as GameScene.update: a page behind plays several ticks. */
  private play(): void {
    const f = this.feed;
    if (!f) return;
    for (let i = 0; i < 8 && !f.world.winner; i++) {
      const w = f.world;
      if (this.person && !f.match.aiPlays(f.local) && !w.out?.some((o) => o.faction === f.local) && w.tick < f.match.sealed())
        for (const c of tickAi(w, f.local, this.person)) this.ctrl!.enqueue(c);
      const cmds = f.commands(w.tick);
      if (!cmds) break;
      step(w, cmds);
      for (const e of w.fx) this.story!.onFx(e);
      this.story!.tick();
      f.afterTick(w);
      if (w.tick % 100 === 0) this.hashes.set(w.tick, worldHash(w));
    }
    f.frame();
  }
  get world() {
    return this.feed!.world;
  }
}

const FOUR: Plan = { map: "compass-rose", mutators: [], seats: {} };
const PEOPLE = ["balanced", "rush", "boom", "airswarm"] as const;

/** `n` people in a battle's lobby. */
function lobby(n: number, plan: Plan = FOUR, playing = true) {
  const time = fakeTime();
  const net = new Net(time);
  const pages = ["Ann", "Bo", "Cy", "Di"].slice(0, n).map((name, i) => new Page(net, name, playing ? createAiState(PEOPLE[i]!, "normal", 20 + i) : null));
  pages[0]!.go({ plan });
  time.advance(300);
  const code = pages[0]!.client.code!;
  for (const p of pages.slice(1)) {
    p.go({ code });
    time.advance(200);
  }
  const run = (ms: number, who: Page[] = pages) => {
    for (let t = 0; t < ms; t += 100) {
      for (const p of who) p.frame();
      time.advance(100);
    }
  };
  return { time, net, pages, code, run };
}
function battle(n: number, plan?: Plan, playing?: boolean) {
  const l = lobby(n, plan, playing);
  l.pages[0]!.client.start();
  l.time.advance(300);
  return l;
}

/** Every page's world was the same at every check both reached. */
function same(pages: Page[]): number {
  let compared = 0;
  for (const b of pages.slice(1))
    for (const [tick, h] of b.hashes) {
      const mine = pages[0]!.hashes.get(tick);
      if (mine === undefined) continue;
      expect(h, `${b.name} at tick ${tick}`).toBe(mine);
      compared++;
    }
  return compared;
}

describe("whole battles", () => {
  it("the maker gets a code, friends see the lobby and pick, and Start is everyone's", () => {
    const { time, pages, code } = lobby(3);
    const [ann, bo, cy] = pages;
    expect(code).toMatch(/^[0-9A-Z]{8}$/);
    bo!.client.setTeam("red", "a");
    bo!.client.setPick("blitz");
    cy!.client.sit("purple");
    cy!.client.setName("Cyd");
    time.advance(200);
    expect(ann!.client.lobby!.seats.map((s) => `${s.side}:${s.name}:${s.pick}:${s.team}`)).toEqual(["blue:Ann:industry:null", "red:Bo:blitz:a", "green:null:null:null", "purple:Cyd:industry:null"]);
    bo!.client.start(); // (not the leader)
    time.advance(200);
    expect(ann!.client.phase).toBe("lobby");
    ann!.client.start();
    time.advance(200);
    expect(pages.map((p) => [p.client.phase, p.client.side, p.starts])).toEqual([["playing", "blue", 1], ["playing", "red", 1], ["playing", "purple", 1]]);
  });

  it.each([
    ["four people, two against two", 4, { ...FOUR, seats: { blue: { fill: null, team: "a" }, red: { fill: { difficulty: "normal", style: "any" }, team: "b" }, green: { fill: { difficulty: "normal", style: "any" }, team: "a" }, purple: { fill: { difficulty: "normal", style: "any" }, team: "b" } } } satisfies Plan],
    ["one against one", 2, { map: "riverlands", mutators: [], seats: {} } satisfies Plan]
  ] as const)("%s: orders cross the wire, and every page holds the same world", (_what, n, plan) => {
    const { net, pages, run } = battle(n, plan as Plan);
    run(120_000);
    const [ann] = pages;
    expect(ann!.world.tick).toBeGreaterThan(1150);
    expect(ann!.world.teams).toEqual(n === 4 ? { blue: "a", green: "a", red: "b", purple: "b" } : undefined);
    for (const p of pages) expect(Math.abs(p.world.tick - ann!.world.tick)).toBeLessThan(10);
    expect(same(pages)).toBeGreaterThan(9 * (n - 1));
    const orders = ann!.feed!.match.log.filter((e) => typeof e === "object" && "type" in e) as Command[];
    for (const p of pages) expect(orders.filter((c) => c.faction === p.client.side).length, p.name).toBeGreaterThan(20);
    expect(pages.flatMap((p) => p.aborts)).toEqual([]);
    expect(net.battles.count).toBe(1);
  });

  it("someone drops: an AI plays for them on every page from the same tick, and they get the seat back", () => {
    const { net, pages, run } = battle(3);
    const [ann, bo, cy] = pages;
    run(20_000);
    net.cut("Bo");
    run(DROP_MS + 4000);
    expect(ann!.feed!.match.aiPlays("red")).toBe(true);
    expect(ann!.world.tick - bo!.world.tick).toBeGreaterThan(100);
    expect(bo!.feed!.statusLine()).toMatch(/reconnecting/i);
    net.mend("Bo");
    run(20_000);
    expect(ann!.world.tick - bo!.world.tick).toBeLessThan(10);
    expect(bo!.feed!.match.aiPlays("red")).toBe(false);
    for (const p of [ann!, cy!]) expect(p.alerts).toEqual(["Bo (Red) dropped: an AI plays for them until they're back", "Bo (Red) is back"]);
    expect(bo!.alerts).toEqual(["Your link dropped: an AI plays your side until you're back", "You're back in command"]);
    expect(same(pages)).toBeGreaterThan(5);
    expect(bo!.starts).toBe(1);
    expect(bo!.world.factions.red.incomeMult).toBe(1);
  });

  it("orders given while the connection is down arrive once each when it's back", () => {
    const { net, pages, run } = battle(2, FOUR, false);
    const [ann, bo] = pages;
    run(2000);
    const harv = [...bo!.world.units.values()].find((u) => u.faction === "red" && u.kind === "harvester")!.id;
    const stops = () => (ann!.feed!.match.log.filter((e) => typeof e === "object" && "type" in e && e.type === "stop") as Command[]).length;
    bo!.ctrl!.enqueue({ type: "stop", faction: "red", unitIds: [harv] });
    run(100);
    net.cut("Bo");
    bo!.ctrl!.enqueue({ type: "stop", faction: "red", unitIds: [harv] });
    run(1000);
    expect(bo!.ctrl!.inFlight!.length).toBeGreaterThan(0);
    net.mend("Bo");
    run(5000);
    expect(stops()).toBe(2);
    expect(bo!.ctrl!.inFlight).toEqual([]);
    expect(worldHash(ann!.world)).toBe(worldHash(bo!.world));
  });

  it("the maker reloads, and leaves, and comes back: the battle goes on", () => {
    const { pages, code, run } = battle(2);
    const [ann, bo] = pages;
    run(20_000);
    ann!.client.close(); // (a reload)
    ann!.go({ code });
    run(15_000);
    expect(ann!.starts).toBe(2);
    expect(ann!.client.side).toBe("blue");
    expect(bo!.world.tick - ann!.world.tick).toBeLessThan(10);
    ann!.feed!.duel.leave();
    run(2000);
    expect(ann!.reloads).toBe(1);
    expect(bo!.feed!.match.aiPlays("blue")).toBe(true);
    ann!.go({ code });
    run(20_000);
    expect(bo!.feed!.match.aiPlays("blue")).toBe(false);
    expect(same(pages)).toBeGreaterThan(3);
  });

  it("a page whose world drifts is out; the others play on", () => {
    const { pages, code, run } = battle(3, FOUR, false);
    const [ann, bo, cy] = pages;
    run(3000);
    bo!.world.factions.red.scrap += 5;
    run(12_000);
    expect([ann!.aborts, bo!.aborts, cy!.aborts]).toEqual([[], ["split"], []]);
    expect(ann!.feed!.match.aiPlays("red")).toBe(true);
    bo!.go({ code });
    run(20_000);
    expect(ann!.feed!.match.aiPlays("red")).toBe(false);
    expect(worldHash(bo!.world)).toBe(worldHash(ann!.world));
  });

  it("the server forgets the battle: each page plays what it holds, then ends with no result", () => {
    const { net, pages, run } = battle(2, FOUR, false);
    run(3000);
    net.restart();
    run(5000);
    expect(pages.map((p) => p.aborts)).toEqual([["server"], ["server"]]);
  });

  it("one starts the rematch while the other still reads the report: that page keeps its report, and Rematch leads into the battle", () => {
    const { net, pages: [ann, bo], code, run } = battle(2, { map: "riverlands", mutators: [], seats: {} }, false);
    run(3000);
    bo!.feed!.duel.resign(false);
    run(3000);
    expect(ann!.world.winner).toBe("blue");
    ann!.feed!.duel.rematch();
    run(500);
    ann!.go({ code });
    run(500);
    ann!.client.start();
    run(3000);
    net.cut("Bo");
    net.mend("Bo");
    run(5000);
    expect([bo!.aborts, bo!.world.winner, ann!.feed!.match.aiPlays("red")]).toEqual([[], "blue", true]);
    expect(ann!.world.tick).toBeGreaterThan(40);
    bo!.go({ code });
    run(5000);
    expect([bo!.client.side, bo!.feed!.match.setup.id]).toEqual(["red", ann!.feed!.match.setup.id]);
    expect(ann!.feed!.match.aiPlays("red")).toBe(false);
    expect(same([ann!, bo!])).toBeGreaterThan(0);
  });

  it("the same seat opened elsewhere ends it here", () => {
    const { net, pages, code, run } = battle(2, FOUR, false);
    run(3000);
    const tab = new Page(net, "Ann");
    tab.go({ code });
    run(5000, [...pages, tab]);
    expect(pages[0]!.aborts).toEqual(["elsewhere"]);
    expect(tab.world.tick).toBeGreaterThan(50);
  });

  it("to the end: Resign, the winner, a record that replays the same, and the rematch lobby", () => {
    const { pages, code, run } = battle(3, { ...FOUR, seats: { purple: { fill: null, team: null } } });
    const [ann, bo, cy] = pages;
    run(40_000);
    ann!.feed!.duel.resign(false);
    run(2000);
    expect(ann!.feed!.duel.resigning()).toBe(true);
    expect(bo!.world.out?.map((o) => o.faction)).toEqual(["blue"]);
    cy!.feed!.duel.resign(false);
    run(3000);
    expect(pages.map((p) => p.world.winner)).toEqual(["red", "red", "red"]);
    const rec = bo!.feed!.battleRecord()!;
    expect(recordSetup(rec).sides).toEqual(["blue", "red", "green"]);
    const again = replay(rec);
    expect(again.divergedAt).toBeNull();
    expect(worldHash(again.world)).toBe(worldHash(bo!.world));
    // the rematch: everyone back in their corners, the same link
    ann!.feed!.duel.rematch();
    run(1000);
    expect(ann!.reloads).toBe(1);
    ann!.go({ code });
    bo!.go({ code });
    run(1000);
    expect(ann!.client.lobby!.seats.map((s) => [s.name, s.online])).toEqual([["Ann", true], ["Bo", true], ["Cy", false], [null, false]]);
    expect(ann!.client.lobby!.leader).toBe("blue");
  }, 60_000);
});

describe("coming back through a copy", () => {
  const level = (a: Page, b: Page) => {
    expect(Math.abs(a.world.tick - b.world.tick)).toBeLessThan(10);
    expect(b.story!.samples.slice(0, 5)).toEqual(a.story!.samples.slice(0, 5));
const n = Math.min(a.story!.deaths.length, b.story!.deaths.length);
    expect(b.story!.deaths.slice(0, n)).toEqual(a.story!.deaths.slice(0, n));
  };

  it("a reload: the battle opens where the copy was, and it is the same battle to the end", () => {
    const { pages: [ann, bo], code, run } = battle(2);
    run(52_000);
    const at = bo!.world.tick;
    bo!.client.close();
    bo!.go({ code });
    run(600);
    expect(bo!.starts).toBe(2);
    expect(bo!.moves).toHaveLength(1);
    expect(at - bo!.moves[0]!).toBeLessThan(230);
    expect(bo!.world.tick).toBeGreaterThanOrEqual(bo!.moves[0]!);
    run(15_000);
    level(ann!, bo!);
    expect(bo!.feed!.match.aiPlays("red")).toBe(false);
    expect(bo!.feed!.battleRecord()).toBeNull();
    expect(ann!.feed!.battleRecord()).not.toBeNull();
    bo!.hashes.clear();
    run(60_000);
    expect(same([ann!, bo!])).toBeGreaterThan(4);
    // (and its orders count: they are in the log everyone plays)
    const mine = ann!.feed!.match.log.filter((e) => typeof e === "object" && "type" in e && e.faction === "red").length;
    run(20_000);
    expect(ann!.feed!.match.log.filter((e) => typeof e === "object" && "type" in e && e.faction === "red").length).toBeGreaterThan(mine);
    bo!.feed!.duel.resign(false);
    run(3000);
    expect([ann!, bo!].map((p) => p.world.out?.map((o) => o.faction))).toEqual([["red"], ["red"]]);
    expect([ann!, bo!].flatMap((p) => p.aborts)).toEqual([]);
  }, 60_000);

  it("alone: closed for a minute, the battle has waited, and opens from the copy", () => {
    const { time, pages: [ann], code, run } = battle(1);
    run(45_000);
    const at = ann!.world.tick;
    const before = ann!.hashes.get(400);
    ann!.client.close();
    time.advance(60_000);
    ann!.go({ code });
    run(3000);
    expect(ann!.moves).toHaveLength(1);
    expect(ann!.moves[0]).toBeGreaterThan(at - 230);
    expect(ann!.world.tick).toBeGreaterThan(at - 10);
    expect(ann!.world.tick).toBeLessThan(at + 60);
    if (ann!.moves[0]! < 400) expect(ann!.hashes.get(400)).toBe(before);
  });

  it("away for minutes: it moves on in place, with nothing started again", () => {
    const { net, pages: [ann, bo], run } = battle(2);
    run(20_000);
    net.cut("Bo");
    run(100_000, [ann!]);
    net.mend("Bo");
    const from = bo!.world.tick;
    run(4000);
    expect([bo!.starts, bo!.moves.length]).toEqual([1, 1]);
    expect(bo!.moves[0]! - from).toBeGreaterThan(700);
    run(6000);
    level(ann!, bo!);
    expect(bo!.feed!.match.aiPlays("red")).toBe(false);
    bo!.hashes.clear();
    run(30_000);
    expect(same([ann!, bo!])).toBeGreaterThan(2);
    expect(bo!.aborts).toEqual([]);
  });

  it("only half a minute away: it plays what it missed, and has the whole battle", () => {
    const { net, pages: [ann, bo], run } = battle(2);
    run(20_000);
    net.cut("Bo");
    run(30_000, [ann!]);
    net.mend("Bo");
    run(10_000);
    expect(bo!.moves).toEqual([]);
    expect(bo!.feed!.battleRecord()).not.toBeNull();
    expect(Math.abs(ann!.world.tick - bo!.world.tick)).toBeLessThan(10);
  });

  it.each([
    ["damaged", (t: string) => t.slice(0, -30)],
    ["altered", (t: string) => t.replace(/"hp":\d/g, '"hp":7')],
    ["empty of an AI's plans", (t: string) => packData({ ...(readData(t) as BattleCopy), ais: (readData(t) as BattleCopy).ais.map(([f, s]) => [f, s, null]) })]
  ])("a copy that is %s is no use: the page plays from the start, and is right", (_what, spoil) => {
    const { net, pages: [ann, bo], code, run } = battle(2);
    net.spoil = spoil;
    run(32_000);
    bo!.client.close();
    bo!.go({ code });
    run(12_000);
    expect(net.said.filter((m) => m.t === "whole").map((m) => m.who)).toEqual(["Bo"]);
    expect([bo!.starts, bo!.moves.length]).toEqual([2, 0]);
    expect(Math.abs(ann!.world.tick - bo!.world.tick)).toBeLessThan(10);
    expect(same([ann!, bo!])).toBeGreaterThan(3);
    expect(bo!.feed!.battleRecord()).not.toBeNull();
    expect(bo!.aborts).toEqual([]);
  });

  it("a copy that opens and then breaks the page: it loads once more, and plays from the start", () => {
    const { net, pages: [ann, bo], code, run } = battle(2);
    net.spoil = (t) => t.replaceAll('"garrison":', '"garrizon":').replaceAll('"seen":{"$s"', '"sean":{"$s"').replaceAll('"plans":', '"planz":');
    run(52_000);
    bo!.client.close();
    bo!.go({ code });
    for (let i = 0; i < 100 && !bo!.crashes; i++) run(100);
    expect([bo!.crashes, bo!.reloads, bo!.wary]).toEqual([1, 1, code]);
    bo!.client.close();
    bo!.go({ code });
    run(20_000);
    expect(bo!.moves).toHaveLength(1);
    expect(bo!.feed!.battleRecord()).not.toBeNull();
    level(ann!, bo!);
    // (only the first while after a copy: trouble later on has nothing to do with it)
    net.spoil = (t) => t;
    run(45_000);
    bo!.client.close();
    bo!.go({ code });
    run(20_000);
    expect(bo!.moves).toHaveLength(2);
    ann!.world.units = null as never;
    bo!.world.units = null as never;
    expect(() => bo!.frame()).toThrow();
    expect(bo!.reloads).toBe(1);
  }, 60_000);

  it("the connection breaks while the copy comes down, or goes up: it starts over, and nothing is lost", () => {
    const { net, pages: [ann, bo], code, run } = battle(2);
    run(32_000);
    bo!.client.close();
    bo!.go({ code });
    // (cut at every moment of the way in)
    for (const ms of [100, 150, 200, 250]) {
      run(ms);
      net.cut("Bo");
      net.mend("Bo");
    }
    run(15_000);
    expect(bo!.moves).toHaveLength(1);
    level(ann!, bo!);
    net.latency = 200;
    let cuts = 0;
    for (let i = 0; i < 1600; i++) {
      run(50);
      const up = [ann!, bo!].find((p) => (p.client as unknown as { sending: { next: number } | null }).sending?.next);
      if (!up || cuts >= 4) continue;
      cuts++;
      net.cut(up.name);
      net.mend(up.name);
    }
    expect(cuts).toBeGreaterThanOrEqual(3);
    run(10_000);
    bo!.client.close();
    bo!.go({ code });
    run(15_000);
    expect(bo!.moves).toHaveLength(2);
    level(ann!, bo!);
    expect([ann!, bo!].flatMap((p) => p.aborts)).toEqual([]);
  });

  it("a slow connection sends its copy between everything else: nobody waits for it", () => {
    const { net, pages: [ann, bo], run } = battle(2);
    for (const who of ["Ann", "Bo"]) net.upload.set(who, 30_000);
    run(30_000);
    const parts = net.said.filter((m) => m.t === "copy");
    expect(parts.length).toBeGreaterThan(2);
    const beats = net.said.filter((m) => m.who === parts[0]!.who && m.t === "at").map((m) => m.at);
    expect(Math.max(...beats.slice(1).map((t, i) => t - beats[i]!))).toBeLessThan(1100);
    expect(ann!.world.tick).toBeGreaterThan(270);
    expect(bo!.world.tick).toBeGreaterThan(270);
  });

  it("the network's own buffers hide what waits: no more than two parts are under way at once", () => {
    const { net, pages: [ann, bo], run } = battle(2);
    let under = 0, most = 0;
    // (each part takes a second, whatever the browser says about it)
    net.latency = 500;
    net.meddle = (_who, text) => {
      if (JSON.parse(text).t !== "copy") return text;
      most = Math.max(most, ++under);
      net.time.timers.setTimeout(() => under--, 500);
      return text;
    };
    run(40_000);
    expect(net.said.filter((m) => m.t === "copy").length).toBeGreaterThan(5);
    expect(most).toBeLessThanOrEqual(2);
    void ann;
    void bo;
  });

  it("a browser that can't unpack plays from the start, and is never asked for one", () => {
    const l = lobby(2);
    const [ann, bo] = l.pages;
    ann!.client.start();
    l.time.advance(300);
    l.run(32_000);
    bo!.client.close();
    bo!.zips = false;
    bo!.go({ code: l.code });
    l.run(40_000);
    expect(bo!.moves).toEqual([]);
    expect(Math.abs(ann!.world.tick - bo!.world.tick)).toBeLessThan(10);
    const back = l.net.said.map((m) => `${m.who} ${m.t}`).lastIndexOf("Bo hello");
    expect(l.net.said.slice(back).some((m) => m.who === "Bo" && m.t === "copy")).toBe(false);
    expect(l.net.said.slice(back).some((m) => m.who === "Ann" && m.t === "copy")).toBe(true);
  });
});

describe("what the page shows", () => {
  it("who plays each corner, and what leaving does", () => {
    const { pages, run } = battle(2, { ...FOUR, seats: { red: { fill: null, team: "a" }, green: { fill: { difficulty: "hard", style: "rush" }, team: "a" } } });
    run(1000);
    const f = pages[1]!.feed!;
    expect([f.labels.blue, f.labels.red, f.labels.green]).toEqual(["Ann", "Bo", "Rush AI"]);
    expect(f.live).toBe(true);
    expect(f.duel.asks?.leave).toMatch(/AI takes over/);
    expect(f.opponent).toBe("your friends");
    expect(f.local).toBe("red");
  });
  it("one against one, the opponent by name", () => {
    const { pages } = battle(2, { map: "riverlands", mutators: [], seats: {} });
    expect(pages[1]!.feed!.opponent).toBe("Ann");
    expect(pages[1]!.feed!.duel.asks?.resign).toBe("Resign? Ann wins.");
  });
  it("behind, it hurries until its seat is nearly its own again; level, it keeps the pace", () => {
    const { pages, run } = battle(1, FOUR, false);
    run(3000);
    const f = pages[0]!.feed!;
    const at = (ahead: number) => {
      const s = vi.spyOn(f.match, "sealed").mockReturnValue(f.world.tick + ahead);
      const v = f.speed();
      s.mockRestore();
      return v;
    };
    expect([500, 200, 40].map(at)).toEqual([60, 40, 8]);
    expect(at(13)).toBeGreaterThanOrEqual(3);
    expect(at(10)).toBe(1.5);
    expect([at(3), at(0)]).toEqual([1, 0.95]);
  });

  it("whom it waits for", () => {
    const { pages, run } = battle(2, FOUR, false);
    run(1000);
    run(6000, [pages[0]!]); // (Bo's page does nothing)
    expect(pages[0]!.feed!.statusLine()).toBe("Waiting for Bo (Red)…");
  });
});

describe("the seat this browser keeps", () => {
  const store = () => {
    const m = new Map<string, string>();
    return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
  };
  const tab = (local: Stores["local"], at: { t: number }): Stores => ({ session: store(), local, now: () => at.t });

  it("through a reload and a closed tab, but a second tab beside it is somebody else", () => {
    const at = { t: 1_000_000 };
    const local = store();
    const one = tab(local, at);
    const key = myKey("K7QM2XP4", one);
    expect(key).toMatch(/^[a-z0-9]{16,40}$/);
    remember("K7QM2XP4", key, one);
    expect(myKey("K7QM2XP4", one)).toBe(key);
    const two = tab(local, at);
    const other = myKey("K7QM2XP4", two);
    expect(other).not.toBe(key);
    // (the first tab goes: a new one is the same person again)
    letGo(one);
    expect(myKey("K7QM2XP4", tab(local, at))).toBe(key);
    remember("K7QM2XP4", key, one);
    at.t += 20_000; // (gone without a word: a phone that closed the browser)
    expect(myKey("K7QM2XP4", tab(local, at))).toBe(key);
    expect(myKey("00000000", tab(local, at))).not.toBe(key);
    expect(myKey(null, one)).not.toBe(key);
  });
  it("is kept however the page loses the battle, and forgotten when its person leaves the lobby or it's gone", () => {
    for (const why of ["nobody", "started", "version", "busy", "flood", "ended", "elsewhere", "split"] as const) expect(seatOver("ended", why), why).toBe(false);
    for (const why of ["gone", "full"] as const) expect(seatOver("ended", why), why).toBe(true);
    expect([seatOver("lobby", null), seatOver("joining", null), seatOver("playing", null)]).toEqual([true, false, false]);
  });

  it("a game this person was put out of stays shut to this browser", () => {
    const at = { t: 0 }, s = tab(store(), at);
    remember("K7QM2XP4", "k".repeat(20), s);
    expect(isShutOut("K7QM2XP4", s)).toBe(false);
    shutOut("K7QM2XP4", s);
    expect([isShutOut("K7QM2XP4", s), isShutOut("AAAABBBB", s)]).toEqual([true, false]);
    // (and there is nothing to come back to)
    expect([unfinished(s), savedKey("K7QM2XP4", s)]).toEqual([null, null]);
    for (let i = 0; i < 80; i++) shutOut(`AAAA${1000 + i}`, s);
    expect([isShutOut("AAAA1079", s), isShutOut("K7QM2XP4", s)]).toEqual([true, false]); // (not kept without end)
    const none = { ...s, local: null, session: null };
    shutOut("BBBBCCCC", none);
    expect(isShutOut("BBBBCCCC", none)).toBe(true); // (for as long as the page lasts)
  });
  it("putting out the second player at one computer doesn't shut the first one out", () => {
    const at = { t: 1_000_000 }, local = store();
    const ann = tab(local, at), bo = tab(local, at);
    remember("DDDDEEEE", "a".repeat(20), ann);
    remember("DDDDEEEE", "b".repeat(20), bo);
    shutOut("DDDDEEEE", bo);
    remember("DDDDEEEE", "a".repeat(20), ann);
    expect([isShutOut("DDDDEEEE", ann), isShutOut("DDDDEEEE", bo)]).toEqual([false, true]);
    // (Ann closes her tab and opens the link again)
    letGo(ann);
    const later = tab(local, at);
    expect([isShutOut("DDDDEEEE", later), myKey("DDDDEEEE", later)]).toEqual([false, "a".repeat(20)]);
  });

  it("a battle whose copy broke the page is played from the start once, by this tab", () => {
    const s = tab(null, { t: 0 });
    expect(distrusts("K7QM2XP4", s)).toBe(false);
    distrust("K7QM2XP4", s);
    expect([distrusts("K7QM2XP4", s), distrusts("K7QM2XP4", s)]).toEqual([true, false]);
    distrust("K7QM2XP4", s);
    expect(distrusts("AAAABBBB", s)).toBe(false);
    distrust("K7QM2XP4", { ...s, session: null });
  });

  it("offers the battle left, until it's forgotten; blocked storage is no trouble", () => {
    const at = { t: 5000 };
    const s = tab(store(), at);
    remember("K7QM2XP4", "k".repeat(20), s);
    letGo(s);
    expect(unfinished(s)?.code).toBe("K7QM2XP4");
    forget("00000000", s); // (another battle's link, tried and closed)
    expect(unfinished(s)?.code).toBe("K7QM2XP4");
    forget("K7QM2XP4", s);
    expect(unfinished(s)).toBeNull();
    const none: Stores = { session: null, local: null, now: () => 0 };
    expect(myKey("K7QM2XP4", none)).toMatch(/^[a-z0-9]{16,40}$/);
    remember("K7QM2XP4", "k".repeat(20), none);
    expect(unfinished(none)).toBeNull();
  });
});

describe("the online chunk's import rules", () => {
  const sources = import.meta.glob("../src/**/*.ts", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
  const valueImports = (src: string) => [...src.matchAll(/^import (?!type )[^;]*?from "([^"]+)"/gm)].map((m) => m[1]!);
  it("nothing outside src/online imports it but types and the saved seat; main.ts loads it with one import(\"./online/games\")", () => {
    for (const [path, src] of Object.entries(sources)) {
      if (path.startsWith("../src/online/")) continue;
      for (const spec of valueImports(src)) expect(/(^|\/)online\/(?!saved$)/.test(spec), `${path} imports ${spec}`).toBe(false);
    }
    // (any other file of it, too, would come in a second chunk)
    expect(sources["../src/main.ts"]!.match(/import\("\.\/online\/[^"]*"\)/g)).toEqual(['import("./online/games")']);
  });
  it("src/online uses neither the sound duel nor the battle viewer", () => {
    for (const [path, src] of Object.entries(sources)) {
      if (!path.startsWith("../src/online/")) continue;
      for (const spec of valueImports(src)) expect(/(^|\/)(versus|link|arena)\//.test(spec), `${path} imports ${spec}`).toBe(false);
    }
  });
  it("what the server runs touches no page: no DOM, styles, or game screens", () => {
    for (const f of ["protocol", "room", "battles"]) for (const spec of valueImports(sources[`../src/online/${f}.ts`]!)) expect(spec, f).toMatch(/^\.\.\/sim\/|^\.\/(protocol|room)$/);
  });
});

/** A battle on the server (ONLINE.md "A battle on the server"): its lobby, its clock, who is there and who isn't. Pages here are bare links: tests/online-client.test.ts plays whole battles. */
import { describe, expect, it } from "vitest";
import { readServerMsg, type BattleSetup, type ClientMsg, type Plan, type ServerMsg } from "../src/online/protocol";
import { DROP_MS, LOAD_MS, Room, STALL_MAX_MS, type Link } from "../src/online/room";

const FOUR: Plan = { map: "compass-rose", mutators: [], seats: {} };
const TWO: Plan = { map: "riverlands", mutators: [], seats: {} };
const key = (n: string) => n.toLowerCase().padEnd(16, "k");

/** A page: what it was told, and what it says. */
class Page implements Link {
  got: ServerMsg[] = [];
  closedWith: number | null = null;
  full = 0;
  constructor(readonly room: Room, readonly name: string) {}
  send(text: string): void {
    const m = readServerMsg(text);
    if (!m) throw new Error(`unreadable: ${text.slice(0, 200)}`);
    this.got.push(m);
  }
  close(code: number): void {
    this.closedWith = code;
  }
  buffered(): number {
    return this.full;
  }
  hello(match: string | null = null, have = -1) {
    return this.room.enter(this, { name: this.name, key: key(this.name), match, have });
  }
  say(...msgs: ClientMsg[]): this {
    for (const m of msgs) this.room.receive(this, m);
    return this;
  }
  last<T extends ServerMsg["t"]>(t: T): Extract<ServerMsg, { t: T }> {
    const m = this.got.filter((x) => x.t === t).at(-1);
    if (!m) throw new Error(`${this.name} was never told ${t}`);
    return m as Extract<ServerMsg, { t: T }>;
  }
  count(t: ServerMsg["t"]): number {
    return this.got.filter((m) => m.t === t).length;
  }
  get lobby() {
    return this.last("lobby");
  }
  /** Who sits where, as this page sees it. */
  get seats(): string {
    return this.lobby.seats.map((s) => `${s.side}:${s.name ?? (s.fill ? s.fill.difficulty : "-")}`).join(" ");
  }
  /** Every event of the log it was sent, in order. */
  get log() {
    const out: unknown[] = [];
    for (const m of this.got) if (m.t === "start") out.length = 0;
      else if (m.t === "ev") out.splice(m.from, Infinity, ...m.e);
    return out;
  }
  /** Ticks it was sent the end of. */
  get ticks(): number {
    return this.log.filter((e) => typeof e === "number").length;
  }
}

function battle(plan: Plan, ...names: string[]) {
  let now = 1000;
  let r = 1;
  const room = new Room({ code: "K7QM2XP4", build: "b1", plan, now: () => now, random: () => (r = (r * 16807) % 2147483647) / 2147483647 });
  const page = (name: string) => new Page(room, name);
  const pages = names.map((n) => {
    const p = page(n);
    expect(p.hello()).toBeNull();
    return p;
  });
  /** `playing`: pages that play every tick they hold as time goes by. */
  const run = (ms: number, playing: Page[] = []) => {
    for (let t = 0; t < ms; t += 25) {
      now += 25;
      room.pump();
      if (now % 500 === 0) for (const p of playing) p.say({ t: "at", have: p.log.length, tick: p.ticks }, { t: "ping", at: now });
    }
  };
  return { room, page, pages, run };
}
/** In battle, every page loaded. */
function started(plan: Plan, ...names: string[]) {
  const b = battle(plan, ...names);
  b.pages[0]!.say({ t: "start" });
  for (const p of b.pages) p.say({ t: "ready" });
  return { ...b, setup: b.pages[0]!.last("start").setup as BattleSetup };
}

describe("the lobby", () => {
  it("seats whoever comes in the first free corner, until it is full", () => {
    const { pages, page } = battle(FOUR, "Ann", "Bo", "Cy");
    expect(pages[0]!.seats).toBe("blue:Ann red:Bo green:Cy purple:normal");
    expect(pages.map((p) => p.lobby.you)).toEqual(["blue", "red", "green"]);
    expect(page("Di").hello()).toBeNull();
    expect(page("Ed").hello()).toBe("full");
    const two = battle(TWO, "Ann", "Bo");
    expect(two.pages[1]!.seats).toBe("blue:Ann red:Bo");
    expect(two.page("Cy").hello()).toBe("full");
  });

  it("starts from the maker's opponents; a corner marked empty is filled last", () => {
    const { pages, page } = battle({ ...FOUR, seats: { red: { fill: null, team: "b" }, green: { fill: null, team: null }, purple: { fill: { difficulty: "hard", style: "rush" }, team: "a" } } }, "Ann");
    // (red always plays: marking it empty means nothing)
    expect(pages[0]!.seats).toBe("blue:Ann red:normal green:- purple:hard");
    page("Bo").hello();
    const cy = page("Cy");
    cy.hello();
    expect(cy.seats).toBe("blue:Ann red:Bo green:- purple:Cy");
    page("Di").hello();
    expect(cy.seats).toBe("blue:Ann red:Bo green:Di purple:Cy");
  });

  it("you move to a free corner, never onto somebody", () => {
    const { pages: [ann, bo] } = battle(FOUR, "Ann", "Bo");
    bo!.say({ t: "sit", side: "purple" }).say({ t: "sit", side: "blue" });
    expect(ann!.seats).toBe("blue:Ann red:normal green:normal purple:Bo");
    ann!.say({ t: "sit", side: "red" });
    expect(bo!.seats).toBe("blue:normal red:Ann green:normal purple:Bo");
    expect([ann!.lobby.you, bo!.lobby.you, bo!.lobby.leader]).toEqual(["red", "purple", "red"]);
  });

  it("you pick your own team and build; the leader also sets the empty corners", () => {
    const { pages: [ann, bo] } = battle(FOUR, "Ann", "Bo");
    const seat = (side: string) => ann!.lobby.seats.find((s) => s.side === side)!;
    bo!.say({ t: "team", side: "red", team: "a" }, { t: "team", side: "blue", team: "a" }, { t: "team", side: "green", team: "a" }, { t: "fill", side: "green", fill: null }, { t: "pick", opener: "airwing" });
    expect([seat("red").team, seat("blue").team, seat("green").team, seat("green").fill?.difficulty, seat("red").pick]).toEqual(["a", null, null, "normal", "airwing"]);
    ann!.say({ t: "team", side: "green", team: "b" }, { t: "team", side: "red", team: "b" }, { t: "fill", side: "green", fill: { difficulty: "hard", style: "any" } }, { t: "fill", side: "purple", fill: null }, { t: "fill", side: "red", fill: null });
    expect([seat("green").team, seat("red").team, seat("green").fill?.difficulty, seat("purple").fill, seat("red").fill?.difficulty]).toEqual(["b", "a", "hard", null, "normal"]);
  });

  it("whoever has been here longest leads: on to the next while they're away, and back", () => {
    const { room, pages: [ann, bo], page } = battle(FOUR, "Ann", "Bo");
    expect(bo!.lobby.leader).toBe("blue");
    room.lost(ann!);
    expect(bo!.lobby).toMatchObject({ leader: "red", seats: [{ name: "Ann", online: false }, { online: true }, {}, {}] });
    const again = page("Ann");
    again.hello();
    expect(again.lobby).toMatchObject({ you: "blue", leader: "blue" });
    again.say({ t: "bye" });
    expect(bo!.seats).toBe("blue:normal red:Bo green:normal purple:normal");
    expect(bo!.lobby.leader).toBe("red");
  });

  it("a second page with the same key takes the seat over from the first", () => {
    const { pages: [ann], page } = battle(FOUR, "Ann", "Bo");
    const tab = page("Ann");
    tab.hello();
    expect(ann!.closedWith).toBe(4001);
    expect(tab.lobby.you).toBe("blue");
    ann!.say({ t: "sit", side: "green" });
    expect(tab.lobby.you).toBe("blue");
  });

  it("a corner whose person has been gone for minutes goes to a newcomer when none is free", () => {
    const { room, pages: [, bo], page, run } = battle(TWO, "Ann", "Bo");
    room.lost(bo!);
    expect(page("Cy").hello()).toBe("full");
    run(125_000);
    const cy = page("Cy");
    expect(cy.hello()).toBeNull();
    expect(cy.seats).toBe("blue:Ann red:Cy");
  });

  it("only the leader starts, and the setup says who plays what", () => {
    const { pages: [ann, bo] } = battle({ ...FOUR, mutators: ["airwar"], seats: { purple: { fill: { difficulty: "hard", style: "rush" }, team: "b" }, green: { fill: null, team: "b" } } }, "Ann", "Bo");
    bo!.say({ t: "team", side: "red", team: "b" }, { t: "pick", opener: "blitz" }, { t: "start" });
    expect(bo!.count("start")).toBe(0);
    ann!.say({ t: "start" });
    const { setup, you } = bo!.last("start");
    expect(you).toBe("red");
    expect(setup).toMatchObject({ map: "compass-rose", mutators: ["airwar"], teams: { red: "b", purple: "b" } });
    expect(setup.seats.map((s) => `${s.side}:${s.kind}`)).toEqual(["blue:human", "red:human", "purple:ai"]);
    // Air War: no Fab Plant, so no Blitz, and Rush can't play its plan
    expect(Object.values(setup.openers)).toEqual(["airwing", "airwing", "airwing"]);
    expect(setup.seats[2]).not.toMatchObject({ strategy: "rush" });
    expect(ann!.last("start").setup).toEqual(setup);
  });

  it("everyone on one team is every side for itself", () => {
    const { pages: [ann, bo] } = battle({ ...FOUR, seats: { green: { fill: null, team: null }, purple: { fill: { difficulty: "easy", style: "any" }, team: "a" } } }, "Ann", "Bo");
    ann!.say({ t: "team", side: "blue", team: "a" });
    bo!.say({ t: "team", side: "red", team: "a" });
    ann!.say({ t: "start" });
    expect(ann!.last("start").setup.teams).toBeUndefined();
  });
});

describe("the clock", () => {
  it("waits for every page to load, then ends ten ticks a second", () => {
    const { pages: [ann, bo], run } = battle(FOUR, "Ann", "Bo");
    ann!.say({ t: "start" }, { t: "ready" });
    run(3000);
    expect(ann!.ticks).toBe(0);
    expect(ann!.last("hold").side).toBe("red");
    bo!.say({ t: "ready" });
    run(5000, [ann!, bo!]);
    expect(ann!.last("hold").side).toBeNull();
    expect(ann!.ticks).toBeGreaterThanOrEqual(49);
    expect(ann!.ticks).toBeLessThanOrEqual(51);
    expect(ann!.log).toEqual(bo!.log);
    expect(ann!.log.slice(0, 3)).toEqual([0, 1, 2]);
  });

  it("begins without a page that never loads", () => {
    const { pages: [ann], run } = battle(FOUR, "Ann", "Bo");
    ann!.say({ t: "start" }, { t: "ready" });
    run(LOAD_MS + 1000, [ann!]);
    expect(ann!.ticks).toBeGreaterThan(5);
  });

  it("puts each order in the next tick, stamped with its seat's side, once each", () => {
    const { pages: [ann, bo], run } = started(FOUR, "Ann", "Bo");
    run(1000, [ann!, bo!]);
    const stop = (id: number) => ({ type: "stop" as const, faction: "blue" as const, unitIds: [id] });
    bo!.say({ t: "cmd", seq: 0, c: [stop(1), stop(2)] });
    bo!.say({ t: "cmd", seq: 1, c: [stop(2), stop(3)] }); // (sent again, with one more)
    bo!.say({ t: "cmd", seq: 9, c: [stop(9)] }); // (past a gap: nothing)
    bo!.say({ t: "cmd", seq: 3, c: [{ type: "teleport" } as never, stop(4)] });
    run(200, [ann!, bo!]);
    const orders = ann!.log.filter((e) => typeof e === "object") as { faction: string; unitIds: number[] }[];
    expect(orders.map((o) => `${o.faction}${o.unitIds[0]}`)).toEqual(["red1", "red2", "red3", "red4"]);
    expect(bo!.last("ev").ack).toBe(4);
  });

  it("waits for a player who falls behind, for a while", () => {
    const { pages: [ann, bo], run } = started(FOUR, "Ann", "Bo");
    run(2000, [ann!, bo!]);
    // (Bo's page is there, but plays nothing more)
    const stuck = () => bo!.say({ t: "ping", at: 0 });
    for (let i = 0; i < 6; i++) (run(1000, [ann!]), stuck());
    const held = ann!.ticks;
    expect(ann!.last("hold").side).toBe("red");
    for (let i = 0; i < 3; i++) (run(1000, [ann!]), stuck());
    expect(ann!.ticks).toBe(held);
    for (let i = 0; i < STALL_MAX_MS / 1000; i++) (run(1000, [ann!]), stuck());
    expect(ann!.ticks).toBeGreaterThan(held + 20);
    expect(ann!.last("hold").side).toBeNull();
    // (and an AI plays for them once they are far behind)
    for (let i = 0; i < 40; i++) (run(1000, [ann!]), stuck());
    expect(ann!.log).toContainEqual({ ai: "red", on: true });
  });

  it("an AI plays for someone who dropped, until they are back and caught up", () => {
    const { room, pages: [ann, bo], page, run, setup } = started(FOUR, "Ann", "Bo");
    run(3000, [ann!, bo!]);
    room.lost(bo!);
    run(DROP_MS - 1000, [ann!]);
    expect(ann!.log.some((e) => typeof e === "object")).toBe(false);
    run(3000, [ann!]);
    expect(ann!.log).toContainEqual({ ai: "red", on: true });
    // the same page, reconnected: the rest of the log only
    const back = page("Bo");
    back.got = bo!.got.slice();
    const held = bo!.log.length;
    expect(back.hello(setup.id, held)).toBeNull();
    run(500, [ann!]);
    expect(back.got.slice(bo!.got.length).filter((m) => m.t === "ev")[0]).toMatchObject({ from: held });
    expect(back.log).toEqual(ann!.log);
    run(2000, [ann!, back]);
    expect(ann!.log).toContainEqual({ ai: "red", on: false });
  });

  it("a page that reloads gets the setup and the whole log again, and its orders count from 0", () => {
    const { pages: [ann, bo], page, run } = started(FOUR, "Ann", "Bo");
    bo!.say({ t: "cmd", seq: 0, c: [{ type: "stop", faction: "red", unitIds: [1] }] });
    run(3000, [ann!, bo!]);
    const fresh = page("Bo");
    fresh.hello();
    expect(bo!.closedWith).toBe(4001);
    expect(fresh.last("start")).toMatchObject({ you: "red" });
    fresh.say({ t: "ready" }, { t: "cmd", seq: 0, c: [{ type: "stop", faction: "red", unitIds: [2] }] });
    run(1000, [ann!, fresh]);
    expect(fresh.log).toEqual(ann!.log);
    expect(ann!.log.filter((e) => typeof e === "object")).toHaveLength(2);
  });

  it("Leave hands the seat to an AI at once, and the way back stays open, the maker's too", () => {
    const { pages: [ann, bo], page, run } = started(FOUR, "Ann", "Bo");
    run(1000, [ann!, bo!]);
    ann!.say({ t: "bye" });
    run(300, [bo!]);
    expect(bo!.log).toContainEqual({ ai: "blue", on: true });
    const back = page("Ann");
    back.hello();
    expect(back.last("start").you).toBe("blue");
    back.say({ t: "ready" });
    run(2000, [bo!, back]);
    expect(bo!.log).toContainEqual({ ai: "blue", on: false });
  });

  it("nobody there: it stops where it is, and goes on when somebody comes back", () => {
    const { room, pages: [ann, bo], page, run, setup } = started(FOUR, "Ann", "Bo");
    run(1000, [ann!, bo!]);
    room.lost(ann!);
    room.lost(bo!);
    const at = room.sealed();
    run(120_000);
    expect(room.sealed()).toBe(at);
    expect(room.emptySince).not.toBeNull();
    const back = page("Ann");
    back.got = ann!.got.slice();
    back.hello(setup.id, ann!.log.length);
    run(1000, [back]);
    expect(room.emptySince).toBeNull();
    expect(back.ticks - at).toBeGreaterThanOrEqual(9);
    expect(back.ticks - at).toBeLessThanOrEqual(11);
    // (Bo has been gone all that time: an AI plays for them, and Ann kept her seat)
    expect(back.log.filter((e) => typeof e === "object")).toEqual([{ ai: "red", on: true }]);
  });

  it("nobody else gets in once it has begun", () => {
    const { page } = started(FOUR, "Ann", "Bo");
    expect(page("Cy").hello()).toBe("started");
  });

  it("a slow link is sent more only as it takes it", () => {
    const { pages: [ann, bo], run } = started(FOUR, "Ann", "Bo");
    run(1000, [ann!, bo!]);
    bo!.full = 1e9;
    const had = bo!.got.length;
    run(1000, [ann!]);
    expect(bo!.got.slice(had).filter((m) => m.t === "ev")).toHaveLength(0);
    bo!.full = 0;
    run(200, [ann!]);
    expect(bo!.log).toEqual(ann!.log);
  });
});

describe("check numbers", () => {
  const hash = (tick: number, h: string): ClientMsg => ({ t: "hash", tick, h });

  it("the odd one out is put out, an AI plays its seat, and it may come back", () => {
    const { pages: [ann, bo, cy], page, run } = started(FOUR, "Ann", "Bo", "Cy");
    run(11_000, [ann!, bo!, cy!]);
    ann!.say(hash(100, "aa"));
    bo!.say(hash(100, "bb"));
    expect(bo!.count("end")).toBe(0); // (one against one so far)
    cy!.say(hash(100, "aa"));
    expect(bo!.last("end").why).toBe("split");
    run(500, [ann!, cy!]);
    expect(ann!.count("end")).toBe(0);
    expect(ann!.log).toContainEqual({ ai: "red", on: true });
    const back = page("Bo");
    expect(back.hello()).toBeNull();
    back.say({ t: "ready" }, hash(100, "aa"));
    expect(back.count("end")).toBe(0);
  });

  it("two pages that disagree: no result for either, and the link leads to the lobby again", () => {
    const { pages: [ann, bo], page, run } = started(TWO, "Ann", "Bo");
    run(11_000, [ann!, bo!]);
    ann!.say(hash(100, "aa"));
    bo!.say(hash(100, "bb"));
    expect([ann!.last("end").why, bo!.last("end").why]).toEqual(["split", "split"]);
    const back = page("Ann");
    back.hello();
    expect(back.seats).toBe("blue:Ann red:Bo");
  });

  it("numbers for ticks that never were, or a tick told twice, mean nothing", () => {
    const { pages: [ann, bo], run } = started(TWO, "Ann", "Bo");
    run(11_000, [ann!, bo!]);
    ann!.say(hash(100, "aa"), hash(100, "cc"), hash(5000, "x"), hash(37, "x"));
    bo!.say(hash(100, "aa"), hash(5000, "y"), hash(37, "y"));
    expect(ann!.count("end") + bo!.count("end")).toBe(0);
  });
});

describe("the end, and a rematch", () => {
  function decided() {
    const b = started(FOUR, "Ann", "Bo");
    b.run(3000, b.pages);
    return { ...b, tick: b.pages[0]!.ticks };
  }

  it("the first one back waits while the others still play it out, then the lobby opens with everyone's corner kept", () => {
    const { room, pages: [ann, bo], page, run, tick } = decided();
    ann!.say({ t: "over", tick });
    const back = page("Ann");
    back.hello();
    expect(back.last("wait")).toBeTruthy();
    expect(back.count("lobby")).toBe(0);
    bo!.say({ t: "at", have: 1, tick }, { t: "over", tick });
    run(100);
    expect(back.seats).toBe("blue:Ann red:Bo green:normal purple:normal");
    expect(back.lobby.seats[1]!.online).toBe(false); // (Bo is still on the report)
    expect(room.phase).toBe("lobby");
    const bo2 = page("Bo");
    bo2.hello();
    expect(back.lobby.seats[1]!.online).toBe(true);
    back.say({ t: "start" });
    expect(bo2.last("start").setup.id).not.toBe(ann!.last("start").setup.id);
  });

  it("the clock stops once everyone there is done; a page still on the report isn't disturbed", () => {
    const { room, pages: [ann, bo], run, tick } = decided();
    ann!.say({ t: "over", tick });
    bo!.say({ t: "over", tick });
    const at = room.sealed();
    run(5000, [ann!, bo!]);
    expect(room.sealed()).toBe(at);
    expect(ann!.count("end")).toBe(0);
  });

  it("someone who says it is over while the others play on can't end it for them", () => {
    const { room, pages: [ann, bo], page, run } = decided();
    ann!.say({ t: "over", tick: 5 });
    const back = page("Ann");
    back.hello();
    run(60_000, [bo!]);
    expect(room.phase).toBe("battle");
    expect(bo!.ticks).toBeGreaterThan(500); // (less the 8 s everyone waits for the page that came back)
    expect(back.last("start").you).toBe("blue"); // (it plays on, as any page that came back)
  });

  it("a page that can't finish doesn't hold the others for long: it gets the rest of the battle, and they their lobby", () => {
    const { pages: [ann, bo], page, run, tick } = decided();
    bo!.say({ t: "at", have: 1, tick: 2 });
    ann!.say({ t: "over", tick });
    const back = page("Ann");
    back.hello();
    for (let i = 0; i < 32; i++) (run(1000), bo!.say({ t: "ping", at: 0 }));
    expect(back.lobby.you).toBe("blue");
    expect(bo!.ticks).toBeGreaterThanOrEqual(tick);
    expect(bo!.count("end")).toBe(0);
  });

  it("whoever left for good has no corner in the rematch, and a newcomer may take it", () => {
    const { pages: [ann, bo], page, run, tick } = decided();
    ann!.say({ t: "over", tick });
    bo!.say({ t: "over", tick }, { t: "bye" });
    run(100);
    const cy = page("Cy");
    expect(cy.hello()).toBeNull();
    expect(cy.seats).toBe("blue:Ann red:Cy green:normal purple:normal");
  });
});

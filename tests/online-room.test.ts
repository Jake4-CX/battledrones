/** A battle on the server (ONLINE.md "A battle on the server"): its lobby, its clock, who is there and who isn't. Pages here are bare links: tests/online-client.test.ts plays whole battles. */
import { describe, expect, it } from "vitest";
import { readServerMsg, type BattleSetup, type ClientMsg, type Plan, type ServerMsg } from "../src/online/protocol";
import { COPY_WAIT_MS, DROP_MS, LOAD_MS, Room, STALL_MAX_MS, type Link } from "../src/online/room";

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
  hello(match: string | null = null, have = -1, page = "p1") {
    return this.room.enter(this, { name: this.name, key: key(this.name), page, match, have });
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
  /** Put whoever sits there out, as this page's button does. */
  remove(side: string): this {
    return this.say({ t: "remove", who: this.lobby.seats.find((s) => s.side === side)!.who ?? 99 });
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

function battle(plan: Plan & { open?: boolean }, ...names: string[]) {
  let now = 1000;
  let r = 1;
  const room = new Room({ code: "K7QM2XP4", build: "b1", plan, open: !!plan.open, now: () => now, random: () => (r = (r * 16807) % 2147483647) / 2147483647 });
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

  it("a page that never reads what it's sent is let go, before it fills the server", () => {
    const { pages: [ann, bo] } = battle(FOUR, "Ann", "Bo");
    bo!.full = 50_000_000;
    ann!.say({ t: "name", name: "Anna" });
    expect(bo!.closedWith).not.toBeNull();
    expect(ann!.lobby.seats[1]!.online).toBe(false);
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

describe("on the list of games", () => {
  const OPEN = { ...FOUR, open: true };
  it("a public game says who made it, what is played, and how many are there", () => {
    const { room, pages: [ann, bo] } = battle({ ...OPEN, mutators: ["glass"] }, "Ann", "Bo");
    expect(room.listing()).toEqual({ code: "K7QM2XP4", by: "Ann", map: "compass-rose", mutators: ["glass"], people: 2, of: 4, teams: false });
    ann!.say({ t: "team", side: "blue", team: "a" }, { t: "team", side: "green", team: "a" });
    expect(room.listing()!.teams).toBe(true);
    expect([ann!.lobby.open, bo!.lobby.open]).toEqual([true, true]);
  });
  it("one for friends with the link isn't on it; whoever leads changes that, nobody else", () => {
    const { room, pages: [ann, bo] } = battle(FOUR, "Ann", "Bo");
    expect([room.listing(), ann!.lobby.open]).toEqual([null, false]);
    bo!.say({ t: "open", on: true });
    expect(room.listing()).toBeNull();
    ann!.say({ t: "open", on: true });
    expect([room.listing()?.people, bo!.lobby.open]).toEqual([2, true]);
    ann!.say({ t: "open", on: false });
    expect([room.listing(), bo!.lobby.open]).toEqual([null, false]);
  });
  it("a corner marked Nobody is no free one: the game is full without it", () => {
    const { room, pages: [ann] } = battle(OPEN, "Ann", "Bo");
    ann!.say({ t: "fill", side: "green", fill: null });
    expect(room.listing()).toMatchObject({ people: 2, of: 3 });
    ann!.say({ t: "fill", side: "purple", fill: null });
    expect(room.listing()).toBeNull();
  });
  it("not while nobody is there, or it is full; a guest who looked in and went holds it up for seconds only", () => {
    const { room, pages: [ann, bo], page, run } = battle({ ...TWO, open: true }, "Ann", "Bo");
    expect(room.listing()).toBeNull();
    room.lost(bo!);
    run(10_000);
    expect([room.listing(), page("Cy").hello()]).toEqual([null, "full"]); // (Bo's phone may only have blinked)
    run(12_000);
    expect(room.listing()).toMatchObject({ by: "Ann", people: 1, of: 2 });
    room.lost(ann!);
    expect(room.listing()).toBeNull();
    page("Ann").hello();
    expect(room.listing()).toMatchObject({ people: 1 });
  });
  it("whoever came before the one who leads now keeps their corner for minutes, and so do friends with the link", () => {
    const { room, pages: [ann], page, run } = battle({ ...TWO, open: true }, "Ann", "Bo");
    room.lost(ann!);
    run(60_000);
    expect([room.listing(), page("Cy").hello()]).toEqual([null, "full"]);
    const friends = battle(TWO, "Ann", "Bo");
    friends.room.lost(friends.pages[1]!);
    friends.run(60_000);
    expect(friends.page("Cy").hello()).toBe("full");
  });
  it("a corner marked Nobody stays shut to all but whoever leads, while the game is public", () => {
    const small = { ...OPEN, seats: { green: { fill: null, team: null }, purple: { fill: null, team: null } } };
    const { room, pages: [ann, bo], page } = battle(small, "Ann", "Bo");
    expect(page("Cy").hello()).toBe("full");
    bo!.say({ t: "sit", side: "green" });
    expect(ann!.seats).toBe("blue:Ann red:Bo green:- purple:-");
    expect(room.listing()).toBeNull();
    ann!.say({ t: "sit", side: "purple" });
    expect(ann!.seats).toBe("blue:normal red:Bo green:- purple:Ann");
  });
  it("not in battle; again before a rematch", () => {
    const { room, pages: [ann, bo], page, run } = started(OPEN, "Ann", "Bo");
    expect(room.listing()).toBeNull();
    run(3000, [ann!, bo!]);
    for (const p of [ann!, bo!]) p.say({ t: "over", tick: ann!.ticks });
    page("Ann").hello();
    expect(room.listing()).toMatchObject({ by: "Ann", people: 2, of: 4 }); // (Bo, still on the report, keeps their corner)
  });
});

describe("removing somebody", () => {
  it("whoever leads may: they are told, their corner is free, and they don't come back", () => {
    const { pages: [ann, bo, cy], page } = battle(FOUR, "Ann", "Bo", "Cy");
    ann!.remove("red");
    expect([bo!.last("end").why, bo!.closedWith]).toEqual(["removed", 4004]);
    expect(cy!.seats).toBe("blue:Ann red:normal green:Cy purple:normal");
    expect(page("Bo").hello()).toBe("removed");
    bo!.say({ t: "sit", side: "red" });
    expect(cy!.seats).toBe("blue:Ann red:normal green:Cy purple:normal");
    expect(page("Di").hello()).toBeNull();
  });
  it("nobody else may, nor oneself, an empty corner, or somebody who came before", () => {
    const { room, pages: [ann, bo, cy], page } = battle(FOUR, "Ann", "Bo", "Cy");
    bo!.remove("green").remove("blue");
    ann!.remove("blue").remove("purple");
    expect(cy!.seats).toBe("blue:Ann red:Bo green:Cy purple:normal");
    // (Ann's phone locks: Bo leads, and can't take the game from her)
    room.lost(ann!);
    bo!.remove("blue");
    expect(page("Ann").hello()).toBeNull();
    expect(bo!.lobby.leader).toBe("blue");
  });
  it("not in battle; and they stay out of the rematch", () => {
    const { pages: [ann, bo, cy], page, run } = battle(FOUR, "Ann", "Bo", "Cy");
    ann!.remove("red").say({ t: "start" });
    for (const p of [ann!, cy!]) p.say({ t: "ready" });
    run(3000, [ann!, cy!]);
    ann!.remove("green");
    expect(cy!.count("end")).toBe(0);
    expect(page("Bo").hello()).toBe("removed");
    for (const p of [ann!, cy!]) p.say({ t: "over", tick: ann!.ticks });
    page("Ann").hello();
    expect(page("Bo").hello()).toBe("removed");
    expect(bo!.count("start")).toBe(0);
  });
  it("it is about the person, whatever corner or name they have by then", () => {
    const { pages: [ann, bo], page } = battle(FOUR, "Ann", "Bo");
    const { who } = ann!.lobby.seats[1]!;
    // (Bo moves away and Di gets the corner, while Ann's word is on its way)
    bo!.say({ t: "sit", side: "green" }, { t: "name", name: "Robert" });
    const di = page("Di");
    di.hello();
    expect(di.lobby.you).toBe("red");
    ann!.say({ t: "remove", who: who! });
    expect([bo!.closedWith, di.closedWith]).toEqual([4004, null]);
    ann!.say({ t: "remove", who: who! });
    expect(di.seats).toBe("blue:Ann red:Di green:normal purple:normal");
  });
  it("somebody who came later and went away, too: their corner is free at once", () => {
    const { room, pages: [ann, bo], page } = battle({ ...TWO, open: true }, "Ann", "Bo");
    room.lost(bo!);
    ann!.remove("red");
    expect(ann!.seats).toBe("blue:Ann red:normal");
    expect(room.listing()).toMatchObject({ people: 1 });
    expect(page("Bo").hello()).toBe("removed");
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

  it("each page of one person numbers its own orders: going back to the first tab, they still arrive, once each", () => {
    const { pages: [ann, bo], page, run, setup } = started(FOUR, "Ann", "Bo");
    const stop = (id: number) => ({ type: "stop" as const, faction: "red" as const, unitIds: [id] });
    const seen = () => (ann!.log.filter((e) => typeof e === "object" && !("ai" in (e as object))) as { unitIds: number[] }[]).map((o) => o.unitIds[0]);
    run(500, [ann!, bo!]);
    bo!.say({ t: "cmd", seq: 0, c: [stop(1), stop(2), stop(3)] });
    run(500, [ann!, bo!]);
    const tab = page("Bo");
    tab.hello(null, -1, "p2");
    tab.say({ t: "ready" });
    run(1000, [ann!, tab]);
    tab.say({ t: "cmd", seq: 0, c: [stop(4)] });
    run(500, [ann!, tab]);
    // (the first tab wakes: it holds the battle, and sends again what it never heard about)
    const old = page("Bo");
    old.hello(setup.id, 5, "p1");
    old.say({ t: "ready" }, { t: "at", have: 5, tick: 5 }, { t: "cmd", seq: 2, c: [stop(3), stop(5)] });
    run(500, [ann!]);
    expect(old.last("ev").ack).toBe(3);
    expect(seen()).toEqual([1, 2, 3, 4, 5]);
  });

  it("a person's orders are all taken; a flood of huge ones isn't, and can't grow the battle without end", () => {
    const { pages: [ann, bo], run } = started(TWO, "Ann", "Bo");
    const army = Array.from({ length: 200 }, (_, i) => i + 1);
    const size = () => ann!.log.reduce<number>((n, e) => n + (typeof e === "object" && "unitIds" in (e as object) ? (e as { unitIds: number[] }).unitIds.length : 0), 0);
    let seq = 0;
    const send = (n: number) => bo!.say({ t: "cmd", seq, c: Array.from({ length: n }, () => ({ type: "stop" as const, faction: "red" as const, unitIds: army })) }) && (seq += n);
    for (let s = 0; s < 20; s++) (send(3), run(1000, [ann!, bo!])); // (a whole army, three times a second)
    expect(size()).toBe(20 * 3 * 200);
    for (let s = 0; s < 60; s++) (send(100), run(1000, [ann!, bo!]));
    expect(size()).toBeLessThan(120_000);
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

describe("copies of the battle", () => {
  const D = "QUJD";
  const send = (tick: number, i: number, n: number, d = D): ClientMsg => ({ t: "copy", tick, i, n, d });
  const hash = (tick: number, h: string): ClientMsg => ({ t: "hash", tick, h });
  /** Everyone's page can make copies. */
  function able(plan: Plan, ...names: string[]) {
    const b = started(plan, ...names);
    for (const p of b.pages) p.say({ t: "ready", copies: true });
    return b;
  }
  /** The battle's copy of tick 100 is in and settled; it runs on to about 150. */
  function kept(...names: string[]) {
    const b = able(FOUR, ...names);
    b.run(11_000, b.pages);
    const maker = b.pages.find((p) => p.count("keep"))!;
    maker.say(send(100, 0, 2, "QUE="), send(100, 1, 2, "QkI="));
    for (const p of b.pages) p.say(hash(100, "aa"));
    b.run(4000, b.pages);
    return { ...b, maker };
  }
  const parts = (p: Page) => p.got.filter((m) => m.t === "part").map((m) => (m as { d: string }).d);

  it("one page at a time is asked, in turn, for a tick still to come at which the worlds are checked", () => {
    const { pages, run } = able(FOUR, "Ann", "Bo", "Cy");
    const asked: string[] = [];
    for (let k = 0; k < 4; k++) {
      const before = pages.map((p) => p.count("keep"));
      run(1000, pages);
      const now = pages.filter((p, i) => p.count("keep") > before[i]!);
      expect(now, `round ${k}`).toHaveLength(1);
      expect(now[0]!.last("keep").tick).toBe(100 + 200 * k);
      asked.push(now[0]!.name);
      run(10_000, pages);
      for (const p of pages) p.say(hash(100 + 200 * k, "aa"));
      now[0]!.say(send(100 + 200 * k, 0, 1));
      run(9000, pages);
    }
    expect(asked.slice(0, 3).sort()).toEqual(["Ann", "Bo", "Cy"]);
    expect(asked[3]).toBe(asked[0]);
  });

  it("not one that can't make them, is behind, or has an AI in its seat", () => {
    const { pages: [ann, bo, cy], run } = started(FOUR, "Ann", "Bo", "Cy");
    bo!.say({ t: "ready", copies: true });
    cy!.say({ t: "ready", copies: true }, { t: "bye" });
    run(3000, [ann!, bo!]);
    expect([ann!, bo!, cy!].map((p) => p.count("keep"))).toEqual([0, 1, 0]);
  });

  it("a page that comes back fresh gets the setup, the copy, and the log from there", () => {
    const { pages: [ann], page, run } = kept("Ann", "Bo");
    const back = page("Bo");
    expect(back.hello(null, -1, "p2")).toBeNull();
    const have = ann!.log.indexOf(99) + 1;
    expect(back.last("start")).toMatchObject({ you: "red", from: have });
    expect(back.last("copy")).toEqual({ t: "copy", tick: 100, have, h: "aa", n: 2 });
    expect(parts(back)).toEqual(["QUE=", "QkI="]);
    back.say({ t: "ready", copies: true });
    run(500, [ann!]);
    const evs = back.got.filter((m) => m.t === "ev") as Extract<ServerMsg, { t: "ev" }>[];
    expect(evs[0]!.from).toBe(have);
    expect(evs.flatMap((m) => m.e)).toEqual(ann!.log.slice(have));
  });

  it("somebody alone too, and the battle waits for them where it was", () => {
    const { pages: [ann], page, room, run } = kept("Ann");
    room.lost(ann!);
    run(60_000);
    const back = page("Ann");
    back.hello(null, -1, "p2");
    expect(back.last("copy").tick).toBe(100);
    expect(back.log.length).toBeLessThan(80);
  });

  it("without one the whole log goes, and when a copy is no use too", () => {
    const { pages: [ann, bo], page, run } = able(FOUR, "Ann", "Bo");
    run(5000, [ann!, bo!]);
    const early = page("Bo");
    early.hello(null, -1, "p2");
    expect([early.last("start").from, early.count("copy")]).toEqual([0, 0]);
    expect(early.log).toEqual(ann!.log);
    const b = kept("Ann", "Bo");
    const back = b.page("Bo");
    back.hello(null, -1, "p2");
    const n = back.got.length;
    back.say({ t: "whole", have: 0 });
    b.run(100, [b.pages[0]!]);
    expect(back.got.slice(n).find((m) => m.t === "ev")).toMatchObject({ from: 0 });
    expect(back.log).toEqual(b.pages[0]!.log);
    // (once: asking on and on brings nothing)
    back.say({ t: "whole", have: 0 });
    b.run(100);
    expect(back.got.filter((m) => m.t === "ev" && m.from === 0)).toHaveLength(1);
  });

  it("a page left far behind may have it, one that isn't may not", () => {
    const { pages: [ann, bo], run } = kept("Ann", "Bo");
    bo!.say({ t: "jump" });
    run(100, [ann!, bo!]);
    expect(bo!.count("copy")).toBe(0);
    run(30_000, [ann!]); // (Bo's phone sleeps: an AI plays, and Ann makes the next copy)
    ann!.say(send(300, 0, 1), hash(300, "bb"));
    expect(ann!.ticks).toBeGreaterThan(310);
    bo!.say({ t: "jump" });
    run(100, [ann!]);
    expect(bo!.last("copy")).toMatchObject({ tick: 300, h: "bb", n: 1 });
    expect(bo!.log).toEqual(ann!.log);
    // (each copy once: asking on and on brings nothing)
    bo!.say({ t: "jump" }, { t: "jump" });
    run(100, [ann!]);
    expect(bo!.count("copy")).toBe(1);
  });

  it("kept only once the worlds are settled", () => {
    const { pages, page, run } = able(FOUR, "Ann", "Bo", "Cy");
    run(11_000, pages);
    pages.find((p) => p.count("keep"))!.say(send(100, 0, 1), hash(100, "aa"));
    const back = page("Ann");
    back.hello(null, -1, "p2");
    expect(back.count("copy")).toBe(0);
  });

  it("not kept from the odd one out", () => {
    const { pages, page, run } = able(FOUR, "Ann", "Bo", "Cy");
    run(11_000, pages);
    const maker = pages.find((p) => p.count("keep"))!;
    maker.say(send(100, 0, 1), hash(100, "bad"));
    for (const p of pages) if (p !== maker) p.say(hash(100, "aa"));
    expect(maker.last("end").why).toBe("split");
    const back = page(maker.name);
    back.hello(null, -1, "p2");
    expect(back.count("copy")).toBe(0);
  });

  it("parts in order, for the tick asked about, from the page asked; the rest is no copy", () => {
    const { pages, page, run } = able(FOUR, "Ann", "Bo");
    run(11_000, pages);
    const maker = pages.find((p) => p.count("keep"))!;
    const other = pages.find((p) => p !== maker)!;
    other.say(send(100, 0, 1));
    maker.say(send(300, 0, 1), send(100, 1, 2), send(100, 0, 2, "Zmlyc3Q="), send(100, 0, 2), send(100, 1, 3), send(100, 1, 2, "bGFzdA=="), send(100, 2, 2));
    for (const p of pages) p.say(hash(100, "aa"));
    const back = page(other.name);
    back.hello(null, -1, "p2");
    expect(parts(back)).toEqual(["Zmlyc3Q=", "bGFzdA=="]);
  });

  it("one that doesn't come is given up, sooner if its page is gone", () => {
    const { pages: [ann, bo], room, run } = able(FOUR, "Ann", "Bo");
    run(11_000, [ann!, bo!]);
    const [slow, other] = ann!.count("keep") ? [ann!, bo!] : [bo!, ann!];
    run(COPY_WAIT_MS - 20_000, [ann!, bo!]);
    expect([slow.count("keep"), other.count("keep")]).toEqual([1, 0]);
    run(30_000, [ann!, bo!]);
    expect(other.count("keep")).toBe(1);
    room.lost(other);
    run(21_000, [slow]);
    expect(slow.count("keep")).toBeGreaterThan(1);
  });

  it("somebody goes quiet between two votes: the copy counts as soon as an AI has their seat", () => {
    const { pages: [ann, bo], page, run } = able(FOUR, "Ann", "Bo");
    run(8000, [ann!, bo!]);
    run(4000, [ann!]); // (Bo's phone is locked: no word, but the connection stands)
    const maker = ann!.count("keep") ? ann! : bo!;
    expect(maker).toBe(ann);
    ann!.say(send(100, 0, 1), hash(100, "aa"));
    run(20_000, [ann!]);
    const back = page("Bo");
    back.hello(null, -1, "p2");
    expect(back.last("copy")).toMatchObject({ tick: 100, h: "aa" });
  });

  it("one that is all here but can't be settled doesn't hold up the next", () => {
    const { pages, run } = able(FOUR, "Ann", "Bo", "Cy");
    run(11_000, pages);
    const maker = pages.find((p) => p.count("keep"))!;
    maker.say(send(100, 0, 1), hash(100, "aa"));
    run(11_000, pages);
    expect(pages.reduce((n, p) => n + p.count("keep"), 0)).toBe(2);
  });

  it("the battle is over for the others: a page still in it gets its copy, and the rest of the log", () => {
    const { pages: [ann, bo], run } = kept("Ann", "Bo");
    run(30_000, [ann!]);
    ann!.say(send(300, 0, 1), hash(300, "bb"));
    ann!.say({ t: "at", have: ann!.log.length, tick: ann!.ticks }, { t: "over", tick: ann!.ticks });
    run(31_000, [ann!]);
    bo!.say({ t: "jump" });
    run(100);
    expect([bo!.count("copy"), parts(bo!).length]).toEqual([1, 1]);
  });

  it("one that is no use after the battle has given way to the lobby: the page is told it's gone", () => {
    const { pages: [ann, bo], page, run } = kept("Ann", "Bo");
    const back = page("Bo");
    back.hello(null, -1, "p2");
    const tick = ann!.ticks;
    ann!.say({ t: "at", have: ann!.log.length, tick }, { t: "over", tick });
    page("Ann").hello(null, -1, "p2");
    run(31_000);
    back.say({ t: "whole", have: 0 });
    expect(back.last("end").why).toBe("gone");
    void bo;
  });

  it("a page that had trouble with one asks for the battle from the start", () => {
    const { room, page } = kept("Ann", "Bo");
    const back = page("Bo");
    room.enter(back, { name: "Bo", key: key("Bo"), page: "p2", match: null, have: -1, plain: true });
    expect([back.last("start").from, back.count("copy")]).toEqual([0, 0]);
  });

  it("a link that takes little gets the copy bit by bit, and the log after it", () => {
    const { pages: [ann], page, run } = kept("Ann", "Bo");
    const back = page("Bo");
    back.full = 1e6;
    back.hello(null, -1, "p2");
    run(200, [ann!]);
    expect([back.count("copy"), parts(back).length, back.count("ev")]).toEqual([1, 0, 0]);
    back.full = 0;
    run(100, [ann!]);
    expect(parts(back)).toHaveLength(2);
    expect(back.got.filter((m) => m.t !== "hold").map((m) => m.t).join(" ")).toMatch(/copy part part (?!.*part).*ev/);
  });

  it("nothing of it is left in the rematch", () => {
    const { pages: [ann, bo], page, run } = kept("Ann", "Bo");
    const tick = ann!.ticks;
    for (const p of [ann!, bo!]) p.say({ t: "at", have: p.log.length, tick }, { t: "over", tick });
    const a = page("Ann"), b = page("Bo");
    a.hello(null, -1, "p2");
    b.hello(null, -1, "p2");
    run(100);
    a.say({ t: "start" });
    for (const p of [a, b]) p.say({ t: "ready", copies: true });
    run(2000, [a, b]);
    const back = page("Bo");
    back.hello(null, -1, "p3");
    expect([back.last("start").from, back.count("copy")]).toEqual([0, 0]);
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

  it("a rematch starts without whoever is still on the report: an AI plays for them, their page is let go, and they come in through Rematch", () => {
    const { room, pages: [ann, bo], page, run, tick } = decided();
    const old = bo!.last("start").setup.id;
    ann!.say({ t: "over", tick });
    bo!.say({ t: "over", tick });
    const back = page("Ann");
    back.hello();
    back.say({ t: "start" }, { t: "ready" });
    expect(bo!.last("end").why).toBe("gone");
    expect(bo!.count("start")).toBe(1);
    run(2000, [back]);
    expect(back.ticks).toBeGreaterThan(15); // (nobody waits 20 s for a page that isn't coming)
    expect(back.log).toContainEqual({ ai: "red", on: true });
    // (their old page's connection blinks: it has no say in the new battle)
    const blink = page("Bo");
    expect(blink.hello(old, 40)).toBe("gone");
    run(40_000, [back]);
    expect(room.phase).toBe("battle");
    expect(back.ticks).toBeGreaterThan(400);
    const bo2 = page("Bo");
    expect(bo2.hello()).toBeNull();
    expect(bo2.last("start").you).toBe("red");
    bo2.say({ t: "ready" });
    run(3000, [back, bo2]);
    expect(back.log).toContainEqual({ ai: "red", on: false });
  });

  it("an end that is still to come is no end", () => {
    const { room, pages: [ann, bo], run } = decided();
    bo!.say({ t: "over", tick: 2_000_000_000 });
    run(60_000, [ann!, bo!]);
    expect(room.phase).toBe("battle");
    expect(ann!.ticks).toBeGreaterThan(550);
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

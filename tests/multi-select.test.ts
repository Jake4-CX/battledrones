import { describe, expect, it } from "vitest";
import { Controller, pickProducer, pickResearcher } from "../src/game/controller";
import { createSkirmishWorld } from "../src/sim/map";
import { step } from "../src/sim/sim";
import type { BuildingKind, World } from "../src/sim/types";
import { hqOf, spawnBuilding, spawnUnit } from "../src/sim/world";
import { cancelAt, groupWork } from "../src/ui/menus";

// Several buildings at once (MULTI-SELECT.md).
function base() {
  const w = createSkirmishWorld();
  w.factions.blue.scrap = 5000;
  const c = new Controller(w);
  const clock = { ms: 0 };
  c.now = () => clock.ms;
  const put = (kind: BuildingKind, n: number, x = 20) => Array.from({ length: n }, (_, i) => spawnBuilding(w, kind, "blue", x + i * 3, 20).id);
  const tap = (id: number, shift = false) => {
    const b = w.buildings.get(id)!;
    c.tapWorld(b.tx + 1, b.ty + 1, { kind: "ownBuilding", id }, shift);
  };
  return { w, c, clock, put, tap, picked: () => [...c.selectedBuildings] };
}
const train = (w: World, id: number, n: number) => {
  for (let i = 0; i < n; i++) w.buildings.get(id)!.queue.push({ kind: "wasp", remaining: 100 });
};

describe("selecting several buildings", () => {
  it("Shift+click adds one of the same kind, and takes it out again", () => {
    const { c, put, tap, picked } = base();
    const [a, b] = put("airpad", 2) as [number, number];
    tap(a);
    tap(b, true);
    expect(picked()).toEqual([a, b]);
    expect(c.selectedBuilding).toBe(a);
    tap(a, true);
    expect(picked()).toEqual([b]);
    tap(b, true);
    expect(picked()).toEqual([]);
    expect(c.selectedBuilding).toBeNull();
  });

  it("a plain click goes back to just that one", () => {
    const { put, tap, picked } = base();
    const [a, b] = put("airpad", 2) as [number, number];
    tap(a);
    tap(b, true);
    tap(b);
    expect(picked()).toEqual([b]);
  });

  it("another kind, or one still going up, is refused with a word why: the selection stays", () => {
    const { w, c, put, tap, picked } = base();
    const [a, b] = put("airpad", 2) as [number, number];
    const [fab] = put("fab-plant", 1, 30) as [number];
    w.buildings.get(b)!.site = { built: 0, placed: 0 };
    tap(a);
    tap(fab, true);
    expect(picked()).toEqual([a]);
    expect(c.tip).toMatch(/one kind/);
    c.tip = null;
    tap(b, true);
    expect(picked()).toEqual([a]);
    expect(c.tip).toMatch(/finished/);
  });

  it("a double-tap takes every finished one of the kind on screen, the tapped one first", () => {
    const { w, c, put, tap, picked } = base();
    const [a, b, far, site] = put("airpad", 4) as [number, number, number, number];
    w.buildings.get(site)!.site = { built: 0, placed: 0 };
    tap(b);
    c.selectAlike(b, (x) => x < 25);
    expect(picked()).toEqual([b, a]);
    expect(picked()).not.toContain(far);
  });

  it("a double-tap on a building that the first tap didn't select (troops sent to it) selects nothing", () => {
    const { w, c, put, picked } = base();
    const [a] = put("airpad", 2) as [number];
    const u = spawnUnit(w, "stinger", "blue", 10, 10);
    c.selectUnits([u.id]);
    c.selectAlike(a, () => true);
    expect(picked()).toEqual([]);
    expect([...c.selectedUnits]).toEqual([u.id]);
  });

  it("one lost drops out; units selected replace them all", () => {
    const { w, c, put, tap, picked } = base();
    const [a, b] = put("airpad", 2) as [number, number];
    tap(a);
    tap(b, true);
    w.buildings.delete(a);
    c.prune();
    expect(picked()).toEqual([b]);
    c.selectUnits([spawnUnit(w, "stinger", "blue", 10, 10).id]);
    expect(picked()).toEqual([]);
  });

  it("one being sold (a duel: the order is on its way) can't be added", () => {
    const { c, put, tap, picked } = base();
    const [a, b] = put("airpad", 2) as [number, number];
    c.trackInFlight();
    c.enqueue({ type: "sell", faction: "blue", buildingId: b });
    c.selectBuilding(a);
    c.selectAlike(a, () => true);
    expect(picked()).toEqual([a]);
    tap(b, true); // (gone already: a Shift+click on the ground, which changes nothing)
    expect(picked()).toEqual([a]);
  });
});

describe("ordering them as one", () => {
  it("one rally point for all", () => {
    const { c, put } = base();
    const ids = put("airpad", 3);
    c.selectAll(ids);
    expect(c.rallyAt(5, 6)).toBe(true);
    expect(c.drainCommands()).toEqual(ids.map((buildingId) => ({ type: "rally", faction: "blue", buildingId, x: 5, y: 6 })));
  });

  it("none for buildings that train nothing", () => {
    const { c, put } = base();
    c.selectAll(put("turret", 2));
    expect(c.rallyAt(5, 6)).toBe(false);
    expect(c.drainCommands()).toEqual([]);
  });

  it("a unit goes to the shortest queue among the selected; one selected: of all, as before", () => {
    const { w, put } = base();
    const [a, b, idle] = put("airpad", 3) as [number, number, number];
    train(w, a, 2);
    train(w, b, 1);
    const none = new Set<number>();
    expect(pickProducer(w, "wasp", none, undefined, new Set([a, b]))!.id).toBe(b);
    expect(pickProducer(w, "wasp", none, undefined, new Set([a]))!.id).toBe(idle);
    train(w, a, 20);
    train(w, b, 20);
    expect(pickProducer(w, "wasp", none, undefined, new Set([a, b]))).toBeNull(); // (full: not somewhere they didn't choose)
  });

  it("research goes to an idle one of the selected; a defence's to its Tech Lab", () => {
    const { w, c, put } = base();
    const [a, b, third] = put("airpad", 3) as [number, number, number];
    const [lab] = put("tech-lab", 1, 32) as [number];
    w.factions.blue.upgrades.hq = 2;
    train(w, a, 2);
    expect(pickResearcher(w, "wasp", new Set([a, b]), c.view())!.id).toBe(b);
    expect(pickResearcher(w, "wasp", new Set([a]), c.view())!.id).toBe(a);
    expect(pickResearcher(w, "turret", new Set(put("turret", 2, 40)), c.view())!.id).toBe(lab);
    w.buildings.get(a)!.research = { track: "scout", level: 1, remaining: 10 };
    w.buildings.get(b)!.research = { track: "raptor", level: 1, remaining: 10 };
    expect(pickResearcher(w, "wasp", new Set([a, b]), c.view())!.id).toBe(third); // (both busy)
  });
});

describe("selling", () => {
  const sells = (c: Controller) => c.drainCommands().filter((x) => x.type === "sell").map((x) => (x as { buildingId: number }).buildingId);

  it("one goes at once, as before", () => {
    const { c, put } = base();
    const [a] = put("airpad", 1) as [number];
    c.selectBuilding(a);
    c.sellSelected();
    expect(sells(c)).toEqual([a]);
    expect(c.selectedBuildings.size).toBe(0);
  });

  it("several ask first, then go together", () => {
    const { c, clock, put } = base();
    const ids = put("airpad", 3);
    c.selectAll(ids);
    c.sellSelected();
    expect(c.sellAsked).toBe(true);
    expect(sells(c)).toEqual([]);
    clock.ms += 1000;
    c.sellSelected();
    expect(sells(c)).toEqual(ids);
    expect(c.sellAsked).toBe(false);
  });

  it("a double-tap on Sell is one tap: it only asks", () => {
    const { c, clock, put } = base();
    c.selectAll(put("airpad", 3));
    c.sellSelected();
    clock.ms += 200;
    c.sellSelected();
    expect(sells(c)).toEqual([]);
    expect(c.sellAsked).toBe(true);
  });

  it("never asks where the question can't be seen: an armed rally point gives way, and not while paused", () => {
    const { c, clock, put } = base();
    c.selectAll(put("airpad", 3));
    c.rallying = true;
    c.sellSelected();
    expect(c.rallying).toBe(false);
    expect(c.sellAsked).toBe(true);
    c.selectAll([...c.selectedBuildings]);
    c.paused = true;
    c.sellSelected();
    clock.ms += 1000;
    c.sellSelected();
    expect(c.sellAsked).toBe(false);
    expect(sells(c)).toEqual([]);
  });

  it("in a duel, a group's orders on their way count for each of them, and come off as each lands", () => {
    const { c, clock, put } = base();
    const ids = put("airpad", 3);
    c.trackInFlight();
    c.selectAll(ids);
    c.rallyAt(5, 6);
    const rally = c.drainCommands();
    expect(ids.map((id) => c.ahead().rally(id))).toEqual(ids.map(() => ({ x: 5, y: 6 })));
    c.landed(rally.slice(0, 2));
    expect(ids.map((id) => c.ahead().rally(id))).toEqual([null, null, { x: 5, y: 6 }]);
    c.sellSelected();
    clock.ms += 1000;
    c.sellSelected();
    expect(ids.every((id) => c.ahead().sold(id) && c.view().closed(id))).toBe(true);
  });

  it("the question is dropped when the selection changes, another order goes out, or 5 s pass", () => {
    const { w, c, put, tap } = base();
    const ids = put("airpad", 3);
    const ask = () => {
      c.selectAll(ids);
      c.sellSelected();
      expect(c.sellAsked).toBe(true);
    };
    ask();
    tap(ids[2]!, true);
    expect(c.sellAsked).toBe(false);
    ask();
    c.rallyAt(5, 5);
    expect(c.sellAsked).toBe(false);
    ask();
    w.tick += 60;
    expect(c.sellAsked).toBe(false);
    ask();
    w.buildings.delete(ids[0]!);
    c.prune();
    expect(c.sellAsked).toBe(false);
  });

  it("never the HQ", () => {
    const { w, c } = base();
    c.selectAll([hqOf(w, "blue")!.id]);
    c.sellSelected();
    step(w, c.drainCommands());
    expect(w.buildings.has(hqOf(w, "blue")!.id)).toBe(true);
  });
});

describe("what the group is doing, for the panel", () => {
  it("adds their queues up by kind, with the one furthest along, and their research", () => {
    const { w, put } = base();
    const [a, b] = put("airpad", 2) as [number, number];
    w.buildings.get(a)!.queue.push({ kind: "wasp", remaining: 20 }, { kind: "scout", remaining: 60 });
    w.buildings.get(b)!.queue.push({ kind: "wasp", remaining: 50 });
    w.buildings.get(b)!.research = { track: "wasp", level: 1, remaining: 10 };
    const g = groupWork(w, [a, b]);
    expect(g.queue.map((q) => [q.kind, q.n])).toEqual([["wasp", 2], ["scout", 1]]);
    expect(g.queue[0]!.share).toBeGreaterThan(0.5);
    expect(g.queue[1]!.share).toBe(0);
    expect(g.research.map((x) => x.id)).toEqual([b]);
  });

  it("cancelling one of a kind takes it from the longest queue that has it", () => {
    const { w, c, put } = base();
    const [a, b] = put("airpad", 2) as [number, number];
    train(w, a, 1);
    train(w, b, 3);
    expect(cancelAt(w, [a, b], "wasp", c.view())).toBe(b);
    expect(cancelAt(w, [a, b], "scout", c.view())).toBeNull();
  });
});

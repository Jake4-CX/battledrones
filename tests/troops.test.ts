// The troop limit (TROOP-LIMIT.md): what counts, how high it goes, what it stops.
import { describe, expect, it } from "vitest";
import { buildView } from "../src/game/controller";
import { TROOPS, UNITS } from "../src/sim/balance";
import { trainBlocker, unitBlocker } from "../src/sim/economy";
import { createMapWorld } from "../src/sim/maps";
import { applyMutators } from "../src/sim/rules";
import { step } from "../src/sim/sim";
import { roomOf, troopBlocker, troopLimit, troopsOf } from "../src/sim/troops";
import type { Command, UnitKind, World } from "../src/sim/types";
import { createWorld, hqOf, spawnBuilding, spawnUnit } from "../src/sim/world";

function base(): World {
  const w = createWorld(48, 48);
  spawnBuilding(w, "hq", "blue", 2, 42);
  spawnBuilding(w, "hq", "red", 43, 2);
  (["fab-plant", "airpad", "assembly-bay", "tech-lab"] as const).forEach((k, i) => spawnBuilding(w, k, "blue", 8 + i * 4, 42));
  w.factions.blue.scrap = 100_000;
  return w;
}
const at = (w: World, kind: string) => [...w.buildings.values()].find((b) => b.faction === "blue" && b.kind === kind)!;
const add = (w: World, kind: UnitKind, n: number) => Array.from({ length: n }, (_, i) => spawnUnit(w, kind, "blue", 10 + (i % 12), 20 + Math.floor(i / 12)));
const order = (w: World, kind: UnitKind, n = 1) =>
  step(w, Array.from({ length: n }, () => ({ type: "produce" as const, faction: "blue" as const, buildingId: at(w, UNITS[kind].builtAt).id, unit: kind })));

describe("the limits", () => {
  it("rise with the HQ: 15, 35 and 60 of army, 3, 5 and 7 Harvesters", () => {
    const w = base();
    const all = [0, 1, 2].map((n) => ((w.factions.blue.upgrades.hq = n), troopLimit(w, "blue")));
    expect(all).toEqual([{ army: 15, harvesters: 3 }, { army: 35, harvesters: 5 }, { army: 60, harvesters: 7 }]);
    expect(troopLimit(w, "red")).toEqual({ army: 15, harvesters: 3 });
  });

  it("Ludicrous Fields doubles the army's, not the Harvesters'", () => {
    const w = base();
    applyMutators(w, ["ludicrous"]);
    expect(troopLimit(w, "blue")).toEqual({ army: 30, harvesters: 3 });
    const rich = base();
    applyMutators(rich, ["richfields"]);
    expect(troopLimit(rich, "blue")).toEqual({ army: 15, harvesters: 3 });
  });

  it("are Lv 3's where there's no HQ to level up, and none in an op", () => {
    for (const m of ["nomads", "armada"] as const)
      expect(troopLimit(createMapWorld("riverlands", { mutators: [m] }), "blue")).toEqual({ army: 60, harvesters: 7 });
    const op = createMapWorld("frostbite", { op: "iron-tide" });
    expect(troopLimit(op, "blue")).toBeNull();
    add(op, "stinger", 80);
    expect(troopBlocker(op, "blue", "stinger")).toBeNull();
    expect(troopLimit(createMapWorld("riverlands", { survival: {} }), "blue")).toEqual({ army: 15, harvesters: 3 });
  });

  it("leave every start under them", () => {
    for (const opts of [{}, { mutators: ["airborne" as const] }, { mutators: ["nomads" as const] }, { mutators: ["armada" as const] }])
      for (const opener of ["blitz", "industry", "airwing"] as const) {
        const w = createMapWorld("riverlands", { ...opts, openers: { blue: opener, red: opener } });
        const [n, max] = [troopsOf(w, "blue"), troopLimit(w, "blue")!];
        expect(n.army).toBeLessThan(max.army);
        expect(n.harvesters).toBeLessThanOrEqual(max.harvesters);
      }
  });
});

describe("what counts", () => {
  it("heavy units take more room, and Harvesters have a count of their own", () => {
    expect((["stinger", "scout", "mastodon", "hornet", "goliath"] as const).map(roomOf)).toEqual([1, 1, 2, 2, 5]);
    const w = base();
    add(w, "stinger", 2);
    add(w, "mastodon", 1);
    add(w, "goliath", 1);
    add(w, "harvester", 2);
    spawnUnit(w, "stinger", "red", 30, 10);
    expect(troopsOf(w, "blue")).toEqual({ army: 9, harvesters: 2 });
  });

  it("units in training count, at a building or an anchored Goliath", () => {
    const w = base();
    order(w, "stinger", 3);
    order(w, "harvester", 1);
    expect(troopsOf(w, "blue")).toEqual({ army: 3, harvesters: 1 });
    const [g] = add(w, "goliath", 1);
    g!.goliath!.queue.push({ kind: "trooper", remaining: 50 });
    expect(troopsOf(w, "blue").army).toBe(3 + 5 + 1);
  });

  it("squads aboard a Condor count", () => {
    const w = base();
    const [condor] = add(w, "condor", 1);
    const [squad] = add(w, "trooper", 1);
    step(w, [{ type: "board", faction: "blue", unitIds: [squad!.id], carrierId: condor!.id }]);
    for (let i = 0; i < 200 && !condor!.passengers?.length; i++) step(w, []);
    expect(condor!.passengers?.length).toBe(1);
    expect(w.units.has(squad!.id)).toBe(false);
    expect(troopsOf(w, "blue").army).toBe(2);
  });
});

describe("a duel's orders on their way", () => {
  it("count already, and a cancel gives the room back", () => {
    const w = base();
    const fab = at(w, "fab-plant").id;
    const tank = { type: "produce" as const, faction: "blue" as const, buildingId: fab, unit: "mastodon" as const };
    const view = (orders: Command[]) => buildView(w, "blue", orders).coming;
    expect(view([])).toEqual({ army: 0, harvesters: 0 });
    expect(view([tank, tank, { ...tank, buildingId: at(w, "hq").id, unit: "harvester" }])).toEqual({ army: 4, harvesters: 1 });
    expect(view([tank, { ...tank, type: "cancelProduce" }])).toEqual({ army: 0, harvesters: 0 });
    add(w, "stinger", 13);
    expect(troopBlocker(w, "blue", "stinger", view([tank]))).toBe("Army full: HQ Lv 2 raises it to 35");
  });
});

describe("at the limit", () => {
  it("no more can be queued, nothing is paid, and the other count goes on", () => {
    const w = base();
    add(w, "stinger", 13);
    order(w, "stinger", 4);
    expect(at(w, "fab-plant").queue.length).toBe(2);
    expect(unitBlocker(w, "blue", "wasp")).toBe("Army full: HQ Lv 2 raises it to 35");
    expect(unitBlocker(w, "blue", "harvester")).toBeNull();
    order(w, "harvester", 5);
    expect(at(w, "hq").queue.length).toBe(3);
    expect(unitBlocker(w, "blue", "harvester")).toBe("Harvesters full: HQ Lv 2 raises it to 5");
    const before = w.factions.blue.scrap;
    order(w, "wasp");
    expect(w.factions.blue.scrap - before).toBeGreaterThanOrEqual(0);
    expect(at(w, "airpad").queue).toEqual([]);
    w.factions.blue.upgrades.hq = 1;
    expect(unitBlocker(w, "blue", "wasp")).toBeNull();
  });

  it("a heavy unit needs all its room", () => {
    const w = base();
    add(w, "stinger", 14);
    expect(unitBlocker(w, "blue", "stinger")).toBeNull();
    expect(unitBlocker(w, "blue", "mastodon")).toBe("Needs room for 2: HQ Lv 2 raises the limit to 35");
  });

  it("says so plainly when no level will raise it", () => {
    const w = base();
    w.factions.blue.upgrades.hq = 2;
    add(w, "stinger", TROOPS.army[2]!);
    expect(unitBlocker(w, "blue", "stinger")).toBe("Army full (60)");
    [...w.units.values()].slice(0, 2).forEach((u) => w.units.delete(u.id));
    expect(unitBlocker(w, "blue", "mastodon")).toBeNull();
    add(w, "stinger", 1);
    expect(unitBlocker(w, "blue", "mastodon")).toBe("Needs room for 2 (limit 60)");
    const lost = base();
    add(lost, "goliath", 3);
    hqOf(lost, "blue")!.hp = 0;
    step(lost, []);
    expect(troopBlocker(lost, "blue", "stinger")).toBe("Army full (15)");
  });

  it("stops an anchored Goliath too", () => {
    const w = base();
    const [g] = add(w, "goliath", 1);
    g!.goliath!.mode = "anchored";
    add(w, "stinger", 9);
    expect(trainBlocker(w, g!, "trooper")).toBeNull();
    add(w, "stinger", 1);
    expect(trainBlocker(w, g!, "trooper")).toBe("Army full: HQ Lv 2 raises it to 35");
  });

  it("over it (free units), nothing is lost and what was queued rolls out", () => {
    const w = base();
    add(w, "stinger", 14);
    order(w, "stinger");
    add(w, "lancer", 4);
    for (let i = 0; i < 100; i++) step(w, []);
    expect(at(w, "fab-plant").queue).toEqual([]);
    expect(troopsOf(w, "blue").army).toBe(19);
  });
});

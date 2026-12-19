import { describe, expect, it } from "vitest";
import { BUILDINGS, ECONOMY, RECYCLER, TICK_RATE } from "../src/sim/balance";
import { worldHash } from "../src/sim/checksum";
import { buildingBlocker, recyclerRate } from "../src/sim/economy";
import { createMapWorld } from "../src/sim/maps";
import { rulesOf } from "../src/sim/rules";
import { step } from "../src/sim/sim";
import type { Building, Command, Faction, World } from "../src/sim/types";
import { researchedAt, startResearch, toughness, trackCost } from "../src/sim/upgrades";
import { createWorld, hqOf, removeBuilding, spawnBuilding, spawnUnit } from "../src/sim/world";

/** Two HQs far apart, a Fab Plant and a Tech Lab each, and no fields. */
function bare(): World {
  const w = createWorld(48, 48);
  spawnBuilding(w, "hq", "blue", 4, 40);
  spawnBuilding(w, "hq", "red", 41, 4);
  spawnBuilding(w, "fab-plant", "blue", 4, 35);
  spawnBuilding(w, "fab-plant", "red", 42, 10);
  spawnBuilding(w, "tech-lab", "blue", 1, 35);
  spawnBuilding(w, "tech-lab", "red", 45, 10);
  return w;
}
const recycler = (w: World, x = 12, y = 40, f: Faction = "blue") => spawnBuilding(w, "recycler", f, x, y);
const run = (w: World, ticks: number) => {
  for (let i = 0; i < ticks; i++) step(w, []);
};
/** Scrap `f` gains over `secs`, its HQ's own trickle aside. */
function gained(w: World, secs: number, f: Faction = "blue"): number {
  const before = w.factions[f].scrap;
  run(w, secs * TICK_RATE);
  return w.factions[f].scrap - before - (hqOf(w, f) ? ECONOMY.hqTrickle * secs : 0);
}

describe("the Recycler", () => {
  it("is what RECYCLER.md says", () => {
    expect(BUILDINGS.recycler).toMatchObject({ cost: 500, hp: 500, buildTime: 15, size: 2, sight: 4 });
    const w = createWorld(48, 48);
    spawnBuilding(w, "hq", "blue", 4, 40);
    for (const [i, k] of (["fab-plant", "airpad", "assembly-bay"] as const).entries()) spawnBuilding(w, k, "blue", 8 + 3 * i, 40);
    expect(buildingBlocker(w, "blue", "recycler")).toBe("Needs Tech Lab");
    spawnBuilding(w, "tech-lab", "blue", 8, 36);
    expect(buildingBlocker(w, "blue", "recycler")).toBeNull();
  });

  it("with the Tech Lab lost, a standing one pays on and a new one is refused, uncharged", () => {
    const w = bare();
    recycler(w);
    const lab = [...w.buildings.values()].find((b) => b.kind === "tech-lab" && b.faction === "blue")!;
    removeBuilding(w, lab);
    expect(gained(w, 60)).toBeCloseTo(200, 6);
    w.factions.blue.scrap = 3000;
    step(w, [{ type: "build", faction: "blue", building: "recycler", tx: 8, ty: 40 }]);
    expect([...w.buildings.values()].filter((b) => b.kind === "recycler")).toHaveLength(1);
    expect(w.factions.blue.scrap).toBeGreaterThanOrEqual(3000);
  });

  it("makes 200 scrap a minute, more by level, for everyone of them", () => {
    const one = bare();
    recycler(one);
    expect(recyclerRate(one, "blue")).toBe(200);
    expect(gained(one, 60)).toBeCloseTo(200, 6);
    expect(one.factions.blue.stats.scrapRecycled).toBeCloseTo(200, 6);
    expect(one.factions.red.stats.scrapRecycled).toBe(0);
    const up = bare();
    up.factions.blue.upgrades.recycler = 1;
    recycler(up);
    expect(gained(up, 60)).toBeCloseTo(250, 6);
    const three = bare();
    three.factions.blue.upgrades.recycler = 3;
    for (const x of [12, 16, 20]) recycler(three, x);
    expect(gained(three, 60)).toBeCloseTo(1050, 6);
  });

  it("makes nothing as a site, or under an EMP", () => {
    const w = bare();
    const b = recycler(w);
    b.site = { built: 0, placed: -1 };
    w.factions.blue.crews = 0;
    expect(gained(w, 10)).toBeCloseTo(0, 6);
    delete b.site;
    w.powers.stunned.set(b.id, w.tick + 200);
    expect(gained(w, 10)).toBeCloseTo(0, 6);
    w.powers.stunned.clear();
    expect(gained(w, 30)).toBeCloseTo(100, 6);
  });

  it("is researched at itself, for 400, 600 and 800, and pays on meanwhile", () => {
    expect(researchedAt("recycler")).toBe("recycler");
    expect([1, 2, 3].map((n) => trackCost("recycler", n))).toEqual([400, 600, 800]);
    const w = bare();
    const b = recycler(w);
    w.factions.blue.scrap = 1000;
    expect(startResearch(w, "blue", b.id, "recycler")).toBe(true);
    expect(gained(w, 29)).toBeCloseTo((200 / 60) * 29, 6);
    run(w, TICK_RATE);
    expect(w.factions.blue.upgrades.recycler).toBe(1);
    // (it stays the weak spot: no toughness)
    expect(toughness(w, "blue", "recycler")).toBe(1);
  });

  it("three a side, sites counted, and a fourth costs nothing", () => {
    const w = bare();
    w.factions.blue.scrap = 5000;
    recycler(w, 12);
    recycler(w, 16);
    const build = (tx: number, ty: number): Command => ({ type: "build", faction: "blue", building: "recycler", tx, ty });
    const scrap = w.factions.blue.scrap;
    step(w, [build(8, 36), build(8, 43)]); // (two orders in one tick, room for one)
    const mine = () => [...w.buildings.values()].filter((b) => b.kind === "recycler" && b.faction === "blue");
    expect(mine()).toHaveLength(3);
    expect(scrap - w.factions.blue.scrap).toBeLessThanOrEqual(500);
    expect(scrap - w.factions.blue.scrap).toBeGreaterThan(490);
    expect(buildingBlocker(w, "blue", "recycler")).toBe("3 at most");
    expect(buildingBlocker(w, "red", "recycler")).toBeNull();
  });

  it("isn't offered where income is frozen", () => {
    const w = createMapWorld("riverlands", { mutators: ["goldrush"] });
    spawnBuilding(w, "tech-lab", "blue", 4, 35);
    expect(buildingBlocker(w, "blue", "recycler")).toBeNull();
    w.rules!.sideIncome = { blue: 0 };
    expect(buildingBlocker(w, "blue", "recycler")).toBe("No income in this battle");
  });
});

describe("the bounty on a Recycler", () => {
  /** A blue Recycler shot down by a red Stinger; what each side got for it in that tick. */
  function shotDown(w: World, b: Building, by: Faction | null): Partial<Record<Faction, number>> {
    const u = by ? spawnUnit(w, "stinger", by, b.tx + 1, b.ty + 3) : null;
    b.lastAttackerId = u?.id ?? null;
    b.hp = 0;
    while ((w.tick + 1) % TICK_RATE === 0) run(w, 1); // (clear of the second's pay)
    const before = Object.fromEntries(Object.entries(w.factions).map(([f, s]) => [f, s.scrap]));
    b.hp = 0;
    step(w, []);
    return Object.fromEntries(Object.entries(w.factions).map(([f, s]) => [f, Math.round(s.scrap - before[f]!)]).filter(([, n]) => n !== 0));
  }

  it("pays whoever destroyed it 30% of its price, once, and says so", () => {
    const w = bare();
    const b = recycler(w);
    expect(shotDown(w, b, "red")).toEqual({ red: RECYCLER.bounty * BUILDINGS.recycler.cost });
    expect(w.fx.filter((e) => e.type === "recycled")).toMatchObject([{ faction: "red", amount: 150, bounty: true }]);
    expect(w.buildings.has(b.id)).toBe(false);
    const after = w.factions.red.scrap;
    run(w, 3);
    expect(w.factions.red.scrap - after).toBeLessThan(5);
  });

  it("pays nothing for a site, one sold, or one lost to nobody", () => {
    const site = bare();
    const b = recycler(site);
    b.site = { built: 40, placed: -1 };
    expect(shotDown(site, b, "red")).toEqual({});
    const alone = bare();
    expect(shotDown(alone, recycler(alone), null)).toEqual({});
    const sold = bare();
    const s = recycler(sold);
    const red = sold.factions.red.scrap;
    step(sold, [{ type: "sell", faction: "blue", buildingId: s.id }]);
    expect(sold.factions.red.scrap - red).toBeLessThan(5);
  });

  it("pays for a shell that lands after the one who fired it is gone, and for a calldown with no HQ behind it", () => {
    for (const shooter of [999_999, 0]) {
      const w = bare();
      const b = recycler(w);
      b.lastAttackerId = shooter; // (0: what a calldown from a side with no HQ leaves)
      const before = w.factions.red.scrap;
      b.hp = 0;
      step(w, []);
      expect(w.factions.red.scrap - before).toBeGreaterThanOrEqual(150);
    }
  });

  it("pays nothing to a side with no income at all", () => {
    const w = bare();
    w.rules = { ...rulesOf(w), sideIncome: { red: 0 } }; // (as in Frozen Assets)
    expect(shotDown(w, recycler(w), "red")).toEqual({});
    expect(w.fx.some((e) => e.type === "recycled")).toBe(false);
  });

  it("in a four-player battle, the one who did it; nobody when a side resigns", () => {
    const w = createMapWorld("compass-rose");
    const hq = hqOf(w, "blue")!;
    const b = recycler(w, hq.tx + 6, hq.ty);
    expect(shotDown(w, b, "purple")).toEqual({ purple: 150 });
    const r = createMapWorld("compass-rose");
    const at = hqOf(r, "blue")!;
    recycler(r, at.tx + 6, at.ty);
    step(r, [{ type: "resign", faction: "blue" }]);
    expect(r.fx.some((e) => e.type === "recycled")).toBe(false);
  });
});

describe("in step", () => {
  it("two worlds with Recyclers and half-mined fields keep equal hashes", () => {
    const play = () => {
      const w = createMapWorld("riverlands", { seed: 4 });
      const hq = hqOf(w, "blue")!;
      spawnBuilding(w, "fab-plant", "blue", hq.tx, hq.ty - 5);
      const b = recycler(w, hq.tx + 5, hq.ty - 5);
      w.factions.blue.scrap = 3000;
      const hashes: string[] = [];
      for (let i = 0; i < 700; i++) {
        step(w, i === 20 ? [{ type: "research", faction: "blue", buildingId: b.id, track: "recycler" }] : []);
        hashes.push(worldHash(w));
      }
      expect(w.factions.blue.upgrades.recycler).toBe(1);
      return hashes;
    };
    expect(play()).toEqual(play());
  });
});

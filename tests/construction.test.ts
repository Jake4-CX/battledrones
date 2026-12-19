import { describe, expect, it } from "vitest";
import { BUILDINGS, ECONOMY, TICK_RATE, UNITS } from "../src/sim/balance";
import { buildingBlocker, canPlaceBuilding, inBaseRange } from "../src/sim/economy";
import { createSkirmishWorld } from "../src/sim/map";
import { applyOpener } from "../src/sim/openers";
import { tickFog, isVisible } from "../src/sim/fog";
import { aaSources } from "../src/sim/ai/intel";
import { applyMutators } from "../src/sim/rules";
import { step } from "../src/sim/sim";
import type { Building, BuildingKind, Faction, World } from "../src/sim/types";
import {
  buildingCenter,
  createWorld,
  hasBuilding,
  nearestDropOff,
  nearestDropSite,
  spawnUnit,
  hqOf,
  isComplete,
  siteProgress,
  siteStatus,
  siteTicks,
  sitesOf,
  spawnBuilding
} from "../src/sim/world";

const FULL = (k: BuildingKind) => BUILDINGS[k].hp;

/** A valid top-left for `kind` near blue's HQ (skipping `skip` tiles), nearest first, or farthest with `far`. */
function spotFor(w: World, kind: BuildingKind, far = false, faction: Faction = "blue"): { tx: number; ty: number } {
  const hq = buildingCenter(hqOf(w, faction)!);
  let best: { tx: number; ty: number; d: number } | null = null;
  for (let ty = 0; ty < w.height; ty++)
    for (let tx = 0; tx < w.width; tx++) {
      if (!canPlaceBuilding(w, faction, kind, tx, ty)) continue;
      const d = Math.abs(tx - hq.x) + Math.abs(ty - hq.y);
      if (!best || (far ? d > best.d : d < best.d)) best = { tx, ty, d };
    }
  if (!best) throw new Error(`no spot for ${kind}`);
  return { tx: best.tx, ty: best.ty };
}

/** Place a `kind` site for blue at its nearest valid spot; returns the site. */
function place(w: World, kind: BuildingKind, at = spotFor(w, kind)): Building {
  const before = new Set(w.buildings.keys());
  step(w, [{ type: "build", faction: "blue", building: kind, tx: at.tx, ty: at.ty }]);
  const b = [...w.buildings.values()].find((x) => !before.has(x.id));
  if (!b) throw new Error(`${kind} not placed`);
  return b;
}

const run = (w: World, ticks: number) => {
  for (let i = 0; i < ticks; i++) step(w, []);
};

describe("construction sites", () => {
  it("places a site at once and charges for it", () => {
    const w = createSkirmishWorld();
    const at = spotFor(w, "fab-plant");
    step(w, [{ type: "build", faction: "blue", building: "fab-plant", tx: at.tx, ty: at.ty }]);
    const b = [...w.buildings.values()].find((x) => x.kind === "fab-plant")!;
    expect(b.faction).toBe("blue");
    expect(b.site?.built).toBe(0);
    expect(isComplete(b)).toBe(false);
    expect(b.hp).toBeCloseTo(FULL("fab-plant") * ECONOMY.siteStartHp, 6);
    expect(w.factions.blue.scrap).toBe(ECONOMY.startingScrap - BUILDINGS["fab-plant"].cost);
    expect(w.fx.some((e) => e.type === "sitePlaced" && e.id === b.id)).toBe(true);
  });

  it("builds for buildTime ticks, gains HP, then completes", () => {
    const w = createSkirmishWorld();
    const b = place(w, "fab-plant");
    const total = siteTicks("fab-plant");
    expect(total).toBe(BUILDINGS["fab-plant"].buildTime * TICK_RATE);
    let builtFx = 0;
    let hp = b.hp;
    for (let i = 0; i < total - 1; i++) {
      step(w, []);
      expect(b.hp).toBeGreaterThan(hp);
      hp = b.hp;
      builtFx += w.fx.filter((e) => e.type === "built" && e.id === b.id).length;
    }
    expect(isComplete(b)).toBe(false);
    step(w, []);
    builtFx += w.fx.filter((e) => e.type === "built" && e.id === b.id).length;
    expect(isComplete(b)).toBe(true);
    expect(siteProgress(b)).toBe(1);
    expect(b.hp).toBeCloseTo(FULL("fab-plant"), 6);
    expect(builtFx).toBe(1);
  });

  it("undamaged, it finishes at exactly full HP (a hair under, and it would show a health bar)", () => {
    for (const kind of ["fab-plant", "turret", "depot"] as const) {
      const w = createSkirmishWorld();
      w.factions.blue.scrap = 5000;
      if (kind !== "fab-plant") spawnBuilding(w, "fab-plant", "blue", spotFor(w, "fab-plant").tx, spotFor(w, "fab-plant").ty);
      const b = place(w, kind);
      run(w, siteTicks(kind) + 2);
      expect([kind, isComplete(b), b.hp]).toEqual([kind, true, FULL(kind)]);
    }
  });

  it("damage taken while building stays taken", () => {
    const w = createSkirmishWorld();
    const b = place(w, "fab-plant");
    run(w, siteTicks("fab-plant") / 2);
    b.hp -= 50;
    run(w, siteTicks("fab-plant"));
    expect(isComplete(b)).toBe(true);
    expect(b.hp).toBeCloseTo(FULL("fab-plant") - 50, 6);
  });

  it("one crew: the second site waits its turn", () => {
    const w = createSkirmishWorld();
    const first = place(w, "fab-plant");
    const second = place(w, "turret");
    run(w, 20);
    expect(first.site!.built).toBeGreaterThan(0);
    expect(second.site!.built).toBe(0);
    run(w, siteTicks("fab-plant"));
    expect(isComplete(first)).toBe(true);
    expect(second.site?.built ?? siteTicks("turret")).toBeGreaterThan(0);
  });

  it("crews = 2 builds two at once", () => {
    const w = createSkirmishWorld();
    w.factions.blue.crews = 2;
    const first = place(w, "fab-plant");
    const second = place(w, "turret");
    run(w, 20);
    expect(first.site!.built).toBeGreaterThan(0);
    expect(second.site!.built).toBeGreaterThan(0);
  });

  it("cancel refunds 100% before progress", () => {
    const w = createSkirmishWorld();
    const at = spotFor(w, "fab-plant");
    // placed and cancelled in one batch: no tick of work yet
    step(w, [
      { type: "build", faction: "blue", building: "fab-plant", tx: at.tx, ty: at.ty },
      { type: "cancelBuilding", faction: "blue", buildingId: w.nextId }
    ]);
    expect(w.factions.blue.scrap).toBe(ECONOMY.startingScrap);
    expect([...w.buildings.values()].some((b) => b.kind === "fab-plant")).toBe(false);
    expect(canPlaceBuilding(w, "blue", "fab-plant", at.tx, at.ty)).toBe(true);
  });

  it("cancel refunds 50% once building has started, and frees the tiles", () => {
    const w = createSkirmishWorld();
    const b = place(w, "turret");
    run(w, 5);
    // freeze income: no trickle lands on the cancel tick (trickle pays once a second)
    while ((w.tick + 1) % TICK_RATE === 0) step(w, []);
    const before = w.factions.blue.scrap;
    step(w, [{ type: "cancelBuilding", faction: "blue", buildingId: b.id }]);
    expect(w.factions.blue.scrap - before).toBe(Math.floor(BUILDINGS.turret.cost * ECONOMY.siteCancelRefund));
    expect(w.buildings.has(b.id)).toBe(false);
  });

  it("refuses unaffordable, out of range, overlapping and blocked placements", () => {
    const w = createSkirmishWorld();
    const hq = hqOf(w, "blue")!;
    const harv = [...w.units.values()].find((u) => u.faction === "blue" && u.kind === "harvester")!;
    const tries: [string, () => void][] = [
      ["unaffordable", () => {
        w.factions.blue.scrap = 100;
        const at = spotFor(w, "airpad");
        step(w, [{ type: "build", faction: "blue", building: "airpad", tx: at.tx, ty: at.ty }]);
        w.factions.blue.scrap = ECONOMY.startingScrap;
      }],
      ["out of range", () => step(w, [{ type: "build", faction: "blue", building: "turret", tx: 30, ty: 10 }])],
      ["overlapping", () => step(w, [{ type: "build", faction: "blue", building: "turret", tx: hq.tx + 1, ty: hq.ty + 1 }])],
      ["blocked by a unit", () => step(w, [{ type: "build", faction: "blue", building: "turret", tx: Math.floor(harv.x), ty: Math.floor(harv.y) }])]
    ];
    for (const [why, attempt] of tries) {
      const n = w.buildings.size;
      const scrap = w.factions.blue.scrap;
      attempt();
      expect(w.buildings.size, why).toBe(n);
      if (why !== "unaffordable") expect(w.factions.blue.scrap, why).toBeGreaterThanOrEqual(scrap);
    }
  });

  it("overlapping sites in one tick: one site, charged once", () => {
    const w = createSkirmishWorld();
    const at = spotFor(w, "fab-plant");
    const cmd = { type: "build" as const, faction: "blue" as const, building: "fab-plant" as const, tx: at.tx, ty: at.ty };
    step(w, [cmd, { ...cmd }]);
    expect([...w.buildings.values()].filter((b) => b.kind === "fab-plant")).toHaveLength(1);
    expect(w.factions.blue.scrap).toBe(ECONOMY.startingScrap - BUILDINGS["fab-plant"].cost);
  });

  it("a site does not count as its building", () => {
    const w = createSkirmishWorld();
    const lab = spawnBuilding(w, "tech-lab", "blue", 0, 0);
    lab.site = { built: 0, placed: 0 };
    w.factions.blue.upgrades.hq = 2;
    expect(hasBuilding(w, "blue", "tech-lab")).toBe(false);
    expect(buildingBlocker(w, "blue", "gantry")).toContain("Tech Lab");
    const gantry = spawnBuilding(w, "gantry", "blue", 3, 0);
    gantry.site = { built: 0, placed: 0 };
    for (const k of ["fab-plant", "airpad", "assembly-bay"] as const) spawnBuilding(w, k, "blue", 0, 6 + 3 * ["fab-plant", "airpad", "assembly-bay"].indexOf(k));
    delete lab.site;
    expect(buildingBlocker(w, "blue", "gantry")).toBe("One per side");
  });

  it("produce at a site is refused", () => {
    const w = createSkirmishWorld();
    const b = place(w, "fab-plant");
    const scrap = w.factions.blue.scrap;
    step(w, [{ type: "produce", faction: "blue", buildingId: b.id, unit: "stinger" }]);
    expect(b.queue).toHaveLength(0);
    expect(w.factions.blue.scrap).toBeGreaterThanOrEqual(scrap);
  });

  it("a site does not extend base range", () => {
    const w = createSkirmishWorld();
    const at = spotFor(w, "turret", true);
    const b = place(w, "turret", at);
    const hq = buildingCenter(hqOf(w, "blue")!);
    const c = buildingCenter(b);
    const len = Math.hypot(c.x - hq.x, c.y - hq.y);
    // a point 5 tiles further out than the site, along the line from the HQ
    const p = { x: c.x + ((c.x - hq.x) / len) * 5, y: c.y + ((c.y - hq.y) / len) * 5 };
    expect(inBaseRange(w, "blue", p.x, p.y)).toBe(false);
    run(w, siteTicks("turret"));
    expect(isComplete(b)).toBe(true);
    expect(inBaseRange(w, "blue", p.x, p.y)).toBe(true);
  });

  it("a destroyed site frees its crew", () => {
    const w = createSkirmishWorld();
    const first = place(w, "fab-plant");
    const second = place(w, "turret");
    run(w, 5);
    const lost = w.factions.blue.stats.buildingsLost;
    first.hp = 0;
    step(w, []);
    expect(w.buildings.has(first.id)).toBe(false);
    expect(w.factions.blue.stats.buildingsLost).toBe(lost + 1);
    step(w, []);
    expect(second.site!.built).toBeGreaterThan(0);
  });

  it("EMP pauses a site", () => {
    const w = createSkirmishWorld();
    const b = place(w, "fab-plant");
    run(w, 5);
    const built = b.site!.built;
    w.powers.stunned.set(b.id, w.tick + 50);
    run(w, 30);
    expect(b.site!.built).toBe(built);
  });

  it("buildSpeed scales construction (Rapid Fab)", () => {
    const w = createSkirmishWorld();
    applyMutators(w, ["rapidfab"]);
    const b = place(w, "fab-plant");
    run(w, siteTicks("fab-plant") / 2);
    expect(isComplete(b)).toBe(true);
  });

  it("opener buildings start finished", () => {
    const w = createSkirmishWorld();
    applyOpener(w, "blue", "blitz");
    const fab = [...w.buildings.values()].find((b) => b.faction === "blue" && b.kind === "fab-plant")!;
    expect(isComplete(fab)).toBe(true);
    expect(sitesOf(w, "blue")).toHaveLength(0);
  });
});

/** A bare 40×40 world with an HQ each in opposite corners (so neither side has lost). */
function bare(): World {
  const w = createWorld(40, 40);
  spawnBuilding(w, "hq", "blue", 1, 1);
  spawnBuilding(w, "hq", "red", 36, 36);
  return w;
}

/** spawnBuilding, as a construction site `built` ticks in. */
function siteAt(w: World, kind: BuildingKind, faction: Faction, tx: number, ty: number, built = 0): Building {
  const b = spawnBuilding(w, kind, faction, tx, ty);
  b.site = { built, placed: -1 };
  b.hp = BUILDINGS[kind].hp * ECONOMY.siteStartHp;
  return b;
}

describe("siteStatus (what the HUD shows for a site)", () => {
  it("is null for a finished building", () => {
    const w = createSkirmishWorld();
    expect(siteStatus(w, hqOf(w, "blue")!)).toBeNull();
  });

  it("gives the share built, and each waiting site's place in line", () => {
    const w = createSkirmishWorld();
    w.factions.blue.scrap = 5000;
    const first = place(w, "fab-plant");
    const second = place(w, "turret");
    const third = place(w, "turret");
    run(w, 20);
    expect(siteStatus(w, first)).toEqual({ share: siteProgress(first), inLine: 0 });
    expect(siteStatus(w, first)!.share).toBeGreaterThan(0);
    expect(siteStatus(w, second)).toEqual({ share: 0, inLine: 1 });
    expect(siteStatus(w, third)).toEqual({ share: 0, inLine: 2 });
  });

  it("counts every crew: with two, the second site is worked too", () => {
    const w = createSkirmishWorld();
    w.factions.blue.crews = 2;
    place(w, "fab-plant");
    const second = place(w, "turret");
    expect(siteStatus(w, second)!.inLine).toBe(0);
  });
});

describe("a site does nothing a finished building does", () => {
  it("a turret site doesn't fire", () => {
    const hpAfter = (asSite: boolean) => {
      const w = bare();
      const t = spawnBuilding(w, "turret", "blue", 20, 20);
      if (asSite) t.site = { built: 0, placed: -1 };
      w.factions.blue.crews = 0; // (it stays a site the whole time)
      const foe = spawnUnit(w, "stinger", "red", 21.5, 20.5);
      foe.order = { type: "idle" };
      run(w, 30);
      return w.units.get(foe.id)?.hp ?? 0;
    };
    expect(hpAfter(true)).toBe(UNITS_HP("stinger"));
    expect(hpAfter(false)).toBeLessThan(UNITS_HP("stinger"));
  });

  it("harvesters don't unload at a depot site", () => {
    const w = bare();
    const hq = hqOf(w, "blue")!;
    siteAt(w, "depot", "blue", 12, 2);
    expect(nearestDropOff(w, "blue", 13, 3)?.id).toBe(hq.id);
    expect(nearestDropSite(w, "blue", 13, 3)?.id).toBe(hq.id);
  });

  it("Menders don't repair a site", () => {
    const hpAfter = (mender: boolean) => {
      const w = bare();
      const b = siteAt(w, "fab-plant", "blue", 20, 20, 30);
      if (mender) spawnUnit(w, "mender", "blue", 19.5, 20.5);
      run(w, 30);
      return b.hp;
    };
    expect(hpAfter(true)).toBeCloseTo(hpAfter(false), 9);
  });

  it("the AI doesn't count an enemy turret site as anti-air until it sees it finished", () => {
    const w = bare();
    const t = spawnBuilding(w, "turret", "blue", 20, 20);
    t.site = { built: 0, placed: -1 };
    spawnUnit(w, "stinger", "red", 22.5, 20.5); // (red looks on)
    tickFog(w);
    expect(aaSources(w, "red")).toEqual([]);
    delete t.site;
    tickFog(w);
    expect(aaSources(w, "red").length).toBe(1);
  });

  it("a site sees only round its own footprint", () => {
    const seesFar = (asSite: boolean) => {
      const w = bare();
      const r = spawnBuilding(w, "radar", "blue", 20, 20);
      if (asSite) r.site = { built: 0, placed: -1 };
      tickFog(w);
      return isVisible(w, "blue", 24, 20);
    };
    expect(seesFar(true)).toBe(false);
    expect(seesFar(false)).toBe(true);
  });
});

const UNITS_HP = (k: "stinger") => UNITS[k].hp;

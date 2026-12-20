import { describe, expect, it } from "vitest";
import { BUILDINGS, TICK_RATE, UNITS } from "../src/sim/balance";
import { worldHash } from "../src/sim/checksum";
import { isVisible, tickFog } from "../src/sim/fog";
import { createSkirmishWorld } from "../src/sim/map";
import { step } from "../src/sim/sim";
import type { BuildingKind, Command, Faction, Track, UnitKind, World } from "../src/sim/types";
import { createMapWorld } from "../src/sim/maps";
import { applyMutators } from "../src/sim/rules";
import {
  TRACKS, cancelResearch, carryOf, damageBonus, levelOf, maxLevel, mineRateOf, pickResearchSite, repairMult, researchBlocker,
  researchTicks, researchedAt, researching, sightBonus, speedMult, startResearch, toughness, trackCost, trackOf
} from "../src/sim/upgrades";
import { createWorld, hqOf, spawnBuilding, spawnUnit } from "../src/sim/world";

/** An empty 48×48 world with an HQ each, far from the middle. */
function bare(): World {
  const w = createWorld(48, 48);
  spawnBuilding(w, "hq", "blue", 2, 42);
  spawnBuilding(w, "hq", "red", 43, 2);
  return w;
}
const run = (w: World, ticks: number) => {
  for (let i = 0; i < ticks; i++) step(w, []);
};
/** `levels` on `f`'s side. */
const give = (w: World, f: Faction, levels: Partial<Record<Track, number>>) => Object.assign(w.factions[f].upgrades, levels);

describe("the track table", () => {
  it("has every unit kind but the Goliath, plus the building tracks, once each", () => {
    expect(TRACKS.length).toBe(20);
    expect(new Set(TRACKS).size).toBe(20);
    expect(TRACKS).not.toContain("goliath");
    expect(TRACKS.slice(-5)).toEqual(["turret", "sam-site", "radar", "hq", "recycler"]);
    expect(trackOf("goliath")).toBeNull();
    expect(trackOf("hq")).toBe("hq");
    expect(trackOf("fab-plant")).toBeNull();
    expect(trackOf("stinger")).toBe("stinger");
    expect(trackOf("sam-site")).toBe("sam-site");
    expect(maxLevel("hq")).toBe(2);
    expect(maxLevel("sniper")).toBe(3);
  });

  it("prices a level at the kind's cost × (n + 0.5), to the nearest 25; the Radar and the HQ have their own", () => {
    const prices = (t: Parameters<typeof trackCost>[0]) => Array.from({ length: maxLevel(t) }, (_, i) => trackCost(t, i + 1));
    expect(prices("stinger")).toEqual([225, 375, 525]);
    expect(prices("trooper")).toEqual([150, 250, 350]);
    expect(prices("mastodon")).toEqual([725, 1200, 1675]);
    expect(trackCost("turret", 1)).toBe(350);
    expect(prices("radar")).toEqual([200, 350, 500]);
    expect(prices("hq")).toEqual([400, 900]);
  });

  it("takes 30, 40 and 50 seconds", () => {
    expect([1, 2, 3].map((n) => researchTicks("stinger", n))).toEqual([300, 400, 500]);
  });

  it("is researched where the unit is trained; defences at the Tech Lab, the HQ's level at the HQ", () => {
    expect(researchedAt("stinger")).toBe("fab-plant");
    expect(researchedAt("wasp")).toBe("airpad");
    expect(researchedAt("trooper")).toBe("assembly-bay");
    expect(researchedAt("harvester")).toBe("hq");
    expect(researchedAt("hq")).toBe("hq");
    for (const t of ["turret", "sam-site", "radar"] as const) expect(researchedAt(t)).toBe("tech-lab");
  });
});

describe("a side's levels", () => {
  it("count for that side and kind only", () => {
    const w = createSkirmishWorld();
    expect(levelOf(w, "blue", "stinger")).toBe(0);
    w.factions.blue.upgrades.stinger = 2;
    expect(levelOf(w, "blue", "stinger")).toBe(2);
    expect(damageBonus(w, "blue", "stinger")).toBeCloseTo(1.2);
    expect(toughness(w, "blue", "stinger")).toBeCloseTo(1.2);
    expect(damageBonus(w, "red", "stinger")).toBe(1);
    expect(damageBonus(w, "blue", "wasp")).toBe(1);
    expect(damageBonus(w, "blue", "goliath")).toBe(1);
  });

  it("give support units their own perks", () => {
    const w = createSkirmishWorld();
    expect([carryOf(w, "blue"), mineRateOf(w, "blue"), repairMult(w, "blue")]).toEqual([100, 21, 1]);
    Object.assign(w.factions.blue.upgrades, { harvester: 2, mender: 1, scout: 3, radar: 2, condor: 1 });
    expect(carryOf(w, "blue")).toBeCloseTo(150);
    expect(mineRateOf(w, "blue")).toBeCloseTo(21 * 1.4);
    expect(repairMult(w, "blue")).toBeCloseTo(1.2);
    expect(sightBonus(w, "blue", "scout")).toBe(3);
    expect(sightBonus(w, "blue", "radar")).toBe(4);
    expect(sightBonus(w, "blue", "stinger")).toBe(0);
    expect(speedMult(w, "blue", "condor")).toBeCloseTo(1.1);
    expect(speedMult(w, "blue", "scout")).toBe(1);
  });

  it("are in the world hash, with the crews and any research going", () => {
    const base = worldHash(createSkirmishWorld());
    expect(worldHash(createSkirmishWorld())).toBe(base);
    const a = createSkirmishWorld();
    a.factions.blue.upgrades.stinger = 1;
    const b = createSkirmishWorld();
    b.factions.blue.crews = 2;
    const c = createSkirmishWorld();
    hqOf(c, "blue")!.research = { track: "hq", level: 1, remaining: 10 };
    const d = createSkirmishWorld();
    d.factions.red.upgrades.stinger = 1;
    const hashes = [base, ...[a, b, c, d].map(worldHash)];
    expect(new Set(hashes).size).toBe(5);
  });
});

describe("what the levels do", () => {
  /** HP the target loses to the first hit from a blue shooter (a unit, or a building) next to it. */
  function firstHit(shooter: UnitKind | BuildingKind, target: UnitKind, setup: (w: World) => void = () => {}, rank = 0): number {
    const w = bare();
    if (shooter in UNITS) spawnUnit(w, shooter as UnitKind, "blue", 20, 20).rank = rank;
    else spawnBuilding(w, shooter as BuildingKind, "blue", 20, 20);
    const t = spawnUnit(w, target, "red", 22.5, 20.5);
    setup(w);
    const full = t.hp;
    for (let i = 0; i < 60 && t.hp === full; i++) step(w, []);
    expect(t.hp).toBeLessThan(full);
    return full - t.hp;
  }

  it("combat units hit harder, on top of veterancy", () => {
    const base = firstHit("stinger", "harvester");
    expect(firstHit("stinger", "harvester", (w) => give(w, "blue", { stinger: 2 }))).toBeCloseTo(base * 1.2);
    expect(firstHit("stinger", "harvester", (w) => give(w, "blue", { stinger: 2 }), 1)).toBeCloseTo(base * 1.2 * 1.15);
    expect(firstHit("stinger", "harvester", (w) => give(w, "blue", { wasp: 3 }))).toBeCloseTo(base);
  });

  it("and take less; max HP stays", () => {
    const base = firstHit("stinger", "stinger");
    expect(firstHit("stinger", "stinger", (w) => give(w, "red", { stinger: 2 }))).toBeCloseTo(base / 1.2);
    expect(firstHit("stinger", "harvester", (w) => give(w, "red", { harvester: 1 }))).toBeCloseTo(firstHit("stinger", "harvester") / 1.1);
  });

  it("a Turret too", () => {
    const base = firstHit("turret", "harvester");
    expect(firstHit("turret", "harvester", (w) => give(w, "blue", { turret: 1 }))).toBeCloseTo(base * 1.1);
    const hurt = (levels: Partial<Record<Track, number>>) => {
      const w = bare();
      const t = spawnBuilding(w, "turret", "blue", 20, 20);
      spawnUnit(w, "stinger", "red", 22.5, 20.5);
      give(w, "blue", levels);
      for (let i = 0; i < 60 && t.hp === BUILDINGS.turret.hp; i++) step(w, []);
      return BUILDINGS.turret.hp - t.hp;
    };
    expect(hurt({ turret: 1 })).toBeCloseTo(hurt({}) / 1.1);
  });

  it("a squad down robots, a veteran and upgraded: every factor multiplies", () => {
    const worn = (w: World) => {
      for (const u of w.units.values()) if (u.kind === "trooper") u.hp = UNITS.trooper.hp * 0.5;
    };
    const base = firstHit("trooper", "harvester", worn);
    expect(base).toBeLessThan(firstHit("trooper", "harvester"));
    expect(firstHit("trooper", "harvester", (w) => (worn(w), give(w, "blue", { trooper: 3 })), 2)).toBeCloseTo(base * 1.3 * 1.3);
  });

  it("nothing for the Goliath, whatever is researched", () => {
    const all = Object.fromEntries(TRACKS.map((t) => [t, maxLevel(t)])) as Partial<Record<Track, number>>;
    const fight = (levels: Partial<Record<Track, number>>) => {
      const w = bare();
      spawnUnit(w, "goliath", "blue", 20, 20);
      const t = spawnUnit(w, "mastodon", "red", 22.5, 20.5);
      give(w, "blue", levels);
      run(w, 30);
      const g = [...w.units.values()].find((u) => u.kind === "goliath")!;
      return [t.hp, g.hp];
    };
    expect(fight(all)).toEqual(fight({}));
  });

  it("a shell in the air keeps the damage it was fired with; the next one is better", () => {
    const w = bare();
    spawnUnit(w, "mortar", "blue", 20, 20);
    spawnUnit(w, "mastodon", "red", 26, 20);
    for (let i = 0; i < 100 && w.projectiles.length === 0; i++) step(w, []);
    const shell = w.projectiles[0]!;
    const was = shell.damage;
    give(w, "blue", { mortar: 1 });
    step(w, []);
    expect(shell.damage).toBe(was);
    let next: number | null = null;
    for (let i = 0; i < 100 && next === null; i++) {
      step(w, []);
      next = w.projectiles.find((p) => p.id !== shell.id)?.damage ?? null;
    }
    expect(next).toBeCloseTo(was * 1.1);
  });

  it("Harvesters carry more and mine faster, and a full hold is the bigger one", () => {
    const mine = (level: number) => {
      const w = createSkirmishWorld();
      give(w, "blue", { harvester: level });
      const h = [...w.units.values()].find((u) => u.kind === "harvester" && u.faction === "blue")!;
      let rate = 0;
      for (let i = 0; i < 900; i++) {
        const before = h.cargo;
        step(w, []);
        if (before > 0 && h.cargo > before && rate === 0) rate = h.cargo - before;
        if (h.order.type === "harvest" && h.order.phase === "toBase") break;
        if (h.order.type === "idle") step(w, [{ type: "harvest", faction: "blue", unitIds: [h.id], x: fieldOf(w).x, y: fieldOf(w).y }]);
      }
      return { cargo: h.cargo, rate, w, h };
    };
    const a = mine(0);
    const b = mine(1);
    expect(a.cargo).toBeCloseTo(100);
    expect(b.cargo).toBeCloseTo(125);
    expect(b.rate).toBeCloseTo(a.rate * 1.2);
    // ordered back to a field: 100 aboard is full at level 0, not at level 1
    const order = (r: typeof a) => {
      r.h.cargo = 100;
      const f = fieldOf(r.w);
      step(r.w, [{ type: "harvest", faction: "blue", unitIds: [r.h.id], x: f.x, y: f.y }]);
      return r.h.order.type === "harvest" ? r.h.order.phase : "";
    };
    expect(order(a)).toBe("toBase");
    expect(order(b)).not.toBe("toBase");
  });
  /** A field tile with scrap in it. */
  function fieldOf(w: World): { x: number; y: number } {
    const i = w.scrap.findIndex((s) => s > 0);
    return { x: (i % w.width) + 0.5, y: Math.floor(i / w.width) + 0.5 };
  }

  it("Menders repair faster", () => {
    const healed = (level: number) => {
      const w = bare();
      give(w, "blue", { mender: level });
      spawnUnit(w, "mender", "blue", 20, 20);
      const t = spawnUnit(w, "mastodon", "blue", 21, 20);
      t.hp = 100;
      run(w, 10);
      return t.hp - 100;
    };
    expect(healed(0)).toBeGreaterThan(0);
    expect(healed(1)).toBeCloseTo(healed(0) * 1.2);
  });

  it("Scouts and the Radar see farther", () => {
    const sees = (kind: "scout" | "radar", level: number, d: number) => {
      const w = bare();
      give(w, "blue", { [kind]: level });
      if (kind === "scout") spawnUnit(w, "scout", "blue", 20.5, 20.5);
      else spawnBuilding(w, "radar", "blue", 20, 20);
      tickFog(w);
      return isVisible(w, "blue", 20 + d, 20);
    };
    expect([sees("scout", 0, 10), sees("scout", 1, 10), sees("scout", 1, 11)]).toEqual([false, true, false]);
    const r = Math.floor(BUILDINGS.radar.sight + 0.5);
    expect([sees("radar", 0, r + 2), sees("radar", 1, r + 2), sees("radar", 1, r + 3)]).toEqual([false, true, false]);
  });

  it("the Condor flies faster", () => {
    const flown = (level: number) => {
      const w = bare();
      give(w, "blue", { condor: level });
      const c = spawnUnit(w, "condor", "blue", 10, 20);
      step(w, [{ type: "move", faction: "blue", unitIds: [c.id], x: 40, y: 20 }]);
      const x = c.x;
      run(w, TICK_RATE);
      return c.x - x;
    };
    expect(flown(1)).toBeCloseTo(flown(0) * 1.1);
  });
});

describe("research", () => {
  /** A bare world with a Fab Plant for blue and plenty of scrap. */
  function lab() {
    const w = bare();
    const fab = spawnBuilding(w, "fab-plant", "blue", 20, 20);
    w.factions.blue.scrap = 10_000;
    return { w, fab, hq: hqOf(w, "blue")!, f: w.factions.blue };
  }
  const research = (id: number, track: Track): Command => ({ type: "research", faction: "blue", buildingId: id, track });

  it("is paid up front, takes its time, and lifts the side's level", () => {
    const { w, fab, f } = lab();
    expect(startResearch(w, "blue", fab.id, "stinger")).toBe(true);
    expect(f.scrap).toBe(10_000 - 225);
    expect(fab.research).toEqual({ track: "stinger", level: 1, remaining: 300 });
    expect(researching(w, "blue", "stinger")).toBe(fab);
    run(w, 299);
    expect(levelOf(w, "blue", "stinger")).toBe(0);
    step(w, []);
    expect(levelOf(w, "blue", "stinger")).toBe(1);
    expect(fab.research).toBeUndefined();
    expect(w.fx.filter((e) => e.type === "researched")).toEqual([
      { type: "researched", faction: "blue", track: "stinger", level: 1, buildingId: fab.id }
    ]);
    // and on to the next level (the HQ's comes first)
    expect(startResearch(w, "blue", fab.id, "stinger")).toBe(false);
    f.upgrades.hq = 1;
    expect(startResearch(w, "blue", fab.id, "stinger")).toBe(true);
    expect(fab.research).toEqual({ track: "stinger", level: 2, remaining: 400 });
  });

  it("goes twice as fast under Rapid Fab", () => {
    const { w, fab } = lab();
    applyMutators(w, ["rapidfab"]);
    startResearch(w, "blue", fab.id, "stinger");
    run(w, 150);
    expect(levelOf(w, "blue", "stinger")).toBe(1);
  });

  it("says why it can't start", () => {
    const { w, fab, hq, f } = lab();
    const why = (t: Track, b?: typeof fab) => researchBlocker(w, "blue", t, b);
    expect(why("stinger")).toBeNull();
    expect(why("stinger", fab)).toBeNull();
    expect(why("wasp")).toBe("Needs an Airpad");
    expect(why("trooper")).toBe("Needs an Assembly Bay");
    expect(why("turret")).toBe("Needs a Tech Lab");
    expect(why("stinger", hq)).toBe("Needs a Fab Plant");
    // another Fab can't research the same thing, nor this one a second thing
    const fab2 = spawnBuilding(w, "fab-plant", "blue", 24, 20);
    startResearch(w, "blue", fab.id, "stinger");
    expect(why("stinger", fab2)).toBe("Already researching");
    expect(startResearch(w, "blue", fab2.id, "stinger")).toBe(false);
    expect(why("flak-crawler", fab)).toBe("Busy");
    expect(why("flak-crawler", fab2)).toBeNull();
    // Lv 3 needs an HQ at Lv 3 and a Tech Lab; a fourth level there isn't
    f.upgrades.hq = 2;
    f.upgrades.mastodon = 2;
    expect(why("mastodon", fab2)).toBe("Needs a Tech Lab");
    spawnBuilding(w, "tech-lab", "blue", 28, 20);
    expect(why("mastodon", fab2)).toBeNull();
    f.upgrades.mastodon = 3;
    expect(why("mastodon", fab2)).toBe("Max level");
    f.scrap = 100;
    expect(why("flak-crawler", fab2)).toBe("Not enough scrap");
    expect(startResearch(w, "blue", fab2.id, "flak-crawler")).toBe(false);
    expect(f.scrap).toBe(100);
    // someone else's building
    expect(startResearch(w, "red", fab2.id, "flak-crawler")).toBe(false);
  });

  it("not at a construction site, nor for a unit the rules ban", () => {
    const { w } = lab();
    const bay = spawnBuilding(w, "assembly-bay", "blue", 24, 20);
    bay.site = { built: 0, placed: -1 };
    expect(researchBlocker(w, "blue", "trooper", bay)).toBe("Still being built");
    expect(researchBlocker(w, "blue", "trooper")).toBe("Needs an Assembly Bay");
    delete bay.site;
    expect(researchBlocker(w, "blue", "trooper", bay)).toBeNull();
    applyMutators(w, ["airwar"]);
    expect(researchBlocker(w, "blue", "trooper", bay)).toBe("Disabled: Air War");
  });

  it("holds up that building's training, not another's", () => {
    const { w, fab } = lab();
    const fab2 = spawnBuilding(w, "fab-plant", "blue", 24, 20);
    step(w, [fab, fab2].map((b) => ({ type: "produce" as const, faction: "blue" as const, buildingId: b.id, unit: "stinger" as const })));
    const left = fab.queue[0]!.remaining;
    step(w, [research(fab.id, "stinger")]);
    run(w, 20);
    expect(fab.queue[0]!.remaining).toBe(left);
    expect(fab2.queue[0]!.remaining).toBe(left - 21);
    // units can still be queued meanwhile
    step(w, [{ type: "produce", faction: "blue", buildingId: fab.id, unit: "stinger" }]);
    expect(fab.queue.length).toBe(2);
    run(w, 290);
    expect(fab.research).toBeUndefined();
    expect(fab.queue[0]!.remaining).toBeLessThan(left);
  });

  it("cancelled or sold, it's refunded in full; lost with the building", () => {
    const { w, fab, f } = lab();
    step(w, [research(fab.id, "stinger")]);
    run(w, 50);
    f.scrap = 0;
    cancelResearch(w, "red", fab.id); // (not theirs to cancel)
    expect(fab.research).toBeDefined();
    cancelResearch(w, "blue", fab.id);
    expect(f.scrap).toBe(225);
    expect(fab.research).toBeUndefined();

    const sold = (busy: boolean) => {
      const { w, fab, f } = lab();
      if (busy) startResearch(w, "blue", fab.id, "stinger");
      const before = f.scrap;
      step(w, [{ type: "sell", faction: "blue", buildingId: fab.id }]);
      return f.scrap - before;
    };
    expect(sold(true) - sold(false)).toBeCloseTo(225);

    const dead = lab();
    startResearch(dead.w, "blue", dead.fab.id, "stinger");
    dead.fab.hp = 0;
    step(dead.w, []);
    expect(dead.w.buildings.has(dead.fab.id)).toBe(false);
    expect(dead.f.scrap).toBeLessThan(10_000 - 225 + 5);
    run(dead.w, 320);
    expect(levelOf(dead.w, "blue", "stinger")).toBe(0);
  });

  it("stands still under an EMP, and (Lv 3) while there's no Tech Lab", () => {
    const { w, fab, f } = lab();
    startResearch(w, "blue", fab.id, "stinger");
    w.powers.stunned.set(fab.id, w.tick + 50);
    run(w, 30);
    expect(fab.research!.remaining).toBe(300);

    const fab2 = spawnBuilding(w, "fab-plant", "blue", 24, 20);
    const tech = spawnBuilding(w, "tech-lab", "blue", 28, 20);
    Object.assign(f.upgrades, { mastodon: 2, hq: 2 });
    expect(startResearch(w, "blue", fab2.id, "mastodon")).toBe(true);
    tech.hp = 0;
    step(w, []);
    const left = fab2.research!.remaining;
    run(w, 20);
    expect(fab2.research!.remaining).toBe(left);
    spawnBuilding(w, "tech-lab", "blue", 28, 20);
    step(w, []);
    expect(fab2.research!.remaining).toBe(left - 1);
  });

  it("an HQ level: one more site goes up at a time", () => {
    const { w, hq, f } = lab();
    step(w, [research(hq.id, "hq")]);
    run(w, 450);
    expect(levelOf(w, "blue", "hq")).toBe(1);
    expect(f.crews).toBe(2);
    expect(w.factions.red.crews).toBe(1);
    const sites = [24, 28].map((x) => {
      const b = spawnBuilding(w, "depot", "blue", x, 20);
      b.site = { built: 0, placed: -1 };
      return b;
    });
    run(w, 5);
    expect(sites.every((b) => b.site!.built > 0)).toBe(true);
  });

  it("is each side's own, with four sides too", () => {
    const w = createMapWorld("compass-rose");
    w.factions.green.scrap = 5000;
    step(w, [{ type: "research", faction: "green", buildingId: hqOf(w, "green")!.id, track: "hq" }]);
    run(w, 450);
    expect((["blue", "red", "green", "purple"] as const).map((s) => [levelOf(w, s, "hq"), w.factions[s].crews])).toEqual([
      [0, 1], [0, 1], [1, 2], [0, 1]
    ]);
  });

  it("keeps two worlds in step", () => {
    const play = () => {
      const { w, fab, hq } = lab();
      const at: Record<number, Command[]> = {
        3: [research(fab.id, "stinger"), research(hq.id, "harvester")],
        40: [{ type: "cancelResearch", faction: "blue", buildingId: hq.id }],
        60: [research(hq.id, "hq")]
      };
      const hashes: string[] = [];
      for (let i = 0; i < 550; i++) {
        step(w, at[i] ?? []);
        hashes.push(worldHash(w));
      }
      expect([levelOf(w, "blue", "stinger"), levelOf(w, "blue", "harvester"), levelOf(w, "blue", "hq")]).toEqual([1, 0, 1]);
      return hashes;
    };
    expect(play()).toEqual(play());
  });

  it("picks the selected building if it can, else a free one with an empty queue", () => {
    const { w, fab, hq } = lab();
    const fab2 = spawnBuilding(w, "fab-plant", "blue", 24, 20);
    const pick = (sel: number | null, busy?: (id: number) => boolean) => pickResearchSite(w, "blue", "stinger", sel, busy)?.id ?? null;
    expect(pick(null)).toBe(fab.id);
    fab.queue.push({ kind: "stinger", remaining: 70 });
    expect(pick(null)).toBe(fab2.id);
    expect(pick(fab.id)).toBe(fab.id);
    expect(pick(hq.id)).toBe(fab2.id);
    expect(pick(null, (id) => id === fab2.id)).toBe(fab.id);
    startResearch(w, "blue", fab2.id, "lancer");
    expect(pick(fab2.id)).toBe(fab.id);
    startResearch(w, "blue", fab.id, "mortar");
    expect(pick(null)).toBeNull();
  });
});

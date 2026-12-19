import { describe, expect, it } from "vitest";
import { Controller, buildView, nearerHit } from "../src/game/controller";
import { sellValue } from "../src/sim/economy";
import { createSkirmishWorld } from "../src/sim/map";
import { createMapWorld } from "../src/sim/maps";
import { step } from "../src/sim/sim";
import type { Building, Command, Unit, World } from "../src/sim/types";
import { researchPaused, startResearch } from "../src/sim/upgrades";
import { hqOf, spawnBuilding, spawnUnit } from "../src/sim/world";
import { menuFor, queueStrip } from "../src/ui/menus";

function base() {
  const w = createSkirmishWorld();
  w.factions.blue.scrap = 5000;
  return { w, hq: hqOf(w, "blue")! };
}
const sel = (b: Building | null, units: Unit[] = []) => ({ building: b?.id ?? null, units: new Set(units.map((u) => u.id)) });
const pages = (w: World, s: ReturnType<typeof sel>) => menuFor(w, "blue", s)?.pages.map((p) => [p.id, p.keys]) ?? null;

describe("menuFor: what the build bar offers for the selection", () => {
  it("nothing selected, nothing offered", () => {
    expect(pages(base().w, sel(null))).toBeNull();
  });

  it("the HQ builds; its Harvesters are on a page of their own", () => {
    const { w, hq } = base();
    expect(pages(w, sel(hq))).toEqual([
      ["build", ["b:fab-plant", "b:airpad", "b:assembly-bay", "b:tech-lab", "b:depot", "b:recycler", "b:turret", "b:sam-site", "b:radar", "b:gantry"]],
      ["train", ["u:harvester"]],
      ["upgrade", ["r:crews", "r:harvester"]]
    ]);
  });

  it("each factory trains and upgrades its own", () => {
    const { w } = base();
    const at = (k: "fab-plant" | "assembly-bay" | "airpad" | "tech-lab" | "gantry") => pages(w, sel(spawnBuilding(w, k, "blue", 20, 20)));
    expect(at("fab-plant")).toEqual([
      ["train", ["u:stinger", "u:flak-crawler", "u:mortar", "u:mastodon", "u:lancer"]],
      ["upgrade", ["r:stinger", "r:flak-crawler", "r:mortar", "r:mastodon", "r:lancer"]]
    ]);
    expect(at("assembly-bay")![0]).toEqual(["train", ["u:trooper", "u:rocket-squad", "u:sniper"]]);
    expect(at("airpad")![0]![1]).toEqual(["u:scout", "u:wasp", "u:raptor", "u:hornet", "u:mender", "u:condor"]);
    expect(at("tech-lab")).toEqual([["upgrade", ["r:turret", "r:sam-site", "r:radar"]]]);
    expect(at("gantry")).toEqual([["train", ["u:goliath"]]]);
  });

  it("a Turret, a SAM Site, a Radar and a Recycler offer their own upgrade", () => {
    const { w } = base();
    for (const k of ["turret", "sam-site", "radar", "recycler"] as const)
      expect(pages(w, sel(spawnBuilding(w, k, "blue", 20, 20)))).toEqual([["upgrade", [`r:${k}`]]]);
  });

  it("not a site, a Depot, an enemy's building, nor ordinary units", () => {
    const { w } = base();
    const site = spawnBuilding(w, "fab-plant", "blue", 20, 20);
    site.site = { built: 0, placed: 0 };
    expect(pages(w, sel(site))).toBeNull();
    expect(pages(w, sel(spawnBuilding(w, "depot", "blue", 24, 20)))).toBeNull();
    expect(pages(w, sel(hqOf(w, "red")!))).toBeNull();
    expect(pages(w, sel(null, [spawnUnit(w, "stinger", "blue", 20, 24)]))).toBeNull();
  });

  it("an anchored Goliath trains squads and builds outposts; a walking one only builds, and only with no HQ", () => {
    const { w, hq } = base();
    const g = spawnUnit(w, "goliath", "blue", 20, 24);
    expect(pages(w, sel(null, [g]))).toBeNull();
    g.goliath!.mode = "anchored";
    expect(pages(w, sel(null, [g]))!.map((p) => p[0])).toEqual(["train", "build"]);
    expect(pages(w, sel(null, [g]))![0]![1]).toEqual(["u:trooper", "u:rocket-squad", "u:sniper"]);
    // (in with the army, it's the army that is selected)
    expect(pages(w, sel(null, [g, spawnUnit(w, "stinger", "blue", 20, 26)]))).toBeNull();
    w.buildings.delete(hq.id);
    g.goliath!.mode = "walking";
    expect(pages(w, sel(null, [g]))!.map((p) => p[0])).toEqual(["build"]);
    const n = createMapWorld("riverlands", { mutators: ["nomads"] });
    const ng = [...n.units.values()].find((u) => u.goliath && u.faction === "blue")!;
    ng.goliath!.mode = "anchored";
    expect(menuFor(n, "blue", sel(null, [ng]))!.pages[0]!.keys).toContain("u:harvester");
  });
});

describe("queueStrip: what's going on, at the top of the screen", () => {
  const strip = (w: World, orders: Command[] | null = null) => queueStrip(w, "blue", buildView(w, "blue", orders));
  const brief = (w: World, orders: Command[] | null = null) => strip(w, orders).map((i) => [i.key, i.count]);

  it("always has the HQ, and every kind of factory with nothing to do", () => {
    const { w, hq } = base();
    expect(brief(w)).toEqual([["at:hq", 0]]);
    spawnBuilding(w, "fab-plant", "blue", 20, 20);
    const site = spawnBuilding(w, "airpad", "blue", 24, 20);
    site.site = { built: 0, placed: 0 };
    expect(strip(w).find((i) => i.key === "at:hq")!.ids).toEqual([hq.id]);
    expect(brief(w)).toEqual([["at:hq", 0], ["at:fab-plant", 0], ["site:airpad", 1]]);
  });

  it("adds up a unit kind over every building, furthest along first", () => {
    const { w } = base();
    const a = spawnBuilding(w, "fab-plant", "blue", 20, 20);
    const b = spawnBuilding(w, "fab-plant", "blue", 24, 20);
    a.queue.push({ kind: "stinger", remaining: 60 }, { kind: "lancer", remaining: 110 });
    b.queue.push({ kind: "stinger", remaining: 35 });
    expect(brief(w)).toEqual([["at:hq", 0], ["train:stinger", 2], ["train:lancer", 1]]);
    const s = strip(w).find((i) => i.key === "train:stinger")!;
    expect(s.share).toBeCloseTo(0.5);
    expect(s.ids).toEqual([b.id, a.id]);
    expect(strip(w).find((i) => i.key === "train:lancer")!.share).toBe(0); // (waiting behind the Stinger)
    // an order still on its way counts
    expect(brief(w, [{ type: "produce", faction: "blue", buildingId: b.id, unit: "stinger" }])).toContainEqual(["train:stinger", 3]);
  });

  it("shows research and building sites, and the factory's own chip only while one is free", () => {
    const { w } = base();
    const fab = spawnBuilding(w, "fab-plant", "blue", 20, 20);
    startResearch(w, "blue", fab.id, "stinger");
    fab.research!.remaining = 150;
    for (const x of [24, 28]) {
      const t = spawnBuilding(w, "turret", "blue", x, 20);
      t.site = { built: x === 24 ? 40 : 0, placed: 0 };
    }
    expect(brief(w)).toEqual([["at:hq", 0], ["research:stinger", 1], ["site:turret", 2]]);
    expect(strip(w).map((i) => i.share)).toEqual([null, 0.5, 0.5]);
    const free = spawnBuilding(w, "fab-plant", "blue", 32, 20);
    expect(strip(w).find((i) => i.key === "at:fab-plant")!.ids).toEqual([free.id]);
  });

  it("shows a Recycler's research", () => {
    const { w } = base();
    const r = spawnBuilding(w, "recycler", "blue", 20, 20);
    expect(brief(w)).toEqual([["at:hq", 0]]);
    expect(startResearch(w, "blue", r.id, "recycler")).toBe(true);
    expect(strip(w).map((i) => [i.key, i.kind, i.ids])).toEqual([["at:hq", "hq", [hqOf(w, "blue")!.id]], ["research:recycler", "recycler", [r.id]]]);
  });

  it("an anchored Goliath's squads, and its own chip when there's no HQ", () => {
    const { w, hq } = base();
    const g = spawnUnit(w, "goliath", "blue", 20, 24);
    g.goliath!.mode = "anchored";
    g.goliath!.queue.push({ kind: "trooper", remaining: 30 });
    expect(strip(w).find((i) => i.key === "train:trooper")!.ids).toEqual([g.id]);
    w.buildings.delete(hq.id);
    expect(brief(w)[0]).toEqual(["at:goliath", 0]);
  });
});

describe("rally points and closing the menu", () => {
  function fab() {
    const { w } = base();
    const b = spawnBuilding(w, "fab-plant", "blue", 20, 20);
    const c = new Controller(w);
    c.selectBuilding(b.id);
    return { w, b, c };
  }

  it("a tap on the ground closes the menu and leaves the rally point be", () => {
    const { c } = fab();
    c.tapWorld(26.5, 26.5, { kind: "ground" });
    expect(c.selectedBuilding).toBeNull();
    expect(c.drainCommands()).toEqual([]);
  });

  it("⚑ Rally arms one tap, and a right-click needs no arming; the menu stays", () => {
    const { b, c } = fab();
    const rally = (x: number, y: number) => ({ type: "rally", faction: "blue", buildingId: b.id, x, y });
    c.rallying = true;
    c.tapWorld(26.5, 26.5, { kind: "ground" });
    expect(c.drainCommands()).toEqual([rally(26.5, 26.5)]);
    expect([c.rallying, c.selectedBuilding, c.lastFeedback?.kind]).toEqual([false, b.id, "rally"]);
    expect(c.rallyAt(27.5, 26.5)).toBe(true);
    expect(c.drainCommands()).toEqual([rally(27.5, 26.5)]);
    c.clearSelection();
    expect(c.rallyAt(27.5, 26.5)).toBe(false);
  });

  it("arming goes with the selection", () => {
    const { w, c } = fab();
    c.rallying = true;
    c.selectBuilding(hqOf(w, "blue")!.id);
    expect(c.rallying).toBe(false);
    c.rallying = true;
    c.clearSelection();
    expect(c.rallying).toBe(false);
  });
});

describe("getting from troops to a building", () => {
  function army() {
    const { w, hq } = base();
    const c = new Controller(w);
    const u = spawnUnit(w, "stinger", "blue", 20, 20);
    c.selectUnits([u.id]);
    return { c, hq, u };
  }

  it("a tap on our own building selects it, whatever was selected", () => {
    const { c, hq } = army();
    c.tapWorld(hq.tx + 1.5, hq.ty + 1.5, { kind: "ownBuilding", id: hq.id });
    expect([c.selectedBuilding, c.selectedUnits.size]).toEqual([hq.id, 0]);
    expect(c.drainCommands()).toEqual([]);
  });

  it("with Move only armed it still sends the troops there", () => {
    const { c, hq, u } = army();
    c.forceMove = true;
    c.tapWorld(hq.tx + 1.5, hq.ty + 1.5, { kind: "ownBuilding", id: hq.id });
    expect(c.drainCommands()).toEqual([{ type: "move", faction: "blue", unitIds: [u.id], x: hq.tx + 1.5, y: hq.ty + 1.5 }]);
    expect(c.selectedUnits.has(u.id)).toBe(true);
  });

  it("a unit beside our building only takes the taps that land on it", () => {
    const hq = { kind: "ownBuilding", id: 1 } as const;
    const ours = { kind: "ownUnit", id: 2 } as const;
    const theirs = { kind: "enemy", id: 3, targetsAir: false } as const;
    // (d: px from the unit's middle; body: its drawn radius, px)
    expect(nearerHit({ hit: ours, d: 18, body: 6 }, hq)).toBe(hq);
    expect(nearerHit({ hit: ours, d: 10, body: 6 }, hq)).toBe(ours);
    expect(nearerHit({ hit: ours, d: 18, body: 20 }, hq)).toBe(ours);
    // on open ground the finger's slop stands, and an enemy at our walls is always the target
    expect(nearerHit({ hit: ours, d: 18, body: 6 }, null)).toBe(ours);
    expect(nearerHit({ hit: theirs, d: 18, body: 6 }, hq)).toBe(theirs);
    expect(nearerHit(null, hq)).toBe(hq);
    expect(nearerHit(null, null)).toEqual({ kind: "ground" });
  });
});

describe("the selected building's panel", () => {
  it("says why a research has stopped", () => {
    const { w } = base();
    const fab = spawnBuilding(w, "fab-plant", "blue", 20, 20);
    expect(researchPaused(w, fab)).toBeNull();
    startResearch(w, "blue", fab.id, "stinger");
    expect(researchPaused(w, fab)).toBeNull();
    w.powers.stunned.set(fab.id, w.tick + 50);
    expect(researchPaused(w, fab)).toBe("Paused: EMP");
    w.powers.stunned.clear();
    fab.research!.level = 3;
    expect(researchPaused(w, fab)).toBe("Paused: needs a Tech Lab");
    spawnBuilding(w, "tech-lab", "blue", 24, 20);
    expect(researchPaused(w, fab)).toBeNull();
  });

  it("sells for what it says: its share, its queue and its research", () => {
    const { w } = base();
    const fab = spawnBuilding(w, "fab-plant", "blue", 20, 20);
    fab.queue.push({ kind: "stinger", remaining: 70 });
    startResearch(w, "blue", fab.id, "lancer");
    const says = sellValue(fab);
    expect(says).toBe(150 + 150 + 425);
    const before = w.factions.blue.scrap;
    step(w, [{ type: "sell", faction: "blue", buildingId: fab.id }]);
    expect(w.factions.blue.scrap - before).toBeGreaterThanOrEqual(says);
    expect(w.factions.blue.scrap - before).toBeLessThan(says + 1);
  });
});

import { describe, expect, it } from "vitest";
import { siteNote, tabForBuilding, trackName, upgradeButton } from "../src/ui/hud";
import { IdleWatch, ADVISOR } from "../src/game/advisor";
import { buildView, pickProducer } from "../src/game/controller";
import { startResearch } from "../src/sim/upgrades";
import { createSkirmishWorld } from "../src/sim/map";
import { tickFog } from "../src/sim/fog";
import { hqOf, spawnBuilding, spawnUnit } from "../src/sim/world";
import { CommandUi } from "../src/ui/command";

// Selecting a building opens the build-bar tab of the units it trains.
describe("tabForBuilding", () => {
  it("opens Vehicles, Aircraft or Infantry for a finished Fab Plant, Airpad or Assembly Bay", () => {
    const w = createSkirmishWorld();
    expect(tabForBuilding(spawnBuilding(w, "fab-plant", "blue", 20, 20))).toBe("ground");
    expect(tabForBuilding(spawnBuilding(w, "airpad", "blue", 24, 20))).toBe("air");
    expect(tabForBuilding(spawnBuilding(w, "assembly-bay", "blue", 28, 20))).toBe("infantry");
  });

  it("leaves the tab alone for a site, the HQ and buildings that train nothing", () => {
    const w = createSkirmishWorld();
    const site = spawnBuilding(w, "fab-plant", "blue", 20, 20);
    site.site = { built: 0, placed: 0 };
    expect(tabForBuilding(site)).toBeNull();
    expect(tabForBuilding(hqOf(w, "blue")!)).toBeNull();
    expect(tabForBuilding(spawnBuilding(w, "turret", "blue", 24, 20))).toBeNull();
  });
});

describe("siteNote", () => {
  it("says how far a worked site is, and where a waiting one stands in line", () => {
    expect(siteNote({ share: 0.427, inLine: 0 })).toBe("Building 42%");
    expect(siteNote({ share: 0, inLine: 1 })).toBe("Waiting for a crew · next in line");
    expect(siteNote({ share: 0, inLine: 2 })).toBe("Waiting for a crew · 2nd in line");
    expect(siteNote({ share: 0, inLine: 3 })).toBe("Waiting for a crew · 3rd in line");
  });
});

describe("upgradeButton", () => {
  function lab() {
    const w = createSkirmishWorld();
    w.factions.blue.scrap = 5000;
    const fab = spawnBuilding(w, "fab-plant", "blue", 20, 20);
    const button = (t: Parameters<typeof upgradeButton>[2], orders: Parameters<typeof buildView>[2] = null) =>
      upgradeButton(w, "blue", t, buildView(w, "blue", orders));
    return { w, fab, button };
  }

  it("offers the next level and its price", () => {
    const { w, button } = lab();
    expect(button("stinger")).toEqual({ level: 0, next: 1, cost: 225, why: null, share: null });
    w.factions.blue.upgrades.stinger = 1;
    expect(button("stinger")).toEqual({ level: 1, next: 2, cost: 375, why: null, share: null });
    w.factions.blue.upgrades.stinger = 3;
    expect(button("stinger")).toEqual({ level: 3, next: null, cost: null, why: "Max level", share: null });
  });

  it("says what is missing, and how far a research has got", () => {
    const { w, fab, button } = lab();
    expect(button("wasp").why).toBe("Needs an Airpad");
    startResearch(w, "blue", fab.id, "stinger");
    fab.research!.remaining = 150;
    expect(button("stinger")).toMatchObject({ next: 1, why: "Already researching", share: 0.5 });
    // its one Fab Plant is taken
    expect(button("lancer").why).toBe("Busy");
    spawnBuilding(w, "fab-plant", "blue", 24, 20);
    expect(button("lancer").why).toBeNull();
  });

  it("counts an order still on its way", () => {
    const { fab, button } = lab();
    const order = { type: "research" as const, faction: "blue" as const, buildingId: fab.id, track: "stinger" as const };
    expect(button("stinger", [order]).why).toBe("Already researching");
    expect(button("lancer", [order]).why).toBe("Busy");
  });

  it("names every track", () => {
    expect([trackName("stinger"), trackName("sam-site"), trackName("crews")]).toEqual(["Stinger", "SAM Site", "Construction Crews"]);
  });
});

describe("a factory researching", () => {
  it("isn't idle, and new units go to another one first", () => {
    const w = createSkirmishWorld();
    w.factions.blue.scrap = 5000;
    const fab = spawnBuilding(w, "fab-plant", "blue", 20, 20);
    startResearch(w, "blue", fab.id, "stinger");
    const idle = new IdleWatch(w, "blue");
    idle.update(0);
    expect(idle.update(ADVISOR.idleS + 1).ground).toBe(false);
    const fab2 = spawnBuilding(w, "fab-plant", "blue", 24, 20);
    expect(pickProducer(w, "stinger", new Set())!.id).toBe(fab2.id);
    fab2.queue.push({ kind: "stinger", remaining: 70 });
    expect(pickProducer(w, "stinger", new Set())!.id).toBe(fab2.id);
    fab2.site = { built: 0, placed: 0 };
    expect(pickProducer(w, "stinger", new Set())!.id).toBe(fab.id);
  });
});

describe("the counter glow (src/ui/command.ts)", () => {
  it("leaves the upgrade buttons alone: it's about what to build", () => {
    const w = createSkirmishWorld();
    const hq = hqOf(w, "blue")!;
    spawnBuilding(w, "tech-lab", "blue", hq.tx + 5, hq.ty - 4);
    for (let i = 0; i < 2; i++) {
      spawnUnit(w, "trooper", "red", hq.tx + 4 + i, hq.ty - 1);
      spawnUnit(w, "wasp", "red", hq.tx + 4 + i, hq.ty - 2);
    }
    tickFog(w);
    /** The keys lit in a build bar showing `keys`. */
    const lit = (keys: string[]) => {
      const btns = keys.map((key) => {
        const cls = new Set<string>();
        return { dataset: { key }, cls, classList: { toggle: (c: string, on: boolean) => (on ? cls.add(c) : cls.delete(c)), contains: (c: string) => cls.has(c) } };
      });
      const not = (sel: string) => /:not\(\[data-key\^="(\w+:)"\]\)/.exec(sel)?.[1];
      const root = { querySelectorAll: (sel: string) => btns.filter((b) => !not(sel) || !b.dataset.key.startsWith(not(sel)!)), querySelector: () => null };
      const ui = new CommandUi({ root, world: w, ctrl: {}, spectator: true } as never) as unknown as { intel: { update(t: number): void }; badges(now: number): void };
      ui.intel.update(0);
      ui.badges(0);
      return btns.filter((b) => b.cls.has("counter")).map((b) => b.dataset.key);
    };
    expect(lit(["b:turret", "b:sam-site"]).length).toBeGreaterThan(0);
    expect(lit(["r:crews", "r:turret", "r:sam-site", "r:radar"])).toEqual([]);
    expect(lit(["r:harvester", "r:stinger", "r:flak-crawler", "r:mortar"])).toEqual([]);
  });
});

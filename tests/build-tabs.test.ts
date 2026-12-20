import { describe, expect, it } from "vitest";
import { hqBrings, researchedNote, siteNote, trackName, upgradeButton } from "../src/ui/hud";
import { IdleWatch, ADVISOR } from "../src/game/advisor";
import { buildView, pickProducer } from "../src/game/controller";
import { startResearch } from "../src/sim/upgrades";
import { createSkirmishWorld } from "../src/sim/map";
import { createMapWorld } from "../src/sim/maps";
import { tickFog } from "../src/sim/fog";
import { hqOf, spawnBuilding, spawnUnit } from "../src/sim/world";
import { CommandUi } from "../src/ui/command";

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
    expect(button("stinger")).toEqual({ level: 1, next: 2, cost: 375, why: "Needs HQ Lv 2", share: null });
    // (the HQ starts at Lv 1)
    expect(button("hq")).toEqual({ level: 1, next: 2, cost: 400, why: null, share: null });
    w.factions.blue.upgrades.hq = 1;
    expect(button("stinger")).toEqual({ level: 1, next: 2, cost: 375, why: null, share: null });
    expect(button("hq")).toEqual({ level: 2, next: 3, cost: 900, why: "Needs a Tech Lab", share: null });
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

  it("says what an HQ level brings, and what it unlocked", () => {
    expect(hqBrings(2)).toEqual(["the Tech Lab", "Lv 2 upgrades", "room for 35 troops and 5 Harvesters", "2 building sites at once", "buildings 30% tougher"]);
    expect(hqBrings(3)).toEqual(["the Gantry", "Lv 3 upgrades", "room for 60 troops and 7 Harvesters", "3 building sites at once", "buildings 60% tougher"]);
    expect(researchedNote("hq", 1)).toBe("HQ Lv 2: the Tech Lab and Lv 2 upgrades unlocked");
    expect(researchedNote("stinger", 2)).toBe("Research complete: Stinger Lv 2");
    // on an island map; with no Gantry to unlock; and in an op, where nothing was locked
    expect(hqBrings(3, createMapWorld("archipelago"), "blue")[4]).toBe("buildings 20% tougher");
    expect(hqBrings(2, createMapWorld("riverlands", { mutators: ["ludicrous"] }), "blue")).toContain("room for 70 troops and 5 Harvesters");
    const air = createMapWorld("riverlands", { mutators: ["airwar"] });
    expect(hqBrings(3, air, "blue")).toEqual(["Lv 3 upgrades", "room for 60 troops and 7 Harvesters", "3 building sites at once", "buildings 60% tougher"]);
    expect(researchedNote("hq", 2, air, "blue")).toBe("HQ Lv 3: Lv 3 upgrades unlocked");
    const op = createMapWorld("frostbite", { op: "iron-tide" });
    expect(hqBrings(2, op, "blue")).toEqual(["2 building sites at once", "buildings 30% tougher"]);
    expect(researchedNote("hq", 1, op, "blue")).toBe("HQ Lv 2: 2 building sites at once, buildings 30% tougher");
  });

  it("names every track", () => {
    expect([trackName("stinger"), trackName("sam-site"), trackName("hq")]).toEqual(["Stinger", "SAM Site", "HQ"]);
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
      const ui = new CommandUi({ root, world: w, ctrl: {}, spectator: true } as never) as unknown as { intel: { update(t: number): void }; badges(now: number): void; advice: { counter: Set<string> } };
      ui.intel.update(0);
      ui.badges(0);
      // (and the queue strip's ⚔: the HQ has the defences)
      expect(ui.advice.counter.has("hq")).toBe(true);
      return btns.filter((b) => b.cls.has("counter")).map((b) => b.dataset.key);
    };
    expect(lit(["b:turret", "b:sam-site"]).length).toBeGreaterThan(0);
    expect(lit(["r:hq", "r:turret", "r:sam-site", "r:radar"])).toEqual([]);
    expect(lit(["r:harvester", "r:stinger", "r:flak-crawler", "r:mortar"])).toEqual([]);
  });
});

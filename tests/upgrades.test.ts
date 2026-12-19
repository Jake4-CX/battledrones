import { describe, expect, it } from "vitest";
import { worldHash } from "../src/sim/checksum";
import { createSkirmishWorld } from "../src/sim/map";
import {
  TRACKS, carryOf, damageBonus, levelOf, maxLevel, mineRateOf, repairMult, researchTicks, researchedAt, sightBonus, speedMult,
  toughness, trackCost, trackOf
} from "../src/sim/upgrades";
import { hqOf } from "../src/sim/world";

describe("the track table", () => {
  it("has every unit kind but the Goliath, plus the building tracks, once each", () => {
    expect(TRACKS.length).toBe(19);
    expect(new Set(TRACKS).size).toBe(19);
    expect(TRACKS).not.toContain("goliath");
    expect(TRACKS.slice(-4)).toEqual(["turret", "sam-site", "radar", "crews"]);
    expect(trackOf("goliath")).toBeNull();
    expect(trackOf("hq")).toBeNull();
    expect(trackOf("fab-plant")).toBeNull();
    expect(trackOf("stinger")).toBe("stinger");
    expect(trackOf("sam-site")).toBe("sam-site");
    expect(maxLevel("crews")).toBe(2);
    expect(maxLevel("sniper")).toBe(3);
  });

  it("prices a level at the kind's cost × (n + 0.5), to the nearest 25; the Radar and Crews have their own", () => {
    const prices = (t: Parameters<typeof trackCost>[0]) => Array.from({ length: maxLevel(t) }, (_, i) => trackCost(t, i + 1));
    expect(prices("stinger")).toEqual([225, 375, 525]);
    expect(prices("trooper")).toEqual([150, 250, 350]);
    expect(prices("mastodon")).toEqual([725, 1200, 1675]);
    expect(trackCost("turret", 1)).toBe(350);
    expect(prices("radar")).toEqual([200, 350, 500]);
    expect(prices("crews")).toEqual([400, 700]);
  });

  it("takes 30, 40 and 50 seconds", () => {
    expect([1, 2, 3].map(researchTicks)).toEqual([300, 400, 500]);
  });

  it("is researched where the unit is trained; defences at the Tech Lab, Crews at the HQ", () => {
    expect(researchedAt("stinger")).toBe("fab-plant");
    expect(researchedAt("wasp")).toBe("airpad");
    expect(researchedAt("trooper")).toBe("assembly-bay");
    expect(researchedAt("harvester")).toBe("hq");
    expect(researchedAt("crews")).toBe("hq");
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
    hqOf(c, "blue")!.research = { track: "crews", level: 1, remaining: 10 };
    const d = createSkirmishWorld();
    d.factions.red.upgrades.stinger = 1;
    const hashes = [base, ...[a, b, c, d].map(worldHash)];
    expect(new Set(hashes).size).toBe(5);
  });
});

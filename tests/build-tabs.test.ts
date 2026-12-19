import { describe, expect, it } from "vitest";
import { siteNote, tabForBuilding } from "../src/ui/hud";
import { createSkirmishWorld } from "../src/sim/map";
import { hqOf, spawnBuilding } from "../src/sim/world";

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

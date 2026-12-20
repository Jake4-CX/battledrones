import { describe, expect, it } from "vitest";
import { createSkirmishWorld } from "../src/sim/map";
import type { Building } from "../src/sim/types";
import { hqOf, spawnBuilding } from "../src/sim/world";
import { MENU_KEYS, keyLabel, menuSlot, nextFactory, nextPage } from "../src/ui/hotkeys";
import { keepsTab, menuFor } from "../src/ui/menus";

describe("the menu's keys", () => {
  it("go by position, five to a row, and leave the camera's W A S D alone", () => {
    expect(MENU_KEYS.map((_, i) => keyLabel(i)).join("")).toBe("QERTFZXCVB");
    for (const c of ["KeyW", "KeyA", "KeyS", "KeyD", "KeyG", "KeyU", "KeyJ", "KeyP", "Space"]) expect(menuSlot(c)).toBe(-1);
    expect(menuSlot("KeyQ")).toBe(0);
    expect(menuSlot("KeyB")).toBe(9);
  });

  it("reach every button of every menu", () => {
    const w = createSkirmishWorld();
    const all = [hqOf(w, "blue")!, ...(["fab-plant", "airpad", "assembly-bay", "tech-lab", "gantry", "turret", "recycler"] as const).map((k) => spawnBuilding(w, k, "blue", 20, 20))];
    for (const b of all)
      for (const p of menuFor(w, "blue", { building: b.id, units: new Set() })!.pages) expect(p.keys.length).toBeLessThanOrEqual(MENU_KEYS.length);
  });

  it("Tab goes round the menu's tabs, both ways", () => {
    const pages = [{ id: "build" as const, keys: [] }, { id: "train" as const, keys: [] }, { id: "upgrade" as const, keys: [] }];
    expect(nextPage(pages, "build", false)).toBe("train");
    expect(nextPage(pages, "upgrade", false)).toBe("build");
    expect(nextPage(pages, "build", true)).toBe("upgrade");
    expect(nextPage([pages[0]!], "build", false)).toBe("build");
  });
});

describe("which tab a menu opens on", () => {
  const menu = (id: string) => ({ id, pages: [] });
  it("adding a building, or taking one out, keeps the tab; another building starts on its first", () => {
    expect(keepsTab(menu("b1"), menu("b2"), new Set([1, 2]), new Set([2]))).toBe(true);
    expect(keepsTab(menu("b1"), menu("b1"), new Set([1]), new Set([1, 2]))).toBe(true);
    expect(keepsTab(menu("b1"), menu("b2"), new Set([1]), new Set([2]))).toBe(false);
  });
  it("so does one watched going up: it had no menu till it finished", () => {
    expect(keepsTab(null, menu("b1"), new Set([1]), new Set([1]))).toBe(false);
  });
});

describe("N: the next factory", () => {
  const world = () => {
    const w = createSkirmishWorld();
    const air = spawnBuilding(w, "airpad", "blue", 20, 20);
    const fab1 = spawnBuilding(w, "fab-plant", "blue", 24, 20);
    const fab2 = spawnBuilding(w, "fab-plant", "blue", 28, 20);
    spawnBuilding(w, "depot", "blue", 32, 20);
    spawnBuilding(w, "fab-plant", "red", 40, 20);
    const site = spawnBuilding(w, "fab-plant", "blue", 24, 26);
    site.site = { built: 0, placed: 0 };
    return { w, order: [fab1, fab2, air] };
  };
  const none = () => false;

  it("kind by kind, round and round, only ours that are finished and train", () => {
    const { w, order } = world();
    let at: number | null = null;
    const seen: number[] = [];
    for (let i = 0; i < 4; i++) seen.push((at = nextFactory(w, "blue", at, false, none)!));
    expect(seen).toEqual([order[0], order[1], order[2], order[0]].map((b) => (b as Building).id));
    expect(nextFactory(w, "blue", order[0]!.id, true, none)).toBe(order[2]!.id);
    expect(nextFactory(w, "blue", null, true, none)).toBe(order[2]!.id);
  });

  it("from a building that isn't one, the first; skips one being sold; none, null", () => {
    const { w, order } = world();
    expect(nextFactory(w, "blue", hqOf(w, "blue")!.id, false, none)).toBe(order[0]!.id);
    expect(nextFactory(w, "blue", null, false, (id) => id === order[0]!.id)).toBe(order[1]!.id);
    expect(nextFactory(createSkirmishWorld(), "blue", null, false, none)).toBeNull();
  });
});

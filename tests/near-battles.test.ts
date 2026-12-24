/** Battles play out the same whether units look only at who is near or at everybody (SPEED.md "Kept true"). */
import { afterEach, describe, expect, it } from "vitest";
import { findTarget } from "../src/sim/combat";
import { MAPS } from "../src/sim/maps";
import { moveUnitToward } from "../src/sim/movement";
import type { MutatorId } from "../src/sim/rules";
import { NEAR, closeNear, openNear, unitsNear } from "../src/sim/near";
import { step } from "../src/sim/sim";
import type { UnitKind, World } from "../src/sim/types";
import { createWorld, spawnBuilding, spawnUnit } from "../src/sim/world";
import { crowd, everything, play } from "../tools/lab/crowd";

afterEach(() => {
  closeNear();
  NEAR.on = true;
});

/** Everything that happened, and everything as it stands at the end. */
function story(on: boolean, map: string, perSide: number, steps: number, o: Parameters<typeof crowd>[2] = {}): string[] {
  NEAR.on = on;
  const c = crowd(map, perSide, o);
  const told: string[] = [];
  play(c, steps, (w) => {
    told.push(JSON.stringify(w.fx));
    if (w.tick % 100 === 0) told.push(everything(c));
  });
  return [...told, everything(c)];
}
function same(map: string, perSide: number, steps: number, o: Parameters<typeof crowd>[2] = {}): void {
  const near = story(true, map, perSide, steps, o), all = story(false, map, perSide, steps, o);
  const first = near.findIndex((x, i) => x !== all[i]);
  expect(first, `they part at line ${first}`).toBe(-1);
  expect(near.length).toBe(all.length);
}

describe("a crowded battle is the same to the last bit", () => {
  it.each(MAPS.filter((m) => m.id !== "continent").map((m) => m.id))("on %s", (map) => same(map, 45, 400), 60_000);
  it("on continent", () => same("continent", 60, 300), 60_000);

  it.each<[string, UnitKind[], MutatorId[]]>([
    ["squads under the wheels of vehicles", ["trooper", "mastodon", "rocket-squad", "lancer", "sniper"], []],
    ["aircraft alone", ["wasp", "raptor", "hornet", "scout"], []],
    ["Goliaths among their own", ["goliath", "trooper", "mender"], []],
    ["infantry only", ["trooper", "sniper", "rocket-squad"], ["infantrywar"]]
  ])("%s", (_what, army, mutators) => same("blackwood", 60, 400, { army, mutators }), 60_000);
});

describe("a unit on its way", () => {
  it.each<UnitKind>(["stinger", "wasp", "trooper"])("is found where it is now (%s)", (kind) => {
    const w = createWorld(40, 40);
    const u = spawnUnit(w, kind, "blue", 3.5, 5.5);
    openNear(w);
    for (let i = 0; i < 80; i++) {
      moveUnitToward(w, u, 30.5, 25.5);
      expect([...unitsNear(w, u.x, u.y, 0)]).toContain(u);
    }
    expect(u.x).toBeGreaterThan(8);
  });
});

describe("piled up, and thrown about", () => {
  // (a dug-in Goliath throws whoever stands in it clear in one go, farther than the lookup has to spare: it must
  // be told, and whoever is thrown must look round again where they land)
  const pile = (seed: number, on: boolean, n: number, span: number): string => {
    NEAR.on = on;
    let s = seed;
    const roll = () => (s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff) / 0x7fffffff;
    const w = createWorld(24, 24);
    for (let i = 0; i < n; i++) {
      const kind = roll() < 0.35 ? "goliath" : (["trooper", "stinger", "sniper", "mastodon"] as const)[Math.floor(roll() * 4)]!;
      const u = spawnUnit(w, kind, "blue", 6 + roll() * span, 6 + roll() * span);
      if (u.goliath && roll() < 0.8) u.goliath.mode = "anchored";
    }
    step(w, []);
    step(w, []);
    expect(w.tick).toBe(2);
    return JSON.stringify([...w.units.values()].map((u) => [u.id, u.x, u.y]));
  };
  it.each([[120, 9], [60, 6]])("%i of them in %i tiles all end up in the same places", (n, span) => {
    for (let seed = 1; seed <= 200; seed++) expect(pile(seed, true, n, span), `pile ${seed}`).toBe(pile(seed, false, n, span));
  });
});

describe("the work a step takes", () => {
  // (counted, not timed: a busy computer can't make it fail. It goes up when a rule that looks round
  // for every unit goes through the whole army again)
  it("a unit looks at those round it, not at the whole army", () => {
    const c = crowd("continent", 100);
    let units = 0;
    NEAR.looked = 0;
    play(c, 200, (w) => void (units += w.units.size));
    expect(units / 200).toBeGreaterThan(300);
    // (58 when this was written; 845 going through everybody)
    expect(NEAR.looked / units).toBeGreaterThan(1);
    expect(NEAR.looked / units).toBeLessThan(90);
  });
});

describe("ties fall as they always did", () => {
  const both = (w: World, look: () => unknown) => {
    openNear(w);
    const near = look();
    closeNear();
    expect(near).toEqual(look());
    return near;
  };
  it("the first in the world's order is the target, whichever square it stands in", () => {
    const w = createWorld(40, 40);
    const spots = [[17, 20], [23, 20], [20, 17], [20, 23]] as const;
    const four = spots.map(([x, y]) => spawnUnit(w, "stinger", "red", x, y));
    const look = () => findTarget(w, "blue", "both", 20, 20, 9)?.id;
    expect(both(w, look)).toBe(four[0]!.id);
    // (put back into the world: last now, though its number is the lowest)
    w.units.delete(four[0]!.id);
    w.units.set(four[0]!.id, four[0]!);
    expect(both(w, look)).toBe(four[1]!.id);
  });
  it("a unit before a building as near", () => {
    const w = createWorld(40, 40);
    const b = spawnBuilding(w, "turret", "red", 22, 19);
    const u = spawnUnit(w, "stinger", "red", 17, 20);
    const got = both(w, () => findTarget(w, "blue", "both", 20, 20, 9)?.id);
    expect([b.id, u.id]).toContain(got);
  });
});

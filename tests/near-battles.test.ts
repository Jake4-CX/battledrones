/** Battles play out the same whether units look only at who is near or at everybody (SPEED.md "Kept true"). */
import { afterEach, describe, expect, it } from "vitest";
import { BUILDINGS, UNITS } from "../src/sim/balance";
import { areaBlast, findTarget, tickCombat } from "../src/sim/combat";
import { concealedFrom } from "../src/sim/infantry";
import { MAPS } from "../src/sim/maps";
import { moveUnitToward, tickMovement } from "../src/sim/movement";
import type { MutatorId } from "../src/sim/rules";
import { NEAR, closeNear, openNear, unitsNear } from "../src/sim/near";
import { step } from "../src/sim/sim";
import { Terrain, type BuildingKind, type UnitKind, type World } from "../src/sim/types";
import { createWorld, setTerrain, spawnBuilding, spawnUnit } from "../src/sim/world";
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

// (the crowds above hardly ever do these: each is made to happen here, and counted, so that it can't go untested)
describe("what big battles seldom do", () => {
  /** Even numbers from 0 to 1, the same for the same seed. */
  const dice = (seed: number) => {
    let s = seed * 7919;
    return () => (s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff) / 0x7fffffff;
  };
  const standing = (w: World): string => JSON.stringify([[...w.units.values()], [...w.buildings.values()].map((b) => [b.id, b.hp])]);
  const open = (on: boolean, w: World) => (on ? openNear(w) : closeNear());

  it("Mastodons drive over squads", () => {
    let crushed = 0;
    const drive = (seed: number, on: boolean): string => {
      NEAR.on = on;
      const roll = dice(seed), w = createWorld(32, 32);
      for (let i = 0; i < 4; i++) spawnUnit(w, "mastodon", "blue", 3 + roll() * 3, 6 + i * 5 + roll()).order = { type: "move", x: 28, y: 6 + i * 5 };
      for (let i = 0; i < 40; i++) spawnUnit(w, i % 2 ? "trooper" : "rocket-squad", "red", 9 + roll() * 12, 4 + roll() * 20);
      const told: string[] = [];
      for (let i = 0; i < 60; i++) {
        step(w, []);
        const at = w.fx.filter((e) => e.type === "crush");
        crushed += at.length;
        told.push(JSON.stringify(at));
      }
      return told.join() + standing(w);
    };
    for (let seed = 1; seed <= 15; seed++) expect(drive(seed, true), `drive ${seed}`).toBe(drive(seed, false));
    expect(crushed).toBeGreaterThan(100);
  });

  it("Menders repair buildings, from any side of them", () => {
    let mended = 0;
    for (let seed = 1; seed <= 60; seed++) {
      const mend = (on: boolean): string => {
        NEAR.on = on;
        const roll = dice(seed), w = createWorld(28, 28);
        const all = (["hq", "fab-plant", "turret"] as const).map((kind, i) => spawnBuilding(w, kind, "blue", 3 + i * 8, 4 + Math.floor(roll() * 16)));
        for (const b of all) b.hp *= 0.2 + roll() * 0.5;
        for (let i = 0; i < 6; i++) spawnUnit(w, "mender", "blue", 1 + roll() * 26, 1 + roll() * 26);
        const before = all.map((b) => b.hp);
        for (let i = 0; i < 10; i++) step(w, []);
        mended += all.filter((b, i) => b.hp > before[i]!).length;
        return standing(w);
      };
      expect(mend(true), `seed ${seed}`).toBe(mend(false));
    }
    expect(mended).toBeGreaterThan(60);
  });

  it("a blast reaches buildings, by their nearest wall", () => {
    let hurt = 0;
    for (let seed = 1; seed <= 300; seed++) {
      const blast = (on: boolean): string => {
        const roll = dice(seed), w = createWorld(28, 28);
        const all = (["hq", "fab-plant", "turret"] as const).map((kind, i) => spawnBuilding(w, kind, "red", 3 + i * 8, 4 + Math.floor(roll() * 16)));
        const before = all.map((b) => b.hp);
        open(on, w);
        for (let i = 0; i < 6; i++) areaBlast(w, "blue", roll() * 28, roll() * 28, 0.5 + roll() * 4, 20, "explosive", "both", 0);
        closeNear();
        hurt += all.filter((b, i) => b.hp < before[i]!).length;
        return standing(w);
      };
      expect(blast(true), `seed ${seed}`).toBe(blast(false));
    }
    expect(hurt).toBeGreaterThan(200);
  });

  it("snipers in the woods are found, by units and by buildings alone", () => {
    const kinds = Object.keys(UNITS) as UnitKind[], houses = Object.keys(BUILDINGS) as BuildingKind[];
    let hidden = 0, byUnit = 0, byHouse = 0;
    for (let seed = 1; seed <= 400; seed++) {
      const roll = dice(seed), w = createWorld(28, 28);
      w.tick = 5000;
      for (let y = 0; y < 28; y++) for (let x = 0; x < 28; x++) if (roll() < 0.7) setTerrain(w, x, y, Terrain.Forest);
      for (let i = 0; i < 4; i++) spawnBuilding(w, houses[Math.floor(roll() * houses.length)]!, roll() < 0.5 ? "red" : "blue", Math.floor(roll() * 24), Math.floor(roll() * 24));
      for (let i = 0; i < 12; i++) spawnUnit(w, i < 6 ? "sniper" : kinds[Math.floor(roll() * kinds.length)]!, roll() < 0.5 ? "red" : "blue", Math.round(roll() * 56) / 2, roll() * 28);
      const look = () => [...w.units.values()].flatMap((u) => (["red", "blue"] as const).map((f) => concealedFrom(w, f, u)));
      const all = look();
      openNear(w);
      expect(look(), `seed ${seed}`).toEqual(all);
      closeNear();
      // (who finds them: the same again with the buildings gone, and with nobody but the one looked at)
      const houseless = new Map(w.buildings);
      w.buildings.clear();
      const noHouses = look();
      for (const [id, b] of houseless) w.buildings.set(id, b);
      const units = [...w.units.values()];
      const alone = units.flatMap((u) => {
        w.units.clear();
        w.units.set(u.id, u);
        return (["red", "blue"] as const).map((f) => concealedFrom(w, f, u));
      });
      hidden += all.filter(Boolean).length;
      byHouse += all.filter((h, i) => !h && noHouses[i]).length;
      byUnit += all.filter((h, i) => !h && alone[i]).length;
    }
    expect(Math.min(hidden, byHouse, byUnit)).toBeGreaterThan(50);
  });
});

describe("nobody is left with an old lookup", () => {
  it.each<[string, (w: World) => void]>([["combat", (w) => tickCombat(w)], ["movement", (w) => tickMovement(w, new Set())], ["a step", (w) => step(w, [])]])("after %s it is closed", (_what, run) => {
    const w = createWorld(40, 40);
    spawnUnit(w, "stinger", "blue", 3.5, 3.5);
    spawnUnit(w, "stinger", "red", 36.5, 36.5);
    run(w);
    // (closed, it gives everybody, however far off)
    expect([...unitsNear(w, 3.5, 3.5, 1)]).toHaveLength(2);
  });
});

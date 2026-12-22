import { describe, expect, it } from "vitest";
import { ECONOMY, FINAL_ASSAULT, TICK_RATE, TROOPS, UNITS } from "../src/sim/balance";
import { assaultMult, finalAssaultLeft } from "../src/sim/final-assault";
import { MAPS, createMapWorld, mapBansMutator, mapById } from "../src/sim/maps";
import { findPath } from "../src/sim/movement";
import { terrainChunks, terrainPaint } from "../src/game/map-art";
import { finalAssaultNews, finalAssaultPill } from "../src/game/render/final-assault";
import { rulesOf } from "../src/sim/rules";
import { sidesOf } from "../src/sim/sides";
import { step } from "../src/sim/sim";
import { troopLimitAt } from "../src/sim/troops";
import { Terrain, type World } from "../src/sim/types";
import { hqOf, spawnUnit } from "../src/sim/world";

const PAINTED = import.meta.glob("../art/maps/continent.json", { import: "default", eager: true }) as Record<string, { terrain: string[] }>;
const META = import.meta.glob("../public/assets/maps/continent/meta.json", { import: "default", eager: true }) as Record<string, Record<string, number>>;
/** (listed, not loaded) */
const GROUND = Object.keys(import.meta.glob("../public/assets/maps/continent/*.webp", { query: "?url" }));

/** Continent, its own rules and the Final Assault (CONTINENT.md). */
const MIN = 60 * TICK_RATE;
const START = 40 * MIN;

describe("Continent", () => {
  it("is a giant four-player map, just before the Archipelago in the list", () => {
    const def = mapById("continent");
    expect(def).toMatchObject({ id: "continent", size: 250, players: 4, lastStand: false });
    expect(MAPS.at(-2)!.id).toBe("continent");
  });

  it("lets vehicles from every HQ to every other and to every Uplink", () => {
    const w = createMapWorld("continent", { objectives: true });
    const by = (f: "blue" | "red" | "green" | "purple") => {
      const b = hqOf(w, f)!;
      return [b.tx + 1.5 + Math.sign(w.width / 2 - b.tx) * 3, b.ty + 1.5 + Math.sign(w.height / 2 - b.ty) * 3] as const;
    };
    for (const f of sidesOf(w).slice(1)) expect(findPath(w, ...by("blue"), ...by(f))).not.toBeNull();
    expect(w.objectives.uplinks).toHaveLength(5);
    for (const u of w.objectives.uplinks) expect(findPath(w, ...by("blue"), u.x, u.y)).not.toBeNull();
  });

  it("holds 30% of the usual scrap and crystal in every field tile, in whole 256ths", () => {
    const w = createMapWorld("continent");
    const full = { [Terrain.Scrap]: ECONOMY.scrapPerTile, [Terrain.Crystal]: ECONOMY.crystalPerTile } as Record<number, number>;
    let n = 0;
    w.terrain.forEach((t, i) => {
      if (!full[t]) return;
      n++;
      expect(w.scrap[i]).toBe(Math.round(full[t]! * 0.3));
    });
    expect(n).toBeGreaterThan(500);
  });

  it("lets armies be twice as big, and Harvesters no more", () => {
    const w = createMapWorld("continent");
    const usual = createMapWorld("ring-of-fire");
    for (const level of [1, 2, 3]) {
      expect(troopLimitAt(w, level)).toEqual({ army: TROOPS.army[level - 1]! * 2, harvesters: TROOPS.harvesters[level - 1]! });
      expect(troopLimitAt(usual, level).army).toBe(TROOPS.army[level - 1]!);
    }
  });

  it("switches Rich Fields, Ludicrous Fields and Robot Love off, each with its reason", () => {
    const def = mapById("continent");
    for (const id of ["richfields", "ludicrous"] as const) expect(mapBansMutator(def, id)).toBe("Not on Continent: its fields are set so that long matches end");
    expect(mapBansMutator(def, "robotlove")).toBe("Not on Continent: Robot Love needs exactly two sides");
    expect(mapBansMutator(def, "veterans")).toBeNull();
    const w = createMapWorld("continent", { mutators: ["richfields", "ludicrous", "veterans"] });
    expect(rulesOf(w)).toMatchObject({ fieldMult: 0.3, armyMult: 2, digMult: 1, mutators: ["veterans"] });
  });

  it("has its ground painted as it is played, at 20 px a tile: no bigger a picture than the Archipelago's", () => {
    const w = createMapWorld("continent");
    const drawn = Object.values(PAINTED)[0]!;
    expect(drawn.terrain.join("")).toBe(Array.from(w.terrain, (t) => t.toString(36)).join(""));
    const n = terrainChunks("continent", 250);
    expect(Object.values(META)[0]).toEqual({ pxPerTile: 20, chunk: 1000, cols: n, rows: n, width: 5000, height: 5000 });
    expect(terrainPaint("continent")).toEqual({ px: 20, chunk: 1000 });
    expect(drawn).toMatchObject({ px: 20, chunk: 1000 });
    expect(250 * 20).toBeLessThan(mapById("archipelago").size * terrainPaint("archipelago").px);
    const files = Array.from({ length: n * n }, (_, i) => `t_${i % n}_${Math.floor(i / n)}.webp`);
    expect(GROUND.map((f) => f.split("/").pop()).sort()).toEqual([...files, "thumb.webp"].sort());
  });

  it("leaves every other map's fields, armies and rules alone", () => {
    for (const def of MAPS) {
      if (def.id === "continent") continue;
      const r = rulesOf(createMapWorld(def.id));
      expect([def.id, r.fieldMult, r.armyMult, r.finalAssault]).toEqual([def.id, 1, 1, undefined]);
    }
  });
});

describe("the Final Assault", () => {
  const at = (tick: number, map = "continent"): World => Object.assign(createMapWorld(map), { tick });

  it("starts at 40:00 and adds half the usual damage a minute", () => {
    expect(assaultMult(at(0))).toBe(1);
    expect(assaultMult(at(START))).toBe(1);
    expect(assaultMult(at(START + 2 * MIN))).toBe(2);
    expect(assaultMult(at(START + 10 * MIN))).toBe(6);
    expect(finalAssaultLeft(at(START - 90 * TICK_RATE))).toBe(90 * TICK_RATE);
    expect(finalAssaultLeft(at(START + 5))).toBe(0);
  });

  it("is nowhere else", () => {
    const w = at(START + 10 * MIN, "ring-of-fire");
    expect(assaultMult(w)).toBe(1);
    expect(finalAssaultLeft(w)).toBeNull();
  });

  /** What a Stinger does to blue's HQ and to a blue Harvester in ten seconds from `tick`. */
  const hurt = (tick: number) => {
    const w = at(tick);
    const hq = hqOf(w, "blue")!;
    for (const u of [...w.units.values()]) w.units.delete(u.id);
    const a = spawnUnit(w, "stinger", "red", hq.tx + 6, hq.ty + 1.5);
    a.order = { type: "attack", targetId: hq.id };
    const b = spawnUnit(w, "stinger", "red", hq.tx + 1.5, hq.ty - 12);
    const prey = spawnUnit(w, "harvester", "blue", hq.tx + 1.5, hq.ty - 14);
    b.order = { type: "attack", targetId: prey.id };
    const was = hq.hp;
    for (let i = 0; i < 10 * TICK_RATE; i++) step(w, []);
    return { hq: was - hq.hp, prey: UNITS.harvester.hp - prey.hp };
  };

  it("hurts buildings more, and units no more", () => {
    const early = hurt(20 * MIN);
    const late = hurt(START + 10 * MIN);
    expect(early.hq).toBeGreaterThan(0);
    expect(late.hq / early.hq).toBeGreaterThan(5.9);
    expect(late.hq / early.hq).toBeLessThan(6.2);
    expect(early.prey).toBeGreaterThan(0);
    expect(late.prey).toBe(early.prey);
  });

  // (at six times, one Sky Hammer would wipe out an HQ at full health, with no army near it)
  for (const kind of ["hammer", "barrage"] as const)
    it(`leaves the ${kind} as it was: calldowns do their usual damage`, () => {
      const lost = (tick: number) => {
        const w = at(tick);
        const hq = hqOf(w, "red")!;
        w.units.clear();
        const was = hq.hp;
        w.fog.blue.vis.fill(2);
        w.powers.meter.blue = 100;
        step(w, [{ type: "calldown", faction: "blue", power: kind, x: hq.tx + 1.5, y: hq.ty + 1.5 }]);
        for (let i = 0; i < 8 * TICK_RATE; i++) step(w, []);
        return was - (hqOf(w, "red")?.hp ?? 0);
      };
      const usual = lost(START - 60 * TICK_RATE);
      expect(usual).toBeGreaterThan(0);
      expect(lost(START + 14 * MIN)).toBe(usual);
    });

  it("wears nothing down by itself", () => {
    const w = at(START + 10 * MIN);
    for (let i = 0; i < 20 * TICK_RATE; i++) step(w, []);
    expect(hqOf(w, "blue")!.hp).toBe(hqOf(createMapWorld("continent"), "blue")!.hp);
  });

  it("counts down by the clock from the first warning, then says how many times the damage is", () => {
    expect(finalAssaultPill(at(34 * MIN))).toBeNull();
    expect(finalAssaultPill(at(35 * MIN))).toEqual({ text: "5:00", hot: false });
    expect(finalAssaultPill(at(START - 5 * TICK_RATE))).toEqual({ text: "0:05", hot: true });
    expect(finalAssaultPill(at(START))).toEqual({ text: "×1.0", hot: true });
    expect(finalAssaultPill(at(START + 3 * MIN))).toEqual({ text: "×2.5", hot: true });
    expect(finalAssaultPill(at(START + 3 * MIN, "ring-of-fire"))).toBeNull();
  });

  it("says it's coming at 35:00, 39:00 and 39:50, and that it's here at 40:00: once each", () => {
    const w = at(0);
    const said: [number, string][] = [];
    for (w.tick = 0; w.tick < 45 * MIN; w.tick++) {
      const n = finalAssaultNews(w);
      if (n) said.push([w.tick / TICK_RATE, n.text]);
    }
    expect(said).toEqual([
      [2100, "Final Assault in 5 minutes"],
      [2340, "Final Assault in 1 minute"],
      [2390, "Final Assault in 10 seconds"],
      [2400, "Final Assault!"]
    ]);
    expect(FINAL_ASSAULT.warnings[0]).toBe(300);
  });
});

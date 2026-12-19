import { describe, expect, it } from "vitest";
import { CEASEFIRE, TICK_RATE, UNITS } from "../src/sim/balance";
import { borderLines, ceasefireNews, ceasefirePill } from "../src/game/render/border";
import { beyondLine, borderMask, borderSide, ceasefireLeft, openTo } from "../src/sim/ceasefire";
import { createAiState, tickAi, type StrategyName } from "../src/sim/ai/commander";
import { InboundWatch } from "../src/game/awareness";
import { worldHash } from "../src/sim/checksum";
import { tickFog } from "../src/sim/fog";
import { canPlaceBuilding } from "../src/sim/economy";
import { MAPS, createMapWorld } from "../src/sim/maps";
import { OPS } from "../src/sim/ops";
import { pickAiOpener } from "../src/sim/openers";
import { placementBlocker } from "../src/sim/placement";
import { powerBlocker } from "../src/sim/powers";
import type { MutatorId } from "../src/sim/rules";
import { step } from "../src/sim/sim";
import { QUARTER, sidesOf, turnTile } from "../src/sim/sides";
import { Terrain, type Command, type Faction, type FxEvent, type Unit, type UnitKind, type World } from "../src/sim/types";
import { buildingCenter, groundPassable, hqOf, spawnBuilding, spawnUnit } from "../src/sim/world";

const END = CEASEFIRE.secs * TICK_RATE;
const world = (map = "proving-grounds", ...more: MutatorId[]) => createMapWorld(map, { seed: 2, mutators: ["ceasefire", ...more] });
/** Where red's HQ stands (or, with Nomads and the like, would). */
const foe = (w: World) => {
  const hq = hqOf(w, "red");
  return hq ? buildingCenter(hq) : { x: w.rules!.homes!.red![0], y: w.rules!.homes!.red![1] };
};
/** Run `n` ticks, `cmds` on the first, checking every unit of every side stays on its own side of the line. */
function run(w: World, n: number, cmds: Command[] = []): FxEvent[] {
  const fx: FxEvent[] = [];
  for (let i = 0; i < n && !w.winner; i++) {
    step(w, i === 0 ? cmds : []);
    fx.push(...w.fx);
    if (ceasefireLeft(w) > 0)
      for (const u of w.units.values()) if (beyondLine(w, u.faction, u.x, u.y) > 0.75 && u.order.type !== "lift") throw new Error(`${u.faction} ${u.kind} over the line at tick ${w.tick}: ${u.x},${u.y}`);
  }
  return fx;
}
/** An open spot near the middle of the line, `d` tiles on `f`'s side of it, vehicles can stand on. */
function nearLine(w: World, f: Faction, d: number): { x: number; y: number } {
  let best: { x: number; y: number } | null = null;
  let bestS = Infinity;
  for (let i = 0; i < w.terrain.length; i++) {
    const x = (i % w.width) + 0.5;
    const y = Math.floor(i / w.width) + 0.5;
    if (!groundPassable(w, Math.floor(x), Math.floor(y))) continue;
    const s = Math.abs(beyondLine(w, f, x, y) + d) * 10 + Math.hypot(x - w.width / 2, y - w.height / 2);
    if (s < bestS) [best, bestS] = [{ x, y }, s];
  }
  return best!;
}

/** The open spot on red's side nearest to `b`. */
function across(w: World, b: { x: number; y: number }): { x: number; y: number } {
  let best = { x: 0, y: 0 };
  for (let i = 0; i < w.terrain.length; i++) {
    const p = { x: (i % w.width) + 0.5, y: Math.floor(i / w.width) + 0.5 };
    if (groundPassable(w, Math.floor(p.x), Math.floor(p.y)) && borderSide(w, Math.floor(p.x), Math.floor(p.y)) === "red" && Math.hypot(p.x - b.x, p.y - b.y) < Math.hypot(best.x - b.x, best.y - b.y)) best = p;
  }
  return best;
}

describe("the ceasefire line", () => {
  for (const def of MAPS)
    it(`${def.name}: splits the map fairly, each side round its own base`, () => {
      const w = world(def.id);
      const m = borderMask(w)!;
      const sides = sidesOf(w);
      for (let i = 0; i < w.terrain.length; i++) {
        const [x, y] = [i % w.width, Math.floor(i / w.width)];
        expect(m.mask[i]).toBeGreaterThan(0);
        // every side's land is blue's, turned
        for (const f of sides) {
          const [tx, ty] = turnTile(QUARTER[f], w.width, w.height, x, y);
          if (!!(m.mask[ty * w.width + tx]! & m.bit[f]) !== !!(m.mask[i]! & m.bit.blue)) throw new Error(`${f} at ${tx},${ty}`);
        }
      }
      for (const f of sides) {
        const c = buildingCenter(hqOf(w, f)!);
        expect(borderSide(w, Math.floor(c.x), Math.floor(c.y))).toBe(f);
        for (let dy = -8; dy <= 8; dy++) for (let dx = -8; dx <= 8; dx++)
          if (c.x + dx > 0 && c.y + dy > 0 && c.x + dx < w.width && c.y + dy < w.height) expect(openTo(w, f, c.x + dx, c.y + dy)).toBe(true);
      }
    });

  it("is there only with the mutator, and only until it ends", () => {
    const none = createMapWorld("proving-grounds", { seed: 2 });
    expect([ceasefireLeft(none), borderMask(none), openTo(none, "blue", foe(none).x, foe(none).y)]).toEqual([0, null, true]);
    const w = world();
    expect(ceasefireLeft(w)).toBe(END);
    expect(openTo(w, "blue", foe(w).x, foe(w).y)).toBe(false);
    w.tick = END;
    expect([ceasefireLeft(w), borderMask(w), openTo(w, "blue", foe(w).x, foe(w).y)]).toEqual([0, null, true]);
  });
});

describe("nobody crosses it", () => {
  for (const kind of ["stinger", "trooper", "lancer", "wasp", "harvester", "goliath"] as UnitKind[])
    for (const type of ["move", "attackMove"] as const)
      it(`a ${kind} sent over by ${type} stops at the line`, () => {
        const w = world();
        const at = nearLine(w, "blue", 5);
        const u = spawnUnit(w, kind, "blue", at.x, at.y);
        run(w, 400, [{ type, faction: "blue", unitIds: [u.id], ...foe(w) }]);
        expect(u.order.type).toBe("idle");
        expect(beyondLine(w, "blue", u.x, u.y)).toBeGreaterThan(-2.5);
      });

  it("an attack order waits at the line, and goes in when it ends", () => {
    const w = world();
    w.tick = END - 300;
    const at = nearLine(w, "blue", 5);
    const us = (["stinger", "wasp"] as const).map((k, i) => spawnUnit(w, k, "blue", at.x, at.y + i));
    const target = hqOf(w, "red")!;
    run(w, 299, [{ type: "attack", faction: "blue", unitIds: us.map((u) => u.id), targetId: target.id }]);
    expect(us.map((u) => u.order.type)).toEqual(["attack", "attack"]);
    const before = us.map((u) => Math.hypot(u.x - foe(w).x, u.y - foe(w).y));
    run(w, 60);
    us.forEach((u, i) => expect(Math.hypot(u.x - foe(w).x, u.y - foe(w).y)).toBeLessThan(before[i]! - 3));
  });

  it("a loaded Condor drops its squad on its own side", () => {
    const w = world();
    const at = nearLine(w, "blue", 5);
    const c = spawnUnit(w, "condor", "blue", at.x, at.y);
    const s = spawnUnit(w, "trooper", "blue", at.x, at.y + 1);
    run(w, 60, [{ type: "board", faction: "blue", unitIds: [s.id], carrierId: c.id } as Command]);
    expect(c.passengers).toHaveLength(1);
    run(w, 400, [{ type: "unload", faction: "blue", unitIds: [c.id], ...foe(w) }]);
    const down = w.units.get(s.id)!;
    expect(openTo(w, "blue", down.x, down.y)).toBe(true);
  });

  it("a Goliath on a lift comes down on its own side", () => {
    const w = world();
    const at = nearLine(w, "blue", 7);
    const g = spawnUnit(w, "goliath", "blue", at.x, at.y);
    const cs = [0, 1].map((i) => spawnUnit(w, "condor", "blue", at.x - 1 + 2 * i, at.y));
    run(w, 100, [{ type: "lift", faction: "blue", unitIds: cs.map((c) => c.id), goliathId: g.id }]);
    expect(g.goliath!.lift?.phase).toBe("carrying");
    run(w, 600, [{ type: "unload", faction: "blue", unitIds: cs.map((c) => c.id), ...foe(w) }]);
    expect(g.goliath!.lift).toBeNull();
    expect(openTo(w, "blue", g.x, g.y)).toBe(true);
  });

  it("both Condors fly home after setting a Goliath down on the line itself", () => {
    for (const map of ["proving-grounds", "dune-sea", "ashlands"]) {
      const w = world(map);
      // a spot open to us though it lies past the line, as the far half of a line tile does
      let spot: { x: number; y: number } | null = null;
      for (let i = 0; i < w.terrain.length && !spot; i++) {
        const p = { x: (i % w.width) + 0.9, y: Math.floor(i / w.width) + 0.1 };
        if (groundPassable(w, Math.floor(p.x), Math.floor(p.y)) && openTo(w, "blue", p.x, p.y) && beyondLine(w, "blue", p.x, p.y) > 0.4) spot = p;
      }
      expect(spot, map).not.toBeNull();
      // (flown in along the line, so its Condors hang either side of it)
      const [x0, y0, x1, y1] = borderLines(w)[0]!;
      const l = Math.hypot(x1 - x0, y1 - y0);
      const s = Math.hypot(spot!.x - x0, spot!.y - y0) > l / 2 ? -5 / l : 5 / l;
      const g = spawnUnit(w, "goliath", "blue", spot!.x + (x1 - x0) * s, spot!.y + (y1 - y0) * s);
      const cs = [0, 1].map((i) => spawnUnit(w, "condor", "blue", g.x - 1 + 2 * i, g.y));
      run(w, 100, [{ type: "lift", faction: "blue", unitIds: cs.map((c) => c.id), goliathId: g.id }]);
      for (let i = 0; i < 300 && g.goliath!.lift; i++) step(w, i === 0 ? [{ type: "unload", faction: "blue", unitIds: cs.map((c) => c.id), ...spot! }] : []);
      expect(g.goliath!.lift, map).toBeNull();
      const home = buildingCenter(hqOf(w, "blue")!);
      const from = cs.map((c) => Math.hypot(c.x - home.x, c.y - home.y));
      for (let i = 0; i < 60; i++) step(w, i === 0 ? [{ type: "move", faction: "blue", unitIds: cs.map((c) => c.id), ...home }] : []);
      cs.forEach((c, i) => expect(Math.hypot(c.x - home.x, c.y - home.y), map).toBeLessThan(from[i]! - 3));
    }
  });

  it("an attack order on a squad in a wood over there waits too", () => {
    const w = world("riverlands");
    const at = nearLine(w, "blue", 4);
    const us = (["stinger", "mortar", "lancer"] as const).map((k) => spawnUnit(w, k, "blue", at.x, at.y));
    const i = [...w.terrain].findIndex((t, k) => t === Terrain.Forest && borderSide(w, k % w.width, Math.floor(k / w.width)) === "red");
    const t = spawnUnit(w, "trooper", "red", (i % w.width) + 0.5, Math.floor(i / w.width) + 0.5);
    run(w, 300, [{ type: "attack", faction: "blue", unitIds: us.map((u) => u.id), targetId: t.id }]);
    expect(us.map((u) => u.order)).toEqual(us.map(() => ({ type: "attack", targetId: t.id })));
  });

  it("units waiting at the line don't search for a path every tick", () => {
    const w = world();
    const at = nearLine(w, "blue", 1);
    const r = across(w, at);
    const t = spawnUnit(w, "trooper", "red", r.x, r.y);
    const u = spawnUnit(w, "stinger", "blue", at.x, at.y); // (within range of it)
    run(w, 100, [{ type: "attack", faction: "blue", unitIds: [u.id], targetId: t.id }]);
    for (let i = 0; i < 10; i++) {
      run(w, 1);
      expect(u.path).toEqual([]); // (arrived, as far as it goes: null would mean a new search)
    }
  });

  it("a Harvester sent to a tile just over the line digs on its own side", () => {
    for (const map of ["frostbite", "ashlands", "dune-sea", "riverlands"]) {
      const w = world(map);
      const red = () => [...w.scrap].reduce((s, v, k) => s + (borderSide(w, k % w.width, Math.floor(k / w.width)) === "red" ? v : 0), 0);
      const tiles = [...w.scrap].flatMap((v, k) => (v > 0 && borderSide(w, k % w.width, Math.floor(k / w.width)) === "red" ? [{ x: (k % w.width) + 0.5, y: Math.floor(k / w.width) + 0.5 }] : []));
      tiles.sort((a, b) => beyondLine(w, "blue", a.x, a.y) - beyondLine(w, "blue", b.x, b.y));
      const there = tiles[0]!;
      let best = { x: 0, y: 0 };
      for (let k = 0; k < w.terrain.length; k++) {
        const p = { x: (k % w.width) + 0.5, y: Math.floor(k / w.width) + 0.5 };
        if (groundPassable(w, Math.floor(p.x), Math.floor(p.y)) && openTo(w, "blue", p.x, p.y) && Math.hypot(p.x - there.x, p.y - there.y) < Math.hypot(best.x - there.x, best.y - there.y)) best = p;
      }
      for (const u of [...w.units.values()]) if (u.faction === "red") w.units.delete(u.id);
      const h = spawnUnit(w, "harvester", "blue", best.x, best.y);
      const before = red();
      run(w, 80, [{ type: "harvest", faction: "blue", unitIds: [h.id], ...there }]);
      expect(red(), map).toBe(before);
    }
  });

  it("a crowd can't push anyone over", () => {
    const w = world();
    const at = nearLine(w, "blue", 2);
    const us: Unit[] = [];
    for (let i = 0; i < 16; i++) us.push(spawnUnit(w, i % 2 ? "stinger" : "wasp", "blue", at.x - (i % 4) * 0.3, at.y + Math.floor(i / 4) * 0.3));
    for (let k = 0; k < 8; k++) run(w, 40, [{ type: "move", faction: "blue", unitIds: us.map((u) => u.id), ...foe(w) }]);
  });

  it("Harvesters dig on their own side, even sent to a field over it", () => {
    const w = world("riverlands");
    const h = [...w.units.values()].find((u) => u.kind === "harvester" && u.faction === "blue")!;
    const i = [...w.scrap].findIndex((v, k) => v > 0 && borderSide(w, k % w.width, Math.floor(k / w.width)) === "red");
    run(w, 1500, [{ type: "harvest", faction: "blue", unitIds: [h.id], x: (i % w.width) + 0.5, y: Math.floor(i / w.width) + 0.5 }]);
    expect(h.order.type).toBe("harvest");
    if (h.order.type === "harvest") expect(openTo(w, "blue", h.order.fieldX, h.order.fieldY)).toBe(true);
    expect(w.factions.blue.stats.scrapHarvested).toBeGreaterThan(0);
  });

  it("nothing is built over it, and the HUD says why", () => {
    const w = world();
    const at = nearLine(w, "red", 3);
    spawnBuilding(w, "depot", "blue", Math.floor(at.x) - 4, Math.floor(at.y));
    const scrap = (w.factions.blue.scrap = 2000);
    let over: [number, number] | null = null;
    for (let i = 0; i < w.terrain.length && !over; i++) {
      const [x, y] = [i % w.width, Math.floor(i / w.width)];
      if (openTo(w, "blue", x, y) || canPlaceBuilding(w, "blue", "turret", x, y)) continue;
      w.tick = END;
      if (canPlaceBuilding(w, "blue", "turret", x, y)) over = [x, y];
      w.tick = 0;
    }
    expect(over).not.toBeNull();
    expect(placementBlocker(w, "blue", "turret", ...over!)).toBe("Over the ceasefire line");
    run(w, 1, [{ type: "build", faction: "blue", building: "turret", tx: over![0], ty: over![1] }]);
    expect(w.factions.blue.scrap).toBeGreaterThanOrEqual(scrap);
  });

  it("units made beside it roll out on their own side", () => {
    const w = world();
    const at = nearLine(w, "blue", 1);
    const b = spawnBuilding(w, "fab-plant", "blue", Math.floor(at.x) - 1, Math.floor(at.y) - 1);
    w.factions.blue.scrap = 5000;
    run(w, 5 * UNITS.stinger.buildTime * TICK_RATE + 50, Array.from({ length: 5 }, () => ({ type: "produce", faction: "blue", buildingId: b.id, unit: "stinger" }) as Command));
    expect([...w.units.values()].filter((u) => u.kind === "stinger")).toHaveLength(5);
  });

  it("four sides keep to their own quarters", () => {
    const w = world("compass-rose");
    const c = { x: w.width / 2, y: w.height / 2 };
    const us = sidesOf(w).map((f) => spawnUnit(w, "wasp", f, buildingCenter(hqOf(w, f)!).x, buildingCenter(hqOf(w, f)!).y));
    run(w, 600, sidesOf(w).map((f, i) => ({ type: "move", faction: f, unitIds: [us[i]!.id], ...buildingCenter(hqOf(w, sidesOf(w)[(i + 1) % 4]!)!) }) as Command));
    expect(us.every((u) => Math.hypot(u.x - c.x, u.y - c.y) < w.width)).toBe(true);
  });

  for (const m of ["nomads", "armada", "airborne", "airwar"] as const)
    it(`with ${m}, everyone starts and stays on their own side`, () => {
      const w = world("riverlands", m);
      run(w, 100);
      run(w, 300, (["blue", "red"] as const).map((f) => ({
        type: "move", faction: f, unitIds: [...w.units.values()].filter((u) => u.faction === f).map((u) => u.id), x: w.width / 2, y: w.height / 2
      })));
    });
});

describe("nothing does damage before it ends", () => {
  /** Both sides nose to nose on the line, with all there is to hurt each other. */
  function standoff() {
    const w = world();
    const b = nearLine(w, "blue", 1);
    const r = across(w, b);
    const kinds: UnitKind[] = ["stinger", "mastodon", "trooper", "wasp", "hornet", "mortar", "goliath", "sniper"];
    for (const [f, p] of [["blue", b], ["red", r]] as const) kinds.forEach((k) => spawnUnit(w, k, f, p.x, p.y));
    for (const u of w.units.values()) u.cooldown = 0;
    return w;
  }
  const health = (w: World) => [...w.units.values(), ...w.buildings.values()].reduce((s, u) => s + u.hp, 0);

  it("guns stay quiet, and open up the moment it's over", () => {
    const w = standoff();
    const hp = health(w);
    w.tick = END - 50;
    const before = run(w, 50);
    expect(before.filter((e) => e.type === "shot" || e.type === "hit")).toEqual([]);
    expect(health(w)).toBeCloseTo(hp, 6);
    const after = run(w, 30);
    expect(after.filter((e) => e.type === "ceasefireOver")).toHaveLength(1);
    expect(after.some((e) => e.type === "hit")).toBe(true);
    expect(health(w)).toBeLessThan(hp);
    expect(run(w, 50).some((e) => e.type === "ceasefireOver")).toBe(false);
  });

  it("calldowns are locked, though their charge builds up", () => {
    const w = world();
    const start = w.powers.meter.blue;
    run(w, 600);
    expect(w.powers.meter.blue).toBeGreaterThan(start);
    w.powers.meter.blue = 100;
    expect(powerBlocker(w, "blue", "barrage")).toBe("Locked: ceasefire");
    run(w, 1, [{ type: "calldown", faction: "blue", power: "barrage", ...buildingCenter(hqOf(w, "blue")!) }]);
    expect(w.powers.active).toEqual([]);
    w.tick = END;
    expect(powerBlocker(w, "blue", "barrage")).toBeNull();
  });

  it("Robot Love waits for the end too", () => {
    const w = world("proving-grounds", "robotlove");
    const b = nearLine(w, "blue", 1);
    spawnUnit(w, "goliath", "blue", b.x, b.y);
    const r = across(w, b);
    spawnUnit(w, "goliath", "red", r.x, r.y);
    w.tick = END - 20;
    run(w, 20);
    expect(w.winner).toBeNull();
    run(w, 5);
    expect(w.winner).toBe("draw");
  });
});

describe("on screen", () => {
  it("draws one line between two bases, and a cross between four, mirrored and from edge to edge", () => {
    const len = (l: readonly number[]) => Math.hypot(l[2]! - l[0]!, l[3]! - l[1]!);
    const w = world("riverlands");
    const lines = borderLines(w);
    expect(lines).toHaveLength(1);
    expect(len(lines[0]!)).toBeGreaterThanOrEqual(w.width - 1e-9);
    for (const t of [0, 0.3, 1]) {
      const [x0, y0, x1, y1] = lines[0]!;
      expect(beyondLine(w, "blue", x0 + (x1 - x0) * t, y0 + (y1 - y0) * t)).toBeCloseTo(0, 6);
    }
    const four = world("compass-rose");
    const cross = borderLines(four);
    expect(cross).toHaveLength(4);
    for (const l of cross) {
      expect(len(l)).toBeCloseTo(len(cross[0]!), 6);
      expect(Math.min(Math.hypot(l[0] - four.width / 2, l[1] - four.height / 2), Math.hypot(l[2] - four.width / 2, l[3] - four.height / 2))).toBeCloseTo(0, 6);
    }
    expect(borderLines(createMapWorld("riverlands"))).toEqual([]);
  });

  it("raises no alarm for an enemy that can't come, until it can", () => {
    const w = world();
    const at = nearLine(w, "blue", 1);
    spawnUnit(w, "harvester", "blue", at.x, at.y);
    const r = across(w, at);
    for (let i = 0; i < 3; i++) spawnUnit(w, "wasp", "red", r.x, r.y);
    const watch = new InboundWatch({ world: w, player: "blue" });
    const look = (t: number) => {
      tickFog(w);
      return watch.events([], t).length;
    };
    expect(look(10)).toBe(0);
    w.tick = END;
    expect(look(20)).toBe(1);
  });

  it("counts down, warns at a minute and at ten seconds, and says when it's over", () => {
    const w = world();
    const said: string[] = [];
    expect(ceasefirePill(w)).toBe("5:00");
    w.tick = 1;
    expect(ceasefirePill(w)).toBe("5:00");
    w.tick = 11;
    expect(ceasefirePill(w)).toBe("4:59");
    for (w.tick = 1; w.tick < END + 50; w.tick++) {
      const n = ceasefireNews(w);
      if (n) said.push(`${(END - w.tick) / TICK_RATE}: ${n.text}`);
    }
    expect(said).toEqual(["60: Ceasefire ends in 1 minute", "10: Ceasefire ends in 10 seconds", "0: Ceasefire over!"]);
    expect(ceasefirePill(w)).toBeNull();
    expect([ceasefirePill(createMapWorld("riverlands")), ceasefireNews(createMapWorld("riverlands"))]).toEqual([null, null]);
  });
});

describe("the AI", () => {
  /** AI against AI through the ceasefire and 90 s more: what each side ordered, and its army's worth when it ended. */
  function play(strategy: StrategyName, on: boolean, map = "riverlands", mutators: MutatorId[] = []) {
    const w = createMapWorld(map, { seed: 5, objectives: true, mutators: on ? ["ceasefire", ...mutators] : mutators, openers: { blue: pickAiOpener(strategy, 5, "blue"), red: pickAiOpener("balanced", 5, "red") } });
    const ai = { blue: createAiState(strategy, "normal", 1), red: createAiState("balanced", "normal", 2) };
    const early: string[] = [];
    let army = 0;
    let marched = Infinity;
    for (let i = 0; i < END + 90 * TICK_RATE && !w.winner; i++) {
      const cmds = (["blue", "red"] as const).flatMap((f) => tickAi(w, f, ai[f]));
      for (const c of cmds) {
        if (on && ceasefireLeft(w) > 0) {
          if (c.type === "attack" || c.type === "calldown") early.push(`${c.faction} ${c.type} at ${w.tick}`);
          if ("x" in c && c.x !== undefined && c.y !== undefined && c.type !== "calldown" && !openTo(w, c.faction, c.x, c.y)) early.push(`${c.faction} ${c.type} over the line at ${w.tick}`);
        } else if (on && c.faction === "blue" && (c.type === "attack" || (c.type === "attackMove" && Math.hypot(c.x - foe(w).x, c.y - foe(w).y) < w.width * 0.45))) marched = Math.min(marched, w.tick);
      }
      step(w, cmds);
      if (w.tick === END) for (const u of w.units.values()) if (u.faction === "blue" && u.kind !== "harvester") army += UNITS[u.kind].cost;
    }
    return { early, army, after: (marched - END) / TICK_RATE };
  }

  for (const s of ["balanced", "rush", "airswarm", "boom", "skyforce", "ironclad"] as StrategyName[])
    it(`${s} builds up behind the line, then attacks`, { timeout: 60_000 }, () => {
      const r = play(s, true);
      expect(r.early).toEqual([]);
      expect(r.army).toBeGreaterThan(play(s, false).army);
      expect(r.after).toBeLessThan(90);
    });

  it("keeps to its side on the islands, with no base, and in the air", { timeout: 90_000 }, () => {
    for (const [map, m] of [["archipelago", []], ["riverlands", ["nomads"]], ["dune-sea", ["armada"]]] as const) expect(play("balanced", true, map, [...m]).early).toEqual([]);
  });
});

describe("in step", () => {
  it("two worlds keep equal hashes through the end of it", () => {
    const play = () => {
      const w = world("riverlands", "ludicrous");
      w.tick = END - 600;
      const at = nearLine(w, "blue", 4);
      const u = spawnUnit(w, "stinger", "blue", at.x, at.y);
      const hashes: string[] = [];
      for (let i = 0; i < 900; i++) {
        step(w, i === 5 ? [{ type: "attackMove", faction: "blue", unitIds: [u.id], ...foe(w) }] : i === 610 ? [{ type: "attackMove", faction: "blue", unitIds: [u.id], ...foe(w) }] : []);
        hashes.push(worldHash(w));
      }
      return hashes;
    };
    expect(play()).toEqual(play());
  });

  it("is off in Last Stand and the Ops", () => {
    for (const op of OPS) expect(ceasefireLeft(createMapWorld(op.map, { op: op.id })), op.id).toBe(0);
    expect(ceasefireLeft(createMapWorld("riverlands", { survival: { defender: "blue", difficulty: "normal" } as never }))).toBe(0);
  });
});

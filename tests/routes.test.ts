import { describe, expect, it } from "vitest";
import { restoreWorld } from "../src/game/restore";
import { createAiState, tickAi } from "../src/sim/ai/commander";
import { UNITS } from "../src/sim/balance";
import { createMapWorld } from "../src/sim/maps";
import { SEARCH, findPath } from "../src/sim/movement";
import { sealsGround } from "../src/sim/placement";
import { sidesOf } from "../src/sim/sides";
import { step } from "../src/sim/sim";
import type { Faction, Unit, World } from "../src/sim/types";
import { createWorld, distToBuilding, liveGround, moveClassOf, passable, removeBuilding, spawnBuilding, spawnUnit, type LandClass } from "../src/sim/world";

// Routes (ROUTES.md): only over ground that is joined to the unit's own, shared and kept where they can be.
const open = (size = 60): World => {
  const w = createWorld(size, size);
  // (two HQs, so nobody has won)
  spawnBuilding(w, "hq", "blue", 2, size - 5);
  spawnBuilding(w, "hq", "red", size - 5, 2);
  return w;
};
/** A closed square of SAM Sites with corners (x0, y0) and (x1, y1). */
const ring = (w: World, f: Faction, x0: number, y0: number, x1: number, y1: number) => {
  const out = [];
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if (x === x0 || x === x1 || y === y0 || y === y1) out.push(spawnBuilding(w, "sam-site", f, x, y));
  return out;
};
const run = (w: World, ticks: number, each?: () => void) => {
  for (let i = 0; i < ticks; i++) {
    step(w, []);
    each?.();
  }
};

/** The labels worked out from nothing: which tiles are joined, whatever the numbers. */
function sameParts(w: World, mc: LandClass): boolean {
  const { labels } = liveGround(w, mc);
  const seen = new Map<number, number>();
  const mark = new Int32Array(labels.length);
  let id = 0;
  for (let s = 0; s < labels.length; s++) {
    if (!passable(w, s % w.width, Math.floor(s / w.width), mc)) {
      if (labels[s] !== 0) return false;
      continue;
    }
    if (mark[s]) continue;
    id++;
    const stack = [s];
    mark[s] = id;
    while (stack.length) {
      const i = stack.pop()!;
      const x = i % w.width, y = Math.floor(i / w.width);
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const)
        if (passable(w, x + dx, y + dy, mc) && !mark[i + dx + dy * w.width]) {
          mark[i + dx + dy * w.width] = id;
          stack.push(i + dx + dy * w.width);
        }
    }
    if (seen.has(labels[s]!)) return false; // (one label for two parts)
    seen.set(labels[s]!, id);
  }
  for (let s = 0; s < labels.length; s++) if (mark[s] && seen.get(labels[s]!) !== mark[s]) return false;
  return true;
}

describe("connected ground", () => {
  it("follows buildings as they come and go", () => {
    const w = open();
    const at = (x: number, y: number) => liveGround(w, "ground").labels[y * w.width + x]!;
    expect(at(30, 30)).toBe(at(10, 10));
    const wall = ring(w, "red", 27, 27, 33, 33);
    expect(at(30, 30)).not.toBe(at(10, 10));
    expect(at(27, 27)).toBe(0);
    expect(liveGround(w, "ground").size(at(30, 30))).toBe(wall[0] ? liveGround(w, "ground").labels.filter((l) => l === at(30, 30)).length : 0);
    removeBuilding(w, wall[3]!);
    expect(at(30, 30)).toBe(at(10, 10));
  });

  it("matches a count from nothing after a long match, and after the world is put back", () => {
    const w = createMapWorld("ring-of-fire", { seed: 5, objectives: true, mutators: ["nomads"] }); // (Goliaths dig in and walk)
    const ais = sidesOf(w).map((f, i) => [f, createAiState("balanced", "normal", 40 + i)] as const);
    let saved: World | null = null;
    while (w.tick < 1800 && !w.winner) {
      step(w, ais.flatMap(([f, s]) => tickAi(w, f, s)));
      if (w.tick % 150 === 0) for (const mc of ["ground", "foot", "hover"] as const) expect(sameParts(w, mc), `${mc} at ${w.tick}`).toBe(true);
      if (w.tick === 900) saved = structuredClone(w);
    }
    restoreWorld(w, saved!);
    expect(sameParts(w, "ground")).toBe(true);
  }, 60000);
});

describe("a goal that can't be reached", () => {
  it("is swapped for the nearest ground that can, without looking all over the map", () => {
    const w = open(120);
    ring(w, "red", 58, 58, 66, 66);
    SEARCH.tiles = SEARCH.runs = 0;
    const path = findPath(w, 20.5, 62.5, 62.5, 62.5, "ground", "blue")!;
    const end = path.at(-1)!;
    expect(Math.hypot(end.x - 62.5, end.y - 62.5)).toBeLessThan(6.5);
    for (const p of path) expect(passable(w, Math.floor(p.x), Math.floor(p.y), "ground")).toBe(true);
    expect(SEARCH.tiles).toBeLessThan(2500); // (of 14,400)
  });

  it("an attacker that got as close as it can fights what it can reach instead", () => {
    const w = open(80);
    const wall = ring(w, "red", 36, 36, 48, 48);
    const target = spawnBuilding(w, "radar", "red", 42, 42);
    const u = spawnUnit(w, "stinger", "blue", 20.5, 42.5);
    u.order = { type: "attack", targetId: target.id };
    SEARCH.runs = SEARCH.tiles = 0;
    run(w, 260);
    expect(SEARCH.runs).toBeLessThan(25);
    expect(wall.some((b) => b.hp < 1e9 && w.buildings.get(b.id)?.damagedTick !== -1000)).toBe(true); // (it shoots at the wall)
  });

  it("a squad in a crowd keeps an order it can carry out", () => {
    const w = open(80);
    const target = spawnBuilding(w, "depot", "red", 42, 42);
    target.hp = 1e7;
    const us = Array.from({ length: 14 }, (_, i) => spawnUnit(w, "trooper", "blue", 25.5 + (i % 4), 40.5 + Math.floor(i / 4)));
    for (const u of us) u.order = { type: "attack", targetId: target.id };
    run(w, 220);
    expect(us.filter((u) => u.order.type === "attack").length).toBe(14);
    expect(us.filter((u) => distToBuilding(target, u.x, u.y) <= UNITS.trooper.range + 0.01).length).toBeGreaterThanOrEqual(12);
  });
});

describe("chasing and following", () => {
  it("a far target on the move is chased with few searches, and caught", () => {
    const w = open(120);
    const prey = spawnUnit(w, "harvester", "red", 90.5, 60.5);
    prey.hp = 1e6;
    const u = spawnUnit(w, "stinger", "blue", 20.5, 60.5);
    u.order = { type: "attack", targetId: prey.id };
    SEARCH.runs = 0;
    let n = 0;
    run(w, 420, () => {
      // (it wanders up and down, half a tile a tick at the most)
      prey.order = { type: "idle" };
      prey.y = 60.5 + 6 * Math.sin(n++ / 25);
    });
    expect(Math.hypot(u.x - prey.x, u.y - prey.y)).toBeLessThan(UNITS.stinger.range + 1);
    expect(SEARCH.runs).toBeLessThan(110);
    expect(prey.hp).toBeLessThan(1e6);
  });

  it("a group sent to one place shares the way there", () => {
    const w = open(160);
    ring(w, "red", 70, 60, 78, 100);
    const us = Array.from({ length: 16 }, (_, i) => spawnUnit(w, "stinger", "blue", 20.5 + (i % 4), 78.5 + Math.floor(i / 4)));
    SEARCH.tiles = 0;
    findPath(w, us[0]!.x, us[0]!.y, 130.5, 80.5, "ground", "blue");
    const one = SEARCH.tiles;
    SEARCH.tiles = 0;
    step(w, [{ type: "move", faction: "blue", unitIds: us.map((u) => u.id), x: 130.5, y: 80.5 }]);
    expect(SEARCH.tiles).toBeLessThan(one * 2.5);
    for (const u of us) {
      let at = { x: Math.floor(u.x), y: Math.floor(u.y) };
      for (const p of u.path!) {
        const to = { x: Math.floor(p.x), y: Math.floor(p.y) };
        expect(passable(w, to.x, to.y, moveClassOf(u.kind))).toBe(true);
        expect(Math.max(Math.abs(to.x - at.x), Math.abs(to.y - at.y))).toBeLessThanOrEqual(1);
        at = to;
      }
    }
    run(w, 700);
    for (const u of us) expect(Math.hypot(u.x - 130.5, u.y - 80.5)).toBeLessThan(5);
  });
});

describe("no pockets", () => {
  it("knows the building that would close one", () => {
    const w = open();
    const wall = ring(w, "blue", 20, 20, 26, 26);
    removeBuilding(w, wall[10]!);
    expect(sealsGround(w, wall[10]!.tx, wall[10]!.ty, 1)).toBe(true);
    expect(sealsGround(w, 40, 40, 3)).toBe(false);
    expect(sealsGround(w, 28, 23, 2)).toBe(false);
    // (ground that is a pocket already isn't this building's doing)
    spawnBuilding(w, "sam-site", "blue", wall[10]!.tx, wall[10]!.ty);
    expect(sealsGround(w, 23, 23, 1)).toBe(false);
  });

  it("no unit stands sealed in over a match of four AIs", () => {
    for (const [map, seed] of [["ring-of-fire", 3], ["compass-rose", 3]] as const) {
      const w = createMapWorld(map, { seed, objectives: true });
      const ais = sidesOf(w).map((f, i) => [f, createAiState((["balanced", "rush", "airswarm", "boom"] as const)[i]!, "normal", 50 + i)] as const);
      const stuck = new Map<number, number>();
      let worst = 0;
      while (w.tick < 6000 && !w.winner) {
        step(w, ais.flatMap(([f, s]) => (w.out?.some((o) => o.faction === f) ? [] : tickAi(w, f, s))));
        if (w.tick % 10) continue;
        for (const u of w.units.values() as Iterable<Unit>) {
          const mc = moveClassOf(u.kind);
          if (mc === "air" || u.goliath) continue;
          const g = liveGround(w, mc);
          const l = g.labels[Math.floor(u.y) * w.width + Math.floor(u.x)]!;
          const n = l && g.size(l) < 60 ? (stuck.get(u.id) ?? 0) + 1 : 0;
          stuck.set(u.id, n);
          worst = Math.max(worst, n);
        }
      }
      expect(worst, `${map}: longest a unit was sealed in, seconds`).toBeLessThan(20);
    }
  }, 90000);

  it("new units come out where they can walk away", () => {
    const w = open();
    const fab = spawnBuilding(w, "fab-plant", "blue", 20, 20);
    // the ground behind it (where units come out first) is a closed yard
    for (let x = 18; x <= 25; x++) spawnBuilding(w, "sam-site", "blue", x, 26);
    for (let y = 23; y <= 25; y++) for (const x of [18, 25]) spawnBuilding(w, "sam-site", "blue", x, y);
    for (const x of [19, 23, 24]) spawnBuilding(w, "sam-site", "blue", x, 22);
    spawnBuilding(w, "tech-lab", "blue", 8, 40);
    w.factions.blue.scrap = 5000;
    step(w, [{ type: "produce", faction: "blue", buildingId: fab.id, unit: "stinger" }]);
    run(w, 200);
    const u = [...w.units.values()].find((x) => x.kind === "stinger");
    if (!u) return expect.fail("no Stinger was built");
    const g = liveGround(w, "ground");
    expect(g.size(g.labels[Math.floor(u.y) * w.width + Math.floor(u.x)]!)).toBeGreaterThan(200);
  });
});


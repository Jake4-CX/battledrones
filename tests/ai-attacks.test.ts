import { describe, expect, it } from "vitest";
import { DIFFICULTY, STRATEGIES, createAiState, tickAi, type Difficulty } from "../src/sim/ai/commander";
import { TICK_RATE, UNITS } from "../src/sim/balance";
import { tickFog } from "../src/sim/fog";
import type { Command, Faction, World } from "../src/sim/types";
import { buildingCenter, createWorld, hqOf, spawnBuilding, spawnUnit } from "../src/sim/world";

/** AI attacks that arrive (AI-ATTACKS.md): a wave is a share of the army, and far-off trouble is left to whoever is near. */

/** Open ground, a four-sided match and two HQs, red's in the top right corner. */
function field(size = 120, sides: Faction[] = ["blue", "green", "red", "purple"]): World {
  const w = createWorld(size, size);
  w.sides = sides;
  spawnBuilding(w, "hq", "blue", 2, size - 5);
  spawnBuilding(w, "hq", "red", size - 5, 2);
  return w;
}

/** A Balanced commander out to beat blue. */
const commander = (d: Difficulty) => Object.assign(createAiState("balanced", d, 1), { focus: "blue" as const, focusUntil: 1e9 });

const per = UNITS.stinger.cost;
const bar = (d: Difficulty) => STRATEGIES.balanced.assaultValue * DIFFICULTY[d].assaultMult * 0.75;
const atBar = (d: Difficulty) => Math.ceil(bar(d) / per);

/** `staged` red Stingers at the staging point, and `out` more busy far away. */
function army(w: World, staged: number, out: number) {
  const c = buildingCenter(hqOf(w, "red")!);
  const far = { x: w.width - c.x, y: w.height - c.y };
  const len = Math.hypot(far.x - c.x, far.y - c.y);
  const stage = { x: c.x + ((far.x - c.x) / len) * 9, y: c.y + ((far.y - c.y) / len) * 9 };
  for (let i = 0; i < staged; i++) spawnUnit(w, "stinger", "red", stage.x + (i % 5) * 0.7 - 1.4, stage.y + Math.floor(i / 5) * 0.7 - 1.4);
  // guards at home, so the economy guard takes nobody from the wave
  for (let i = 0; i < 8; i++) spawnUnit(w, "stinger", "red", c.x + 2.2 + (i % 2) * 0.7, c.y + 0.5 + Math.floor(i / 2) * 0.7);
  for (let i = 0; i < out; i++) {
    const u = spawnUnit(w, "stinger", "red", w.width / 2 + (i % 5) * 0.7, w.height / 2 + Math.floor(i / 5) * 0.7);
    u.order = { type: "move", x: w.width / 2 + 20, y: w.height / 2 + 20 };
  }
  return { c, far };
}

/** A raid on red's HQ while a red squad is `d` tiles from home. */
const raid = (d: number, difficulty: Difficulty, w = field()) => {
  const c = buildingCenter(hqOf(w, "red")!);
  const away = [0, 1, 2, 3].map((i) => spawnUnit(w, "stinger", "red", c.x - d * 0.7 + i * 0.8, c.y + d * 0.7));
  for (const u of away) u.order = { type: "attackMove", x: 60, y: 60 };
  for (let i = 0; i < 4; i++) spawnUnit(w, "stinger", "blue", c.x - 3 + i * 0.8, c.y + 4);
  tickFog(w);
  const cmds = tickAi(w, "red", commander(difficulty));
  return cmds.some((k) => k.type === "attackMove" && Math.hypot(k.x - c.x, k.y - c.y) < 1 && away.every((u) => k.unitIds.includes(u.id)));
};

const waveSize = (cmds: Command[], far: { x: number; y: number }) =>
  cmds.reduce((n, c) => (c.type === "attackMove" && Math.hypot(c.x - far.x, c.y - far.y) < 3 ? n + c.unitIds.length : n), 0);

describe("the size of a wave", () => {
  it("is a share of the army: a big one waits for more than the old bar", () => {
    for (const d of ["normal", "hard"] as const) {
      const w = field();
      const { far } = army(w, atBar(d), 26);
      const s = commander(d);
      expect(waveSize(tickAi(w, "red", s), far)).toBe(0);
      expect(s.mode).toBe("assault");
    }
  });

  it("goes once its share has gathered", () => {
    const w = field();
    const { far } = army(w, 20, 4);
    expect(waveSize(tickAi(w, "red", commander("normal")), far)).toBe(20);
  });

  it("goes with half that share once it has waited a minute", () => {
    const w = field();
    const n = atBar("normal");
    const { far } = army(w, n, 10);
    const s = commander("normal");
    const total = (n + 18) * per;
    expect(n * per).toBeLessThan(total * DIFFICULTY.normal.waveShare); // (short of its share…)
    expect(n * per).toBeGreaterThan(total * DIFFICULTY.normal.waveShare * 0.5); // (…and over half of it)
    expect(waveSize(tickAi(w, "red", s), far)).toBe(0);
    w.tick += 40 * TICK_RATE;
    expect(waveSize(tickAi(w, "red", s), far)).toBe(0);
    w.tick += 25 * TICK_RATE;
    expect(waveSize(tickAi(w, "red", s), far)).toBe(n);
  });

  it("starts the wait over once a wave has gone", () => {
    const w = field();
    const n = atBar("normal");
    army(w, n, 10);
    const s = commander("normal");
    tickAi(w, "red", s);
    w.tick += 65 * TICK_RATE;
    tickAi(w, "red", s);
    expect(s.gatheredAt).toBeUndefined();
  });

  it("doesn't count the wait from an attack it called off", () => {
    const w = field();
    const n = atBar("normal");
    const { far } = army(w, n, 10);
    const s = commander("normal");
    tickAi(w, "red", s);
    // too little left to attack with, for a while
    const all = [...w.units.values()].filter((u) => u.faction === "red");
    for (const u of all) w.units.delete(u.id);
    w.tick += 65 * TICK_RATE;
    tickAi(w, "red", s);
    expect(s.mode).toBe("buildup");
    for (const u of all) w.units.set(u.id, u);
    w.tick += 5 * TICK_RATE;
    expect(waveSize(tickAi(w, "red", s), far)).toBe(0);
  });

  it("is what it always was for a small army", () => {
    const w = field();
    const { far } = army(w, atBar("normal"), 0);
    expect(waveSize(tickAi(w, "red", commander("normal")), far)).toBe(atBar("normal"));
  });

  it("is what it always was on Easy, however big the army", () => {
    const w = field();
    const { far } = army(w, atBar("easy"), 26);
    expect(waveSize(tickAi(w, "red", commander("easy")), far)).toBe(atBar("easy"));
  });
});

describe("a 1v1", () => {
  const duel = () => field(120, ["blue", "red"]);

  it("keeps its steady waves, however big the army and the difficulty", () => {
    for (const d of ["normal", "hard"] as const) {
      const w = duel();
      const { far } = army(w, atBar(d), 26);
      expect(waveSize(tickAi(w, "red", commander(d)), far)).toBe(atBar(d));
    }
  });

  it("still brings the whole army home", () => {
    expect(raid(60, "normal", duel())).toBe(true);
  });
});

describe("trouble far away", () => {
  /** A blue Stinger by a red harvester mid-map, and an idle red Stinger `d` tiles from it. */
  const intruder = (d: number, difficulty: Difficulty) => {
    const w = field();
    army(w, 0, 0);
    spawnUnit(w, "harvester", "red", 60, 60);
    const foe = spawnUnit(w, "stinger", "blue", 62, 60);
    const u = spawnUnit(w, "stinger", "red", 62, 60 + d);
    for (const x of w.units.values()) if (x.faction === "red" && x.kind === "stinger" && x.id !== u.id) x.order = { type: "move", x: 100, y: 20 };
    tickFog(w);
    w.fog.red.vis.fill(2);
    const cmds = tickAi(w, "red", commander(difficulty));
    return cmds.some((c) => c.type === "attack" && c.targetId === foe.id && c.unitIds.includes(u.id));
  };

  it("is answered by whoever is near, not from across the map", () => {
    expect(intruder(20, "normal")).toBe(true);
    expect(intruder(55, "normal")).toBe(false);
    expect(intruder(55, "easy")).toBe(true);
  });

  it("doesn't bring an army home from across the map", () => {
    expect(raid(25, "normal")).toBe(true);
    expect(raid(60, "normal")).toBe(false);
    expect(raid(60, "easy")).toBe(true);
  });
});

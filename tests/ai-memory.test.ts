/** What an AI keeps beside its state (REJOIN.md "A copy"): all of it in one place, so a copy of a battle can carry it. */
import { describe, expect, it } from "vitest";
import { createAiState, tickAi, type AiState } from "../src/sim/ai/commander";
import { giveMemory, memoryOf, sideMemory } from "../src/sim/ai/memory";
import { worldHash } from "../src/sim/checksum";
import { createMapWorld } from "../src/sim/maps";
import { sidesOf } from "../src/sim/sides";
import { step } from "../src/sim/sim";
import type { Faction, World } from "../src/sim/types";
import { regionLabels } from "../src/sim/world";

type Ais = [Faction, AiState][];
const play = (w: World, ais: Ais, n: number): string[] =>
  Array.from({ length: n }, () => {
    step(w, ais.flatMap(([f, a]) => tickAi(w, f, a)));
    return worldHash(w);
  });

describe("an AI's side memory", () => {
  it("comes back by name, and only what was kept", () => {
    const notes = sideMemory<{ n: number }>("test-notes");
    const [a, b] = [createAiState("boom"), createAiState("boom")];
    expect([notes.get(a), notes.has(a), memoryOf(a)]).toEqual([undefined, false, {}]);
    notes.set(a, { n: 3 });
    expect(memoryOf(a)).toEqual({ "test-notes": { n: 3 } });
    giveMemory(b, memoryOf(a));
    expect([notes.get(b), notes.has(b)]).toEqual([{ n: 3 }, true]);
    giveMemory(b, {});
    expect(notes.has(b)).toBe(false);
    // (from a newer or older page: a name nobody here knows is left alone)
    expect(() => giveMemory(b, { nonsense: 1, __proto__: 2 })).not.toThrow();
  });

  it("carried along with the world and the AIs, the battle goes on exactly the same", () => {
    const w = createMapWorld("archipelago", { seed: 5, objectives: true });
    const ais: Ais = sidesOf(w).map((f, i) => [f, createAiState((["balanced", "ironclad"] as const)[i]!, "normal", 5 + i)]);
    play(w, ais, 3000);
    expect(ais.every(([, a]) => Object.keys(memoryOf(a)).length >= 4)).toBe(true);
    const c = structuredClone({ w, ais, mem: ais.map(([, a]) => memoryOf(a)) });
    c.ais.forEach(([, a], i) => giveMemory(a, c.mem[i]!));
    expect(play(c.w, c.ais, 600)).toEqual(play(w, ais, 600));
  }, 60_000);

  it("no module of the AI keeps any of its own", () => {
    const sources = import.meta.glob("../src/sim/ai/*.ts", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
    expect(Object.keys(sources).length).toBeGreaterThan(6);
    for (const [path, src] of Object.entries(sources)) {
      if (path.endsWith("/memory.ts")) continue;
      expect(src, path).not.toMatch(/new Weak(Map|Set)/);
      expect(src, path).not.toMatch(/^(let|var) /m);
      expect(src, path).not.toMatch(/^(export )?const \w+(: [^=]+)? = new Map\(\)|^(export )?const \w+ = new Map<[^(]+\(\)/m);
    }
  });
});

it("a world whose terrain was put back has the regions of that terrain", () => {
  const w = createMapWorld("riverlands", { seed: 1 });
  const before = regionLabels(w, "ground").slice();
  const flooded = createMapWorld("archipelago", { seed: 1 });
  Object.assign(w, { terrain: flooded.terrain, width: flooded.width, height: flooded.height });
  expect(regionLabels(w, "ground")).toEqual(regionLabels(flooded, "ground"));
  expect(regionLabels(w, "ground")).not.toEqual(before);
});

/**
 * A crowded battle to measure (SPEED.md): every side's AI, and an army each
 * set down half way to the middle, so that they meet at once. The tests play
 * it with the lookup of src/sim/near.ts on and off; `npm run lab -- speed`
 * plays it on this code and on main's.
 */
import { createAiState, tickAi, type AiState } from "../../src/sim/ai/commander";
import { memoryOf } from "../../src/sim/ai/memory";
import { packData } from "../../src/online/copy";
import { createMapWorld } from "../../src/sim/maps";
import type { MutatorId } from "../../src/sim/rules";
import { sidesOf } from "../../src/sim/sides";
import { step } from "../../src/sim/sim";
import type { Faction, UnitKind, World } from "../../src/sim/types";
import { buildingCenter, hqOf, moveClassOf, passable, spawnUnit } from "../../src/sim/world";

const ARMY: readonly UnitKind[] = ["trooper", "stinger", "rocket-squad", "flak-crawler", "sniper", "wasp", "mortar", "mender", "mastodon", "lancer", "raptor", "hornet", "scout", "condor", "goliath"];
const STYLES = ["balanced", "airswarm", "boom", "ironclad"] as const;

export interface Crowd {
  w: World;
  ais: [Faction, AiState][];
}

export function crowd(map: string, perSide: number, o: { seed?: number; army?: readonly UnitKind[]; mutators?: MutatorId[] } = {}): Crowd {
  const seed = o.seed ?? 3, army = o.army ?? ARMY;
  const w = createMapWorld(map, { seed, objectives: true, ...(o.mutators ? { mutators: o.mutators } : {}) });
  const sides = sidesOf(w), mid = { x: w.width / 2, y: w.height / 2 };
  for (const f of sides) {
    const hq = hqOf(w, f), at = hq ? buildingCenter(hq) : mid;
    // (on small maps they start among each other: stacked units and all)
    const from = { x: at.x + (mid.x - at.x) * 0.7, y: at.y + (mid.y - at.y) * 0.7 };
    for (let i = 0, spot = 0; i < perSide; i++) {
      const kind = army[i % army.length]!;
      // a spiral outwards, two to a spot, wherever this kind can stand
      for (; spot < 40_000; spot++) {
        const turn = spot * 2.4, r = 0.45 * Math.sqrt(spot);
        const x = Math.floor(from.x + r * Math.cos(turn)) + 0.5, y = Math.floor(from.y + r * Math.sin(turn)) + 0.5;
        if (!passable(w, Math.floor(x), Math.floor(y), moveClassOf(kind))) continue;
        spot++;
        const u = spawnUnit(w, kind, f, x, y);
        if (i % 5 !== 4) u.order = { type: "attackMove", x: mid.x + (i % 7) - 3, y: mid.y + (i % 3) - 1 };
        break;
      }
    }
  }
  return { w, ais: sides.map((f, i) => [f, createAiState(STYLES[i]!, "hard", seed + i)]) };
}

/** Play on that many steps (or to the end). `see` gets everything that happened in each. */
export function play({ w, ais }: Crowd, steps: number, see?: (w: World) => void): void {
  for (let i = 0; i < steps && !w.winner; i++) {
    step(w, ais.flatMap(([f, s]) => tickAi(w, f, s)));
    see?.(w);
  }
}

/** Everything about it, as text: the world to the last bit, the AIs and what they remember. */
export const everything = ({ w, ais }: Crowd): string => packData({ w: { ...w, fx: [] }, ais: ais.map(([f, s]) => [f, s, memoryOf(s)]) });

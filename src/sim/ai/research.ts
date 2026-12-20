/**
 * The AI's research (UPGRADES.md): its HQ's levels as its build order needs
 * them (HQ-LEVELS.md), and the unit kinds it fields most of, its harvesters
 * and its turrets. Called
 * on every decision pass with what the build order has left over. The numbers
 * come from tools/pacing.ts: started sooner, or for fewer units, it starved
 * Air Swarm's raids (41% → 26% won) and let a lead at 4:00 stick (80%).
 */
import { TICK_RATE, UNITS } from "../balance";
import type { Command, Faction, Track, Unit, World } from "../types";
import { levelOf, maxLevel, pickResearchSite, researchBlocker, trackCost, trackOf } from "../upgrades";
import { hqOf } from "../world";
import type { AiState } from "./commander";

export const RESEARCH_AI = {
  /** Scrap it keeps in hand on top of a price. */
  keep: 150,
  /** …or this much, when it ties up its only factory of the kind. */
  keepOnly: 400,
  /** Nothing before this game time (s): the opening is for an army. (An HQ level its build order waits for comes when it's due.) */
  from: 300,
  /** Easy: nothing before this (s). */
  easyFrom: 480,
  /** Harvesters from this game time on (s). */
  harvestersFrom: 420,
  /** Rush and Air Swarm win early or not at all: no harvesters before this (s). */
  raidersFrom: 480,
  /** One research at a time, and two from this game time on (s). */
  twoFrom: 720,
  /** Level 3 from this game time on (s), the HQ's too unless a Gantry waits for it. */
  lv3From: 720,
  /** The HQ goes up a level with fewer Harvesters than it wants, but not fewer than this. */
  hqHarvesters: 3,
  /** …nor with less army than this: every scrap goes to units until then (a level bought at 0:33 got it overrun). */
  hqArmy: 1300,
  /** …until this game time (s; Easy the second): an AI that keeps losing its army still goes up. */
  hqArmyUntil: 240,
  easyHqArmyUntil: 360,
  /** Most scrap its units leave alone while it saves for an HQ level. */
  hqReserve: 600,
  /** A kind is worth upgrading with this many times the price in the field. */
  worth: 3,
  /** Ironclad's Mastodons count for this much more. */
  heavyLean: 1.5,
  /** Harvesters and turrets: worth upgrading from this many. */
  harvesters: 3,
  turrets: 2,
  /** Recyclers: from this many. */
  recyclers: 2
};

/** What the commander knows this pass. */
export interface ResearchContext {
  /** A raid at home: everything goes to the defence. */
  threatened: boolean;
  /** Enemy aircraft about and too little anti-air: its factories are wanted. */
  airShort: boolean;
  /** A Harvester is wanted or queued at the HQ, or its next level is due: no other research there. */
  harvesterDue: boolean;
  /** Scrap left once the next building and the Goliath fund are set aside. */
  spendable: number;
  army: readonly Unit[];
  harvesters: number;
}

/**
 * The HQ's next level, if it's time: as soon as it can be paid for when the
 * build order waits for it (`due`), else later on with scrap to spare.
 */
export function planHqLevel(
  w: World, faction: Faction, s: AiState,
  ctx: { due: boolean; threatened: boolean; harvesterDue: boolean; harvesters: number; scrap: number }
): { cmds: Command[]; spent: number } {
  const none = { cmds: [], spent: 0 };
  const hq = hqOf(w, faction);
  if (!hq || ctx.threatened || researchBlocker(w, faction, "hq", hq)) return none;
  const next = levelOf(w, faction, "hq") + 1;
  const price = trackCost("hq", next);
  if (ctx.harvesterDue && (!ctx.due || ctx.harvesters < RESEARCH_AI.hqHarvesters)) return none;
  if (!ctx.due) {
    const from = next > 1 ? RESEARCH_AI.lv3From : s.difficulty === "easy" ? RESEARCH_AI.easyFrom : RESEARCH_AI.from;
    if (w.tick / TICK_RATE < from || ctx.scrap < price + RESEARCH_AI.keep) return none;
  }
  if (ctx.scrap < price) return none;
  return { cmds: [{ type: "research", faction, buildingId: hq.id, track: "hq" }], spent: price };
}

/** The other research to start this pass (one at most), and what it costs. */
export function planResearch(w: World, faction: Faction, s: AiState, ctx: ResearchContext): { cmds: Command[]; spent: number } {
  const none = { cmds: [], spent: 0 };
  const t = w.tick / TICK_RATE;
  if (ctx.threatened || ctx.airShort || t < (s.difficulty === "easy" ? RESEARCH_AI.easyFrom : RESEARCH_AI.from)) return none;
  let going = 0;
  for (const b of w.buildings.values()) if (b.faction === faction && b.research && b.research.track !== "hq") going++;
  if (going >= (t >= RESEARCH_AI.twoFrom ? 2 : 1)) return none;
  const cap = t >= RESEARCH_AI.lv3From ? 3 : 2;
  /** Its next level is open to us, and there's somewhere free to research it. */
  const open = (track: Track, top = cap) => {
    const next = levelOf(w, faction, track) + 1;
    if (next > Math.min(top, maxLevel(track))) return null;
    const price = trackCost(track, next);
    if (ctx.spendable < price + RESEARCH_AI.keep || researchBlocker(w, faction, track)) return null;
    const at = pickResearchSite(w, faction, track, null);
    if (!at || (at.kind === "hq" && ctx.harvesterDue)) return null;
    const only = ![...w.buildings.values()].some((b) => b !== at && b.faction === faction && b.kind === at.kind && !b.site);
    if (only && at.kind !== "hq" && at.kind !== "tech-lab" && ctx.spendable < price + RESEARCH_AI.keepOnly) return null;
    return { track, price, at: at.id };
  };

  // the kinds it fields, most scrap's worth first (ties in kind order, as the army lists them)
  const fielded = new Map<Track, number>();
  for (const u of ctx.army) {
    const track = trackOf(u.kind);
    if (!track || u.kind === "mender") continue; // (Menders: the Airpad has fighters to make)
    const lean = s.strategy.heavy && u.kind === "mastodon" ? RESEARCH_AI.heavyLean : 1;
    fielded.set(track, (fielded.get(track) ?? 0) + UNITS[u.kind].cost * lean);
  }
  const units = [...fielded]
    .sort((a, b) => b[1] - a[1])
    .filter(([track, value]) => value >= RESEARCH_AI.worth * trackCost(track, Math.min(maxLevel(track), levelOf(w, faction, track) + 1)))
    .map(([track]) => track);

  const economy = t >= (s.strategy.name === "rush" || s.strategy.name === "airswarm" ? RESEARCH_AI.raidersFrom : 0);
  const harvester = economy && t >= RESEARCH_AI.harvestersFrom && ctx.harvesters >= RESEARCH_AI.harvesters ? open("harvester") : null;
  let unit: ReturnType<typeof open> = null;
  for (const track of units) if ((unit = open(track))) break;
  let turrets = 0;
  let recyclers = 0;
  for (const b of w.buildings.values()) {
    if (b.faction !== faction || b.site) continue;
    if (b.kind === "turret") turrets++;
    else if (b.kind === "recycler") recyclers++;
  }
  const pick = unit ?? harvester ?? (recyclers >= RESEARCH_AI.recyclers ? open("recycler") : null) ?? (turrets >= RESEARCH_AI.turrets ? open("turret") : null);
  if (!pick) return none;
  return { cmds: [{ type: "research", faction, buildingId: pick.at, track: pick.track }], spent: pick.price };
}

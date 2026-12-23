/** A battle carried from one page to another (REJOIN.md): the match as every page plays it, copied and moved to a copy. */
import { describe, expect, it } from "vitest";
import { chronicleOf, type Chronicle } from "../src/game/chronicle";
import { packData, readData, type BattleCopy } from "../src/online/copy";
import { BattleMatch } from "../src/online/match";
import type { BattleSetup, LogEvent } from "../src/online/protocol";
import { memoryOf } from "../src/sim/ai/memory";
import { worldHash } from "../src/sim/checksum";
import { step } from "../src/sim/sim";

const AI = { kind: "ai", difficulty: "normal" } as const;
const FOUR: BattleSetup = {
  id: "K7QM2XP4-1-a", map: "compass-rose", seed: 5, mutators: [], openers: { blue: "industry", red: "blitz" },
  seats: [{ side: "blue", kind: "human", name: "Ann" }, { side: "red", ...AI, strategy: "ironclad", seed: 6 }, { side: "green", ...AI, strategy: "boom", seed: 7 }, { side: "purple", ...AI, strategy: "airswarm", seed: 8 }],
  teams: { blue: "a", green: "a", red: "b", purple: "b" }, standIn: { strategy: "balanced", difficulty: "normal", seed: 9 }
};
const ISLES: BattleSetup = { ...FOUR, id: "K7QM2XP4-2-b", map: "archipelago", teams: undefined, seats: [FOUR.seats[0]!, { side: "red", ...AI, strategy: "skyforce", seed: 6 }] };

/** A page's match and its story, with everyone's log (blue is handed to an AI on tick 50). */
class Pretend {
  readonly match: BattleMatch;
  readonly story: Chronicle;
  constructor(readonly setup: BattleSetup) {
    this.match = new BattleMatch(setup);
    this.story = chronicleOf(this.match.world);
  }
  play(n: number): string[] {
    const out: string[] = [];
    for (let i = 0; i < n && !this.match.world.winner; i++) {
      const t = this.match.sealed();
      if (t <= this.match.world.tick) this.match.append(t === 50 ? [{ ai: "blue", on: true } satisfies LogEvent, t] : [t]);
      step(this.match.world, this.match.commandsFor(this.match.world.tick)!);
      for (const e of this.match.world.fx) this.story.onFx(e);
      this.story.tick();
      this.match.afterStep(this.match.world);
      out.push(worldHash(this.match.world));
    }
    return out;
  }
  copy() {
    const { world: w, have } = this.match;
    return { text: this.match.copy({ chronicle: this.story.snapshot(), scores: [["red", 12]] }), at: { tick: w.tick, have, h: worldHash(w) } };
  }
}

describe("a copy of a battle", () => {
  it.each([["four corners in teams", FOUR, 2400], ["two on islands", ISLES, 3600]] as const)("%s: another page moves to it and plays on exactly the same, AIs and story too", (_n, setup, ticks) => {
    const a = new Pretend(setup);
    a.play(ticks);
    const { text, at } = a.copy();
    const b = new Pretend(setup);
    b.play(130); // (it had begun by itself: nothing of that is left)
    const got = b.match.jump(text, at)!;
    expect(got.scene!.scores).toEqual([["red", 12]]);
    b.story.restore(got.scene!.chronicle);
    expect([b.match.world.tick, b.match.sealed(), b.match.have, b.match.whole, a.match.whole]).toEqual([ticks, ticks, a.match.have, false, true]);
    expect(b.match.aiPlays("blue")).toBe(true);
    expect(b.play(700)).toEqual(a.play(700));
    expect(b.story.snapshot()).toEqual(a.story.snapshot());
    expect(b.story.refs).toEqual(a.story.refs);
    const ais = (p: Pretend) => [...(p.match as unknown as { ais: Map<string, never> }).ais].map(([f, s]) => [f, s, memoryOf(s)]);
    expect(ais(b)).toEqual(ais(a));
  }, 60_000);

  it("keeps the log it held past the copy, and takes the rest from there", () => {
    const a = new Pretend(FOUR);
    a.play(300);
    const { text, at } = a.copy();
    const b = new Pretend(FOUR);
    b.play(40);
    // (it holds the battle up to tick 340, played up to 40)
    b.match.append([...Array.from({ length: 10 }, (_, i) => 40 + i), { ai: "blue", on: true }, ...Array.from({ length: 290 }, (_, i) => 50 + i)]);
    expect(b.match.jump(text, at)).not.toBeNull();
    expect([b.match.sealed(), b.match.have, b.match.world.tick]).toEqual([340, 341, 300]);
    expect(b.play(60)).toEqual(a.play(60));
  });

  it("one that is wrong in any way changes nothing", () => {
    const a = new Pretend(FOUR);
    a.play(200);
    const { text, at } = a.copy();
    const b = new Pretend(FOUR);
    b.play(20);
    const before = worldHash(b.match.world);
    const swap = (from: string, to: string) => {
      expect(text).toContain(from);
      return text.replace(from, to);
    };
    // (what the red AI keeps beside its state, replaced)
    const swapMemory = (by: string) => {
      const c = readData(text) as BattleCopy;
      const packed = packData({ ...c, ais: c.ais.map(([f, s, m]) => [f, s, f === "red" ? "HERE" : m]) });
      expect(packed).toContain('"HERE"');
      return packed.replace('"HERE"', by);
    };
    const wrong: [string, string, typeof at][] = [
      ["cut short", text.slice(0, -40), at], ["not a copy", "{}", at], ["nothing", "null", at], ["another tick", text, { ...at, tick: 300 }], ["another number", text, { ...at, h: "00000000" }],
      ["another map", swap('"mapId":"compass-rose"', '"mapId":"continent"'), at], ["another seed", swap('"seed":5', '"seed":6'), at],
      ["an AI's plans are nothing", swapMemory("null"), at], ["an AI's plans are a list", swapMemory("[]"), at],
      ["no fog", swap('"fog":{"blue"', '"fog":{"blau"'), at], ["no scrap account", swap('"factions":{"blue"', '"factions":{"blau"'), at],
      ["no units", swap('"units":', '"unitz":'), at], ["a stranger's seat", swap('["green",', '["mauve",'), at]
    ];
    for (const [what, t, w] of wrong) expect(b.match.jump(t, w), what).toBeNull();
    expect(b.match.jump(new Pretend(ISLES).copy().text, at)).toBeNull();
    expect([worldHash(b.match.world), b.match.world.tick, b.match.have, b.match.whole]).toEqual([before, 20, 20, true]);
  });

  it("the story keeps what only its first tick could tell: the bases, and the Goliaths there were", () => {
    const a = new Pretend(FOUR);
    a.play(100);
    const w = structuredClone(a.match.world);
    for (const b of w.buildings.values()) if (b.kind === "hq") w.buildings.delete(b.id);
    const late = chronicleOf(w);
    expect(late.refs).not.toEqual(a.story.refs);
    late.restore({ ...a.story.snapshot(), startGoliaths: { ...a.story.startGoliaths, red: 1 } });
    expect([late.refs, late.startGoliaths.red]).toEqual([a.story.refs, 1]);
  });

  it("an AI plays by this page's own book, whatever the copy says of its style", () => {
    const a = new Pretend(FOUR);
    a.play(200);
    const { text, at } = a.copy();
    const c = readData(text) as BattleCopy;
    const thin = packData({ ...c, ais: c.ais.map(([f, s, m]) => [f, { ...s, strategy: { name: s.strategy.name } }, m]) });
    const b = new Pretend(FOUR);
    expect(b.match.jump(thin, at)).not.toBeNull();
    expect(b.play(300)).toEqual(a.play(300));
  });

  it("a decided battle isn't one to come back to", () => {
    const a = new Pretend(FOUR);
    a.play(100);
    a.match.world.winner = "blue";
    const { text, at } = a.copy();
    expect(new Pretend(FOUR).match.jump(text, at)).toBeNull();
  });

  it("never goes back", () => {
    const a = new Pretend(FOUR);
    a.play(100);
    const { text, at } = a.copy();
    a.play(50);
    expect(a.match.jump(text, at)).toBeNull();
    expect(a.match.world.tick).toBe(150);
  });

  it("a page that came through one has no replay to give", () => {
    const a = new Pretend(FOUR);
    a.play(100);
    const { text, at } = a.copy();
    const b = new Pretend(FOUR);
    expect(a.match.record()).not.toBeNull();
    b.match.jump(text, at);
    expect(b.match.record()).toBeNull();
    b.play(200);
    expect(b.match.trail().map(([t]) => t)).toEqual([200, 300]);
  });
});

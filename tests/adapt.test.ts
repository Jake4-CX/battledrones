import { describe, expect, it } from "vitest";
import { AdaptiveView, type Look } from "../src/game/three/adapt";

// The picture's sharpness (ROUTES.md): it only gives way when the graphics are what's behind.
const look = (o: Partial<Look> = {}): Look => ({ ratio: 2, dpr: 2, shadows: "small", software: false, ...o });

/** Run `secs` of frames; `cost` says how long the next one takes and how much of it is the processor's. */
function play(v: AdaptiveView, l: Look, secs: number, cost: (l: Look) => { frame: number; work: number }): { seen: number[]; steps: number } {
  const seen = [l.ratio];
  let steps = 0;
  for (let t = 0; t < secs * 1000; ) {
    const { frame, work } = cost(l);
    const s = v.step(l, frame, work);
    t += frame;
    if (!s) continue;
    steps++;
    if (s.ratio !== undefined) seen.push((l.ratio = s.ratio));
    if (s.shadows !== undefined) l.shadows = s.shadows;
  }
  return { seen, steps };
}

/** A phone: the slower of processor and graphics sets the frame, on the screen's own 60 Hz beat (`serial`: one after the other). */
const phone = (o: { work: number; draw: number; base: number; px: number; serial?: boolean }) => (l: Look) => {
  const cpu = o.work + o.draw * (l.shadows === "off" ? 0.6 : 1);
  const gpu = o.base + o.px * l.ratio * l.ratio + (l.shadows === "off" ? 0 : 4);
  return { frame: Math.max(16.7, Math.ceil((o.serial ? cpu + gpu : Math.max(cpu, gpu)) / 16.7 - 1e-6) * 16.7), work: o.work };
};
const settled = (l: Look, cost: (l: Look) => { frame: number }) => cost(l).frame;

describe("a sharp picture", () => {
  it("stays sharp when the processor is what's slow, shadows and all", () => {
    const l = look();
    expect(play(new AdaptiveView(), l, 60, () => ({ frame: 90, work: 85 })).steps).toBe(0);
    expect(l).toEqual(look());
  });

  it("a trial that doesn't help is undone, and tried ever more rarely", () => {
    // half of a slow frame is the game's work, the rest the browser's: fewer pixels change nothing
    const l = look();
    const { seen, steps } = play(new AdaptiveView(), l, 300, () => ({ frame: 90, work: 46 }));
    expect(l.ratio).toBe(2);
    expect(l.shadows).toBe("small");
    expect(steps).toBeLessThanOrEqual(12); // (four rounds of short trials in five minutes)
    expect(Math.min(...seen)).toBeGreaterThan(0.9);
  });

  for (const [name, o, dpr, most] of [
    ["26 ms of work, graphics 64 ms", { work: 26, draw: 8, base: 8, px: 13 }, 2, 34],
    ["21 ms of work, graphics 50 ms", { work: 21, draw: 7, base: 6, px: 10 }, 2, 34],
    ["30 ms of work, graphics 73 ms", { work: 30, draw: 10, base: 9, px: 15 }, 2, 51],
    ["a 3x screen, 40 ms of work, graphics 98 ms", { work: 40, draw: 12, base: 8, px: 9.5 }, 3, 67]
  ] as const)
    it(`gives way on a phone whose graphics are behind (${name}), and settles`, () => {
      const l = look({ dpr, ratio: dpr });
      const { steps } = play(new AdaptiveView(), l, 240, phone(o));
      expect(settled(l, phone(o))).toBeLessThanOrEqual(most);
      expect(steps).toBeLessThan(20); // (in four minutes, the rounds ever farther apart)
    });

  it("without a graphics card it settles low, and never turns shadows on", () => {
    for (const work of [22, 45]) {
      const l = look({ ratio: 1, shadows: "off", software: true });
      const o = phone({ work, draw: 5, base: 5, px: work > 30 ? 40 : 22, serial: true });
      const { steps } = play(new AdaptiveView(), l, 240, o);
      expect(l.ratio).toBeLessThanOrEqual(1);
      expect(l.shadows).toBe("off");
      expect(steps).toBeLessThan(14);
    }
    const quick = look({ ratio: 1, dpr: 1, shadows: "off", software: true });
    expect(play(new AdaptiveView(), quick, 60, () => ({ frame: 16, work: 5 })).steps).toBe(0);
  });

  it("comes back once there's room, and when it turns out the processor is behind", () => {
    const quick = look({ ratio: 0.5, shadows: "off" });
    play(new AdaptiveView(), quick, 90, () => ({ frame: 16, work: 6 }));
    expect([quick.ratio, quick.shadows]).toEqual([2, "small"]);
    const busy = look({ ratio: 0.5, shadows: "off" });
    play(new AdaptiveView(), busy, 60, () => ({ frame: 90, work: 80 }));
    expect(busy.ratio).toBe(2);
    expect(busy.shadows).toBe("off"); // (no room for more work)
  });

  it("doesn't pulse: a sharpness that was too much isn't tried again and again", () => {
    // quick at 1x, too slow at 1.2x and up
    const { seen } = play(new AdaptiveView(), look(), 240, (k) => (k.ratio > 1.1 ? { frame: 60, work: 6 } : { frame: 16, work: 6 }));
    expect(seen.filter((r, i) => i > 0 && r > seen[i - 1]!).length).toBeLessThanOrEqual(4);
  });
});

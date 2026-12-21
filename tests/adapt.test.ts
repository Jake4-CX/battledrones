import { describe, expect, it } from "vitest";
import { ADAPT, AdaptiveView, type Look } from "../src/game/three/adapt";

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
    if ("ratio" in s) seen.push((l.ratio = s.ratio));
    else l.shadows = s.shadows === "on" ? "small" : s.shadows;
  }
  return { seen, steps };
}

describe("a sharp picture", () => {
  it("stays sharp when the processor is what's slow, shadows and all", () => {
    const l = look();
    expect(play(new AdaptiveView(), l, 60, () => ({ frame: 90, work: 85 })).steps).toBe(0);
    expect(l).toEqual(look());
  });

  it("gives way when the graphics are, until frames are quick enough", () => {
    const l = look();
    // (all the time goes on pixels: 100 ms at 2x)
    play(new AdaptiveView(), l, 30, (k) => ({ frame: 5 + 24 * k.ratio * k.ratio, work: 5 }));
    expect(l.ratio).toBeLessThan(1.4);
    expect(5 + 24 * l.ratio * l.ratio).toBeLessThanOrEqual(ADAPT.slow + 1);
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
    const { seen } = play(new AdaptiveView(), look(), 120, (k) => (k.ratio > 1.1 ? { frame: 60, work: 6 } : { frame: 16, work: 6 }));
    const ups = seen.filter((r, i) => i > 0 && r > seen[i - 1]!).length;
    expect(ups).toBeLessThanOrEqual(4);
  });

  it("with no graphics card it never turns shadows on", () => {
    const l = look({ ratio: 1, dpr: 1, shadows: "off", software: true });
    expect(play(new AdaptiveView(), l, 60, () => ({ frame: 16, work: 5 })).steps).toBe(0);
  });
});

import { describe, expect, it } from "vitest";
import { SAVER, defaults, describeNow, detailLevel, effective, parseGraphics, type Graphics } from "../src/game/graphics";
import { AdaptiveView, type Look } from "../src/game/three/adapt";
import { FramePacer } from "../src/game/three/pace";
import { Glide } from "../src/game/glide";

// Graphics settings (GRAPHICS.md).
describe("the choices", () => {
  it("start as the game always ran, with a limit of 60 on touch devices", () => {
    expect(defaults(true)).toEqual({ saver: false, fps: 60, sharpness: "auto", shadows: "auto", detail: "auto" });
    expect(defaults(false)).toEqual({ saver: false, fps: "screen", sharpness: "auto", shadows: "auto", detail: "auto" });
  });

  it("are read back as saved, and anything odd is the default", () => {
    const g: Graphics = { saver: true, fps: 30, sharpness: "low", shadows: "off", detail: "high" };
    expect(parseGraphics(JSON.stringify(g), false)).toEqual(g);
    expect(parseGraphics(null, true)).toEqual(defaults(true));
    expect(parseGraphics("{nope", true)).toEqual(defaults(true));
    expect(parseGraphics(JSON.stringify({ saver: 1, fps: 45, sharpness: "ultra", shadows: "on" }), false)).toEqual({ ...defaults(false), shadows: "on" });
    expect(parseGraphics("7", false)).toEqual(defaults(false));
  });

  it("battery saver overrides them while it's on, and leaves them as they were", () => {
    const g: Graphics = { saver: false, fps: "screen", sharpness: "high", shadows: "on", detail: "high" };
    expect(effective(g)).toEqual(g);
    expect(effective({ ...g, saver: true })).toEqual({ saver: true, ...SAVER });
    expect(SAVER).toEqual({ fps: 30, sharpness: "medium", shadows: "off", detail: "low" });
  });

  it("detail: Auto is medium on phones and tablets and high elsewhere, low where the processor draws; what's chosen is kept (SCENERY.md)", () => {
    const g = defaults(true);
    expect([detailLevel(g, true), detailLevel(g, false), detailLevel(g, false, true)]).toEqual(["medium", "high", "low"]);
    for (const detail of ["high", "medium", "low"] as const) expect(detailLevel({ ...g, detail }, true, true)).toBe(detail);
    expect(detailLevel(effective({ ...g, detail: "high", saver: true }), false)).toBe("low");
  });

  it("a save from before there was Detail keeps its other choices", () => {
    expect(parseGraphics('{"saver":true,"fps":30,"sharpness":"low","shadows":"off"}', true)).toEqual({ saver: true, fps: 30, sharpness: "low", shadows: "off", detail: "auto" });
  });

  it("says in words how it runs", () => {
    expect(describeNow({ fps: 59.7, ratio: 2, dpr: 2, shadows: true })).toBe("Drawing 60 frames a second at full sharpness, with shadows");
    expect(describeNow({ fps: 30.2, ratio: 1.3, dpr: 2, shadows: false })).toBe("Drawing 30 frames a second at 65% sharpness, without shadows");
  });
});

/** Refreshes of a `hz` screen for `secs`, a little uneven; the times it says to draw. */
function run(p: FramePacer, hz: number, secs: number, from = 1000): number[] {
  const out: number[] = [];
  for (let i = 0; i < hz * secs; i++) {
    const now = from + (i * 1000) / hz + (i % 3) * 0.3;
    if (p.due(now)) out.push(now);
  }
  return out;
}

describe("the frame limit", () => {
  it("draws the number asked for, on every kind of screen, evenly", () => {
    for (const [hz, fps, want] of [[60, 60, 60], [59.94, 60, 59.94], [60.5, 60, 60.5], [90, 60, 60], [120, 60, 60], [144, 60, 60], [165, 60, 60], [60, 30, 30], [120, 30, 30], [144, 30, 30], [50, 60, 50]] as const) {
      const p = new FramePacer();
      p.fps = fps;
      run(p, hz, 1, 0); // (the first half second it learns the screen's own speed)
      const t = run(p, hz, 10);
      expect(t.length / 10, `${fps} on ${hz} Hz`).toBeGreaterThan(want * 0.97);
      expect(t.length / 10, `${fps} on ${hz} Hz`).toBeLessThan(want * 1.03 + 0.5);
      const gaps = t.slice(20).map((x, i, a) => (i ? x - a[i - 1]! : 1000 / fps));
      // (never two refreshes more than the limit asks for)
      expect(Math.max(...gaps), `${fps} on ${hz} Hz`).toBeLessThan(Math.max(1000 / fps, 1000 / hz) + 1000 / hz + 1);
    }
  });

  it("with no limit draws on every refresh", () => {
    expect(run(new FramePacer(), 144, 2)).toHaveLength(288);
  });

  it("after a break carries on at its pace, with no burst to catch up", () => {
    const p = new FramePacer();
    p.fps = 30;
    run(p, 120, 2);
    expect(run(p, 120, 1, 60000).length).toBeLessThanOrEqual(31);
  });

  it("told to, draws on the next refresh whatever the limit (the canvas was just cleared)", () => {
    const p = new FramePacer();
    p.fps = 30;
    run(p, 120, 2, 0);
    p.due(2000);
    const at = [2008, 2016, 2025].map((t) => p.due(t));
    expect(at.filter(Boolean).length).toBeLessThanOrEqual(1);
    p.force();
    expect(p.due(2033)).toBe(true);
  });

  it("on a screen that slows down for a while still draws on every refresh it gets", () => {
    const p = new FramePacer();
    p.fps = 60;
    run(p, 60, 3);
    expect(run(p, 40, 2, 5000)).toHaveLength(80);
  });
});

describe("automatic sharpness with the settings", () => {
  const look = (o: Partial<Look> = {}): Look => ({ ratio: 2, dpr: 2, shadows: "small", software: false, ...o });
  const play = (l: Look, secs: number, limit: number, cost: (l: Look) => { frame: number; work: number }) => {
    const v = new AdaptiveView();
    let steps = 0;
    for (let t = 0; t < secs * 1000; ) {
      const c = cost(l);
      const frame = Math.max(limit, c.frame);
      const s = v.step(l, frame, c.work, limit);
      t += frame;
      if (!s) continue;
      steps++;
      if (s.ratio !== undefined) l.ratio = s.ratio;
      if (s.shadows !== undefined) l.shadows = s.shadows;
    }
    return steps;
  };

  it("doesn't take a limit of 30 for slowness, and gets sharp again under it", () => {
    const l = look();
    expect(play(l, 60, 33.3, () => ({ frame: 12, work: 5 }))).toBe(0);
    const low = look({ ratio: 0.7 });
    play(low, 90, 33.3, () => ({ frame: 12, work: 5 }));
    expect(low.ratio).toBe(2);
  });

  it("still gives way when the graphics can't keep even 30", () => {
    const l = look();
    play(l, 60, 33.3, (k) => ({ frame: 5 + 24 * k.ratio * k.ratio, work: 5 }));
    expect(l.ratio).toBeLessThan(1.5);
  });

  it("never touches what the player set", () => {
    const heavy = (k: Look) => ({ frame: 5 + 24 * k.ratio * k.ratio + (k.shadows === "off" ? 0 : 20), work: 5 });
    const sharp = look({ fixed: { ratio: true, shadows: false } });
    play(sharp, 60, 0, heavy);
    expect([sharp.ratio, sharp.shadows]).toEqual([2, "off"]);
    const shaded = look({ fixed: { ratio: false, shadows: true } });
    play(shaded, 60, 0, heavy);
    expect(shaded.shadows).toBe("small");
    expect(shaded.ratio).toBeLessThan(1.5);
    const both = look({ fixed: { ratio: true, shadows: true } });
    expect(play(both, 60, 0, heavy)).toBe(0);
    const off = look({ shadows: "off", ratio: 2, fixed: { ratio: false, shadows: true } });
    play(off, 60, 0, () => ({ frame: 12, work: 4 }));
    expect(off.shadows).toBe("off");
  });
});

describe("automatic shadows under a sharpness the player set", () => {
  const play = (l: Look, secs: number, cost: (l: Look) => { frame: number; work: number }) => {
    const v = new AdaptiveView();
    let off = 0;
    for (let t = 0; t < secs * 1000; ) {
      const c = cost(l);
      const s = v.step(l, c.frame, c.work);
      t += c.frame;
      if (l.shadows === "off") off += c.frame;
      if (s?.ratio !== undefined) l.ratio = s.ratio;
      if (s?.shadows !== undefined) l.shadows = s.shadows;
    }
    return off / (secs * 1000);
  };

  it("come back when dropping them didn't help", () => {
    for (const shadows of ["full", "small"] as const) {
      const l: Look = { ratio: 2, dpr: 2, shadows, software: false, fixed: { ratio: true, shadows: false } };
      const share = play(l, 240, () => ({ frame: 90, work: 46 }));
      expect(l.shadows).toBe(shadows);
      expect(share).toBeLessThan(0.05);
    }
  });

  it("stay off when it did", () => {
    const l: Look = { ratio: 2, dpr: 2, shadows: "full", software: false, fixed: { ratio: true, shadows: false } };
    play(l, 60, (k) => ({ frame: k.shadows === "full" ? 80 : k.shadows === "small" ? 78 : 50, work: 10 }));
    expect(l.shadows).toBe("off");
  });
});

describe("a flick of the map", () => {
  /** A flick of `v` px/ms seen on every refresh of a `hz` screen, then drawn `fps` times a second. */
  const flick = (hz: number, fps: number, v = 1.8) => {
    const g = new Glide();
    for (let i = 0; i < 12; i++) g.drag((v * 1000) / hz, 0, 100 + (i * 1000) / hz);
    g.release();
    let x = 0;
    for (let i = 0; i < fps * 3; i++) x += g.move(1000 / fps)?.x ?? 0;
    expect(g.move(16)).toBeNull();
    return x;
  };
  it("carries as far at any frame rate, on any screen", () => {
    const far = flick(60, 60);
    expect(far).toBeGreaterThan(250);
    expect(far).toBeLessThan(300);
    for (const [hz, fps] of [[60, 30], [120, 120], [120, 60], [120, 30], [144, 60], [90, 60]] as const) expect(flick(hz, fps) / far, `${hz} Hz, ${fps} drawn`).toBeCloseTo(1, 1);
  });

  it("a slow drag, a single move or a touch in between doesn't glide", () => {
    const g = new Glide();
    for (let i = 0; i < 10; i++) g.drag(1, 0, i * 16);
    g.release();
    expect(g.move(16)).toBeNull();
    g.drag(30, 0, 500);
    g.release();
    expect(g.move(16)).toBeNull();
    for (let i = 0; i < 10; i++) g.drag(20, 0, 1000 + i * 16);
    g.release();
    g.stop();
    expect(g.move(16)).toBeNull();
  });
});

/**
 * How sharp the 3D picture is (ROUTES.md): fed every frame's length, it says
 * when to draw fewer pixels, when to drop the shadows, and when to bring them
 * back. Engine-free.
 *
 * Fewer pixels only help when the graphics are what's behind, and a page can't
 * ask which it is. So every change of sharpness is a trial: the frames after
 * it are timed, and one that didn't pay is undone and left alone for a while.
 * A battle that is too much for the processor then stays sharp. (Screens show
 * frames on a fixed beat, so a small step can gain nothing where a big one
 * does: after one that didn't pay, a single deep one settles it.)
 */

export const ADAPT = {
  /** Frames longer than this (ms, averaged) are slow; shorter than `fast`, there's room. */
  slow: 42,
  fast: 22,
  /** The game's own work (drawing left out) at this share of a slow frame: no trial needed, it's the processor. */
  busy: 0.6,
  /** How long it must stay so before a step down, and before a step up (ms). */
  downAfter: 1200,
  upAfter: 6000,
  /** How long frames are left to settle after a step, and then timed before it is judged (ms). */
  settle: 400,
  judge: 1200,
  /** A step down must make frames at least this much shorter to stay; a step up may not make them this much longer. */
  gain: 0.12,
  /** What didn't pay isn't tried again for this long (ms), doubling each time up to `restMost`. */
  rest: 45000,
  restMost: 360000,
  /** With slow frames that aren't the graphics' fault, a sharpness that was lowered is tried higher after this (ms). */
  backAfter: 3000,
  min: 0.5
} as const;

/** What to change now, if anything. */
export type Step = { ratio?: number; shadows?: "full" | "small" | "off" } | null;

export interface Look {
  ratio: number;
  /** The sharpest the screen can show. */
  dpr: number;
  /** "full": the big shadow map; "small": the light one; "off": none. */
  shadows: "full" | "small" | "off";
  /** No graphics card: it starts at the cheapest look, and shadows never come. */
  software: boolean;
  /** What the player set (GRAPHICS.md) and is left alone. */
  fixed?: { ratio: boolean; shadows: boolean };
}

/** One direction's patience: how long until it may be tried again. */
class Rest {
  left = 0;
  private next: number = ADAPT.rest;
  failed(): void {
    this.left = this.next;
    this.next = Math.min(ADAPT.restMost, this.next * 2);
  }
}

export class AdaptiveView {
  /** Averaged frame length and the game's part of it (ms). */
  private frame = 16;
  private work = 8;
  private slowFor = 0;
  private slowFrames = 0;
  private fastFor = 0;
  private busyFor = 0;
  private readonly down = new Rest();
  private readonly up = new Rest();
  /** The change being judged: the look before it, what kind it was (`shade`: the shadows alone), and the frames since. */
  private trial: { from: Look; kind: "up" | "down" | "shade" | "deep"; to: NonNullable<Step>; before: number; age: number; sum: number; n: number } | null = null;
  private shadowsTried = false;
  /** Slow and quick, with the frame limit counted in: frames held back to 33 ms are neither slow nor a sign of trouble. */
  private slowAt: number = ADAPT.slow;
  private fastAt: number = ADAPT.fast;

  /** `frameMs` since the last frame, `workMs` of it spent working out what to draw; frames are at least `limitMs` apart. */
  step(look: Look, frameMs: number, workMs: number, limitMs = 0): Step {
    if (look.fixed?.ratio && look.fixed.shadows) return null;
    this.slowAt = Math.max(ADAPT.slow, limitMs * 1.35);
    this.fastAt = Math.max(ADAPT.fast, limitMs * 1.1);
    const ms = Math.min(1500, Math.max(1, frameMs));
    this.frame += (ms - this.frame) * 0.2;
    this.work += (Math.min(ms, workMs) - this.work) * 0.2;
    this.down.left = Math.max(0, this.down.left - ms);
    this.up.left = Math.max(0, this.up.left - ms);
    if (this.trial) return this.judge(this.trial, ms);
    const slow = this.frame > this.slowAt;
    this.slowFor = slow ? this.slowFor + ms : 0;
    this.slowFrames = slow ? this.slowFrames + 1 : 0;
    this.fastFor = this.frame < this.fastAt ? this.fastFor + ms : 0;
    const busy = this.work > ADAPT.busy * this.frame;
    this.busyFor = slow && (busy || this.down.left > 0) ? this.busyFor + ms : 0;
    // (a crawl acts within a few frames; a mild slump only once it has lasted)
    if ((this.slowFor > ADAPT.downAfter || (this.frame > 150 && this.slowFrames >= 3)) && !busy && this.down.left === 0) return this.cheaper(look);
    if (this.fastFor > ADAPT.upAfter) {
      this.fastFor = 0;
      return this.dearer(look, true);
    }
    if (this.busyFor > ADAPT.backAfter && !look.software) {
      this.busyFor = 0;
      return this.dearer(look, false);
    }
    return null;
  }

  private change(from: Look, kind: "up" | "down" | "shade" | "deep", to: NonNullable<Step>, before = this.frame): Step {
    this.trial = { from: { ...from }, kind, to, before, age: 0, sum: 0, n: 0 };
    this.slowFor = this.slowFrames = this.busyFor = 0;
    return to;
  }

  /** Time the frames since a change; undo it when it wasn't worth it. */
  private judge(t: NonNullable<AdaptiveView["trial"]>, ms: number): Step {
    t.age += ms;
    if (t.age < ADAPT.settle) return null;
    t.sum += ms;
    t.n++;
    if (t.age < ADAPT.settle + ADAPT.judge || t.n < 5) return null;
    this.trial = null;
    const now = t.sum / t.n;
    this.frame = now;
    const { from } = t;
    if (t.kind === "up" ? now < t.before * (1 + ADAPT.gain) || now < this.fastAt : now < t.before * (1 - ADAPT.gain)) return null;
    // (one deep step settles whether it's the graphics at all)
    if (t.kind === "down" && !from.software && from.ratio > 1.01)
      return this.change(from, "deep", { ratio: 1, shadows: from.fixed?.shadows ? from.shadows : "off" }, t.before);
    // (a lighter shadow map didn't do it: none at all; nor that: pixels, if they're ours to take)
    if (t.kind === "shade" && t.to.shadows === "small") return this.change(from, "shade", { shadows: "off" }, t.before);
    if (t.kind === "shade" && !from.fixed?.ratio && from.ratio > ADAPT.min)
      return this.change(from, "down", { ratio: Math.max(ADAPT.min, from.ratio * 0.7), shadows: from.shadows }, t.before);
    (t.kind === "up" ? this.up : this.down).failed();
    return { ratio: from.ratio, shadows: from.shadows };
  }

  /** One step cheaper, in order of what costs most for the least loss: pixels above 1×, the shadow map, shadows, then pixels again. */
  private cheaper(look: Look): Step {
    const k = Math.min(0.85, Math.sqrt(30 / this.frame));
    const { ratio = false, shadows = false } = look.fixed ?? {};
    if (!ratio && look.ratio > 1.01) return this.change(look, "down", { ratio: Math.max(1, look.ratio * k) });
    this.slowFor = this.slowFrames = 0;
    if (!shadows && look.shadows !== "off") return this.change(look, "shade", { shadows: look.shadows === "full" ? "small" : "off" });
    return !ratio && look.ratio > ADAPT.min ? this.change(look, "down", { ratio: Math.max(ADAPT.min, look.ratio * k) }) : null;
  }

  /** One step dearer: pixels first, then (`shadows`: only with room to spare, once a match) the shadows. */
  private dearer(look: Look, shadows: boolean): Step {
    if (!look.fixed?.ratio && look.ratio < look.dpr) return this.up.left === 0 ? this.change(look, "up", { ratio: Math.min(look.dpr, look.ratio * 1.2) }) : null;
    if (!shadows || look.shadows !== "off" || look.software || look.fixed?.shadows || this.shadowsTried) return null;
    this.shadowsTried = true;
    return { shadows: "small" };
  }
}

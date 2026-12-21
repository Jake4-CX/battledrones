/**
 * How sharp the 3D picture is (ROUTES.md): fed every frame's length and how
 * much of it the game was busy working (not drawing), it says when to draw fewer pixels, when
 * to drop the shadows, and when to bring them back. Engine-free.
 *
 * Fewer pixels only help when the graphics are what's behind. When the
 * processor is (a big battle, a slow phone, something else running), a blurred
 * picture is just as slow, so nothing is lowered, and what was comes back.
 */

export const ADAPT = {
  /** Frames longer than this (ms, averaged) are slow; shorter than `fast`, there's room. */
  slow: 42,
  fast: 22,
  /** The game's own share of a slow frame from which it, not the graphics, is what's behind. */
  busy: 0.4,
  /** How long it must stay so before a step down, and before a step up (ms). */
  downAfter: 1200,
  upAfter: 6000,
  /** With the processor behind and the picture lowered: a step up this often (ms). */
  backAfter: 3000,
  /** A sharpness that turned out too much isn't tried again for this long (ms). */
  capFor: 45000,
  min: 0.5
} as const;

/** What to do now, at most one thing per frame. */
export type Step = { ratio: number } | { shadows: "small" | "off" | "on" } | null;

export interface Look {
  ratio: number;
  /** The sharpest the screen can show. */
  dpr: number;
  /** "full": the big shadow map; "small": the light one; "off": none. */
  shadows: "full" | "small" | "off";
  /** No graphics card: it starts at the cheapest look, and shadows never come. */
  software: boolean;
}

export class AdaptiveView {
  /** Averaged frame length and the processor's part of it (ms). */
  private frame = 16;
  private work = 8;
  private slowFor = 0;
  private slowFrames = 0;
  private fastFor = 0;
  private busyFor = 0;
  private settle = 0;
  /** The last sharpness that was too much, and how long it stays off limits. */
  private cap = Infinity;
  private capLeft = 0;
  private shadowsTried = false;

  /** `frameMs` since the last frame, `workMs` of it spent working out what to draw. */
  step(look: Look, frameMs: number, workMs: number): Step {
    const ms = Math.min(1500, Math.max(1, frameMs));
    this.frame += (ms - this.frame) * 0.2;
    this.work += (Math.min(ms, workMs) - this.work) * 0.2;
    this.settle = Math.max(0, this.settle - ms);
    this.capLeft = Math.max(0, this.capLeft - ms);
    if (this.capLeft === 0) this.cap = Infinity;
    if (this.settle > 0) return null;
    const slow = this.frame > ADAPT.slow;
    const busy = slow && this.work > ADAPT.busy * this.frame;
    this.slowFor = slow && !busy ? this.slowFor + ms : 0;
    this.slowFrames = slow && !busy ? this.slowFrames + 1 : 0;
    this.busyFor = busy ? this.busyFor + ms : 0;
    this.fastFor = this.frame < ADAPT.fast ? this.fastFor + ms : 0;
    // (a crawl acts within a few frames; a mild slump only once it has lasted)
    if (this.slowFor > ADAPT.downAfter || (this.frame > 150 && this.slowFrames >= 3)) {
      this.slowFor = this.slowFrames = 0;
      this.settle = Math.min(1500, this.frame * 2);
      return this.down(look);
    }
    if (this.busyFor > ADAPT.backAfter) {
      this.busyFor = 0;
      return this.up(look, false);
    }
    if (this.fastFor > ADAPT.upAfter) {
      this.fastFor = 0;
      return this.up(look, true);
    }
    return null;
  }

  /** One step cheaper, in order of what costs most for the least loss: pixels above 1×, the shadow map, shadows, then pixels again. */
  private down(look: Look): Step {
    const k = Math.min(0.85, Math.sqrt(30 / this.frame));
    const lower = (min: number): Step => {
      this.cap = look.ratio;
      this.capLeft = ADAPT.capFor;
      this.frame = 30;
      return { ratio: Math.max(min, look.ratio * k) };
    };
    if (look.ratio > 1.01) return lower(1);
    if (look.shadows === "full") return { shadows: "small" };
    if (look.shadows === "small") return { shadows: "off" };
    return look.ratio > ADAPT.min ? lower(ADAPT.min) : null;
  }

  /** One step dearer: pixels first, then (`shadows`: only with room to spare, once a match) the shadows. */
  private up(look: Look, shadows: boolean): Step {
    const next = Math.min(look.dpr, look.ratio * 1.2);
    if (look.ratio < look.dpr && next < this.cap - 1e-6) {
      this.settle = 3000;
      return { ratio: next };
    }
    if (shadows && look.ratio >= Math.min(1, look.dpr) && look.shadows === "off" && !look.software && !this.shadowsTried) {
      this.shadowsTried = true;
      this.settle = 3000;
      return { shadows: "on" };
    }
    return null;
  }
}

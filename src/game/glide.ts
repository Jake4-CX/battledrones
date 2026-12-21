/**
 * The map gliding on after a flick (GRAPHICS.md): how fast the finger was
 * going, in CSS px a millisecond, and how far that carries it. All by time,
 * so a flick goes as far at 30 frames a second as at 120. Engine-free.
 */

/** How long a flick takes to lose most (63%) of its speed (ms). */
const FADE = 158;
/** Only what the finger did in this last moment counts (ms). */
const RECENT = 60;
/** Slower than this (px/ms) a finger was dragging, not flicking; and a glide this slow has stopped. */
const FLICK = 0.18;
const STOP = 0.024;

export class Glide {
  private moves: { x: number; y: number; t: number }[] = [];
  private vx = 0;
  private vy = 0;

  /** The finger dragged the map by (dx, dy) at `t` (ms). */
  drag(dx: number, dy: number, t: number): void {
    this.stop();
    this.moves.push({ x: dx, y: dy, t });
    if (this.moves.length > 24) this.moves.shift();
  }

  /** The finger lifted: glide on, if it was flicking. */
  release(): void {
    const m = this.moves;
    this.moves = [];
    const end = m.at(-1);
    if (!end || m.length < 2) return;
    // (each move covers the time since the one before it)
    let x = 0;
    let y = 0;
    let from = end.t;
    for (let i = m.length - 1; i > 0 && end.t - m[i - 1]!.t <= RECENT; i--) {
      x += m[i]!.x;
      y += m[i]!.y;
      from = m[i - 1]!.t;
    }
    const ms = end.t - from;
    if (ms <= 0 || Math.hypot(x, y) / ms < FLICK) return;
    this.vx = x / ms;
    this.vy = y / ms;
  }

  /** How far to pan for the `ms` gone by; null when it isn't gliding. */
  move(ms: number): { x: number; y: number } | null {
    if (this.vx === 0 && this.vy === 0) return null;
    const k = Math.exp(-ms / FADE);
    const far = FADE * (1 - k);
    const out = { x: this.vx * far, y: this.vy * far };
    this.vx *= k;
    this.vy *= k;
    if (Math.hypot(this.vx, this.vy) < STOP) this.vx = this.vy = 0;
    return out;
  }

  stop(): void {
    this.vx = this.vy = 0;
  }
}

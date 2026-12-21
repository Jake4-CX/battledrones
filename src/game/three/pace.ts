/**
 * The frame limit (GRAPHICS.md): told of every refresh of the screen, it says
 * which ones to draw on. Engine-free.
 *
 * It draws on the refresh nearest to when the next frame is due, so the number
 * over a second is right on any screen (60 on a 144 Hz one is two refreshes,
 * then three). A screen no faster than the limit is left alone: holding a frame
 * back there for a hair's difference would drop one every few seconds.
 */
export class FramePacer {
  /** Frames a second at most; "screen": no limit. */
  fps: number | "screen" = "screen";
  private last = -Infinity;
  private next = -Infinity;
  /** The screen's own beat (ms), from the refreshes seen; 0 until known. */
  private beat = 0;
  private readonly gaps: number[] = [];
  private forced = false;

  /** Draw on the next refresh, whatever the limit: the canvas was just cleared (a new size does that). */
  force(): void {
    this.forced = true;
  }

  /** The screen's own beat (ms), once it's known. */
  get refresh(): number {
    return this.beat || 1000 / 60;
  }

  /** A refresh at `now` (ms): draw on it? */
  due(now: number): boolean {
    const gap = now - this.last;
    this.last = now;
    if (gap > 0 && gap < 250) {
      this.gaps.push(gap);
      if (this.gaps.length === 30) {
        // (a busy game misses refreshes: the short gaps tell the beat, the very shortest may be a slip)
        this.beat = this.gaps.sort((a, b) => a - b)[3]!;
        this.gaps.length = 0;
      }
    }
    if (this.fps === "screen") return true;
    const every = 1000 / this.fps;
    if (this.beat === 0 || this.beat > 0.88 * every) {
      this.forced = false;
      return true;
    }
    if (!this.forced && now < this.next - this.beat / 2) return false;
    this.forced = false;
    // (long past due, after a break or a slow stretch: from here on, not to catch up)
    this.next = now - this.next > every ? now + every : this.next + every;
    return true;
  }
}

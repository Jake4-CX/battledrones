import { CEASEFIRE, TICK_RATE } from "../../sim/balance";
import { ceasefireLeft } from "../../sim/ceasefire";
import { rulesOf } from "../../sim/rules";
import { allied, sidesOf } from "../../sim/sides";
import type { World } from "../../sim/types";
import { announce } from "../announce";
import { sfx } from "../audio";
import type { GroundGfx } from "../three/ground-gfx";

/**
 * How a ceasefire looks and sounds (sim/ceasefire.ts, MATCH-OPTIONS.md): the
 * line halfway between the bases, on the ground and on the minimap, the
 * countdown by the clock (ui/hud.ts shows ceasefirePill), a warning a minute
 * and ten seconds before the end, and a horn when it's over.
 */

/** A piece of the line, in tiles: x0, y0, x1, y1. */
export type BorderLine = readonly [number, number, number, number];

/** Where the ceasefire line runs: one line across a duel's map, four meeting in the middle with four sides. Empty without the mutator. */
export function borderLines(w: World): BorderLine[] {
  const rules = rulesOf(w);
  if (!rules.ceasefire || !rules.homes) return [];
  const sides = sidesOf(w).filter((f) => rules.homes![f]);
  const homes = sides.map((f) => rules.homes![f]!);
  const out: BorderLine[] = [];
  for (let i = 0; i < homes.length; i++)
    for (let j = i + 1; j < homes.length; j++) {
      if (allied(w, sides[i]!, sides[j]!)) continue; // (allies cross into each other's ground: TEAMS.md)
      const [a, b] = [homes[i]!, homes[j]!];
      // every point of it is as far from one base as from the other: through the middle, square to the way between
      const [mx, my] = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const [ux, uy] = [-(b[1] - a[1]) / l, (b[0] - a[0]) / l];
      let lo = -Infinity;
      let hi = Infinity;
      // keep what satisfies p + q·t ≥ 0: on the map, and no third base nearer
      const keep = (p: number, q: number) => {
        if (Math.abs(q) < 1e-9) {
          if (p < -1e-9) hi = -Infinity;
        } else if (q > 0) lo = Math.max(lo, -p / q);
        else hi = Math.min(hi, -p / q);
      };
      keep(mx, ux);
      keep(w.width - mx, -ux);
      keep(my, uy);
      keep(w.height - my, -uy);
      for (const c of homes) {
        if (c === a || c === b) continue;
        // |m + u·t − c|² − |m + u·t − a|²
        keep((mx - c[0]) ** 2 + (my - c[1]) ** 2 - (mx - a[0]) ** 2 - (my - a[1]) ** 2, 2 * (ux * (a[0] - c[0]) + uy * (a[1] - c[1])));
      }
      if (hi - lo > 1e-6) out.push([mx + ux * lo, my + uy * lo, mx + ux * hi, my + uy * hi]);
    }
  return out;
}

/** The countdown by the clock ("4:59"), or null with no ceasefire on. */
export function ceasefirePill(w: World): string | null {
  const left = Math.ceil(ceasefireLeft(w) / TICK_RATE);
  return left > 0 ? `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}` : null;
}

/** What to say on this very tick: a warning, that it's over, or nothing. */
export function ceasefireNews(w: World): { text: string; sub: string; over: boolean } | null {
  if (!rulesOf(w).ceasefire) return null;
  const left = CEASEFIRE.secs * TICK_RATE - w.tick;
  if (left === 0) return { text: "Ceasefire over!", sub: "The line is down. Attack!", over: true };
  const secs = CEASEFIRE.warnings.find((s) => left === s * TICK_RATE);
  if (secs === undefined) return null;
  const when = secs >= 60 ? `${secs / 60} minute${secs === 60 ? "" : "s"}` : `${secs} seconds`;
  return { text: `Ceasefire ends in ${when}`, sub: secs >= 60 ? "Get your army to the line" : "Stand ready", over: false };
}

/** Amber: it shows on grass, sand and snow alike. */
const LINE = 0xffa836;
const LINE_CSS = "#ffbe5c";
/** Dashes, and the gaps between them (tiles). */
const DASH = 0.9;
const GAP = 0.55;
/** How long the line takes to fade once it's over (ms). */
const FADE_MS = 1600;

export class BorderView {
  private readonly lines: BorderLine[];
  /** 1 while the ceasefire is on, then down to 0. */
  private alpha = 1;

  constructor(private readonly w: World) {
    this.lines = borderLines(w);
  }

  /** After each sim tick: the warnings and the horn. */
  tick(): void {
    const n = ceasefireNews(this.w);
    if (!n) return;
    announce({ key: n.over ? "ceasefire-over" : "ceasefire-ending", text: n.text, sub: n.sub, tone: n.over ? "epic" : "info", priority: n.over ? 0 : 1 });
    sfx.play(n.over ? "siren" : "alert");
  }

  draw(g: GroundGfx, dtMs: number): void {
    if (this.lines.length === 0) return;
    this.alpha = ceasefireLeft(this.w) > 0 ? 1 : Math.max(0, this.alpha - dtMs / FADE_MS);
    if (this.alpha <= 0) return;
    for (const [x0, y0, x1, y1] of this.lines) {
      g.lineStyle(12, LINE, 0.2 * this.alpha, 0).lineBetween(x0, y0, x1, y1);
      const len = Math.hypot(x1 - x0, y1 - y0);
      g.lineStyle(3, LINE, this.alpha);
      for (let d = 0; d < len; d += DASH + GAP) {
        const e = Math.min(len, d + DASH);
        g.lineBetween(x0 + ((x1 - x0) * d) / len, y0 + ((y1 - y0) * d) / len, x0 + ((x1 - x0) * e) / len, y0 + ((y1 - y0) * e) / len);
      }
    }
  }

  minimap(ctx: CanvasRenderingContext2D, k: number): void {
    if (ceasefireLeft(this.w) === 0) return;
    ctx.save();
    ctx.strokeStyle = LINE_CSS;
    ctx.globalAlpha = 0.85;
    ctx.lineWidth = 2.5;
    ctx.setLineDash([7, 5]);
    for (const [x0, y0, x1, y1] of this.lines) {
      ctx.beginPath();
      ctx.moveTo(x0 * k, y0 * k);
      ctx.lineTo(x1 * k, y1 * k);
      ctx.stroke();
    }
    ctx.restore();
  }
}

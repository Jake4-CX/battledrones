import { FINAL_ASSAULT, TICK_RATE } from "../../sim/balance";
import { assaultMult, finalAssaultLeft } from "../../sim/final-assault";
import type { World } from "../../sim/types";
import { announce } from "../announce";
import { sfx } from "../audio";

/**
 * How the Final Assault looks and sounds (sim/final-assault.ts, CONTINENT.md):
 * warnings before it starts, a horn when it does, and by the clock (ui/hud.ts)
 * a countdown from the first warning on, then how many times the damage is.
 */

export function finalAssaultPill(w: World): { text: string; hot: boolean } | null {
  const ticks = finalAssaultLeft(w);
  if (ticks === null) return null;
  const left = Math.ceil(ticks / TICK_RATE);
  if (left > FINAL_ASSAULT.warnings[0]!) return null;
  // (rounded down: it never says more than it is)
  if (left === 0) return { text: `×${(Math.floor(assaultMult(w) * 10) / 10).toFixed(1)}`, hot: true };
  return { text: `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`, hot: left < 60 };
}

/** What to say on this very tick: a warning, that it's on, or nothing. */
export function finalAssaultNews(w: World): { text: string; sub: string; on: boolean } | null {
  const left = finalAssaultLeft(w);
  if (left === null) return null;
  if (left === 0) return assaultMult(w) === 1 ? { text: "Final Assault!", sub: "Buildings take more damage every minute. Finish it!", on: true } : null;
  const secs = FINAL_ASSAULT.warnings.find((s) => left === s * TICK_RATE);
  if (secs === undefined) return null;
  const when = secs >= 60 ? `${secs / 60} minute${secs === 60 ? "" : "s"}` : `${secs} seconds`;
  return { text: `Final Assault in ${when}`, sub: "Then attacks do ever more damage to buildings", on: false };
}

/** After each sim tick: the warnings and the horn. */
export function tellFinalAssault(w: World): void {
  const n = finalAssaultNews(w);
  if (!n) return;
  announce({ key: n.on ? "final-assault" : "final-assault-soon", text: n.text, sub: n.sub, tone: n.on ? "epic" : "info", priority: n.on ? 0 : 1 });
  sfx.play(n.on ? "siren" : "alert");
}

/** One match in a process of its own: lab.ts packs this with the game into one file, and sends it the match to play. */
import { play } from "./players";
import type { Spec } from "./types";

// lab.ts hangs up when it has the result, or is gone. (Leaving any sooner can lose the result on the way.)
process.on("disconnect", () => process.exit(0));

process.once("message", async (spec: Spec) => {
  try {
    const g = play(spec);
    let told = performance.now();
    for (;;) {
      const x = g.next();
      if (x.done) return void process.send!({ result: x.value });
      if (performance.now() - told < 500) continue;
      told = performance.now();
      process.send!({ min: x.value });
      await new Promise((r) => setImmediate(r)); // (or it would never hear that lab.ts is gone)
    }
  } catch (e) {
    process.send!({ error: e instanceof Error ? e.message : String(e) });
  }
});

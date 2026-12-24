// One battle of `npm run lab -- speed`, in a process of its own: a round on main's code, one on this, and so on.
// (In turn, so whatever else the computer is doing slows both; the best round of each counts.)
import { pathToFileURL } from "node:url";

process.on("disconnect", () => process.exit(0));
process.once("message", async ({ base, here, which, rounds }) => {
  try {
    const codes = await Promise.all([base, here].map((f) => import(pathToFileURL(f).href)));
    const best = [Infinity, Infinity], ends = ["", ""];
    for (let r = 0; r < rounds; r++)
      for (const [k, code] of codes.entries()) {
        const { ms, end } = code.round(which);
        best[k] = Math.min(best[k], ms);
        ends[k] = end;
        process.send({ part: (r * 2 + k + 1) / (rounds * 2) });
        await new Promise((ok) => setImmediate(ok)); // (or it would never hear that lab.ts is gone)
      }
    process.send({ base: best[0], here: best[1], same: ends[0] === ends[1] });
  } catch (e) {
    process.send({ error: e instanceof Error ? e.message : String(e) });
  }
});

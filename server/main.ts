/**
 * The game server by itself: `npm run serve` (after `npm run build`), or the
 * Docker image. Settings come from the environment: PORT, HOST, ROOT (the built
 * game), MAX_BATTLES, ORIGINS (other sites whose pages may connect, by commas).
 */
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { gameServer } from "./serve";

const env = process.env;
const root = resolve(env.ROOT ?? "dist");
const port = Number(env.PORT ?? 8080);
const max = Number(env.MAX_BATTLES ?? 200);
if (!existsSync(join(root, "index.html"))) {
  console.error(`No built game in ${root}: run npm run build first.`);
  process.exit(1);
}
if (!Number.isInteger(port) || !Number.isInteger(max) || max < 1) {
  console.error("PORT and MAX_BATTLES must be whole numbers.");
  process.exit(1);
}
const origins = (env.ORIGINS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
const server = await gameServer({ root, port, max, origins, ...(env.HOST ? { host: env.HOST } : {}) }).catch((e: Error) => {
  console.error(`Couldn't start: ${e.message}`);
  process.exit(1);
});
console.log(`Battle Drones on port ${server.port}, up to ${max} online battles at once`);
for (const sig of ["SIGINT", "SIGTERM"] as const) process.once(sig, () => void server.close().then(() => process.exit(0)));

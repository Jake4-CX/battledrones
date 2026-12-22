// The game server as one file, dist-server/server.mjs, that needs nothing but Node (ONLINE.md "Running it").
// Usage: node tools/build-server.mjs
import { build } from "esbuild";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
await build({
  absWorkingDir: root,
  entryPoints: ["server/main.ts"],
  outfile: "dist-server/server.mjs",
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node20",
  // (ws is CommonJS and asks for Node's own modules with require; the two extras speed it up where installed)
  banner: { js: `import { createRequire } from "node:module"; const require = createRequire(import.meta.url);` },
  external: ["bufferutil", "utf-8-validate"],
  logLevel: "warning"
});

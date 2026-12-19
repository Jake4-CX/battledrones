import { availableParallelism } from "node:os";
import { defineConfig } from "vitest/config";

// The suite plays hundreds of whole matches: on every core it makes the computer
// unusable meanwhile, so it takes half of them (--maxWorkers to say otherwise).
const half = Math.max(2, Math.floor(availableParallelism() / 2));

export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
    environment: "node",
    minWorkers: 1,
    maxWorkers: half
  }
});

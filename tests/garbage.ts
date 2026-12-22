/** A million garbage packets in four parts: link-fec.test.ts plays two and link-fec-b.test.ts two, beside each other. */
import { expect, it } from "vitest";
import { GATE_LIMIT, gateErrors, gatePasses, Viterbi } from "../src/link/modem/conv";
import { CRC_INIT, crc16 } from "../src/link/modem/crc";

export function rng(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function garbage(parts: readonly number[]): void {
  const steps = 210; // high plan: 188 payload + 16 CRC + 6 tail
  const v = new Viterbi(256);
  const soft = new Float64Array(2 * steps);
  const out = new Uint8Array(steps);
  // (each part well inside its timeout on a slow machine)
  for (const part of parts) {
    it(
      `with the gate and the CRC, accepts none of a million garbage packets (part ${part + 1} of 4)`,
      () => {
        const r = rng(4 + part * 1000);
        const cap = 188;
        let gateStops = 0;
        let accepted = 0;
        let closest = 1;
        for (let n = 0; n < 250_000; n++) {
          // garbage: what a receiver makes of noise, soft values of random sign and size
          for (let i = 0; i < 2 * steps; i++) soft[i] = (r() - 0.5) * 8;
          v.decode(soft, steps, out);
          const errs = gateErrors(out, steps, soft);
          closest = Math.min(closest, errs / (2 * steps));
          if (!gatePasses(errs, steps)) {
            gateStops++;
            continue;
          }
          let got = 0;
          for (let i = 0; i < 16; i++) got = (got << 1) | out[cap + i]!;
          if (crc16(out, cap, CRC_INIT) === got) accepted++;
        }
        expect(accepted).toBe(0);
        // the gate alone stops every one of them, and none comes within a point of it (11.4% at the least in the million)
        expect(gateStops).toBe(250_000);
        expect(closest).toBeGreaterThan(GATE_LIMIT + 0.01);
      },
      180_000
    );
  }
}

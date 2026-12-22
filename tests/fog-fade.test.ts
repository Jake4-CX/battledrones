import { describe, expect, it } from "vitest";
import { FOG_TARGET, FogFade } from "../src/game/fog-fade";
import { Vis } from "../src/sim/fog";

/** The fog of war's fade works out only what changes (CONTINENT.md), and looks the same. */
const W = 40;
const H = 30;

/** The whole map, faded and blurred every time: what the fade did before. */
class Plain {
  cur = new Float32Array((W + 2) * (H + 2)).fill(1);
  data = new Uint8Array((W + 2) * (H + 2)).fill(255);
  constructor(private shroud: number) {}
  update(vis: Uint8Array, step: number): void {
    const FW = W + 2;
    const FH = H + 2;
    for (let y = 0; y < FH; y++)
      for (let x = 0; x < FW; x++) {
        const inside = x > 0 && y > 0 && x <= W && y <= H;
        const v = inside ? vis[(y - 1) * W + x - 1] : Vis.Unexplored;
        const target = v === Vis.Visible ? FOG_TARGET.visible : v === Vis.Explored ? FOG_TARGET.explored : this.shroud;
        const i = y * FW + x;
        this.cur[i] = this.cur[i]! + (target - this.cur[i]!) * step;
      }
    for (let y = 0; y < FH; y++)
      for (let x = 0; x < FW; x++) {
        let sum = 0;
        let of = 0;
        for (let yy = Math.max(0, y - 1); yy <= Math.min(FH - 1, y + 1); yy++)
          for (let xx = Math.max(0, x - 1); xx <= Math.min(FW - 1, x + 1); xx++) {
            const k = (xx === x ? 2 : 1) * (yy === y ? 2 : 1);
            sum += this.cur[yy * FW + xx]! * k;
            of += k;
          }
        this.data[y * FW + x] = Math.round((sum / of) * 255);
      }
  }
}

/** A disc of sight around (cx, cy): what was in sight before is left explored. */
function look(vis: Uint8Array, cx: number, cy: number, r = 6): void {
  for (let i = 0; i < vis.length; i++) if (vis[i] === Vis.Visible) vis[i] = Vis.Explored;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if ((x - cx) ** 2 + (y - cy) ** 2 <= r * r) vis[y * W + x] = Vis.Visible;
}

describe("the fog's fade", () => {
  for (const shroud of [FOG_TARGET.unexplored, FOG_TARGET.uncharted])
    it(`is the picture it was, to within a level of 255, as sight moves about (shroud ${shroud})`, () => {
      const vis = new Uint8Array(W * H);
      const fade = new FogFade(W, H, shroud);
      const plain = new Plain(shroud);
      let worst = 0;
      for (let i = 0; i < 400; i++) {
        // (over every edge and corner, with stops long enough to settle)
        if (i % 7 === 0 && i % 100 < 60) look(vis, (i * 3) % (W + 1), (i * 2) % (H + 1));
        const step = i % 5 === 0 ? 0.4 : 0.17;
        fade.update(vis, step);
        plain.update(vis, step);
        for (let k = 0; k < fade.data.length; k++) worst = Math.max(worst, Math.abs(fade.data[k]! - plain.data[k]!));
      }
      expect(worst).toBeLessThanOrEqual(1);
    });

  it("settles on exactly the right shades, and then has nothing to send", () => {
    const vis = new Uint8Array(W * H);
    look(vis, 20, 15);
    const fade = new FogFade(W, H, FOG_TARGET.unexplored);
    expect(fade.update(vis, 0.17)).toBe(true);
    for (let i = 0; i < 100; i++) fade.update(vis, 0.17);
    expect(fade.update(vis, 0.17)).toBe(false);
    expect(fade.data[16 * (W + 2) + 21]).toBe(0);
    expect(fade.data[0]).toBe(Math.round(FOG_TARGET.unexplored * 255));
    look(vis, 22, 15);
    expect(fade.update(vis, 0.17)).toBe(true);
  });

  it("works out only the ground near what changes", () => {
    const vis = new Uint8Array(W * H);
    const fade = new FogFade(W, H, FOG_TARGET.uncharted);
    fade.update(vis, 0.17);
    expect(fade.blurred).toBe(0);
    vis[10 * W + 10] = Vis.Visible;
    fade.update(vis, 0.17);
    expect(fade.blurred).toBe(9);
  });
});

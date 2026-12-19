import { describe, expect, it } from "vitest";
import { playArea } from "../src/ui/awareness";

// The visible battlefield on screen: the window minus the build bar, wherever the bar sits.
describe("playArea", () => {
  const W = 1280;
  const H = 720;

  it("is the whole window with no build bar", () => {
    expect(playArea(W, H, null)).toEqual({ x0: 0, y0: 0, x1: W, y1: H });
  });

  it("stops at a landscape sidebar's left edge", () => {
    const bar = { left: 1100, top: 0, right: W, bottom: H, width: 180, height: H };
    expect(playArea(W, H, bar)).toEqual({ x0: 0, y0: 0, x1: 1100, y1: H });
  });

  it("stops above a full-width portrait bar", () => {
    const bar = { left: 0, top: 600, right: W, bottom: H, width: W, height: 120 };
    expect(playArea(W, H, bar)).toEqual({ x0: 0, y0: 0, x1: W, y1: 600 });
  });

  it("stops above the landscape bottom command grid, which starts at the left edge", () => {
    const bar = { left: 0, top: 520, right: 480, bottom: H, width: 480, height: 200 };
    expect(playArea(W, H, bar)).toEqual({ x0: 0, y0: 0, x1: W, y1: 520 });
  });
});

/**
 * Graphics settings (GRAPHICS.md): how often and how finely this device draws
 * the game, chosen in the pause menu and remembered here. The rules of a match
 * know nothing of it: they tick at their own pace whatever is drawn.
 */

export interface Graphics {
  /** Battery saver: SAVER, whatever the rest says. */
  saver: boolean;
  /** Frames a second at most, or as many as the screen shows. */
  fps: 30 | 60 | "screen";
  /** How sharp the 3D picture is; "auto": as sharp as the device keeps up with (three/adapt.ts). */
  sharpness: "auto" | "high" | "medium" | "low";
  shadows: "auto" | "on" | "off";
  /** How much of the ground, water and lava is loaded and drawn (SCENERY.md); "auto": by the device. */
  detail: "auto" | DetailLevel;
}
export type DetailLevel = "high" | "medium" | "low";
export type Drawing = Omit<Graphics, "saver">;

/** What battery saver sets. */
export const SAVER: Drawing = { fps: 30, sharpness: "medium", shadows: "off", detail: "low" };

/** The share of the screen's own sharpness each choice draws at. */
export const SHARP = { high: 1, medium: 0.67, low: 0.5 } as const;

/** Phones and tablets (`touch`) stop at 60: twice that only warms them. */
export const defaults = (touch: boolean): Graphics => ({ saver: false, fps: touch ? 60 : "screen", sharpness: "auto", shadows: "auto", detail: "auto" });

const ALLOWED = { saver: [false, true], fps: [30, 60, "screen"], sharpness: ["auto", "high", "medium", "low"], shadows: ["auto", "on", "off"], detail: ["auto", "high", "medium", "low"] } as const;

/** The choices as saved, keeping what makes sense of them. */
export function parseGraphics(raw: string | null, touch: boolean): Graphics {
  const out = defaults(touch);
  let saved: unknown = null;
  try {
    saved = JSON.parse(raw ?? "null");
  } catch {
    /* (a damaged save: the defaults) */
  }
  if (!saved || typeof saved !== "object") return out;
  for (const k of Object.keys(ALLOWED) as (keyof Graphics)[]) {
    const v = (saved as Record<string, unknown>)[k];
    if ((ALLOWED[k] as readonly unknown[]).includes(v)) (out as unknown as Record<string, unknown>)[k] = v;
  }
  return out;
}

/** What is drawn by, battery saver counted in. */
export const effective = (g: Graphics): Graphics => (g.saver ? { saver: true, ...SAVER } : g);

/** The detail to draw at: Auto spares phones the big textures, and a device with no graphics card (`software`) all of them. */
export const detailLevel = (g: Graphics, touch: boolean, software = false): DetailLevel =>
  g.detail !== "auto" ? g.detail : software ? "low" : touch ? "medium" : "high";

/** How the game runs right now, for the panel. */
export interface DrawingNow {
  fps: number;
  ratio: number;
  dpr: number;
  shadows: boolean;
}
export function describeNow(n: DrawingNow): string {
  const sharp = n.ratio >= n.dpr - 0.01 ? "full" : `${Math.round((100 * n.ratio) / n.dpr)}%`;
  return `Drawing ${Math.round(n.fps)} frames a second at ${sharp} sharpness, ${n.shadows ? "with" : "without"} shadows`;
}

// ------------------------------------------------------------ this device ---

const KEY = "battledrones.graphics";
let current: Graphics | null = null;
const listeners = new Set<(g: Graphics) => void>();

/** A phone or a tablet. */
export const onTouch = (): boolean => typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;

/** Is this WebGL context rasterising on the CPU (SwiftShader, llvmpipe…)? */
export function isSoftwareGl(gl: WebGLRenderingContext | WebGL2RenderingContext): boolean {
  try {
    const ext = gl.getExtension("WEBGL_debug_renderer_info");
    const name = String(gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
    return /swiftshader|llvmpipe|software|softpipe/i.test(name);
  } catch {
    return false;
  }
}

let soft: boolean | null = null;
/** Whether the processor does the drawing, there being no graphics card (asked once, of a canvas thrown away at once). */
export function softwareDrawing(): boolean {
  if (soft !== null) return soft;
  try {
    const gl = document.createElement("canvas").getContext("webgl2");
    soft = !!gl && isSoftwareGl(gl);
    gl?.getExtension("WEBGL_lose_context")?.loseContext();
  } catch {
    soft = false;
  }
  return soft;
}

/** This device's choices. */
export function graphics(): Graphics {
  if (current) return current;
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(KEY);
  } catch {
    /* storage unavailable: the defaults */
  }
  return (current = parseGraphics(raw, onTouch()));
}

/** Change some of them: saved, and drawn by at once. */
export function setGraphics(change: Partial<Graphics>): void {
  current = { ...graphics(), ...change };
  try {
    localStorage.setItem(KEY, JSON.stringify(current));
  } catch {
    /* ignore */
  }
  for (const f of listeners) f(current);
}

/** Hear of every change; returns how to stop. */
export function onGraphics(f: (g: Graphics) => void): () => void {
  listeners.add(f);
  return () => listeners.delete(f);
}

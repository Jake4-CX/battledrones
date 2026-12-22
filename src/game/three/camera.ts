import * as THREE from "three";
import { STOREY } from "./high";

/**
 * The RTS camera: a perspective camera looking north and down at a ground
 * point, its distance set by `zoom` (CSS px per tile at that point) and its
 * pitch easing from a steep strategic view when zoomed out to a lower,
 * more cinematic angle close in. World units are tiles: x east, z south
 * (the sim's y), y up. Over high ground (HIGH-GROUND.md) what's drawn, tapped
 * and held on to is at the ground's own height (`land`); the camera itself
 * climbs with it only close in, where it would else end up among the units.
 */

export const FOV = 34;
/** Pitch (degrees below the horizon) zoomed all the way out / all the way in. */
const PITCH_FAR = 62;
const PITCH_NEAR = 47;
const ZOOM_FAR = 18;
const ZOOM_NEAR = 110;
/** Nearer than the first of these to what it looks at (tiles) the camera starts to climb with high ground; at the second it climbs all the way. */
const CLIMB_FROM = 14;
const CLIMB_ALL = 7;
/** Over high ground a drag may take the camera this many times as far as the finger went: beside a cliff, where it climbs, it catches up in a few steps instead of leaping. */
const DRAG_MOST = 3;

export interface Pt {
  x: number;
  y: number;
}

const ndc = new THREE.Vector3();
const dir = new THREE.Vector3();
const tmp = new THREE.Vector3();
const proj = new THREE.Matrix4();
const ball = new THREE.Sphere();

export class CameraRig {
  readonly camera = new THREE.PerspectiveCamera(FOV, 1, 0.5, 600);
  /** Ground point the camera looks at (tiles). */
  x = 0;
  y = 0;
  /** CSS px per tile at the look-at point. */
  zoom = 40;
  /** Viewport size, CSS px. */
  width = 1;
  height = 1;
  /** How high the land stands at a tile point, 0 to a storey (null: a flat map). */
  land: ((x: number, y: number) => number) | null = null;
  /** The land smoothed out, for the camera to climb by (null: a flat map). */
  over: ((x: number, y: number) => number) | null = null;
  /** Look-at point limits (tiles). */
  bounds = { x0: -4, y0: -4, x1: 64, y1: 64 };
  private shakeT = 0;
  private shakeDur = 0;
  private shakeK = 0;
  private offset = new THREE.Vector3();
  /** The bit of high or low ground a drag has hold of, at its height (null: no drag, or it takes a new hold). */
  private grip: { x: number; y: number; h: number; sx: number; sy: number } | null = null;
  /** What the camera sees, as planes (see `near`). */
  private view = new THREE.Frustum();

  setViewport(w: number, h: number): void {
    this.width = Math.max(1, w);
    this.height = Math.max(1, h);
    this.camera.aspect = this.width / this.height;
    this.camera.updateProjectionMatrix();
    this.apply();
  }

  /** Pitch (radians below the horizon) for a zoom level. */
  pitchFor(zoom: number): number {
    const k = Math.min(1, Math.max(0, (zoom - ZOOM_FAR) / (ZOOM_NEAR - ZOOM_FAR)));
    const e = k * k * (3 - 2 * k);
    return THREE.MathUtils.degToRad(PITCH_FAR + (PITCH_NEAR - PITCH_FAR) * e);
  }

  /** Camera distance from the look-at point for the current zoom. */
  get distance(): number {
    return this.height / this.zoom / (2 * Math.tan(THREE.MathUtils.degToRad(FOV / 2)));
  }

  /** Recompute the camera transform from the rig state (and any shake). */
  apply(): void {
    this.x = Math.min(this.bounds.x1, Math.max(this.bounds.x0, this.x));
    this.y = Math.min(this.bounds.y1, Math.max(this.bounds.y0, this.y));
    const d = this.distance;
    const p = this.pitchFor(this.zoom);
    const c = this.camera;
    const h = this.over && d < CLIMB_FROM ? this.over(this.x, this.y) * Math.min(1, (CLIMB_FROM - d) / (CLIMB_FROM - CLIMB_ALL)) : 0;
    c.position.set(this.x, h + Math.sin(p) * d, this.y + Math.cos(p) * d);
    c.lookAt(this.x, h, this.y);
    if (this.offset.lengthSq() > 0) c.position.add(this.offset);
    c.updateMatrixWorld(true);
    this.view.setFromProjectionMatrix(proj.multiplyMatrices(c.projectionMatrix, c.matrixWorldInverse));
  }

  /** Does the camera see any of the ball of radius `r` round tile point (x, y) at height `h`? (Or nearly: it may say yes to one just past a corner.) */
  near(x: number, y: number, h: number, r: number): boolean {
    ball.center.set(x, h, y);
    ball.radius = r;
    return this.view.intersectsSphere(ball);
  }

  /** Aim at tile (x, y) on low land. */
  centerOn(x: number, y: number): void {
    this.grip = null;
    this.x = x;
    this.y = y;
    this.apply();
  }

  /** Bring tile (x, y) to the middle of the screen, however high it stands. */
  look(x: number, y: number): void {
    if (this.land) this.placeAt(x, y, this.width / 2, this.height / 2);
    else this.centerOn(x, y);
  }

  /** The land's height at a tile point. */
  private at(x: number, y: number): number {
    return this.land ? this.land(x, y) : 0;
  }

  /** Tile point (x, y, height h: the land's there) → CSS px on screen; `behind` when it can't be drawn. */
  project(x: number, y: number, h = this.at(x, y)): { x: number; y: number; behind: boolean } {
    ndc.set(x, h, y).project(this.camera);
    return { x: (ndc.x * 0.5 + 0.5) * this.width, y: (-ndc.y * 0.5 + 0.5) * this.height, behind: ndc.z > 1 };
  }

  /**
   * Tile point (x, y) → CSS px to point at it from screen point (sx, sy): where
   * it is drawn, or, for a ground point behind the camera (far enough south of
   * the tilted rig: across a 96-tile map, or less zoomed in), a point far below
   * the screen on the ground line from (sx, sy) towards it. project() mirrors
   * such a point up past the horizon, i.e. north of the view.
   */
  toward(x: number, y: number, sx: number, sy: number): Pt {
    const p = this.project(x, y);
    if (!p.behind) return { x: p.x, y: p.y };
    const g = this.ground(sx, sy);
    const c = this.camera;
    c.getWorldDirection(tmp);
    const depth = (px: number, pz: number) =>
      (px - c.position.x) * tmp.x - c.position.y * tmp.y + (pz - c.position.z) * tmp.z;
    const d0 = depth(g.x, g.y);
    const d1 = depth(x, y);
    // (past the far plane rather than behind: project() has the direction right)
    if (d1 >= d0) return { x: p.x, y: p.y };
    // walk from g towards (x, y) until a tile in front of the camera
    const k = (d0 - 1) / (d0 - d1);
    // (on the low land's plane, as measured: a storey up it could be behind the camera again)
    const q = this.project(g.x + (x - g.x) * k, g.y + (y - g.y) * k, 0);
    return { x: q.x, y: q.y };
  }

  /** CSS px → the ground point (tiles) under it, on the plane at height h. */
  ground(sx: number, sy: number, h = 0): Pt {
    const c = this.camera;
    ndc.set((sx / this.width) * 2 - 1, -(sy / this.height) * 2 + 1, 0.5).unproject(c);
    dir.copy(ndc).sub(c.position).normalize();
    // (always looking down; guard the horizon anyway)
    const dy = Math.min(-0.02, dir.y);
    const t = (h - c.position.y) / dy;
    return { x: c.position.x + dir.x * t, y: c.position.z + dir.z * t };
  }

  /** CSS px → the land under it: the first the line of sight meets, so a cliff hides what's behind it. */
  spot(sx: number, sy: number): Pt {
    const land = this.land;
    const b = this.ground(sx, sy);
    if (!land) return b;
    // down the line of sight from a storey up to the low land, in steps too short to miss a cliff
    const a = this.ground(sx, sy, STOREY);
    const over = (k: number) => STOREY * (1 - k) - land(a.x + (b.x - a.x) * k, a.y + (b.y - a.y) * k);
    const n = Math.min(400, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) * 8) + 1);
    let k1 = 0;
    while (k1 < n && over(k1 / n) > 0) k1++;
    let lo = Math.max(0, k1 - 1) / n;
    let hi = k1 / n;
    for (let i = 0; i < 12 && hi > lo; i++) {
      const m = (lo + hi) / 2;
      if (over(m) > 0) lo = m;
      else hi = m;
    }
    return { x: a.x + (b.x - a.x) * hi, y: a.y + (b.y - a.y) * hi };
  }

  /** The height of the land under a screen point. */
  private under(sx: number, sy: number): number {
    if (!this.land) return 0;
    const p = this.spot(sx, sy);
    return this.land(p.x, p.y);
  }

  /** World units spanned by one CSS px at tile point (x, y). */
  worldPerPx(x: number, y: number, h = this.at(x, y)): number {
    tmp.set(x, h, y);
    const d = Math.max(0.5, tmp.distanceTo(this.camera.position));
    return (2 * d * Math.tan(THREE.MathUtils.degToRad(FOV / 2))) / this.height;
  }

  /** Is tile point (x, y) on screen (with `pad` CSS px of slack)? */
  onScreen(x: number, y: number, pad = 0, h = this.at(x, y)): boolean {
    const s = this.project(x, y, h);
    return !s.behind && s.x >= -pad && s.x <= this.width + pad && s.y >= -pad && s.y <= this.height + pad;
  }

  /** The ground under the four screen corners (tiles): TL, TR, BR, BL; at the height of the land in the middle of the screen. */
  viewQuad(h = this.under(this.width / 2, this.height / 2)): Pt[] {
    return [
      this.ground(0, 0, h),
      this.ground(this.width, 0, h),
      this.ground(this.width, this.height, h),
      this.ground(0, this.height, h)
    ];
  }

  /** Bounding box of the visible ground (tiles): of the low land, so of all of it. */
  viewRect(): { x0: number; y0: number; x1: number; y1: number } {
    const q = this.viewQuad(0);
    return {
      x0: Math.min(...q.map((p) => p.x)),
      y0: Math.min(...q.map((p) => p.y)),
      x1: Math.max(...q.map((p) => p.x)),
      y1: Math.max(...q.map((p) => p.y))
    };
  }

  /** Move the look-at point so tile (x, y) sits under screen point (sx, sy). */
  placeAt(x: number, y: number, sx: number, sy: number): void {
    this.grip = null;
    const t = this.targetFor(x, y, sx, sy);
    this.x = t.x;
    this.y = t.y;
    this.apply();
  }

  /** The look-at point that would put tile (x, y) under screen point (sx, sy). */
  targetFor(x: number, y: number, sx: number, sy: number): Pt {
    const keep = { x: this.x, y: this.y };
    const h = this.at(x, y);
    this.x = x;
    this.y = y;
    this.apply();
    // (climbing as it goes, it takes a few more goes to settle)
    for (let i = 0; i < (this.over ? 8 : 3); i++) {
      const g = this.ground(sx, sy, h);
      this.x += x - g.x;
      this.y += y - g.y;
      this.apply();
    }
    const out = { x: this.x, y: this.y };
    this.x = keep.x;
    this.y = keep.y;
    this.apply();
    return out;
  }

  /** A finger moved by (dx, dy) CSS px, to (sx, sy): over high ground, what it took hold of stays under it. */
  drag(dx: number, dy: number, sx: number, sy: number): void {
    if (!this.land) return this.pan(dx, dy);
    let g = this.grip;
    // (another finger, or the middle of two, takes a hold of its own)
    if (!g || Math.hypot(sx - dx - g.sx, sy - dy - g.sy) > 1) {
      const p = this.spot(sx - dx, sy - dy);
      g = this.grip = { ...p, h: this.land(p.x, p.y), sx, sy };
    }
    g.sx = sx;
    g.sy = sy;
    const x0 = this.x;
    const y0 = this.y;
    // (climbing as it goes, it takes a few goes to settle)
    for (let i = 0; i < 6; i++) {
      const q = this.ground(sx, sy, g.h);
      this.x += g.x - q.x;
      this.y += g.y - q.y;
      this.apply();
    }
    const most = (DRAG_MOST * Math.hypot(dx, dy)) / this.zoom;
    const went = Math.hypot(this.x - x0, this.y - y0);
    if (went > most) {
      this.x = x0 + ((this.x - x0) * most) / went;
      this.y = y0 + ((this.y - y0) * most) / went;
      this.apply();
    }
    // stopped by the map's edge: turning back moves the map at once
    const b = this.bounds;
    if (this.x <= b.x0 || this.x >= b.x1 || this.y <= b.y0 || this.y >= b.y1) this.grip = null;
  }

  /** Move the map by (dx, dy) CSS px: keys and glides, and a finger on a flat map. */
  pan(dx: number, dy: number): void {
    this.grip = null;
    const cx = this.width / 2;
    const cy = this.height / 2;
    const h = this.under(cx, cy);
    const a = this.ground(cx, cy, h);
    const b = this.ground(cx - dx, cy - dy, h);
    this.x += b.x - a.x;
    this.y += b.y - a.y;
    this.apply();
  }

  /** Zoom to `zoom`, keeping the ground under screen point (sx, sy) fixed. */
  zoomAround(zoom: number, sx: number, sy: number): void {
    if (zoom === this.zoom) return;
    this.grip = null;
    const h = this.under(sx, sy);
    const a = this.ground(sx, sy, h);
    this.zoom = zoom;
    this.apply();
    for (let i = 0; i < (this.over ? 6 : 1); i++) {
      const b = this.ground(sx, sy, h);
      this.x += a.x - b.x;
      this.y += a.y - b.y;
      this.apply();
    }
  }

  /** Camera shake: `intensity` is a fraction of the viewport, like Phaser's. */
  shake(ms: number, intensity: number): void {
    if (this.shakeT < this.shakeDur && intensity < this.shakeK) return;
    this.shakeT = 0;
    this.shakeDur = ms;
    this.shakeK = intensity;
  }

  /** Per frame (real ms): advance the shake. */
  update(dtMs: number): void {
    if (this.shakeT < this.shakeDur) {
      this.shakeT += dtMs;
      const k = Math.max(0, 1 - this.shakeT / this.shakeDur);
      const amp = this.shakeK * this.width * this.worldPerPx(this.x, this.y, 0) * (0.4 + 0.6 * k);
      this.offset.set((Math.random() * 2 - 1) * amp, (Math.random() * 2 - 1) * amp * 0.7, 0);
    } else this.offset.set(0, 0, 0);
    this.apply();
  }
}

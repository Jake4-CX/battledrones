import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { EntityRenderer } from "../src/game/render/entities";
import { CameraRig } from "../src/game/three/camera";
import { SceneGroup, setStill } from "../src/game/three/scene-group";
import type { Unit, World } from "../src/sim/types";
import { createWorld, spawnBuilding, spawnUnit } from "../src/sim/world";

// Cheaper drawing (DRAWING.md): what isn't on screen or doesn't move costs next to nothing, and nothing can tell.
describe("a scene group", () => {
  const box = () => {
    const root = new THREE.Group();
    const part = new THREE.Group();
    part.position.x = 1;
    root.add(part);
    return { root, part, at: () => part.matrixWorld.elements[12] };
  };

  it("leaves a hidden child alone, and has it right the moment it shows", () => {
    const g = new SceneGroup();
    const c = box();
    g.add(c.root);
    g.updateMatrixWorld();
    expect(c.at()).toBe(1);
    c.root.visible = false;
    c.root.position.x = 10;
    g.updateMatrixWorld();
    expect(c.at()).toBe(1);
    expect(c.part.getWorldPosition(new THREE.Vector3()).x).toBe(11); // (asked, it answers right all the same)
    c.root.visible = true;
    g.updateMatrixWorld();
    expect(c.at()).toBe(11);
  });

  it("works out a child that stands still once more, then not until it stirs", () => {
    const g = new SceneGroup();
    const c = box();
    g.add(c.root);
    c.root.position.x = 5;
    setStill(c.root, true);
    g.updateMatrixWorld();
    expect(c.at()).toBe(6);
    c.root.position.x = 7;
    g.updateMatrixWorld();
    expect(c.at()).toBe(6);
    setStill(c.root, false);
    g.updateMatrixWorld();
    expect(c.at()).toBe(8);
    // hidden while it still had to be worked out: it is, once it shows
    c.root.visible = false;
    c.root.position.x = 9;
    setStill(c.root, true);
    g.updateMatrixWorld();
    c.root.visible = true;
    g.updateMatrixWorld();
    expect(c.at()).toBe(10);
  });

  it("follows its own place too", () => {
    const g = new SceneGroup();
    const c = box();
    g.add(c.root);
    g.position.x = 3;
    g.updateMatrixWorld();
    expect(c.at()).toBe(4);
  });
});

describe("the camera's near()", () => {
  it("says yes to everything on screen, at every zoom, and no far away", () => {
    const rig = new CameraRig();
    rig.setViewport(390, 844);
    for (const zoom of [14, 30, 45, 90]) {
      rig.zoom = zoom;
      rig.centerOn(30, 30);
      for (let y = -20; y < 90; y++) for (let x = -20; x < 90; x++) if (rig.onScreen(x, y)) expect(rig.near(x, y, 0, 0.5), `${x},${y} at ${zoom}`).toBe(true);
      expect(rig.near(400, 400, 0, 3)).toBe(false);
      expect(rig.near(30, 400, 0, 3)).toBe(false);
    }
  });
});

/** A renderer whose camera shows x < 20 of the map; blue is the player, and sees everything. */
function setup(sees: () => boolean = () => true): { w: World; r: EntityRenderer; sync: (n?: number) => void; ground: { calls: number }; fx: Map<string, number>; edge: { x: number } } {
  const w = createWorld(64, 64);
  w.tick = 50;
  const fx = new Map<string, number>();
  const ground = { calls: 0 };
  const edge = { x: 20 };
  const calls = new Proxy({} as Record<string | symbol, unknown>, {
    get: (t, k) => (k in t ? t[k] : () => fx.set(String(k), (fx.get(String(k)) ?? 0) + 1)),
    set: (t, k, v) => ((t[k] = v), true)
  });
  const view = {
    scene: new THREE.Scene(),
    terrain: { groundAt: () => (ground.calls++, 0), surfaceAt: () => 0, flyAt: () => 1.35, climbAt: () => 0, heightAt: () => 0, thinCanopy: () => {} },
    tweens: { add: () => {} },
    rig: { zoom: 45, pitchFor: () => 1, near: (x: number, _y: number, _h: number, r: number) => x < edge.x + r }
  };
  const r = new EntityRenderer(view as never, w, calls as never, sees, () => true, (f) => f === "blue", sees);
  return { w, r, ground, fx, edge, sync: (n = 1) => { for (let i = 0; i < n; i++) r.sync(1, new Map(), 16); } };
}
const root = (r: EntityRenderer, id: number) => (r as unknown as { views: Map<number, { m: { root: THREE.Object3D } }> }).views.get(id)!.m.root;

describe("a unit off screen", () => {
  it("is still seen, selectable and in its right place; it just isn't drawn", () => {
    const s = setup();
    const us = (["stinger", "trooper", "wasp", "harvester"] as const).map((k, i) => spawnUnit(s.w, k, "blue", 40, 10 + i * 4));
    s.sync();
    for (const u of us) {
      expect(s.r.isShown(u.id), u.kind).toBe(true);
      expect(root(s.r, u.id).visible, u.kind).toBe(false);
      u.x += 5;
    }
    s.sync();
    for (const u of us) {
      expect(s.r.pos(u.id), u.kind).toMatchObject({ x: 45, y: u.y });
      expect(s.r.muzzle(u.id)!.x, u.kind).toBeGreaterThan(43); // (a shot leaves from where it is)
      expect(s.r.muzzle(u.id)!.x, u.kind).toBeLessThan(47);
    }
    s.edge.x = 60;
    s.sync();
    for (const u of us) {
      expect(root(s.r, u.id).visible, u.kind).toBe(true);
      expect(root(s.r, u.id).position.x, u.kind).toBe(45);
    }
  });

  it("comes back facing as it does, with nothing left over from before", () => {
    const s = setup();
    const u: Unit = spawnUnit(s.w, "stinger", "blue", 40, 10);
    s.sync();
    u.facing = u.aim = 2;
    s.sync(120);
    s.edge.x = 60;
    s.sync();
    expect(s.r.pose(u.id)!.face).toBeCloseTo(2, 2);
    expect(s.r.pose(u.id)!.aim).toBeCloseTo(2, 2);
  });

  it("costs one look at the ground, and stirs up no dust", () => {
    const s = setup();
    const u = spawnUnit(s.w, "stinger", "blue", 40, 10);
    s.sync();
    s.ground.calls = 0;
    for (let i = 0; i < 20; i++) {
      u.y += 0.2;
      s.sync();
    }
    expect(s.ground.calls).toBe(20);
    expect(s.fx.get("dust") ?? 0).toBe(0);
  });
});

describe("a building", () => {
  it("off screen isn't drawn, but is still seen, health and all", () => {
    const s = setup();
    const b = spawnBuilding(s.w, "fab-plant", "blue", 45, 10);
    s.sync();
    expect(root(s.r, b.id).visible).toBe(false);
    expect(s.r.isShown(b.id)).toBe(true);
    b.hp /= 4;
    s.sync();
    expect(s.r.shownHp(b.id)).toBeCloseTo(0.25, 5);
    s.edge.x = 60;
    s.sync();
    expect(root(s.r, b.id).visible).toBe(true);
  });

  it("destroyed in the fog off screen, it still stands as remembered when the camera gets there", () => {
    let inSight = true;
    const s = setup(() => inSight);
    const b = spawnBuilding(s.w, "fab-plant", "red", 45, 10);
    s.sync();
    inSight = false;
    s.sync();
    s.w.buildings.delete(b.id);
    s.sync();
    expect(s.r.isShown(b.id)).toBe(true);
    expect(root(s.r, b.id).visible).toBe(false);
    s.edge.x = 60;
    s.sync();
    expect(root(s.r, b.id).visible).toBe(true);
    s.edge.x = 20;
    s.sync();
    expect(root(s.r, b.id).visible).toBe(false);
  });

  it("sold off screen, it can be seen sinking if the camera gets there", () => {
    const s = setup();
    const b = spawnBuilding(s.w, "fab-plant", "blue", 45, 10);
    s.sync();
    const o = root(s.r, b.id);
    s.r.markSold(b.id);
    s.w.buildings.delete(b.id);
    s.sync();
    expect(o.visible).toBe(true);
  });

  it("stands still until its turret turns, and once sold it sinks", () => {
    const s = setup();
    const b = spawnBuilding(s.w, "turret", "blue", 10, 10);
    s.sync(400);
    const o = root(s.r, b.id);
    expect(o.userData.still).toBe(true);
    b.facing += 1;
    s.sync();
    expect(o.userData.still).toBe(false);
    s.sync(400);
    expect(o.userData.still).toBe(true);
    s.r.markSold(b.id);
    s.w.buildings.delete(b.id);
    s.sync();
    expect(o.userData.still).toBe(false);
  });
});

describe("over high ground", () => {
  it("an aircraft flies as high as the terrain says it should there, not a fixed height over what's under it", () => {
    const s = setup();
    const t = (s.r as unknown as { v: { terrain: { flyAt: (x: number, y: number) => number } } }).v.terrain;
    t.flyAt = (x) => (x < 12 ? 3 : 1.35);
    const near = spawnUnit(s.w, "wasp", "blue", 10, 10);
    const far = spawnUnit(s.w, "wasp", "blue", 14, 10);
    s.sync();
    expect(Math.abs(root(s.r, near.id).position.y - 3)).toBeLessThan(0.07);
    expect(Math.abs(root(s.r, far.id).position.y - 1.35)).toBeLessThan(0.07);
  });
});

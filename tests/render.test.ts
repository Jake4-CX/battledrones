import * as THREE from "three";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EntityRenderer } from "../src/game/render/entities";
import { ObjectiveRenderer } from "../src/game/render/objectives";
import { PowerRenderer } from "../src/game/render/powers";
import { createMapWorld } from "../src/sim/maps";
import { restoreWorld } from "../src/game/restore";
import { Canopy } from "../src/game/three/canopy";
import type { SquadRig } from "../src/game/three/infantry";
import { UNITS } from "../src/sim/balance";
import { step } from "../src/sim/sim";
import type { Faction, FxEvent, Unit, World } from "../src/sim/types";
import { buildingDef, unitDef, type ModelInstance } from "../src/game/three/models";
import { createWorld, spawnBuilding, spawnUnit } from "../src/sim/world";

// The entity renderer headless: a real scene graph, a stubbed view (flat ground), no WebGL. Its light
// pools want a canvas texture: a do-nothing canvas stands in for the DOM.
const noop: unknown = new Proxy(function () {}, { get: (_t, k) => (k === Symbol.toPrimitive ? () => 0 : noop), apply: () => noop });
(globalThis as { document?: unknown }).document ??= { createElement: () => ({ width: 0, height: 0, getContext: () => noop, style: {} }) };

const FRAME = 1000 / 60;

interface Rig {
  r: EntityRenderer;
  w: World;
  /** Effect calls by name. */
  fx: Map<string, number>;
  /** The squads the trees were last thinned over (x, y pairs). */
  thinned: number[];
  sync: (frames?: number) => void;
}

/** A renderer for blue that sees only x < 20 (and draws enemy units it's shown by `shown`). */
function setup(o: { shown?: (u: Unit) => boolean; friendly?: (f: string) => boolean; remembered?: () => boolean; sight?: (x: number) => boolean } = {}): Rig {
  const w = createWorld(64, 64);
  w.tick = 50;
  const fxCalls = new Map<string, number>();
  const fx = new Proxy({} as Record<string | symbol, unknown>, {
    get: (t, k) => (k in t ? t[k] : () => fxCalls.set(String(k), (fxCalls.get(String(k)) ?? 0) + 1)),
    set: (t, k, v) => ((t[k] = v), true)
  });
  const out: Rig = { r: null!, w, fx: fxCalls, thinned: [], sync: () => {} };
  const view = {
    scene: new THREE.Scene(),
    terrain: {
      groundAt: () => 0,
      surfaceAt: () => 0, flyAt: () => 1.35, climbAt: () => 0,
      heightAt: () => 0,
      thinCanopy: (pts: ArrayLike<number>, n: number) => (out.thinned = Array.from(pts).slice(0, n * 2))
    },
    tweens: { add: () => {} },
    rig: { zoom: 45, pitchFor: () => 1, near: () => true }
  };
  const visibleAt = o.sight ?? ((x: number) => x < 20);
  const r = new EntityRenderer(
    view as never,
    w,
    fx as never,
    visibleAt,
    o.remembered ?? (() => false),
    o.friendly ?? ((f) => f === "blue"),
    o.shown ?? ((u) => visibleAt(u.x))
  );
  const prev = new Map<number, { x: number; y: number }>();
  out.r = r;
  out.sync = (frames = 1) => {
    for (let i = 0; i < frames; i++) r.sync(1, prev, FRAME);
  };
  return out;
}

const views = (r: EntityRenderer) => (r as unknown as { views: Map<number, { squad: SquadRig | null; face: number; condor: { riders: Map<number, unknown> } | null }> }).views;
const rigOf = (r: EntityRenderer, id: number) => views(r).get(id)!.squad!;
/** Each robot's world position on the ground (x, z). */
function robots(rig: SquadRig): [number, number][] {
  rig.root.updateMatrixWorld(true);
  return rig.bots.map((b) => {
    const p = b.b[0]!.getWorldPosition(new THREE.Vector3());
    return [p.x, p.z];
  });
}

afterEach(() => vi.restoreAllMocks());

describe("squads out of sight (R8)", () => {
  it("a squad trained in the fog is simply standing there when first seen, not popping in", () => {
    const { r, w, sync } = setup();
    const u = spawnUnit(w, "trooper", "red", 40, 40);
    sync(120);
    u.x = u.y = 10;
    sync();
    const rig = rigOf(r, u.id);
    expect(rig.bots.map((b) => b.pop)).toEqual([1, 1, 1, 1, 1]);
    for (const b of rig.bots) expect(b.b[0]!.scale.x).toBeGreaterThan(1);
  });

  it("robots dropped in the fog by a Condor never seen land at once, not streaking in from the map's corner", () => {
    const { r, w, fx, sync } = setup();
    const c = spawnUnit(w, "condor", "red", 45, 30);
    sync();
    const s = spawnUnit(w, "rocket-squad", "red", 45, 31);
    r.onFx({ type: "disembark", faction: "red", carrierId: c.id, unitIds: [s.id], x: 45, y: 31, bailout: false } as FxEvent);
    sync(30);
    s.x = s.y = 12;
    sync();
    const rig = rigOf(r, s.id);
    expect(rig.bots.every((b) => !b.trip)).toBe(true);
    for (const [x, z] of robots(rig)) expect(Math.hypot(x - 12, z - 12)).toBeLessThan(0.5);
    expect(fx.get("landing") ?? 0).toBe(0);
  });

  it("a squad that loses robots out of sight shows only its survivors, and no sparks from the fog", () => {
    const { r, w, fx, sync } = setup();
    const u = spawnUnit(w, "trooper", "red", 10, 10);
    sync(10);
    u.x = 40;
    sync();
    u.hp = UNITS.trooper.hp * 0.4; // 2 of 5 standing
    sync(30);
    u.x = 10;
    sync(60);
    const rig = rigOf(r, u.id);
    expect(rig.standing().length).toBe(2);
    expect(fx.get("robotDown") ?? 0).toBe(0);
  });

  it("a Sniper Team hidden in the woods in our sight settles without a spark", () => {
    const { r, w, fx, sync } = setup({ shown: (u) => u.kind !== "sniper" && u.x < 20 });
    const u = spawnUnit(w, "sniper", "red", 10, 10);
    sync(5);
    u.hp = UNITS.sniper.hp * 0.4;
    sync(200);
    expect(rigOf(r, u.id).standing().length).toBe(1);
    expect(fx.get("robotDown") ?? 0).toBe(0);
  });
});

describe("shots from units not on show (R9)", () => {
  it("muzzle() gives no point for a unit out of sight, so the shot leaves the sim's position", () => {
    const { r, w, sync } = setup();
    const a = spawnUnit(w, "sniper", "red", 40, 10);
    const b = spawnUnit(w, "stinger", "red", 41, 10);
    const c = spawnUnit(w, "sniper", "red", 10, 10);
    sync();
    expect(r.muzzle(a.id)).toBeNull();
    expect(r.muzzle(b.id)).toBeNull();
    const m = r.muzzle(c.id)!;
    expect(Math.hypot(m.x - 10, m.y - 10)).toBeLessThan(0.5);
  });
});

describe("a squad turning to fire (R10)", () => {
  it("wheels its formation round smoothly instead of every robot jumping on the shot", () => {
    const { r, w, sync } = setup({ friendly: () => true });
    const s = spawnUnit(w, "trooper", "blue", 16.5, 16.5);
    s.facing = 0;
    sync(30);
    const e = spawnUnit(w, "stinger", "red", 16.5, 19);
    e.hp = 1e9;
    let jump = -1;
    for (let t = 0; t < 200 && jump < 0; t++) {
      const fired = s.firedTick;
      step(w, []);
      const before = robots(rigOf(r, s.id));
      if (s.firedTick !== fired)
        for (const ev of w.fx) if (ev.type === "shot" && ev.sourceId === s.id) r.fired(ev.sourceId, Math.atan2(ev.tx - ev.x, -(ev.ty - ev.y)));
      sync();
      if (s.firedTick !== fired) jump = Math.max(...robots(rigOf(r, s.id)).map(([x, z], i) => Math.hypot(x - before[i]![0], z - before[i]![1])));
    }
    expect(jump).toBeGreaterThan(0);
    expect(jump).toBeLessThan(0.15);
    // …and it does come round to its new facing
    sync(60);
    expect(Math.abs(views(r).get(s.id)!.face - s.facing)).toBeLessThan(0.02);
  });
});

describe("Condor passengers (L3)", () => {
  function loaded(rig: Rig, faction: Faction, x: number) {
    const c = spawnUnit(rig.w, "condor", faction, x, 10);
    const s = spawnUnit(rig.w, "trooper", faction, x, 10);
    rig.w.units.delete(s.id);
    c.passengers = [s];
    return c;
  }

  it("are seated in our own Condors, but an enemy Condor's bay shows empty", () => {
    const rig = setup();
    const ours = loaded(rig, "blue", 8);
    const theirs = loaded(rig, "red", 12);
    rig.sync(3);
    expect(views(rig.r).get(ours.id)!.condor!.riders.size).toBe(1);
    expect(views(rig.r).get(theirs.id)!.condor!.riders.size).toBe(0);
  });

  it("are all shown to a spectator watching with the fog off", () => {
    const rig = setup({ friendly: () => true });
    const theirs = loaded(rig, "red", 12);
    rig.sync(3);
    expect(views(rig.r).get(theirs.id)!.condor!.riders.size).toBe(1);
  });
});

describe("GPU resources of views that go (L11)", () => {
  it("frees each squad rig's skeleton (its bone texture) and a Condor's own material", () => {
    const disposed = vi.spyOn(THREE.Skeleton.prototype, "dispose");
    const { r, w, sync } = setup();
    const hidden = spawnUnit(w, "trooper", "red", 40, 10);
    const dead = spawnUnit(w, "rocket-squad", "blue", 10, 10);
    const c = spawnUnit(w, "condor", "blue", 12, 12);
    const p = spawnUnit(w, "sniper", "blue", 12, 12);
    w.units.delete(p.id);
    c.passengers = [p];
    sync(3);
    const pool = (views(r).get(c.id)!.condor as unknown as { poolMat: THREE.Material }).poolMat;
    const poolGone = vi.spyOn(pool, "dispose");
    w.units.delete(hidden.id);
    sync();
    expect(disposed).toHaveBeenCalledTimes(1);
    // wiped out on show: its robots fall and sink first, then the rig goes
    w.units.delete(dead.id);
    sync();
    expect(disposed).toHaveBeenCalledTimes(1);
    sync(300);
    expect(disposed).toHaveBeenCalledTimes(2);
    // a Condor shot down with a squad aboard: its pool light and its rider's rig
    w.units.delete(c.id);
    sync();
    expect(poolGone).toHaveBeenCalled();
    expect(disposed).toHaveBeenCalledTimes(3);
  });
});

describe("woods thinned over squads (Q2)", () => {
  it("thins the trees over squads on show only: never over an enemy hidden from us", () => {
    const rig = setup({ shown: (u) => u.kind !== "sniper" && u.x < 20 });
    spawnUnit(rig.w, "trooper", "blue", 30, 30); // ours: always shown
    spawnUnit(rig.w, "sniper", "red", 10, 12); // concealed in woods, its tile in sight
    spawnUnit(rig.w, "trooper", "red", 40, 40); // in the fog
    spawnUnit(rig.w, "trooper", "red", 11, 15); // in sight
    rig.sync();
    expect(rig.thinned).toEqual([30, 30, 11, 15]);
  });

  /** One tree per spot, as a single instanced mesh. */
  function woods(spots: { x: number; y: number; s: number }[]) {
    const mesh = new THREE.InstancedMesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial(), spots.length);
    const canopy = new Canopy(32, 32, [{ mesh, spots }]);
    return { canopy, attr: mesh.geometry.getAttribute("canopy") as THREE.InstancedBufferAttribute };
  }

  it("clears the canopy over and in front of a squad (toward the camera), leaves the rest, and lets it grow back", () => {
    // a squad at (10, 10); trees on it, south of it (in front), the same distance north (behind), and far off
    const { canopy, attr } = woods([
      { x: 10, y: 10, s: 1 },
      { x: 10, y: 10.9, s: 1 },
      { x: 10, y: 9.1, s: 1 },
      { x: 20, y: 20, s: 1 }
    ]);
    const cot = 0.7;
    for (let i = 0; i < 30; i++) canopy.thin([10, 10], 1, cot, FRAME);
    const f = Array.from(canopy.fade);
    expect(f[0]).toBeGreaterThan(0.99);
    expect(f[1]).toBeGreaterThan(0.99);
    expect(f[2]).toBeLessThan(f[1]! - 0.3);
    expect(f[3]).toBe(0);
    expect(attr.getX(1)).toBe(f[1]);
    // the squad moves on: the woods grow back
    for (let i = 0; i < 120; i++) canopy.thin([], 0, cot, FRAME);
    expect(Array.from(canopy.fade)).toEqual([0, 0, 0, 0]);
    expect((canopy as unknown as { active: number[] }).active).toEqual([]);
  });
});

describe("an Uplink's capture bar", () => {
  /** An objective renderer, headless as above, and each Uplink's capture bar colour a frame draws, in order (null: no bar). */
  function headless(w: World) {
    let width = 0;
    let colour = 0;
    let out: (number | null)[] = [];
    // (each Uplink's bar starts with its dark track, 8 wide; the bar itself is a 5-wide arc on it)
    const over: unknown = new Proxy(function () {}, {
      get: (_t, k) =>
        k === "lineStyle"
          ? (wd: number, c: number) => ((width = wd), (colour = c), width === 8 && out.push(null), over)
          : k === "arc"
            ? () => (width === 5 && (out[out.length - 1] = colour), over)
            : () => over
    });
    const view = { scene: new THREE.Scene(), terrain: { surfaceAt: () => 0 }, tweens: { add: () => {} }, rig: { worldPerPx: () => 0.03 }, over };
    const r = new ObjectiveRenderer(view as never, w, new Proxy({}, { get: () => () => undefined }) as never, {
      player: "blue", spectator: true, visibleAt: () => true, seesUnit: () => true, earshot: () => 1,
      alert: () => {}, notify: () => {}, ping: () => {}, hint: () => {}
    });
    const frame = () => {
      out = [];
      r.sync(16, 1);
      return out;
    };
    return { r, frame };
  }
  const barColours = (w: World) => headless(w).frame();
  const TEAM = { blue: 0x4fa3ff, red: 0xff5a4a, green: 0x4fd86a, purple: 0xb070ff };

  it("is the colour of the side whose bar it is on a four-player map, held or being taken", () => {
    const w = createMapWorld("compass-rose", { seed: 1, objectives: true });
    const [a, b, c, d] = w.objectives.uplinks;
    Object.assign(a!, { owner: "purple", bar: "purple", progress: 100 });
    Object.assign(b!, { owner: null, bar: "green", progress: 40, pushing: "green" });
    Object.assign(c!, { owner: "red", bar: "red", progress: 70, pushing: "blue" });
    Object.assign(d!, { owner: null, bar: null, progress: 0 });
    expect(barColours(w).slice(0, 4)).toEqual([TEAM.purple, TEAM.green, TEAM.red, null]);
  });

  it("is blue's above zero and red's below on a two-player map, as before", () => {
    const w = createMapWorld("riverlands", { seed: 1, objectives: true });
    const [a, b, c] = w.objectives.uplinks;
    Object.assign(a!, { owner: "blue", progress: 100 });
    Object.assign(b!, { owner: null, progress: -35, pushing: "red" });
    Object.assign(c!, { owner: null, progress: 0 });
    expect(barColours(w).slice(0, 3)).toEqual([TEAM.blue, TEAM.red, null]);
  });

  it("follows the world after a replay's seek puts it back to a saved copy (new Uplink and crate objects)", () => {
    const w = createMapWorld("compass-rose", { seed: 1, objectives: true });
    const saved = structuredClone(w);
    Object.assign(saved.objectives.uplinks[0]!, { owner: "green", bar: "green", progress: 100 });
    saved.objectives.crates.push({ id: 900, x: 30, y: 30, reward: "scrap", drop: 0, announcedTick: 0, landTick: 0, expireTick: 9999 });
    const { r, frame } = headless(w);
    expect(frame()[0]).toBeNull();
    restoreWorld(w, saved);
    r.resync();
    expect(frame()[0]).toBe(TEAM.green);
    const crates = (r as unknown as { crates: Map<number, { landed: boolean }> }).crates;
    expect([...crates.keys()]).toEqual([900]);
    expect(crates.get(900)!.landed).toBe(true);
    // (and back again: the crate goes, the Uplink is neutral)
    restoreWorld(w, structuredClone(createMapWorld("compass-rose", { seed: 1, objectives: true })));
    r.resync();
    expect(frame()[0]).toBeNull();
    expect(crates.size).toBe(0);
  });
});

describe("construction sites as drawn (CONSTRUCTION.md)", () => {
  it("goes blueprint → building → done with its progress", async () => {
    const { siteStage } = await import("../src/game/render/site");
    expect(siteStage(0)).toBe("blueprint");
    expect(siteStage(0.01)).toBe("building");
    expect(siteStage(0.5)).toBe("building");
    expect(siteStage(0.999)).toBe("building");
    expect(siteStage(1)).toBe("done");
  });

  it("raises the build line from the ground to the roof, never back down", async () => {
    const { revealY } = await import("../src/game/render/site");
    expect(revealY(0, 1.4)).toBe(0);
    expect(revealY(1, 1.4)).toBeCloseTo(1.4, 9);
    let last = -1;
    for (let p = 0; p <= 1.0001; p += 0.05) {
      const y = revealY(Math.min(1, p), 1.4);
      expect(y).toBeGreaterThanOrEqual(last);
      expect(y).toBeLessThanOrEqual(1.4);
      last = y;
    }
    expect(revealY(-1, 1.4)).toBe(0);
    expect(revealY(2, 1.4)).toBeCloseTo(1.4, 9);
  });
});

describe("upgrade levels on the field (VISIBLE-LEVELS.md)", () => {
  const model = (s: Rig, id: number) => (views(s.r).get(id) as unknown as { m: ModelInstance }).m;

  it("every unit of the kind changes as its level comes in, ours and an enemy in sight", () => {
    const s = setup();
    const ours = spawnUnit(s.w, "stinger", "blue", 8, 8);
    const theirs = spawnUnit(s.w, "stinger", "red", 12, 8);
    s.sync();
    expect(model(s, ours.id).def).toBe(unitDef("stinger", "blue", 0));
    s.w.factions.blue.upgrades.stinger = 2;
    s.sync();
    expect(model(s, ours.id).def).toBe(unitDef("stinger", "blue", 2));
    expect(model(s, theirs.id).def).toBe(unitDef("stinger", "red", 0));
    s.w.factions.red.upgrades.stinger = 3;
    s.sync();
    expect(model(s, theirs.id).def).toBe(unitDef("stinger", "red", 3));
  });

  it("a unit built after the research comes out at its level", () => {
    const s = setup();
    s.w.factions.blue.upgrades.wasp = 3;
    const u = spawnUnit(s.w, "wasp", "blue", 8, 8);
    s.sync();
    expect(model(s, u.id).def).toBe(unitDef("wasp", "blue", 3));
  });

  const look = (s: Rig, id: number) => (views(s.r).get(id) as unknown as { variant: string }).variant;

  it("flashes as a level lands in sight, but not when it comes out of the fog already changed", () => {
    let seen = false;
    const s = setup({ shown: () => seen });
    const ours = spawnUnit(s.w, "stinger", "blue", 8, 8);
    const theirs = spawnUnit(s.w, "stinger", "red", 12, 8);
    s.sync();
    s.w.factions.blue.upgrades.stinger = 1;
    s.w.factions.red.upgrades.stinger = 1;
    s.sync();
    expect(look(s, ours.id)).toBe("flash");
    seen = true;
    s.sync();
    expect(model(s, theirs.id).def).toBe(unitDef("stinger", "red", 1));
    expect(look(s, theirs.id)).toBe("normal");
  });

  it("a replay wound back puts the old model back, without a flash", () => {
    const s = setup();
    s.w.factions.blue.upgrades.stinger = 2;
    const u = spawnUnit(s.w, "stinger", "blue", 8, 8);
    s.sync();
    s.w.factions.blue.upgrades.stinger = 1;
    s.sync();
    expect(model(s, u.id).def).toBe(unitDef("stinger", "blue", 1));
    expect(look(s, u.id)).toBe("normal");
  });

  it("a squad's robots are kitted out where they stand", () => {
    const s = setup();
    const u = spawnUnit(s.w, "trooper", "blue", 8, 8);
    s.sync();
    const before = rigOf(s.r, u.id).mesh.geometry;
    s.w.factions.blue.upgrades.trooper = 1;
    s.sync();
    expect(rigOf(s.r, u.id).mesh.geometry).not.toBe(before);
  });

  it("a building first scouted after it levelled up doesn't flash, as if it just had", () => {
    let scouted = false;
    const s = setup({ remembered: () => scouted, sight: () => scouted });
    const hq = spawnBuilding(s.w, "hq", "red", 8, 8);
    s.sync();
    s.w.factions.red.upgrades.hq = 1;
    s.sync();
    s.fx.clear(); // (the dust of its being placed)
    scouted = true;
    s.sync();
    expect(model(s, hq.id).def).toBe(buildingDef("hq", "red", 1));
    expect(look(s, hq.id)).toBe("normal");
    expect(s.fx.get("dust") ?? 0).toBe(0);
  });

  it("our own HQ does flash, and its bar and smoke move up with its roof", () => {
    const s = setup();
    const hq = spawnBuilding(s.w, "hq", "blue", 8, 8);
    const v = () => views(s.r).get(hq.id) as unknown as { top: number; roof: Float32Array };
    s.sync();
    const at = [0, 1, 2].map((l) => {
      s.w.factions.blue.upgrades.hq = l;
      s.sync();
      return { top: v().top, mid: v().roof[4]!, edge: v().roof[0]! };
    });
    expect(look(s, hq.id)).toBe("warm");
    expect(at[1]!.mid).toBeGreaterThan(at[0]!.mid + 0.3);
    expect(at[1]!.edge).toBeGreaterThan(at[0]!.edge + 0.3);
    expect(at[2]!.mid).toBeGreaterThan(at[1]!.mid + 0.3);
    expect(at[2]!.top).toBeGreaterThan(at[1]!.top);
  });

  it("a replay wound back takes a remembered building's level down too: it can't show the future", () => {
    const s = setup({ remembered: () => true });
    s.w.factions.red.upgrades.turret = 3;
    const far = spawnBuilding(s.w, "turret", "red", 40, 40);
    s.sync();
    s.w.factions.red.upgrades.turret = 0;
    s.sync();
    expect(model(s, far.id).def).toBe(buildingDef("turret", "red", 0));
  });

  it("a level landing on a building site swaps its shape and keeps the site's look", () => {
    const s = setup();
    const t = spawnBuilding(s.w, "turret", "blue", 8, 8);
    t.site = { remaining: 40, total: 80 } as never;
    s.sync();
    const mesh = () => model(s, t.id).body.children[0] as THREE.Mesh;
    const mat = mesh().material;
    s.w.factions.blue.upgrades.turret = 2;
    s.sync();
    expect(mesh().geometry).toBe(buildingDef("turret", "blue", 2).hull);
    expect(mesh().material).toBe(mat);
  });

  it("an enemy HQ grows before our eyes, but out of sight it keeps the level we last saw", () => {
    const s = setup({ remembered: () => true });
    const near = spawnBuilding(s.w, "hq", "red", 8, 8);
    const far = spawnBuilding(s.w, "hq", "red", 40, 40);
    s.sync();
    s.w.factions.red.upgrades.hq = 1;
    s.sync();
    expect(model(s, near.id).def).toBe(buildingDef("hq", "red", 1));
    expect(model(s, far.id).def).toBe(buildingDef("hq", "red", 0));
  });
});

describe("the world has moved on unseen (REJOIN.md): what went meanwhile is just gone", () => {
  const going = (r: EntityRenderer) => {
    const x = r as unknown as { leaving: unknown[]; toppling: unknown[] };
    return [x.leaving.length, x.toppling.length];
  };

  it("nobody topples for a death that wasn't seen, and the next one does", () => {
    const { r, w, sync } = setup();
    const [a, b] = [spawnUnit(w, "trooper", "blue", 8, 10), spawnUnit(w, "trooper", "blue", 12, 10)];
    const g = spawnUnit(w, "goliath", "blue", 10, 14);
    sync(2);
    w.units.delete(a.id);
    w.units.delete(g.id);
    w.tick += 900;
    r.resync();
    sync();
    expect([...views(r).keys()]).toEqual([b.id]);
    expect(going(r)).toEqual([0, 0]);
    w.units.delete(b.id);
    w.tick++;
    sync();
    expect(going(r)).toEqual([1, 0]);
  });

  it("a drop pod that has landed is off the sky, and one on its way is in it", () => {
    const w = createWorld(64, 64);
    const scene = new THREE.Scene();
    const r = new PowerRenderer({ scene } as never, w, {} as never, { player: "blue" } as never);
    const pod = (id: number) => ({ id, faction: "blue", power: "droppod", x: 9, y: 9, radius: 2, startTick: 0, landTick: 40, shells: [] }) as World["powers"]["active"][number];
    const { pods, group } = r as unknown as { pods: Map<number, ModelInstance>; group: THREE.Group };
    w.powers.active.push(pod(5));
    r.resync();
    expect([[...pods.keys()], group.children.length]).toEqual([[5], 1]);
    w.powers.active.splice(0, 1, pod(8), { ...pod(9), power: "emp" });
    r.resync();
    expect([[...pods.keys()], group.children.length]).toEqual([[8], 1]);
  });
});

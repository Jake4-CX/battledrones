# High Ground Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans (inline), one fresh review at the end.

**Goal:** two new two-player maps with land a storey up, cliffs round it and ramps to it.

**Architecture:** the `Painter` gets a layer of levels; cliffs are derived from it as rock tiles. `highGround(id)` hands the levels to the view, where `three/high.ts` turns them into a height added to the ground lattice. `CameraRig.land` gives picking, projecting and dragging the ground's height.

**Tech Stack:** TypeScript, three.js, Vitest; art/terrain.py for the painted ground.

**Spec:** HIGH-GROUND.md

## Global Constraints
- `src/sim`: only `maps.ts` changes. The old maps' terrain stays byte for byte the same.
- A storey is `STOREY = 2.2` tiles (planned as 1.6: it read as a wall on flat land). Ramps at least 6 tiles wide.
- With no high ground, camera and heights give exactly today's numbers.
- Archipelago stays last in `MAPS`; `DAILY_MAPS` untouched.
- Matches only through the test lab; browsers on the graphics card.

## Review Focus
- Taps, drags, box select, placing and double-taps on, below, and at the edge of high ground.
- Aircraft, Condors carrying Goliaths, falling things and wrecks over a cliff.
- Buildings, rings, build zones and squads on a ramp or beside a cliff.
- Uncharted, spectators, replays, Last Stand and random maps: nothing changes, nothing leaks.
- A base sealed in on its own high ground by its own buildings; the AI at the ramps.

## Tasks

### Task 1: Levels, cliffs, ramps — `src/sim/maps.ts`; `tests/high-ground.test.ts`
**Produces:** `Painter.raise(cx, cy, r, wobble?)`, `Painter.ramp(low: Pt, high: Pt, width: number)`, `Painter.cliffs()`; `MapDef.high?: true`; `highGround(id: string): Float32Array | null` (row-major, one level a tile, 0 to 1; cached; null for a map without).
- [ ] Tests: every old built-in map gives null and its terrain hash is unchanged; on a small painted world no walkable tile of level 1 touches (8 ways) a walkable tile more than half a storey lower; levels are mirrored; a ramp's levels rise steadily from 0 to 1; its edges are Rough and its middle Road. See them fail.
- [ ] Implement; `createMapWorld` calls `cliffs()` after `paint` on maps with `high`. Pass. Commit.

### Task 2: The two maps — `src/sim/maps.ts`; `tests/high-ground.test.ts`
- [ ] Tests, both maps: vehicles reach the enemy HQ and every Uplink; shutting all of a plateau's ramps cuts it off; no 3×3 building shuts a ramp; no water, ford or bridge above level 0; HQ and home field on the level the spec says; symmetric. See them fail.
- [ ] Paint them; look at a drawing of each layout. Pass. Commit.

### Task 3: The lobby — `src/versus/pairing.ts`; `tests/versus-pairing.test.ts`
- [ ] Tests: `DUEL_MAPS` 9th to 11th go as codes 13 to 15 and come back the same; a code past the last map is refused; random maps keep 8 to 12. See them fail.
- [ ] Implement. Pass. Commit.

### Task 4: The height — `src/game/three/high.ts`, `src/game/three/terrain.ts`; `tests/high-ground.test.ts`
**Produces:** `class HighGround { static of(terrain, W, H, levels): HighGround; at(x, y): number; sky(x, y): number }` (tiles in, height out); `Terrain3D.liftAt(x, y)`, `Terrain3D.flyAt(x, y)`.
- [ ] Tests: 0 on low tiles and `STOREY` on high ones right up to the cliff; ramps rise steadily with no step over 0.2 a third of a tile; continuous; `sky` is never under `at` and changes by less than 0.8 a tile. See them fail.
- [ ] Implement: known heights off the cliff, distance-weighted between them inside it; `sky` widened, then smoothed. Cliff rock keeps a quarter of rock's own relief. Pass. Commit.

### Task 5: The camera — `src/game/three/camera.ts`, `GameScene.ts`, `placement-view.ts`, `awareness-view.ts`; `tests/high-ground.test.ts`
**Produces:** `CameraRig.land: ((x, y) => number) | null`; `CameraRig.spot(sx, sy): Pt`, the first ground under a screen point.
- [ ] Tests: with `land` null all calls equal the old ones; `spot(project(x, y))` comes back to (x, y) on top, below and on a ramp; a point hidden behind a cliff gives the cliff; `targetFor` and `zoomAround` keep a high point in place. See them fail.
- [ ] Implement; taps, placing and `toWorld` use `spot`. Pass. Commit.

### Task 6: Things in the air — `render/entities.ts`, `render/goliath.ts`, `render/fx.ts`, `render/juice-view.ts`, `GameScene.ts`
- [ ] Test: an aircraft's height over a cliff's foot clears its top; flat land gives today's height. See it fail. Implement with `flyAt`. Pass. Commit.

### Task 7: The painted ground — `art/maps/*.json`, `public/assets/maps/*`
- [ ] Export and paint both; the art test passes; pictures in the game at three zooms with units, buildings and aircraft on and round the cliffs. Fix what looks wrong. Commit.

### Task 8: Matches
- [ ] `ask sides` on both maps, `ask quick`; do armies use the ramps? Tune the layouts, repaint. ★★ times. Last Stand on both.

### Task 9: Texts — README, DESIGN, SOUND-DUEL, HIGH-GROUND ("Measured")

### Closing
- [ ] `check --full`; one review; one fix pass; `check --full` again; `save`.

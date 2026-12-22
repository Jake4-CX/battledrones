# Continent Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans (inline), one fresh review at the end.

**Goal:** a 250-tile, four-player map whose matches end in 45 to 60 minutes.

**Architecture:** `MapDef` gains `fieldMult`, `armyMult`, `finalAssault` (s) and a per-mutator `banReasons`; `applyMapRules` puts them in the world's `Rules` before the fields are filled. `final-assault.ts` holds the rule as pure functions of the world's tick; combat.ts multiplies damage to buildings by it. The look follows the ceasefire's (a pill by the clock, `announce`). `terrainPx(mapId)` says how fine a map's ground is painted.

**Spec:** CONTINENT.md

## Global Constraints
- `src/sim`: deterministic, `fmath.ts` only. Every other map plays exactly as before.
- Rich Fields, Ludicrous Fields and Robot Love are banned on Continent, each with its own reason, and the docs say so (CONTINENT.md, README, MATCH-OPTIONS.md, the in-game help).
- Field amounts stay whole 256ths.
- Fog looks the same as before on every map.
- Simulations under the CPU cap; say when each batch should finish.

## Review Focus
- Final Assault with replays wound back, a match joined late, an op or Last Stand on the map, fast-forward: right pill, no missed or repeated news.
- Damage that isn't from an attack; construction sites; dug-in Goliaths; calldowns.
- A match shared or saved with Rich or Ludicrous Fields chosen, then the map changed to Continent, and back.
- Fog: swapping sides (viewer), Uncharted, Clear Skies, a paused game, the first frame.
- Memory and load time on a phone; a missing ground chunk; the service worker's cache size.
- Tests and tools that loop over every map now take one of 250 tiles.

## Tasks
### Task 1: Final Assault — `src/sim/final-assault.ts`, `balance.ts`, `combat.ts`, `rules.ts`; `tests/continent.test.ts`
### Task 2: The map and its rules — `src/sim/maps.ts`
### Task 3: Saying so — `render/final-assault.ts`, `ui/hud.ts`, menu, help
### Task 4: Fog that works out only what changes — `three/terrain.ts`, `game/fog-fade.ts`; `tests/fog-fade.test.ts`
### Task 5: The ground — `terrainPx`, `art/terrain.py`, painting, thumb, cache
### Task 6: Measure on the finished map: endings, sides, load and frame times
### Task 7: Docs
### Closing: full suite, build, smokes; review; one fix pass

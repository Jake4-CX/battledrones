# Visible Upgrade Levels Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans (inline), one fresh review at the end.

**Goal:** units, defences, the Recycler and the HQ show their upgrade level on their models.

**Architecture:** `unitDef`/`buildingDef` take a level (cached per kind, side and level); the renderer compares each view's level with the side's and swaps shapes in place (`reskin`, `SquadRig.setLevel`). Nothing in `src/sim` changes.

**Spec:** VISIBLE-LEVELS.md

## Global Constraints
- Moving parts, mounts and scale identical at every level; footprint kept; a Lv 3 under three times the triangles of a Lv 0.
- Light colour for marks, `PLATE` for armour; no gold or extra amber.
- Tests through `capped.ps1`; nothing else running while frame rates are measured.

## Review Focus
- An enemy's level must not leak through the fog (buildings out of sight, units coming back into sight).
- A level landing while something is being built, hit, damaged, aboard a Condor, or rewound in a replay.
- Bars, smoke and muzzle flashes sit right on the taller or longer models.
- Big battles on a phone: frame rate, memory, the hitch when a level lands.
- Other users of the models: wrecks, ghosts, thumbnails, the models page.

## Tasks
### Task 1: HQ, Stinger, Wasp, Trooper Squad; the map follows levels (done, c9fedce; approved by the player)
### Task 2: The other units — `models.ts`, `infantry.ts`; `tests/levels-art.test.ts`
### Task 3: Turret, SAM Site, Radar, Recycler — `models.ts`, `recycler.ts`
### Task 4: The flash, wrecks, the ghost — `entities.ts`, `wrecks.ts`, `placement-view.ts`; `tests/render.test.ts`
### Task 5: Looks at every level and size; frame rate in a big battle before and after; docs
### Closing: full suite, build, smokes, duel smoke; review; one fix pass

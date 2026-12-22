# High ground

Status: **being built** (plans/2026-12-22-high-ground.md), approved by the player on
2026-12-22.

## Intent

Maps that aren't flat: land a storey up, with cliffs round it and ramps leading to it.
Trials on 2026-12-22 showed why it has to be cliffs: from the game's steep camera soft hills
look like dark stains, and taller rock looks the same as today. A sharp edge shows at once.

## What the player gets

- Two new maps for two players:
  - **Whitecliff** (arctic). Both bases stand on high ground, each with two ramps down.
    A home field up there, the riches in the valley between. In the two empty corners a small
    shelf of high ground with a field and one ramp.
  - **Tableland** (desert). Both bases stand low. A great mesa fills the middle, with an
    Uplink and the crystals on top and two ramps up for each side. A way round each end of
    it at its foot, with more fields and an Uplink.
- Cliffs stop everything on the ground. Ramps are the way up. Aircraft, and what a Condor
  carries, go over.
- No bonus for standing higher: range, sight and damage are as on flat land.
- The maps there were stay exactly as they are.

## Rules a map with high ground keeps

- Cliffs are ordinary rock tiles, so the simulation has no new rule: `src/sim` changes only in
  `maps.ts` (the two maps and the painter's tools for them).
- Cliffs follow from the shape: high land near lower land turns to rock by itself. No map can
  have an edge you can drive off, or a cliff with a gap.
- Ramps are cut into the high ground, at least 6 tiles wide, a road up the middle and rough
  ground beside it. Nothing can be built on rough ground, so no building shuts a ramp.
- No water, ford or bridge on high ground or ramps.

## How it works

- **Where it's high** (`highGround(id)`, maps.ts): a level for each tile, 0 low to 1 high, and
  in between on ramps. It comes from the map's own paint, isn't part of the `World`, and so
  isn't in checksums, replays or what's sent online.
- **The ground** (`three/high.ts`, no engine): the levels become a smooth height, flat on top and
  below, sloping only on ramps and dropping only inside the cliff tiles. A storey is 1.6 tiles.
- **The camera** keeps its path over flat land. What changes is where a tap lands: the first
  ground under the finger, cliff or top. Dragging, zooming and centring hold on to the ground's
  real height. Everything drawn over the map (bars, arrows, labels) starts from it too.
- **Aircraft** climb before the cliff and come down after it, never through it.
- With no high ground every one of these gives the same number as before.

## Approaches

1. *Looks-only hills on every map.* Tried in pictures: they read as stains. Dropped.
2. *High ground from rock tiles, on new maps.* Chosen: easy to see, no new rule, the old maps'
   balance untouched.
3. *Height as a rule* (range and sight bonuses, line of fire). A project of its own: the AI would
   have to learn it and every map be balanced again.

## Limits

- A cliff's far side can hide about a tile of ground just north of it.
- Shots fly straight: one fired from right under a cliff can pass through its edge.
- A duel's lobby now names up to 11 built-in maps (it was 8): the codes 13 to 15 were free, and
  two phones only pair on the same build.

## Checked by

Tests for the shape, the ramps and fairness; the lab's `sides` question on each new map (18
matches), `quick`, and pictures in the game. No matches on the old maps beyond `quick`: their
terrain must be byte for byte the same.

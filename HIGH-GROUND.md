# High ground

Status: **built** (plans/2026-12-22-high-ground.md), approved by the player on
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
  ground beside it. Nothing can be built on the rough ground, so no building shuts a ramp.
- No water, ford or bridge on high ground or ramps.

## How it works

- **Where it's high** (`highGround(id)`, maps.ts): a level for each tile, 0 low to 1 high, and
  in between on ramps. It comes from the map's own paint, isn't part of the `World`, and so
  isn't in checksums, replays or what's sent online.
- **The ground** (`three/high.ts`, no engine): the levels become a smooth height, flat on top and
  below, sloping only on ramps and dropping only inside the cliff tiles. A storey is 2.2 tiles and a cliff about a tile and a half
  thick: at 1.6 and thicker, a cliff looked like a wall standing on flat land.
- **The camera** keeps its path over flat land, but close in it climbs with the ground, or units
  up there would fill a phone held sideways. A tap lands on the first ground under the finger,
  cliff or top. Dragging, zooming and centring hold on to the ground's
  real height: what a finger took hold of stays under it for the whole drag. Everything drawn over the map (bars, arrows, labels) starts from it too.
- **Aircraft** climb before the cliff and come down after it, never through it.
- **Small marks on the ground** (a unit's ring) stay about level with the unit instead of climbing
  the wall beside it.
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
- A ring at the very foot of a cliff is partly hidden inside the wall.
- A ramp's road can be built on, as any road (the rough ground beside it can't, so the ramp stays
  open). The building stands level, a little clear of the ground on its downhill side.
- Scorch marks and other flat marks lie level, so on a ramp part of one is under the ground.

## Checked by

Tests for the shape, the ramps and fairness, and pictures in the game. No matches on the old maps
beyond the lab's `quick`: their terrain is byte for byte the same.

## Measured (AI against AI, 2026-12-22)

| | Whitecliff | Tableland |
|---|---|---|
| Same style at both ends, won by blue – red | 19 – 19 of 46 | 23 – 29 of 54 |
| Undecided after 40 minutes | 8 | 2 |
| Every pair of styles, won by blue – red | 12 – 8 of 30 | 13 – 13 of 30 |
| Decided in the middle match of those (25-minute cap) | 14:33 | 17:27 |
| Ground units standing over 20 s on their way somewhere | 1.3% | 0.7% |

- Tableland's first 18 matches went 4 – 13. 36 more on fresh seeds went 19 – 16, so its ends are
  taken as equal; all 54 are in the table.
- For comparison: Highgate leaves 2 of 18 undecided and Blackwood 3 of 18; on Highgate units
  stand still 1.0% of the time. On Whitecliff it is mostly Skyforce against itself that doesn't end.
- Every ramp is used, and Last Stand's waves reach the base on both maps.

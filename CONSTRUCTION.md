# Place-first construction — design

Status: built, 2026-12-18 (branch `feature/place-first-construction`; plan in
`plans/2026-12-18-place-first-construction.md`). First of three planned
feature projects on this fork (then upgrades, then an income building).

Differences from the design below, decided while building it:

- A site does no work on the tick it's placed: its build takes exactly
  `buildTime` after that.
- A site sees only a tile round its own footprint (a half-built Radar
  reveals nothing yet).
- An agent battle's `build` order refuses a spot a unit stands on (the
  placement is immediate now) rather than waiting for it to move.
- The duel codec's version went to 2: builds from before this change won't
  pair with builds after it.
- The site look is a clipping plane on the site's own copy of the model
  materials (`src/game/render/site.ts`).
- The progress bar sits along the site's front edge, where a factory's
  production bar goes (the health bar still shows above it when damaged or
  selected); a site waiting for a crew shows it empty and faded. Selected,
  a site's panel has the same bar and says "Building 42%" or "Waiting for a
  crew · next in line" (2nd, 3rd...).
- Selecting a finished Fab Plant, Airpad or Assembly Bay opens the
  Vehicles, Aircraft or Infantry tab (as an anchored Goliath already
  opened Infantry); a site or any other building leaves the tab alone.

### Balance check

AI vs AI, 420 matches each (`tools/pacing.ts run --seeds 2`, every pairing on
every map), before (main) and after this change:

| | before | after | after, sites at 30% HP |
|---|---|---|---|
| Decided match length, median | 12:07 | 11:51 | 11:32 |
| Side ahead at 2:00 / 4:00 / 5:00 went on to win | 52 / 75 / 75% | 58 / 74 / 76% | 64 / 77 / 81% |
| Lead changes (mean); winner was once 800+ behind | 3.2; 66% | 2.5; 58% | 2.4; 53% |
| Matches with 3+ big fights | 82% | 72% | 74% |
| 25-minute draws | 4% | 2% | 4% |

Kept as it is: the 4:00 predictor didn't move, and sturdier sites made
leads stick harder (a site you can knock down helps the side behind).
Pacing gets another look with the upgrades work (Construction Crews).
Under Airborne the AI's Condor also tries a landing ring 3.5 tiles out when
everything closer is covered (`CONDOR_AI.farStandoff`): the AI's first
turret now goes up a tile nearer its field, which had cut Airborne drops
from 5.5 to 3.8 a match; they're back to 5.5.

## Intent

Today a building is bought from the build bar, constructs off the map ("in the
sidebar", Command & Conquer style), and only once it's finished does the player
place it, after which it pops out of the ground in half a second. Only one
building can be under construction per side.

The player wants it to work like Age of Empires: pick a building, place it on
the map straight away, and watch it go up where it stands. Two reasons:

1. It's the more familiar, more satisfying flow: you decide where things go
   when you decide to build them, and you see your base being built.
2. It's the foundation for **parallel building**. The player's real complaint
   is being rich and still bottlenecked at one building at a time. With
   place-first construction you can plot several sites at once; how many go up
   at the same time becomes a number (**construction crews**) that a later
   upgrade raises.

This project also makes the **AoE-style bottom command grid** (built as an
experiment on `experiment/bottom-build-bar`, and liked on desktop and mobile)
the landscape default.

## Goals

- Tap a building in the build bar → place its ghost on the map (the existing
  placement flow) → a **construction site** appears there at once and the cost
  is paid.
- Sites build themselves. **No builder unit** walks out to them.
- Several sites can be plotted. At most `crews` of them build at once (1 for
  now); the rest wait as blueprints and start in the order they were placed.
- A site is visible on the map, can be attacked and destroyed, and its HP grows
  as it builds.
- A construction animation that matches the game's look: blueprint → scaffolding
  with the real model filling in bottom-up → finished.
- The AI commander, agent battles (arena), online duels and four-player games
  all use the new flow.
- The bottom command grid is the landscape default; the pause menu keeps a
  switch back to the sidebar.

## Non-goals

- The **Construction Crews upgrade** itself (raising crews to 2 and 3). This
  project builds the crews mechanism with a fixed 1; the upgrades project adds
  the upgrade.
- Builder/engineer units, repairing buildings, walls.
- Keeping old battle records replaying bit-for-bit on the new code (see
  Constraints).

## Anti-goals (would make it a failure even if it works)

- A half-built site that acts like a finished building anywhere: produces
  units, fires, takes harvester drop-offs, unlocks tech, extends build range,
  counts toward "Needs Tech Lab", or keeps a side alive.
- Matches that feel slower or swingier than today when nobody raids a site.
  With crews = 1 and the same build times, a match where sites aren't attacked
  should pace like today (checked with the balance tools, below).
- An AI that plots a pile of blueprints it can't build, or never places
  anything because the flow changed under it.
- Losing the touch-friendly placement: phone placement must stay as easy as it
  is now.

## Constraints

- **Deterministic sim.** Everything in `src/sim/` runs in lockstep on every
  page and replays from commands. New state goes in the world and the checksum
  (`src/sim/checksum.ts`); new maths uses `src/sim/fmath.ts`.
- **Every side.** Two- and four-player maps (`sidesOf(w)`), all four colours.
- **Commands cross the network.** The duel codec (`src/versus/codec.ts`) and
  the four-player protocol (`src/ffa/protocol.ts`) list command types; both need
  the new/changed command, and both pages must run the same build (they already
  check builds).
- **Old records.** Battle records carry the sim they were played on; a record
  from older sim code is checked as it plays and flagged where it drifts
  (`src/game/replay.ts`), and records pinned to a version tag link to that
  build. Records made before this change will drift on the new code. That's
  accepted. The showcase records are already pinned to `v11`.
- **Mobile first.** Portrait and landscape, touch and mouse.

## Approaches considered

**A. A site is a `Building` with a construction state** (chosen). A placed site
is a real entry in `w.buildings` with, e.g., `site: { progress, started } |
undefined`; a finished building has no `site`. Rendering, fog memory, targeting,
damage, death, occupancy and path-blocking, selection and the minimap all work
for it already. The cost is an audit: every place that treats a building as
*working* (about 60 loops over `w.buildings`, plus `hasBuilding`) must skip
sites, through one helper (`isComplete(b)`), with tests that pin each rule.

**B. A separate collection of sites** (`w.sites`). Nothing can mistake a site
for a building, but fog memory, targeting, damage, the renderer, minimap,
selection, chronicle and arena observe would all need a second code path.
Much more code for the same result.

**C. Keep the sidebar timer and just show a ghost on the map.** Smallest change,
but the site can't be attacked, and parallel building would still be a sidebar
queue: it isn't what the player described.

A was chosen: it reuses everything that already works for buildings, and the
risk (a site acting as finished) is contained by one helper and tests.

## The design

### Rules

- **Placing:** the same placement rules as today (`canPlaceBuilding`: in base
  range of a *finished* building, or in an anchored Goliath's build ring as an
  outpost). Cost is paid on placement; if the side can't afford it the button
  is locked as now.
- **A site holds its ground from the moment it's placed,** blueprint or not:
  its footprint blocks other placements and units path around it, as a
  building does.
- **Sites don't extend base range.** Only finished buildings do, so blueprints
  can't be chained across the map.
- **Crews:** each side has `crews` (1). Each tick the side's first `crews`
  unfinished sites, in placement order, make progress at today's rate
  (`buildTime`, scaled by `rulesOf(w).buildSpeed`). Others wait as blueprints.
  The total time to build one building is unchanged.
- **HP:** a site starts at 10% of the building's HP and gains HP in step with
  progress, up to full. Damage taken stays taken (AoE-style).
- **Attacking:** sites are valid targets for units, calldowns and splash like
  any building. Destroyed sites count as buildings lost/killed and drop no
  wreck.
- **Cancel:** select a site → ✕ Cancel. A blueprint that hasn't started refunds
  100%; a site under construction refunds 50% (the sell refund).
- **EMP** pauses a site's progress, as it pauses production.
- **Finished:** when progress reaches 1 the `site` state is removed, the
  building starts working that tick, and the "built"/"Construction complete"
  events fire as now.
- **Uniques:** "One per side" (the Gantry) counts sites as well as finished
  buildings. A Gantry site is always visible to the enemy, like the Gantry.
- **Openers** (Blitz's Fab Plant, Air Wing's Airpad) still start finished.
- **Losing:** a site never keeps a side alive (the HQ and Goliath rule is
  unchanged).

### Commands

- New `build { faction, building, tx, ty }` replaces the
  `startBuilding` → `placeBuilding` pair; `cancelBuilding` gains a `buildingId`
  (the site to cancel). The old pair is removed, along with `Faction.pending`.
- The codec and the four-player protocol carry the new shapes.

### What you see and do

- **Build bar:** tapping a building enters placement immediately (no wait). A
  mouse can hold Shift to place several in a row (AoE habit). A building's
  button shows a small count of its sites still building or waiting.
- **On the map:**
  - *Blueprint* (waiting): the building's footprint outlined in the team colour
    and a faint holographic ghost of the model.
  - *Under construction:* scaffolding poles round the footprint; the real model
    revealed from the ground up as progress rises, with a working light and
    welding sparks at the build line; a slim progress bar where the health bar
    sits.
  - *Finished:* the scaffolding drops away with the existing dust puff.
  - All of it is drawn from the existing procedural models, so every building,
    colour and biome works.
- **Selecting a site:** the info card shows the building, progress %, "waiting
  for a crew" when blueprinted, and ✕ Cancel.
- **Radio/voices:** "Construction complete" stays; placing a site gets the
  existing placement confirm sound.

### Everyone else who builds

- **AI commander** (`src/sim/ai/commander.ts`): instead of start-then-place, it
  places a site directly at the spot it already picks, only when a crew is
  free (no stockpiled blueprints), and cancels a site that's blocked or lost.
  It defends its sites as it defends buildings.
- **Agent battles** (`src/arena/`): the `build` order takes a position and
  places a site; `observe` lists each site with kind, position, % and whether
  it's waiting; AGENT-BATTLES.md and the LLM plugin's tool text follow.
- **Last Stand and Ops:** use the same flow; any op that relies on
  one-at-a-time construction is checked.

### Build bar default

The experiment's bottom command grid becomes the landscape default; the pause
menu switch (renamed "Build bar: Bottom / Side") stays, stored per device.

### Checking it

- Sim tests for the site lifecycle: place, pay, wait, build, HP growth, damage,
  destroy, cancel refunds, EMP pause, crews ordering, uniques, outposts, and
  that a site does none of the anti-goal things above.
- Existing tests that use `startBuilding`/`placeBuilding` move to `build`.
- Balance: `npm run balance matches` and the pacing panel (`tools/pacing.ts`)
  before and after. The win rate of the side ahead at 4:00 and the median match
  length should stay close to today's.
- The smoke test (`npm run smoke`) and screenshots of each construction stage in
  portrait and landscape.

## Left to the builder

- Exact field names and where the crew loop lives (likely `tickConstruction`).
- How the bottom-up reveal is done in three.js (clipping plane, scaled mesh, or
  per-part reveal as the Gantry does), as long as it reads clearly on a phone
  and stays cheap.
- Scaffolding and blueprint look, within the existing painted low-poly style
  (gunmetal, team panels, amber lights).
- The order of work and how it's split into commits.

## Calls made without the player (check these)

- 10% starting HP; 100% refund before a site starts, 50% after.
- Sites don't extend build range; Gantry sites are always visible.
- Shift-to-place-several on desktop.
- Old records drift on the new code (accepted; pinned records keep working).

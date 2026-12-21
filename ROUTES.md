# Faster routes, and a picture that stays sharp

Status: **built** (plans/2026-12-21-routes.md), as agreed with the player on
2026-12-21.
Routes live in `src/sim/movement.ts`, the map of connected ground in
`src/sim/world.ts`, the picture's sharpness in `src/game/three/adapt.ts`.

## Intent

Big four-sided matches slow down, and the picture blurs with them. The bigger map
planned next (Continent, 250 tiles) can't work until routes are cheap.

## What was measured (2026-12-21)

- Route search takes 65 to 80% of the engine's time late on 144 and 250-tile test
  maps, 6 to 9% on Ring of Fire and Compass Rose, about 21% on Highgate.
- Most of that was searches that **fail**. A unit ordered at something sealed in by
  buildings searched its whole landmass, found nothing, and asked again next tick.
- On today's maps the AI seals its own units in: Rocket Squads on Ring of Fire stood
  still for over four minutes.
- A unit chasing a moving target planned its whole route again each time the target
  had moved 0.6 tiles. Squads sent to one place each searched for themselves.
- The blur: the game lowers the 3D resolution whenever frames are slow, whatever
  the cause. With a processor 4x slower (a stand-in for a phone) and a fast
  graphics card, it went to a quarter of its sharpness and dropped shadows, and
  frames were still 90 ms, because the graphics weren't the slow part.

## Rules

- **Connected ground.** Beside the regions from terrain alone, the engine keeps one
  map per movement class of the ground connected right now, buildings and dug-in
  Goliaths included. It is worked out again only after one comes or goes.
- **No search in vain.** A route is only looked for on ground joined to the unit's
  own. When the goal isn't, the unit goes to the nearest spot that is.
- **Can't get at it.** A unit ordered at a target that is walled in goes to the
  nearest spot it can hit it from. With none, it goes as near as it can, drops the
  order and fights what it can reach, as it already did across water.
- **Chasing.** The farther off the target, the more it may move before the route is
  planned again: a sixth of the distance, between 0.6 and 4 tiles.
- **Following.** A unit more than 12 tiles from its goal, with a teammate of its
  movement class within 5 tiles already on a route there, joins that route a few
  tiles ahead instead of searching the whole way, unless getting onto it would be a
  way round (a wall between them).
- **No sealed pockets.** The AI doesn't put a building where it would cut a pocket
  off from the rest of the ground, unless nothing else fits. New units come out
  where they can walk away. A player may still build walls as they like.
- **A sharp picture.** The resolution only drops when that helps: every drop is a
  short trial, undone if frames didn't get faster, and tried ever more rarely. So
  it gives way when the graphics are behind and stays when the processor is. It
  comes back when there's room; shadows that were dropped come back once.

## What changes for players

Units don't freeze, big fights run smoother, and the picture blurs less. Units can
take slightly different routes, so replays from before this don't play back
exactly. Two players in an online battle need the same version, as ever.

## What it gave

Four AIs, one match each, from 5:00 to 12:00 (or its end), eight running at once on
half of one PC's processor, so read each row across, not against another run:

| Map | Mean tick before | after | Slowest 5% before | after | Units at most, before / after |
| --- | --- | --- | --- | --- | --- |
| Ring of Fire (88) | 4.1 ms | 4.0 ms | 17.4 ms | 17.7 ms | 107 / 116 |
| Ring of Fire, 2v2, Ludicrous Fields | 9.3 ms | 7.0 ms | 30.4 ms | 21.1 ms | 213 / 166 |
| Test map, 144 | 8.2 ms | 5.3 ms | 43.1 ms | 18.9 ms | 118 / 152 |
| Test map, 250 | 11.0 ms | 6.6 ms | 37.1 ms | 21.0 ms | 170 / 215 |

- Nobody stood sealed in for a second in ten minutes on either four-player map;
  with the AI's rule switched off, 26 seconds on Ring of Fire.
- Ten minutes into a 2v2 on Ludicrous Fields, a processor slowed four times: from
  0.5x sharpness, no shadows and 90 ms a frame (236 units) to 2x, shadows and 36 ms
  (189 units). Matches differ, so the frame times aren't like for like; what's left
  is mostly drawing that many units, not routes.
- 72 AI duels on each engine came out alike: 16.0 and 16.2 minutes, the same scrap,
  units and buildings by 8:00. Win rates by style moved by up to 15 points either
  way on 24 matches each, Rush down from 25% to 12%: it was the weakest already.

## Not now

Moving the engine off the thread that draws, cheaper drawing of many units, and
routes for whole armies at once (flow fields).

## Approaches considered

- **Connected ground and shared routes (chosen).** Takes away the wasted searches
  and keeps the routes units take today.
- **Remember a failed search for 2 seconds.** Simple, and most of the gain, but
  every sealed target still costs a whole-map search every 2 seconds.
- **One flow field per goal.** Cheapest for huge armies, but every unit would move
  differently, and it costs a whole-map pass per goal.
- **A coarse map over the map.** Makes long searches short, at the price of worse
  routes and a second structure to keep right.

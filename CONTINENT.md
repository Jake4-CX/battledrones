# Continent, and the Final Assault

Status: **built** (plans/2026-12-22-continent.md), as agreed with the player on
2026-12-22. The map is in `src/sim/maps.ts`, the Final Assault in
`src/sim/final-assault.ts`, the painted ground in `public/assets/maps/continent/`.

## Intent

One giant map for long matches: four nations, 250 tiles across, 45 to 60 minutes. It has
to end by itself: on a first draft, wars between AIs never did.

## The map

- 250 tiles, temperate, four players (every side for itself, or two teams).
- A home in each corner, cut up by ridges and woods. A river runs in from the middle of
  each edge, with two bridges and a ford. In the centre a ring of mountains, broken by
  four passes, round the richest crystals and an Uplink. Four more Uplinks, one on each
  river's ford.
- Nine scrap fields and two crystal fields a side. Two of the scrap fields are at home, and
  the crystals are at the pass and in the centre.
- Not in the Daily Op (its maps are frozen), and not for Last Stand or 1v1 online.

## Its own rules (on this map only)

- **Fields hold 30%** of the usual scrap and crystal, so they run dry at about the time
  the Final Assault starts.
- **Armies can be twice as big:** 30, 70 and 120 by HQ level, not 15, 35 and 60.
- **Final Assault.** A warning at 35:00. From 40:00, attacks do more damage to buildings,
  every side's alike: half as much again for each minute that passes (twice at 42:00, six
  times at 50:00). Nothing crumbles by itself: only attacks hurt. Units take the usual
  damage, Goliaths dug in too. Calldowns do their usual damage as well: at 50:00 one Sky
  Hammer would otherwise destroy an HQ with no army near it (found in review). A countdown by the clock from the warning on, then how many
  times the damage is.
- **Rich Fields and Ludicrous Fields are switched off here.** Three or ten times the scrap
  (and, for Ludicrous, armies twice as big again) would undo the tuning that ends its
  matches. The menu says so when they're chosen, like other mutators a map can't have.
  Robot Love is off too, as on every four-player map: it needs exactly two sides.
- A win within 50:00 earns the second star.

## Why these numbers

Four AIs on Normal on the draft, 8 matches a row (four 2v2, four free-for-alls), stopped
at 65:00:

| | With a winner |
|---|---|
| Final Assault alone | 0 of 8 |
| Final Assault, 30% scrap | 1 of 8 |
| 30% scrap, armies x2, no Final Assault | 4 of 8 |
| Final Assault, 30% scrap, armies x1.5 | 7 of 8 |
| **Final Assault, 30% scrap, armies x2** | **8 of 8, in 43 to 65 minutes** |

A scripted person with an AI ally won 1 of 8 on Normal with the Final Assault and without
it, and 5 of 8 against 4 on Easy. Winning by holding Uplinks was the other idea: turned
down, since a side could lose with its base standing.

## The ground and the fog

- **Painted ahead** by art/terrain.py like every built-in map, at 20 pixels a tile instead
  of 48: 5,000 pixels across, a little less than the Archipelago's, so no phone holds more
  than it already can.
- **Cheaper fog.** The fade worked out every tile 25 times a second. It now works out only
  what is changing, with the same picture, on every map.

## Measured on the finished map

- **It ends.** 16 matches of four AIs on Normal: 14 with a winner by 65:00, 13 of them
  between 44 and 61 minutes and one at 24.
- **No side is favoured.** The first matches leaned to red's team, 9 wins to 3, for a reason
  that was in the game and not the map: on four-player maps green's new units rolled out
  toward the enemy (DESIGN.md, *Side fairness*). Fixed for all of them. Since then, 48
  matches with the same styles and seeds on both teams, to 20:00: red's team ahead in 26 of
  47, its army 6.5% bigger give or take 12. Of the full matches blue's team won 8 and red's 4,
  which is within chance.
- **The fog** takes 0.55 ms where sight is moving everywhere, and next to nothing once it
  has settled.

- **Late in a match** (38:00, 268 units, a phone's screen, a processor slowed 4 times): a
  frame takes 13 ms, and a step of the simulation, ten a second, 35 ms.

## Known limits

- **Reloading the page late in an online battle is slow.** A page that only lost its
  connection carries on at once, but a fresh one plays the whole match again from the start:
  at 45:00 about 3 minutes on a desktop PC, more on a phone. An AI plays the side meanwhile.
  Sending the state of the match instead of its history would fix it, on every map.

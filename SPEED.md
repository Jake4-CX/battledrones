# A faster simulation

Status: **approved** by the player on 2026-12-24 (plans/2026-12-24-speed.md).
Big battles take a phone less work. Every battle plays out exactly as before.

## Why

The simulation moves the battle on ten times a second. Late in a big one a slow phone
could barely keep up with that, so coming back to an online battle took it minutes
([REJOIN.md](REJOIN.md) "Measured").

About nine tenths of a late step went on every unit looking at every other unit on the
map: to pick a target, to keep from overlapping, to see how crowded the place it is going
to is, and to tell whether a sniper in the woods has been found. With 400 units nearly
all of those are nowhere near.

## Goals

- Late battles at least twice as fast, measured in Chrome slowed four times.
- **The same battles, to the last bit.** Replays, saved records, online battles and how
  good the AI is do not change.
- A later change can't slow big battles down again without anybody noticing.

**Not goals:** new behaviour of any kind; smoothing out the step every two seconds in
which all AIs think and send their armies off (below).

## Who is near

`src/sim/near.ts` keeps units and buildings by the square of 4 × 4 tiles they stand in.

- **Only while it's needed.** It is made afresh at the start of combat and again at the
  start of movement, and dropped at the end of each. Between them other rules move units
  about, and nothing has to remember to tell it. It isn't part of the world, so it is in no
  save, copy or check number.
- **Told of every move.** While it is open only `moveUnitToward` and the push that keeps
  units apart move anybody, and both tell it.
- **In the world's order.** `unitsNear(w, x, y, r)` gives everybody within `r` tiles, and
  perhaps a few farther off, in the order the world holds them. The rules go through that
  list as they went through the whole army, so ties fall as they always did.
- **Asked at another time**, by the AI or the screen, it gives the whole army, as before.

Used by: picking targets, snipers in woods, the crowd at a goal, keeping apart, following a
teammate's route, splash damage, coming to a neighbour's aid, Mender repairs and Mastodons
crushing squads.

**Keeping apart** pushes pairs one after another, and each push moves somebody, so the
order of the pairs decides the outcome. It still goes through the same pairs in the same
order. It looks up a unit's neighbours with a tile to spare, and again if that unit is
pushed farther than that meanwhile.

## Routes

The search keeps its rules and its order, so it finds the same routes. Only the sums in its
innermost loop are tidied, and only where measuring shows a gain.

## Approaches

1. **Look only at who is near** (chosen). A large gain, and nothing about a battle changes.
2. **Run the simulation on another processor core.** Smooths the slowest steps out, but the
   screen and the rules share one world all over the code. A much larger change, for the
   same total work. It can still come later.
3. **Look around less often,** or let the AIs think in turn. Simple, but battles would play
   differently, and old replays would break.

## Kept true

- Crowded battles on every map, Continent too, played with the lookup and with it switched
  off (`NEAR.on`): everything about them compared, the AIs' memories and every event included.
- The routes found on every map, 150 on each, pinned to what the old search found
  (`tests/route-pins.test.ts`).
- A crowded battle may look at no more than a set number of units a step (`NEAR.looked`).
  That is counted, not timed, so a busy computer can't make the test fail.
- `npm run lab -- speed` plays crowded battles on this code and on `main`'s, one after the
  other, and says how the two compare and whether the battles came out the same.

## Measured

2026-12-24, in Chrome on this PC; the phone is the processor slowed four times. The same
400 steps of the same battle on the old code and the new, milliseconds a step:

| Battle | Desktop | Phone | Slowest step, phone |
|---|---|---|---|
| Compass Rose, 12 min, 135 units | 1.7 → 0.8 | 8.8 → 3.8 | 35 → 34 |
| Continent, 15 min, 239 units | 5.0 → 2.1 | 26.5 → 11.3 | 105 → 103 |
| Continent, 33 min, 408 units | 10.4 → 2.6 | 58.8 → 13.3 | 292 → 122 |

- **Coming back late** to the last one on that phone takes 22 s instead of 106 s (REJOIN.md).
  About half of what is left is the screen: drawing, the minimap, the buttons.
- **The slowest steps** are those in which many units ask for a route at once. They are
  hardly better in the smaller battles.
- **The same battles as before.** Before merging, AI battles on every map (whole ones, or their first
  15 minutes; 20 on Continent) and 61 crowds were played on `main`'s code and on this, and
  came out the same to the last bit.

# Ceasefire, Rich Fields and Ludicrous Fields

Status: design, waiting for the player's yes (2026-12-19). Not built yet.

## Intent

The player wants games with bigger armies and bigger battles: a time at the
start when nobody can attack, and maps with far more to dig, like Age of
Empires II's "ludicrous resources" ones.

More scrap alone does the opposite. Measured over 120 AI matches each (four
maps, Normal):

| Scrap in the fields | Match length, median | Big fights a match | Side ahead at 4:00 won |
|---|---|---|---|
| as now | 11:51 | 4 | 80% |
| 3× | 7:31 | 2 | 84% |
| 10× | 7:22 | 2 | 91% |

Whoever gets ahead early never runs dry and ends it sooner, and past 3× the
Harvesters are the limit, not the fields. So the ceasefire is what should make
the big battles; the scrap keeps them going.

## Approaches

- **A ceasefire, troops free to go anywhere:** simplest, but an army parked
  round the enemy HQ wins the second it ends.
- **A ceasefire with a border** (picked by the player): both armies meet in the
  open when it drops.
- **Settings rows instead of mutators:** a choice of minutes and amounts, but
  duels, four-player battles and records would all have to learn new settings.
  As mutators the three fit what is there, and mix with the others.

## 🕊️ Ceasefire

The first **5:00** of the match (`CEASEFIRE.secs`, one number in
`balance.ts`).

- **Nothing does damage.** Units and turrets hold their fire, and calldowns are
  locked ("Locked: ceasefire"). Their charge still builds up.
- **The border:** every tile belongs to the side whose starting base is nearest
  (a half each, a quarter each with four players). Tiles exactly between two
  are open to both.
- **Nobody crosses it,** aircraft included. A unit sent over drives to the line
  and stops. You can't build over it, and Harvesters only dig on their side.
- **Uplinks and supply crates** on your side are yours to take. An Uplink right
  on the line can be contested as usual.
- **On screen:** a countdown by the clock, and the line drawn on the ground and
  the minimap. The radio warns a minute and ten seconds before the end, and a
  banner and a horn say when it's over. The line fades at once.
- Under Robot Love, Goliaths can't fall in love across the line until it ends.

**The AI** spends it on its base, Harvesters and army, and gathers the army
behind the line. No raids, waves or Condor drops until it ends; after that it
attacks as its personality always does.

## ⛏️ Rich Fields and 💎 Ludicrous Fields

| | Scrap and crystal in every field | Harvesters |
|---|---|---|
| Rich Fields | 3× | as now |
| Ludicrous Fields | 10× | dig twice as fast and carry twice as much |

One or the other, not both. Either mixes with Ceasefire, Gold Rush and the
rest. Harvester upgrades count on top.

## Where they work

Skirmish, AI vs AI, duels, four-player battles and agent battles: wherever
mutators do. As with every mutator there are no map stars, and the Daily Op,
Ops and Last Stand don't use them.

Duels: the pairing message has room for 12 mutators and there are 12, so it
grows to 16. Both players need the same version, as after every rules change.

## Checks

- **The halves:** measured on all seven maps, every field on your side can be
  reached without crossing. On random maps it holds for 78 of 80; on two
  tropical ones some of your scrap has to wait for the ceasefire to end.
- **Tests:** no damage from any source before 5:00 and full damage after; no
  unit of any kind over the line, by order, by push, by lift or by drop; nothing
  built over it; two worlds stay in step; a match without these mutators plays
  exactly as before, tick for tick.
- **Bigger battles:** 120 AI matches each with Ceasefire alone, with Rich and
  with Ludicrous. It has worked if the biggest fight of a match is clearly
  bigger than the same maps give now, and draws stay under 10%. If not, tell the
  player before tuning.
- **Phones:** armies will be bigger than the game has drawn so far. Measure the
  slowest tick and the frame rate in the biggest battle.

## Not in this one

Choosing the minutes on the menu, upgrade levels you can see on units, new
maps.

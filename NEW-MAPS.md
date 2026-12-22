# Three bigger maps

Status: **built** (plans/2026-12-20-new-maps.md), from layouts the player
saw and approved as pictures on 2026-12-20. The maps are in `src/sim/maps.ts`,
their painted ground in `public/assets/maps/` (art/terrain.py).

## Intent

Longer matches, on maps that each play differently. Most maps were 48 to 64
tiles across and only Compass Rose had four players.

## The maps

- **Blackwood** (84, temperate, 2 players). Woods cover over half of it, and no
  vehicle gets through woods (WOODS.md): tanks keep to the roads and glades, robot
  squads come through the trees. Three roads out of each base. Each side has two
  scrap fields at home, one at each of two expansions and one in its corner glade
  by an Uplink, and a crystal field near the middle.
- **Highgate** (84, desert, 2 players). A rock wall round each base with exactly
  two gates. Two fields inside, everything else and every crystal outside, so a
  side that only sits tight runs dry.
- **Ring of Fire** (88, volcanic, 4 players). A lake of lava, four bridges to an
  island with crystals and an Uplink, a ring road round the shore, and a small
  bridge between each two neighbours.

## Rules they keep

- Every side's land is the same: turned half round, or a quarter on a four-player map.
- Vehicles reach the enemy HQ and every Uplink.
- The Daily Op's maps are frozen (src/game/daily.ts): these aren't in it.
- A duel's lobby had room for 8 two-player maps, and these two filled it (it holds 11 since HIGH-GROUND.md).

## Measured

AI matches on Normal (2026-12-20), terrain exactly the same for every side:

| | Blackwood | Highgate |
|---|---|---|
| Blue / red wins | 25 / 30 | 33 / 27 |
| Over by 25:00 | 43 of 60 | 40 of 60 |
| Over by 45:00 | 55 of 60 | 60 of 60 |

The long ones aren't stuck: both sides fight on with full armies until the
fields run dry. Rush (2 of 20 and 0 of 20) and Skyforce (1 and 3 of 20) win
little here. Four AIs on Ring of Fire leave 13 of 16 matches unfinished at 40:00;
on Compass Rose it's 11 of 16. Last Stand: the AI holds 10 to 17 waves, the
scripted person 6 to 8 (Riverlands: 26, and 6 to 7).

Known: the AI builds no Depot for a field more than 24 tiles from its HQ
(`depotSite`), so its Harvesters haul far on these maps.

## Not in it

Continent (250), several AI opponents by choice, teams and the setup screen:
the next projects, in the order agreed (setup screen, teams, faster
route-finding, then the giant map). All built since: Continent is in CONTINENT.md.

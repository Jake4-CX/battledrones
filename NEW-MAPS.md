# Three bigger maps

Status: **being built** (plans/2026-12-20-new-maps.md), from layouts the player
saw and approved as pictures on 2026-12-20. The maps are in `src/sim/maps.ts`,
their painted ground in `public/assets/maps/` (art/terrain.py).

## Intent

Longer matches, on maps that each play differently. Most maps were 48 to 64
tiles across and only Compass Rose had four players.

## The maps

- **Blackwood** (84, temperate, 2 players). Woods cover over half of it, and no
  vehicle gets through woods (WOODS.md): tanks keep to the roads and glades, robot
  squads come through the trees. Three roads out of each base. Crystals near the
  middle; a third field in each corner glade, by an Uplink.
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
- A duel's lobby has room for 8 two-player maps: these two fill it.

## Not in it

Continent (250), several AI opponents by choice, teams and the setup screen:
the next projects, in the order agreed (setup screen, teams, faster
route-finding, then the giant map).

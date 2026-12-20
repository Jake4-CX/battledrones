# The Recycler: scrap that never runs out

Status: built, on 2026-12-19. Where building it changed the design, this says so.

## Intent

Fields run dry, and then nobody can afford troops: a long match, above all
one held by turrets, goes stale. Measured over 24 AI matches on six maps
(Normal; Uplinks not counted):

| | 5:00 | 10:00 | 15:00 |
|---|---|---|---|
| Scrap left on the map | 51% | 19% | 10% |
| Harvested per side, a minute | 2,300 | 1,200 | 300 |

A home field often empties in five or six minutes, and the HQ's 120 a minute
doesn't buy one Stinger. The player asked for an income building that can be
upgraded.

## Approaches

- **Safe income at home:** simplest, but it feeds whoever hides behind
  turrets, the stalemate it is meant to end.
- **Income only out on the map** (wells to hold): the Uplinks already do
  that, and a side pushed home would still go broke.
- **Income at home that is worth raiding** (picked): steady scrap with no
  Harvesters, from a fragile building that pays whoever destroys it.

## The Recycler

| | |
|---|---|
| Built | from the HQ's Build page (after the Depot; it fills the page's ten cells), in build range like anything else; needs a Tech Lab (so HQ Lv 2, HQ-LEVELS.md; WOODS.md; a Fab Plant, Airpad or Assembly Bay at first) |
| Cost, time, size | 500 scrap, 15 s, 2×2 |
| HP | 500 (a Depot has 800, a Fab Plant 1000) |
| Limit | 3 per side, sites counted ("3 at most") |
| Income | 200 scrap a minute each, for ever, paid every second; the usual income multipliers apply. None while it's a site, or under an EMP |
| Upgrade | its own track, three levels, +25% income each for every Recycler you have. Tap one to research it there (it keeps paying meanwhile); 400 / 600 / 800, Lv 3 needs a Tech Lab |
| Destroyed by an enemy | pays them 150 scrap (30% of its price) at once, with a gold "+150" over the wreck. A site pays nothing, nor does a side whose income is frozen collect; in a free-for-all the killer must still be alive to be paid |

Three at Lv 3 make 1,050 a minute: enough to keep fighting, well below an
early field. Upgrades don't make it tougher (every other track does): it
stays the weak spot. Where income is frozen (an Op with none) it can't be
built.

## The fields' lost scrap (a bug since the first version)

A field tile holds whole numbers (`World.scrap` is a `Uint16Array`), so the
2.1 scrap a Harvester digs a tick took 3 out of the ground: a 1,500 tile
yielded 1,050. Tiles now hold whole 256ths of a scrap, so nothing is lost (and
mirrored sums come out the same in any order, which plain fractions don't).
The last crumb (under half a scrap) counts as empty, so nobody drives out for
it, and a Harvester with a part load and no field left brings it home.

**Fields hold what they really gave before, not what they claimed to.** The
plan was for every field to last 40% longer. Measured, that made matches
lopsided: whoever led early kept mining and won.

| Scrap in a tile (crystal) | Side ahead at 4:00 won | Draws | Median length |
|---|---|---|---|
| 1,500 (1,200), losing scrap to rounding | 75% | 1% | 11:37 |
| 1,500 (1,200), all of it kept | 85% | 7% | 10:21 |
| 1,100 (850), all of it kept | 80% | 4% | 11:05 |

So a tile holds 1,050 (840), and fields last as long as they always have.
Scrap for the late game comes from the Recycler, which an attacker can stop.

## What it looks like

A scrap-recycling plant in the game's own style (gunmetal, team panels, amber
lights), busy and readable from far off, in all four side colours:

```
   chimney, steam          furnace: an orange glow
        |  |              .-------.
     .--'--'--.     ______| (( )) |
     | hopper | ===> belt ===>    |
     | scrap  |     ------'-------'
     '-[@][@]-'       pressed scrap cubes, stacked
       two toothed rollers, turning
```

- **Working:** the rollers turn, steam rises from the chimney, and a gold
  "+50" pops every 15 s (more with upgrades). Under an EMP, or out of sight,
  it stands still.
- **Going up:** the blueprint, scaffold and rising build line every site has,
  with the rollers part of it, still until it's finished.
- **Portraits** for the HUD shot from the model in blue, red, green and
  purple, like every other (`tools/model-portraits.mjs`).
- Damage smoke, the explosion, the dust and the unit guide's page come with
  being a building.

## Everywhere else

- **HUD:** the panel says what it makes ("+200 a minute"), the info card the
  same and the limit; the income rate by the scrap counter includes it; the
  report gets a "Scrap recycled" row.
- **AI:** the first once its home field is under half or at 6:00, the second
  from 8:00, the third from 10:00 (Boom two minutes sooner, Easy two later),
  never under threat and after the building it wants next; it upgrades them
  once it has two. Enemy Recyclers rank with factories as targets.
- **Duels, free-for-all, agent battles, replays:** the codec goes to 4; the
  agents' briefing and observation learn it. Old records drift, as before.

## Balance check

420 AI matches before and after. Fine if: the side ahead at 4:00 wins 75% ±
4, the median length stays within 11:37 ± 2:00, draws stay under 5%, and no
personality moves more than 10 points. The field fix is measured on its own
first: it changes every match.

### What it showed

Two sets of match seeds, 420 matches each (`tools/pacing.ts run --seeds 4`,
the second half `--skip 2`), because one set swings by a few points: the first
gave 75% before and 82% after, the second 77% both times.

| | before | as built |
|---|---|---|
| Decided match length, median | 11:37 / 12:05 | 11:57 / 11:54 |
| Side ahead at 4:00 went on to win (both sets) | 76% | 79% |
| 25-minute draws | 1 / 3% | 4 / 4% |
| Won by Balanced / Rush / Skyforce (second set) | 66 / 25 / 43% | 66 / 25 / 39% |
| Won by Boom / Ironclad / Air Swarm (second set) | 68 / 64 / 35% | 70 / 64 / 36% |
| Recyclers finished per AI per match | – | 2.9 |
| Scrap that came from Recyclers | – | 12% |

All of it inside the limits, with the numbers as first agreed. The side that is
behind puts up as many as the side ahead (2.4 each by 10:00).

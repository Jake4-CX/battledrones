# Woods stop vehicles, and the Recycler needs a Tech Lab

Status: built, on 2026-12-19.

## Intent

You can't build on trees, yet tanks drive straight through them. The player
wants trees to be in the way. The Recycler should also be something you work
up to, like the units a Tech Lab unlocks.

## Approaches

- **Everything on land goes round:** simplest, but squads lose their best
  cover (half damage) and Sniper Teams lose the only place they can hide.
- **Vehicles go round, robot squads don't** (picked by the player): woods
  become infantry ground.
- **Slower still for vehicles** (they already do 0.55× in there): they would
  still drive through trees, which is the complaint.

## Woods

| | Today | After |
|---|---|---|
| Tanks, Harvesters, Lancers, walking Goliaths | slow (0.55–0.6×) | can't enter |
| Trooper, Rocket and Sniper squads | full speed, half damage, Snipers hide | the same |
| Aircraft, shooting in or out, building | as now | the same |

- A vehicle sent into the woods stops at the edge. Its route goes round.
- Squads in there are safe from being crushed by Mastodons, though not from
  being shot.
- A wreck that comes down deep among the trees can only be salvaged by a squad
  (near the edge it rolls out, as it does off rock).
  Supply crates and Drop Pods already land on open ground only.
- A Goliath dropped over woods (its Condor shot down) slides off to the
  nearest open ground, as it does off a building. It isn't destroyed.
- Duels: both players need the same version (the codec goes to 5). Old
  replays drift, as with every rules change.

**Built-in maps** stay as they are, but for two 3-tile clearings in Riverlands'
woods, now trees: a vehicle landing in one could never have left. Measured on all seven: with woods closed,
every base, scrap field and Uplink can still be reached, and the quickest
route between bases is at most 2 tiles longer.

**Random maps** need a fix. Of 120 tried (24 per biome), one had its bases cut
off from each other and nine had scrap nobody could reach, mostly tropical
ones. The generator will treat woods as solid, and clear a way through
wherever they would cut off a base, a scrap field, an Uplink or a drop site. Some
shared map codes will grow a slightly different map than before.

**The AI** needs no new pathfinding: it uses the same routes as everyone else.
What it does need is to send only squads after a wreck or a target that
vehicles can't get to.

## The Recycler

- It needs a **Tech Lab**, and only that, instead of a Fab Plant, Airpad or
  Assembly Bay. Without one its button is locked and says "Needs Tech Lab".
- Recyclers already standing keep working if the Tech Lab is lost.
- The AI's times stay (6:00, 8:00, 10:00), but it waits for its Tech Lab. All
  six personalities build one.

## Everywhere else

The unit guide, help, agent briefing, DESIGN.md and README.md say the new
rules.

## Checks

- Tests: each kind of vehicle goes round and each squad goes through; a dropped
  Goliath survives; on many random maps, every base, field, Uplink and drop
  site can be reached by vehicles; two worlds stay in step.
- 420 AI matches before and after, on the same seeds. Fine if the side ahead
  at 4:00 wins within 4 points of before, the median length stays within 2:00,
  draws stay under 5% and no personality moves more than 10 points. Squads may
  turn out too strong; if so, tune them, not the woods.
- All 8 Ops can still be cleared, and Last Stand still ends.

### What they showed

420 matches each on the same seeds (`tools/pacing.ts run --seeds 2`):

| | before | as built |
|---|---|---|
| Decided match length, median | 11:57 | 12:06 |
| Side ahead at 4:00 went on to win | 82% | 80% |
| 25-minute draws | 4% | 4% |
| Won by Balanced / Rush / Skyforce | 60 / 25 / 41% | 63 / 27 / 43% |
| Won by Boom / Ironclad / Air Swarm | 73 / 59 / 31% | 71 / 54 / 31% |

All of it inside the limits, and squads needed no change. Every Op can still be
cleared, and Last Stand lasts as long as it did (20.9 waves on average for the
AI defender, 20.1 before).

## Not in this one

Next: match options (a Ceasefire mutator, and a setting for how much scrap the
fields hold), then upgrade levels you can see on units. Later: new maps.

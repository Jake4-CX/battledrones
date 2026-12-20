# HQ levels

Status: **agreed** with the player on 2026-12-19, being built
(plans/2026-12-19-hq-levels.md).

## Intent

The player finds matches over too quickly in every mode, and suggested Age of
Empires' answer: the town hall goes up an age first, and that unlocks the rest.
Aim: a typical match of about **15 minutes** (11:55 now, AI vs AI), with no
more than about 5% still going at 25:00.

What the pacing panel said before the design (210 AI matches each):

| | now | advanced tech later | HQ health ×2 | whole base tougher |
|---|---|---|---|---|
| Typical match | 11:55 | 12:37 | 12:29 | 14:36 |
| Side ahead at 4:00 won | 81% | 71% | 78% | 77% |
| Winner was once 800+ behind | 46% | 60% | 45% | 52% |
| 25-minute draws | 3% | 3% | 5% | 15% |

Later tech makes matches closer, a tougher base makes them longer. So each HQ
level does both.

## The levels

Researched at the HQ like any upgrade. They replace Construction Crews.

| | Level 1 (start) | Level 2 | Level 3 |
|---|---|---|---|
| Price and time | – | 400, 45 s | 900, 75 s, needs a Tech Lab |
| Unlocks | all that needs no Tech Lab | Tech Lab (so its units and the Recycler) | Gantry (so the Goliath) |
| Other upgrades | up to Lv 1 | up to Lv 2 | up to Lv 3 (and a Tech Lab, as before) |
| Buildings going up at once | 1 | 2 | 3 |
| All the side's buildings | normal | 30% tougher | 60% tougher |

- **Toughness** works as it does for units: damage taken is divided by 1.3 or
  1.6; max HP stays. It counts at once for every building, sites and Recyclers
  included, and multiplies with a defence's own upgrade.
- The HQ trains no Harvesters while it levels up; cancelling refunds in full
  (the rules every research has, UPGRADES.md).
- A level belongs to the side and is never lost. A side whose HQ has fallen
  plays on round its Goliath at the level it had.
- **Island maps** (the Archipelago): 10% and 20%. Matches there were long
  already; see "Tuning".
- The design said 25% and 50%. 30% and 60% came out of the pacing panel.

## Where it doesn't apply

- **Nomads, Goliath Armada:** no HQ to level up. Everything is unlocked from
  the start, as before.
- **Ops:** hand-tuned missions, some with a Tech Lab standing. Everything is
  unlocked; a level still gives the second site and the tougher buildings.

Last Stand, duels, free-for-all and agent battles play with the levels.

## The AI

It levels up when its build order reaches something a level unlocks, and saves
for it as for a building, so each personality goes up at its own pace (Ironclad
after its first turret, Rush last). It raises an army worth 1,300 first, and
puts every scrap into it until then. Level 3 when it wants a Gantry, or late
with scrap to spare. Never during a raid on its base.

## What the player sees

- The HQ's **⬆ Upgrades** tab starts with "HQ Lv 1→2", its price, then its
  progress; its card lists what the next level brings.
- The selected HQ says its level. Locked buttons say "Needs HQ Lv 2".
- "HQ Lv 2" is announced with what it unlocked; the first-match tips and the
  help mention it.

Not here: an HQ that looks bigger at each level. The player wants that in the
next feature, upgrade levels you can see.

## Approaches considered

- **Levels that only unlock:** adds choices but about 45 seconds.
- **Just a tougher base:** the longest matches, no choices, and 15% never ended.
- **Both (picked).**

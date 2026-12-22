# Troop limit

Status: **built** (plans/2026-12-20-troop-limit.md), as agreed with the player
on 2026-12-20. The rules are in `src/sim/troops.ts`, the numbers in
`src/sim/balance.ts` (`TROOPS`).

## Intent

Another reason to level up the HQ (HQ-LEVELS.md): each level raises how many
troops a side can have, as Age of Empires' population limit does.

## The limits

| | HQ Lv 1 | HQ Lv 2 | HQ Lv 3 |
|---|---|---|---|
| Army | 15 | 35 | 60 |
| Army under Ludicrous Fields, and on Continent (CONTINENT.md) | 30 | 70 | 120 |
| Harvesters | 3 | 5 | 7 |

- **Two counts,** so nobody scraps Harvesters to fit another tank. The army is
  everything that isn't a Harvester: Scouts, Menders and Condors too.
- **Heavy units take more room:** a Mastodon or Hornet 2, a Goliath 5, all else 1.
  Or the best full army would be Mastodons only.
- **Units in training count,** and so do squads aboard a Condor. A queue is
  never stopped halfway: what could be queued rolls out.
- **Free units always arrive** (Drop Pods, a crate's Lancer, the Archipelago's
  Condor), over the limit if need be. Nothing is ever lost for being over it.
- The player chose the Harvester limits (half the 6 / 10 / 14 first proposed)
  and the doubled armies under Ludicrous Fields, whose point is huge battles.

## Where it differs

- **Nomads, Goliath Armada:** no HQ to level up, so the Lv 3 limits from the start.
- **Ops:** no limit; they're hand-tuned.
- **Last Stand:** the defender's limit only. Waves aren't trained.

## The AI

Same limits. When its army is full it attacks, and levels up its HQ if it can.
While it saves for a Goliath it keeps the room for one.

## What the player sees

- Both counts by the scrap: "⚔ 12/15" and "⛏ 2/3", amber when full.
- A full unit button is locked and says why: "Army full: HQ Lv 2 raises it to 35".
- The HQ's card lists the limits its next level brings.

## Results

AI vs AI, the same 420 matches before and after (`tools/pacing.ts`):

| | before | with the limit |
|---|---|---|
| Decided match, median | 14:17 | 13:37 |
| Over in under 8 minutes | 13% | 16% |
| Side ahead at 4:00 won | 72% | 71% |
| Winner was once 800+ behind | 63% | 57% |
| Three big fights or more | 85% | 88% |
| Unfinished at 25:00 | 5% | 8% |
| Won by Balanced / Rush / Skyforce / Boom / Ironclad / Air Swarm | 64 / 24 / 41 / 68 / 51 / 36% | 61 / 29 / 39 / 59 / 47 / 39% |

Ceasefire and Ludicrous Fields together, 120 matches on four maps:

| | before | with the doubled limit |
|---|---|---|
| Decided match, median | 5:40 | 7:38 |
| Over in under 8 minutes | 94% | 53% |
| Destroyed in the biggest battle | 37,160 | 48,160 |
| Most destroyed in 30 s | 29,020 | 22,055 |
| Unfinished at 25:00 | 0 | 6 |

**Unfinished matches.** The extra ones are on Compass Rose (13 of 60, 4 before)
and Dune Sea (8 of 60, 1 before), most with Skyforce, both sides at HQ Lv 3 and
still fighting. No one limit is behind it: of 120 matches on those two maps 20
didn't finish as built, 24 with no Harvester limit and 17 with no army limit.
Harvesters at 4 / 6 / 8 left 11, but the side ahead at 4:00 then won 90%
(70% as built). Left as it is.

(Found later, 2026-12-20: these panels give only blue and red an AI. On Compass
Rose green and purple stand idle and must still be knocked out, so its unfinished
matches say little about real play.)

Last Stand (Normal, 14 runs): the AI defender's median is 17 waves (19
before), the scripted person's 8 (9). Scripted people against the AI: the
beginner on Easy wins 81% (84%), the decent player on Normal 13% (10%).

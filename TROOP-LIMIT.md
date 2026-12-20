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
| Army under Ludicrous Fields | 30 | 70 | 120 |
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

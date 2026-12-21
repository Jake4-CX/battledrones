# AI attacks that arrive

Status: **being built** (plans/2026-12-21-ai-attacks.md), as agreed with the player on
2026-12-21. The rules live in `src/sim/ai/commander.ts`; the numbers in `DIFFICULTY`.

## Intent

On big maps wars between AIs stall: attacks are small, scattered and always weaker
than the defence. Attacks should be fewer, bigger and arrive. **People must still be
able to beat the AI**: this makes its wars move, it isn't meant to make it stronger
than the difficulty chosen.

## What was measured (2026-12-21)

- A wave left as soon as about 830 to 1,300 scrap's worth had gathered, whatever the
  army: 8 or 9 units out of about 39 on a 250-tile test map.
- There, a third of the waves never arrived, a quarter were called home, and about one
  in a hundred arrived stronger than the defence.
- Two thirds of the army was always walking: attacking, called home, or answering
  raiders 40 tiles away and more.

## Rules

- **A wave is a share of the army.** It leaves when what has gathered reaches today's
  bar *and* the difficulty's share of the whole army. Small armies attack as before.
- **It doesn't wait for ever.** Once today's bar has been met for 60 s, half that share
  will do.
- **Trouble far away is left to whoever is near.** Units more than 40 tiles from an
  intruder aren't sent at it, and units more than 40 tiles from home aren't called back.
- **By difficulty.** Easy plays exactly as before. Normal gathers a moderate share, Hard
  the most.

## Fairness

- Attacks come less often, and an army sent far off doesn't come back in time: beating
  one, or striking while it is out, is the opening to win.
- No new income, sight or reactions for the AI at any level.
- It ships only if, over enough matches: a scripted person wins about as often against
  Normal as before (within 5 points), new Normal beats old Normal no more than 60% of the
  time, 1v1s don't get longer by more than a tenth, and big free-for-alls end at least as
  often. If a number fails, the share comes down.

## Approaches

- *Share of the army, by difficulty* (picked): simple, and one number to turn down.
- *Marching in formation*: more arrive together, but free-for-alls were less decisive.
- *Sizing a wave to the defence it expects*: cleverer, and the likeliest to make the AI
  too good for people.

## Not in this

Ending matches on the 250-tile map. That needs its scrap and troop limit tuned, with the
map itself. Online battles need both players on the same version, as ever.

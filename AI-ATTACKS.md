# AI attacks that arrive

Status: **built** (plans/2026-12-21-ai-attacks.md), as agreed with the player on
2026-12-21, then turned down until people could still win. The rule is `waveBar` in
`src/sim/ai/commander.ts`; the number is `waveShare` in `DIFFICULTY`.

## Intent

In four-sided matches, wars between AIs stall: attacks are small, scattered and weaker
than the defence. Attacks should be fewer and bigger. **People must still be able to beat
the AI**: this makes its wars move, it isn't meant to make it stronger than the
difficulty chosen.

## What was measured (2026-12-21)

- A wave left as soon as about 830 to 1,300 scrap's worth had gathered, whatever the
  army: 8 or 9 units out of about 39 on a 250-tile test map.
- There, a third of the waves never arrived, a quarter were called home, and about one
  in a hundred arrived stronger than the defence.

## Rules

- **With more than two sides, a wave is a share of the army.** It leaves when what has
  gathered reaches the old bar *and* a quarter of the whole army. Small armies attack as
  before. A Goliath waiting to walk with the wave counts toward it.
- **It doesn't wait for ever.** Once the old bar has been met for 60 s, half that share
  will do. A few units called away for a moment don't start the wait over.
- **1v1s, the campaign and Easy play exactly as before.**
- No new income, sight or reactions for the AI at any level.

## Fairness

Limits set before measuring, and what a quarter gave on Normal (Ring of Fire and Compass
Rose; "person" is the scripted player of tools/scripted-player.ts):

| | Before | Now | Limit |
|---|---|---|---|
| Person with an AI ally wins | 11 of 60 | 11 of 60 | within 5 points |
| New team beats old | | 60% of 120 | at most 60% |
| Free-for-alls undecided at 35:00 | 19 of 24 | 15 of 24 | no more than before |
| 2v2s undecided at 35:00 | 3 of 24 | 1 of 24 | no more than before |

Alone against three AIs the scripted person won none of 24, before or with the first
version (40%). It never won against Hard either, so whether a bigger share would be fair
there can't be told: Hard has the same quarter.

## Approaches

- *A share of the army* (picked): simple, and one number to turn down.
- *Not answering trouble, or coming home, from over 40 tiles away*: built, measured and
  taken out. The person won 4 to 6 of 60 with it, not 11.
- *A bigger share (40%)*: with that reach limit, new beat old 77% of the time.
- *In 1v1s too*: 12 of 60 undecided after 30 minutes, not 6 (the same with 30%).
- *Marching in formation*: more arrive together, but free-for-alls were less decisive.
- *Sizing a wave to the defence it expects*: cleverer, and the likeliest to make the AI
  too good for people. Not tried.

## Not in this

Ending matches on the 250-tile map: waves there are about a third bigger now, and still
never stronger than the defence. That needs its scrap and troop limit tuned, with the map
itself. Online battles need both players on the same version, as ever.

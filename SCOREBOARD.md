# The scoreboard

Status: **built** (plans/2026-12-20-scoreboard.md), as agreed with the
player on 2026-12-20. The score is `src/game/standings.ts`; the panel is in
`src/ui/hud.ts`.

## Intent

In a match against several AIs you couldn't tell who was still in or who was
winning until the end screen. Age of Empires 2 keeps a ranking in a corner.

## What you see

Under the minimap: each side in its colour, best score first, "You" for you.
A side knocked out stays in the list, greyed and struck through, with the score
it had. A tap shrinks it to the places alone (and back). Every skirmish and AI
vs AI watch has it; Last Stand and ops, with goals of their own, don't. It
updates every 2 seconds.

## The score

What a side has built up, in points (a point is 10 scrap):

| | |
|---|---|
| Army | its troops' price, times how much health they have left |
| Base | its finished buildings' price |
| Research | what its upgrades and HQ levels cost |
| Kills | 5 a unit and 20 a building it destroyed |

So it rises as a side grows and falls as it loses. It shows enemy strength
through the fog, as Age of Empires' does: the player's call.

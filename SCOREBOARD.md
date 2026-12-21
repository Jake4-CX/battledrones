# The scoreboard

Status: **built** (plans/2026-12-20-scoreboard.md), as agreed with the
player on 2026-12-20. The score is `src/game/standings.ts`; the panel is in
`src/ui/hud.ts`.

## Intent

In a match against several AIs you couldn't tell who was still in or who was
winning until the end screen. Age of Empires 2 keeps a ranking in a corner.

## What you see

Under the minimap: each side in its colour, best score first, "You" for you
(watching AI vs AI, each AI by its style). A side knocked out stays in the
list, greyed, struck through and marked ✕ · out, with the score it had just
before. A tap (or Enter) switches to the **chips**, the places alone in each side's
colour, and back; the choice is remembered. **Phones held sideways** (under 561 px tall) start with
the chips, in a column beside the minimap level with its foot; a tap shows the
scores beside the minimap, below the top bar's first row, and a tap puts the chips back.
**Phones under 381 px wide held upright** keep a row of chips under the minimap for good;
a tap pops the scores out under it, over the battlefield, and they go again
after 4 seconds, or at the next tap anywhere (which still does what it does there). Taller screens held sideways move
the ⚡ power block down below the scoreboard. Every skirmish and AI vs AI watch
has it; Last Stand and ops, with goals of their own, don't. With teams (TEAMS.md)
the sides stand by team, best team first, under a line with its total; places stay
each side's own. It updates every
2 seconds.

## The score

What a side has built up, in points (a point is 10 scrap):

| | |
|---|---|
| Army | its troops' price, times how much health they have left |
| Base | its finished buildings' price |
| Research | what its upgrades and HQ levels cost |
| Kills | 5 a unit and 20 a building it destroyed |

Squads riding in a Condor count. Units in training and research under way
don't until they're done. So it rises as a side grows and falls as it loses. It shows enemy strength
through the fog, as Age of Empires' does: the player's call.

The game notes every side's score each second of game time (GameScene feeds
`StandingsTracker`, in a replay's jumps too), so a knocked-out side's score is
the one it had, however you got there.

## Known

- The minimap's frame also outlines the scoreboard under it.

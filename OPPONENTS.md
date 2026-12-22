# Choosing your opponents

Status: **built** (plans/2026-12-20-opponents.md), as agreed with the
player on 2026-12-20. The choice lives in `src/game/opponents.ts`, the seating
in `src/sim/maps.ts` (`MatchOptions.sides`).

## Intent

A four-player map always put you against three AIs, and every AI took the
menu's difficulty and a random style. Now you choose how many, how hard each
is and how each plays. Teams add a column on four-player maps (TEAMS.md).

## What you see

- Under the difficulty buttons, an **Opponents** row with a short summary
  ("🤖 Normal · 🤖 Hard Ironclad · empty"). A tap opens a panel: a line per
  corner, You first.
- Each AI line: **difficulty** (the menu's, or Easy, Normal or Hard of its own)
  and **style** (any, or one of the six personalities).
- On a four-player map **Green** and **Purple** can be **Empty**. **Red** always
  plays: a lone opponent takes the corner opposite yours, and the match is then
  a duel in every rule.
- On a two-player map the panel has Red's line only.
- Saved with the other menu picks. Watching AI vs AI uses the same seats, with
  Blue an AI too.

## Rules

- A style the match's mutators can't play falls back to one that can.
- **Career:** a match counts at its easiest opponent's difficulty. Map stars and
  medals need every corner filled (one Easy AI on Ring of Fire isn't three).
- A four-player map played as a duel has a duel's objectives: three Uplinks of
  Ring of Fire's five (the centre and the two between the duelling corners), and
  crates two at a time.
- An online battle starts from it, and its lobby can change it (ONLINE.md). Sound duels, the Daily Op, ops and Last Stand keep their own
  seats and AIs. Replays rebuild a match with the sides it had.

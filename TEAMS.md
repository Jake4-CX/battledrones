# Teams

Status: **built** (plans/2026-12-21-teams.md), as agreed with the player on
2026-12-21.
The rule of who is an enemy lives in `src/sim/sides.ts`; the choice in
`src/game/opponents.ts`.

## Intent

Longer, more varied skirmishes against several AIs, with someone on your side:
you and an AI against two AIs, or any other split a four-player map allows.

## What you see

- The **Opponents** panel gets a **Team** column on a four-player map, your own
  row included: **No team**, **Team A** or **Team B**. Sides on the same team
  are allies. A side with no team is on its own, as everyone is by default.
- Any split works while you have an enemy: 2v2, you against a team of three, you
  and two allies against one, or a pair against two loners. If everyone playing
  is on one team, the match is a free-for-all, and the panel says so.
- The menu's summary marks your allies: "🤝 Normal · 🤖 Hard · 🤖 Normal".
- **Allies** keep their own colours. The scoreboard marks them 🤝, and their
  units and buildings are always in sight. A tap on one is a tap on the ground
  there: your units go to it, and never attack it.
- **The scoreboard** groups the sides by team, best team first, with the team's
  total on a line above its sides. The collapsed chips keep each side's place.
- **The end:** the last team standing wins. "Your team won" even if you were
  knocked out on the way; the report puts every member of the team first.
- Watching AI vs AI can have teams too: Blue's row is then the watched Blue AI.

## Rules

- **One rule for enemies.** `allied(w, a, b)`: the same side, or the same team.
  Weapons, splash, calldowns, EMP, crushing, bounties and the AI all go by it.
  An attack order on an ally does nothing.
- **Shared sight.** An ally's units, buildings and Uplinks light the fog for the
  whole team, find hidden Snipers for it, and the team remembers the same enemy
  buildings.
- **Not shared:** scrap, building ground, control, research, Menders' repairs
  and ⚡. Supply crates and wrecks go to whoever gets there first.
- **Uplinks** stay with the side that took them. Allies in one ring don't freeze
  it: they push together, for the ally whose bar it already is, else for the one
  with most weight in the ring (canonical order breaks a tie). Nobody can take
  an ally's Uplink, and the AI doesn't try.
- **Ceasefire:** a team's ground is all its members' ground, so allies can cross
  into each other's.
- **Out and over:** a side is knocked out as in a free-for-all. The match ends
  when every side left is on one team. `World.winner` is then one of them, and
  `wonBy(w, side)` answers for any member. If the last sides fall together, it's
  a draw, as now.
- **The AI ally** plays its own match, with these changes:
  - It never targets, raids or plans against an ally.
  - A raid on an ally's base that outguns the ally's own guard brings it: it
    sends up to three quarters of its free army, unless its own base is under
    attack. It also turns its next waves on the raider.
  - When an ally's army is at an enemy's base, it makes that enemy its target
    too, unless it is already in the middle of an attack.
- **Career:** a team win is a win, at the easiest **enemy's** difficulty. Map
  stars and medals stay with free-for-all matches (any team rules them out).
- **Duels, online battles, the Daily Op, ops and Last Stand** have no teams.
- **Replays** keep the teams. A match without teams plays exactly as before, to
  the tick, so older replays still work.

## Measured

Four AIs of one difficulty, two seeds of each split on each four-player map
(`.superpowers/sdd/teams.ts`): seven of eight 2v2 matches were decided in 11 to
25 minutes and one ran past 30; a pair beat two loners in 11 to 28; one side
alone against a team of three fell in 4 to 6. The same AIs every side for itself
were undecided at 30 minutes in all four matches. Allies went to a raided base 3 to 43
times a match.

## Not now

Online teams, sharing scrap, orders to an ally, and changing teams mid-match.

## Approaches considered

- **One `allied` rule in the sim (chosen).** Every "is it hostile?" check asks
  it; every "is it mine?" check stays as it is. More places to touch, but each
  side keeps its own economy, colour and score.
- **Allies as one side with two bases.** Little to change in combat, but one
  purse and one army: not an ally, and a rewrite of the AI.
- **Only stop the AIs attacking each other.** Quick, but no shared sight, and
  splash and calldowns would still hit friends.

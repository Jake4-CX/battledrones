# Upgrades

Status: **built** (plans/2026-12-19-upgrades.md), from the design agreed with
the player on 2026-12-19. The rules are in `src/sim/upgrades.ts`, the numbers
in `src/sim/balance.ts` (`UPGRADES`), the AI's side in `src/sim/ai/research.ts`.

**Since then:** Construction Crews are gone. The HQ has levels instead
(HQ-LEVELS.md), each with one more site at a time, and no track goes higher
than the HQ.

Differences from the design below, decided while building it:

- There is no ⬆ toggle over the build bar's tabs: the player tried it and
  asked for Age of Empires' way instead. The bar opens on the selected
  building, with that building's upgrades on a tab of their own (DESIGN.md,
  "HUD layout"), and another building always opens on building or training.
- A research that has stopped says why in the panel ("Paused: EMP", "Paused:
  needs a Tech Lab"), and the Sell chip counts the research it pays back.
- A factory that is researching doesn't count as idle (its badge, the
  after-action tip), and new units go to one that isn't researching first.
- "Research complete" is a toast, a sound and a pulse at the building, with
  no voice line: none of the recorded ones fits.
- Two Condors carrying a Goliath fly at the base speed whatever their level
  (the lift has its own rules).
- The AI holds back more than the design's outline: nothing before 5:00
  (Easy 8:00), Rush and Air Swarm no Crews or Harvesters before 8:00, a unit
  kind only with three times the price in the field, one research at a time
  before 12:00 and then two, none while short of anti-air, none at the HQ
  while a Harvester is due there, and no Menders.
  Boom has no lean of its own. The balance check below is why.

## Intent

The player wants Age of Empires-style research: spend scrap and time at a
building to make one kind of unit (or building) permanently better. Two
reasons:

1. **A long game has somewhere to go.** Today a side's army at minute 15 is
   the same units as at minute 5, only more of them. Upgrades give scrap a
   second use and reward sticking with a unit.
2. **Choices.** Upgrading Stingers instead of Wasps is a commitment that
   says something about your plan, and the enemy can read it.

Building several things at once (Construction Crews) is part of this
project too: the player asked for parallel construction to be unlocked
by an upgrade, not given from the start.

## Decisions the player made

- **Per unit kind, not per category.** Troopers, Rocket Squads, Snipers,
  Harvesters, Stingers… each have their own track. Upgrading Harvesters
  upgrades *every* Harvester: the ones already on the field and every one
  built later.
- **Every level of a combat unit gives the same recipe** (option A): more
  damage and more toughness. Support units get perks of their own (the
  player's example: a Harvester mines faster and carries more).
- **Veterancy stays and stacks** with upgrades: a Lv 2 Stinger with ★★
  gets both bonuses.
- **Research takes time at a building, in a slot of its own** (option 1):
  while a building researches it trains nothing (its queue waits), but
  other buildings of the same type keep training.
- **Buildings have tracks too**, from the first brainstorm: "one purchase
  upgrades every building of that type and its output". The output is
  covered by the unit tracks; the building tracks are below.

## Goals

- Every unit the player trains (except the Goliath) can be upgraded to
  Lv 3; Turrets, SAM Sites and the Radar can be too; Construction Crews
  raise how many buildings go up at once.
- It works in every mode a player can play: skirmish, Last Stand, Ops,
  sound duels, online duels, free-for-all, replays, and agent battles.
- The AI researches too, sensibly, so a player who upgrades doesn't simply
  out-scale every AI.
- On a phone it's one extra toggle, not a second menu.

## Non-goals

- Signature perks per combat unit (Sniper +range, Mastodon +armour…). A
  later project, one unit at a time.
- Goliath upgrades: it has its own weapon systems and lift rules.
- The income building (the next project).
- Upgrade marks drawn on units in the 3D view (since built: the models
  themselves change, VISIBLE-LEVELS.md).

## Anti-goals

- A snowball machine: upgrades must not make the side ahead at 4:00 win
  more often than today (74%, CONSTRUCTION.md "Balance check").
- A second menu or modal: the build bar's grid stays the one place you
  spend scrap.
- Desyncs: every new bit of state is in the lockstep sim and its hash.

## The tracks

A **track** is a unit kind or one of the building tracks; a side has a
level 0–3 on each (Construction Crews 0–2). Levels belong to the side, so
they apply at once to everything of that kind it owns.

| Track | Researched at | Each level gives |
|---|---|---|
| Every combat unit (Stinger, Flak Crawler, Mortar, Mastodon, Lancer, Wasp, Raptor, Hornet, Trooper, Rocket Squad, Sniper Team) | the building that trains it | +10% damage, +10% toughness |
| Harvester | HQ | +25% carry, +20% mining rate, +10% toughness |
| Mender | Airpad | +20% repair rate, +10% toughness |
| Scout | Airpad | +1 sight, +10% toughness |
| Condor | Airpad | +10% speed, +10% toughness |
| Turret, SAM Site | Tech Lab | +10% damage, +10% toughness (every one, built or to be built) |
| Radar | Tech Lab | +2 sight (reveal radius), +10% toughness |
| Construction Crews (2 levels) | HQ | +1 site going up at once (1 → 2 → 3) |

**Toughness**, not max HP: +10% toughness per level means damage taken is
divided by 1 + 0.10 × level. It plays like +10% HP but max HP stays where
it is, so health bars, Menders, the veterans' retreat threshold and the
AI's value sums don't change. Damage bonuses multiply with veterancy's
(+15% per rank) and the mutators' (Glass Cannon).

**Cost and time** (starting numbers, to be tuned against the pacing panel):

- Level n of a unit track costs the unit's cost × (n + 0.5), rounded to
  25: a Stinger (150) is 225 / 375 / 525; a Trooper (100) 150 / 250 / 350;
  a Mastodon (475) 725 / 1200 / 1675.
- Building tracks: Turret and SAM Site as a unit of their cost; Radar 200 /
  350 / 500; Construction Crews 400 / 700.
- Research takes 20 + 10 × n seconds (30 / 40 / 50), scaled by the build
  speed mutator (Rapid Fab) like everything else.
- Level 3 of any track needs a finished Tech Lab. Construction Crews need
  nothing beyond the HQ.

**Who can research what:** a track is offered when the side has a finished
building that researches it. Only buildings research: an anchored
Goliath trains squads (and under Nomads Harvesters) but researches nothing,
so under Nomads, without an HQ or a Bay, those tracks wait for one. A unit
the rules ban (Air War, Infantry War) has no track. Spectators see levels,
never buttons.

## How research works

- A building has at most one research going (`research` slot: the track,
  the level it reaches, ticks remaining). While it runs, the building's
  training queue doesn't advance (units can still be queued; they wait).
- One research per track per side at a time: you can't research
  Stinger Lv 2 at two Fab Plants at once, nor Lv 2 and Lv 3 together.
- Starting research pays the full cost at once. Cancelling refunds it in
  full. Selling the building refunds it like its queue. If the building is
  destroyed, the research and its scrap are lost.
- When it finishes the side's level rises, everything of that kind is
  better at once, and the player hears "Research complete" with a toast
  naming it ("Stinger Lv 2").
- A construction site can't research (nothing a site does, CONSTRUCTION.md).
- EMP: a stunned building's research pauses, like its training.

## What the player sees

- **The build bar.** Each tab gets a **⬆ Upgrades** toggle (the last
  cell, or a strip above the grid on a narrow phone, builder's call). On,
  the same grid shows the tab's tracks instead of what you can train:
  each button shows the icon, "Lv 1 → 2" and the price, greyed with the
  reason when it can't start ("Needs a Fab Plant", "Needs a Tech Lab",
  "Researching…", "Max"). A track being researched shows its progress
  like a site's build progress. Base tab: Construction Crews and the
  Turret, SAM Site and Radar tracks. Vehicles tab: its units and the
  Harvester. Infantry and Aircraft tabs: theirs.
- **Tapping an upgrade** starts it at the selected building if that
  building researches it and is free; otherwise at a finished building of
  the right type that is free, preferring one with nothing queued. *Free*
  means no research of its own going: a building with units queued can
  still start one (its queue then waits). If none is free, the button says
  "Busy" and nothing starts.
- **The selection panel.** A building researching shows the track's icon,
  "Stinger Lv 2", a progress bar and a cancel button (refund), where its
  queue would be. A unit's panel title says its level ("Stinger · Lv 2")
  next to any veteran stars.
- **On the map,** a researching building shows its progress bar where a
  factory's production bar goes.
- **Info card** (right-click or long-press a build button): the unit's
  level and what the next level gives.
- **Help text** gets an Upgrades section.

## Everywhere else

- **Sim:** `FactionState.upgrades` (level per track), `Building.research`,
  and `crews` all go into `worldHash`. The duel codec's version goes to 3
  (new `research` and `cancelResearch` commands); the free-for-all
  protocol's command check learns them. Old battle records drift, as they
  did for construction.
- **Rules:** sight upgrades feed the fog; carry and mining rate feed the
  economy; speed feeds movement; damage and toughness meet where damage is
  dealt (`combat.ts`, the same spot veterancy uses), including projectiles
  and splash.
- **AI:** researches when not under threat and its next building is paid
  for: Construction Crews Lv 1 in the mid game, then the unit kinds it has
  the most value of on the field (Lv 1–2, Lv 3 late), Harvesters once it
  runs 3+, and Turrets when it has 2+. Personalities may lean (Boom on
  Harvesters and Crews, Ironclad on Mastodons). Easy researches less.
  Checked against the pacing panel (below).
- **Agent battles:** a `research <track>` order (at a named building or
  any free one) and `cancel research`; the observation lists the side's
  levels and any research going.
- **Replays, Ops, Last Stand:** nothing special. Last Stand's waves don't
  research; the defender can.

## Balance check (part of the build)

Run the 420-match pacing panel before and after. Acceptable: side-ahead-
at-4:00 within ±3 points of today (74%), decided median length within
±1:30 of today (11:51), no personality's win rate moves more than 10
points, draws stay under 5%. If research makes matches drag or snowball,
tune costs and times first.

### What it showed

AI vs AI, 420 matches each (`tools/pacing.ts run --seeds 2`):

| | before | first try | as built |
|---|---|---|---|
| Decided match length, median | 11:51 | 11:49 | 11:37 |
| Side ahead at 2:00 / 4:00 / 5:00 went on to win | 58 / 74 / 76% | 65 / 75 / 80% | 59 / 75 / 78% |
| Lead changes (mean); winner was once 800+ behind | 2.5; 58% | 2.5; 51% | 2.5; 56% |
| 25-minute draws | 2% | 3% | 1% |
| Won by Boom / Air Swarm | 66 / 41% | 77 / 26% | 65 / 39% |
| Research per AI per match | – | 5.6 | 2.2 |

Every personality is within 3 points of where it was. In the first try the AI
researched from 3:00, Menders and all: Air Swarm paid for it with the early
raids it lives by, and Boom's harvesters ran away with the game. Half a unit's
price more per level (`costBase` 1) also met the limits; the slower AI did it
at the agreed prices. These are AI numbers: a player who researches much more
than the AI gives up army for it early, and gains late.

## Left to the builder

- Where the ⬆ toggle sits on each layout (portrait, landscape bottom
  grid, landscape sidebar) and how a long track name shortens.
- Names in code (`Track`, `research`, …) and how the data is laid out,
  within the hash and codec rules above.
- The exact AI thresholds, within the behaviour above and the balance
  check.
- Sound and radio lines, reusing existing ones where they fit.

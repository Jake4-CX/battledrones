# Fast rejoining

A page that comes back to an online battle ([ONLINE.md](ONLINE.md)) carries on
from a recent copy of it, instead of playing the whole battle again from the
start. Built on the game server and its turn log.

## Why

The server never plays the battle. It keeps everyone's orders, and each page
works the battle out from them. So all it could send a page that came back was
the orders from the start. Late on Continent that is several minutes of catching up on a
desktop PC, and longer on a phone.

## Goals

- Back in the battle within seconds, however long it has gone on. (A slow phone
  in the very largest battles needs longer: see Measured.)
- It works for somebody playing alone against AIs, with no other page to ask.
- A phone that was locked for minutes catches up the same way.
- The battle, the AIs' plans and the end report are exactly what they would
  have been.
- With no copy, or one that is no use, it plays from the start as before.

Not in this step: battles that outlive a restart of the server, and the replay
of a battle on a page that came back (below).

## Approaches

1. **Another player's page sends a copy when somebody returns.** Nothing goes
   out until it's needed. But a person alone has nobody to ask, and the one
   asked may be asleep or slow just then.
2. **The server keeps a recent copy, made by the players' pages in turn.**
   Always there, at the price of some upload. **Chosen** (approved 2026-12-22).
3. **The server plays every battle itself.** It would always know everything,
   but it would then need a processor core for a handful of battles, instead of
   one for hundreds.

## A copy

Everything a page knows about the battle after a tick:

- the world: units, buildings, fog, scrap, shots in the air, powers, upgrades;
- each AI's state and its side memory (the plans kept beside it: drops, sieges,
  garrisons, dodges). Without those the battle drifts within seconds;
- the report's story so far, and the scores of the sides knocked out.

`src/online/copy.ts` turns it into text and back, exactly: numbers to the last
bit, maps and sets in their order, grids as runs, and an object held in two
places still one object. The text is compressed by the browser
(`CompressionStream`). A browser without that is never asked for a copy and
plays from the start as before.

An AI's side memory is registered in one place (`src/sim/ai/memory.ts`), so a
plan added later is in the copy without anybody remembering to put it there. A test
refuses a `WeakMap` anywhere else in `src/sim/ai`.

## How a copy reaches the server

1. Every 20 s of play the server asks one page for a copy of its world after a
   coming check tick (`keep`). Pages take turns. One that is behind, loading or
   played by an AI isn't asked.
2. The page makes it right after that tick and sends it in parts, one at a time
   as the connection takes them, so its orders are never stuck behind it.
3. The server keeps it once the pages' check numbers for that tick are settled
   and the page that sent it wasn't the odd one out. It holds one copy, and
   can't read it.

A copy still on its way after 60 s is given up, and the next page is asked. The
most a copy may be is 768,000 characters, nearly four times the largest seen. At
most two parts are under way at once, counted by the server's answers, because a
browser doesn't say what waits in the network's own buffers.

## Coming back

- **A fresh page** (a reload, a closed tab, another device) gets the setup, the
  copy, and the log from the copy's tick on. The battle opens there. An AI plays
  the seat until the page has caught up, as before.
- **A page more than a minute behind** (a locked phone, a tab in the
  background) asks for the copy (`jump`) and moves to it in place, so music and
  full screen carry on. Until it comes, it plays on from where it is.
- **Is it right?** The page checks that the copy is of this battle and that its
  check number is the one the server settled on, before it touches anything. If
  not, it asks for the log instead (`whole`) and plays from where it was.

A copy comes from another player's browser, so nothing in it is trusted: only
plain data is read, the text in it can't carry markup, and sizes are limited (4 million
characters unpacked, 200,000 objects: four and nine times the largest seen). Everything
the page needs to play on must be there before it touches its own battle, and
how an AI's style plays comes from the page itself. If a copy still breaks the page
within its first ten seconds, the page loads once more and plays from the start
(`plain`), so nobody can be locked out of a battle by a bad copy.
Somebody could still alter what the check number doesn't cover, such as an AI's
plans. The page that used it then falls out of step and is put out, as with any
page that differs.

## What it can't do

- **Copy replay JSON** isn't offered on a page that came back through a copy. It
  has no orders from before it. Pages that stayed in have the whole battle.
- A copy is up to about 20 s old, so that much is still played to catch up.
- Somebody playing alone whose phone is locked but stays connected has no page to
  make a newer copy meanwhile. It plays through what it missed, as before.
- The server's limit on a battle's size counts the log, not the copy, which has
  its own limit.
- Restarting the server ends its battles.

## Measured

A page coming back to a copy 20 s old, the oldest it gets (2026-12-23, Chrome on
this PC; the phone is its screen size with the processor slowed four times).
From joining until the battle is on screen, and until it has caught up:

| Battle | Desktop | Phone |
|---|---|---|
| Compass Rose, 12 min, 135 units | 1.4 s, 3.3 s | 3.9 s, 8.6 s |
| Continent, 15 min, 239 units | 2.3 s, 4.7 s | 8.3 s, 26 s |
| Continent, 33 min, 408 units | 2.4 s, 5.9 s | 8.5 s, 106 s |

The last one is the simulation's doing, not the copy's: with 408 units that phone
plays 14 ticks a second at best, against the 10 a second the battle goes on at. Four
fifths of the time goes to the simulation, nearly none to drawing. A faster
simulation is the next step.

- **Size:** 59,000 characters sent on Compass Rose at 12 min, 110,000 and 207,000
  on Continent at 15 and 33.
- **Making one** takes 10 to 28 ms on the desktop and 17 to 82 ms on the phone, a
  frame or two every 20 s, shared between the players.
- **The server** with a copy of 60,000 characters from every battle every 20 s:
  200 battles take 16% of a processor core and 115 MB, 400 take 35% and 167 MB,
  and ticks are no later than before.

## Testing

- The packer: every kind of value, shared objects, and refusal of anything else.
- Whole battles over the fake network: a reload with others there and alone;
  somebody back from minutes away; a copy that is damaged, of another battle or
  altered; a page put out while its copy was on its way; worlds, AI memory and
  story the same to the end.
- `tools/online-smoke.ts`: in real browsers, a reload that must come back
  through a copy, a person alone, and a page left behind for over a minute.
- Pages opened in Chrome from copies of long battles (above).

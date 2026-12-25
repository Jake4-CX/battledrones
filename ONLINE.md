# Online battles on our own server

## Status

Approved and built 2026-12-22. Step 1 of five:
**server and online teams**, then fast reconnecting, a faster simulation, a
public list of games (everyone a Guest with a name they can choose), and
accounts with saved stats.

## Why

Online play used the original author's relay, which only accepts the original
author's page, so it never worked here ("This page isn't allowed to use the
relay"). It also ran each battle on one player's page: when that page closed,
the battle ended for everyone. And online battles had no teams.

## Goals

- A small game server of our own, in one Docker container that **also serves
  the game**: it runs on a PC at home now and on any host later.
- **Every online match uses it**, 1v1 included.
- **Anyone can leave and come back**, whoever made the game included.
- **Online teams**: players pick their corner, their team and their starting
  build; AIs can fill the empty seats. Allies share sight and win together, as
  in a skirmish (TEAMS.md).
- **One invite link** for a battle.
- An AI plays for anyone who drops, until they're back.
- One server runs many battles at once, up to a set limit.

**Since then:** a page that comes back opens the battle from a recent copy
([REJOIN.md](REJOIN.md)), and games can be found on a list
([PUBLIC-GAMES.md](PUBLIC-GAMES.md)), which also has the limit per address.

**Not in this step:** a public list,
accounts, watching a battle, chat, changing the map in the lobby, hosting it
on the internet.

**Must not change:** the sound duel between two phones, single-player matches,
saved replays.

## Approaches considered

- **A server that keeps the turn log; every page plays the battle (chosen).**
  The pages already step the same orders to the same world, so the server only
  has to put everyone's orders in one sequence and remember it. It costs next
  to nothing per battle, and a page that comes back can be sent what it
  missed. A page someone has modified could look through the fog, as it can
  today.
- **A server that plays the battle and sends pages what they may see.** Nobody
  could cheat, and rejoining would be instant. But a big map with four AIs
  takes a good part of a processor core per battle, and every view of the
  world would need sending: a new game engine in practice.
- **Our own copy of the relay.** The least work, but a battle would still run
  on, and die with, one player's page.

## The server

`server/` in TypeScript on Node, with one package (`ws`, for WebSockets). It
shares `src/online/` with the game, so both sides read and check messages with
the same code.

- **Serving the game.** The built game (`dist/`) over HTTP, compressed, hashed
  files cached for good and pages checked each time.
- **`/play`** (a WebSocket): the battles. The page finds it beside itself, so
  the same build works at `http://192.168.8.177:8080`, behind a domain with
  https, or in a sub-folder. Only pages served by the same host may connect
  (`ORIGINS` lists any others).
- **`/play/<code>`** (a plain request): whether that battle is still there, for
  the menu's **Back to your battle**. `/play/health`: how many battles there are.
- **In development** the Vite dev server answers `/play` the same way, so
  `npm run dev` is enough to play online on the home network.

A static copy of the game (GitHub Pages) has no server: the online button says
so.

**Limits.** 200 battles at once (`MAX_BATTLES`), messages of 16 KB, 40 messages
a second after a burst of 120, a battle at most 6 hours. A battle nobody is
connected to is kept for 10 minutes, then forgotten; a lobby everyone chose to
leave goes at once, and on a full server one that has been empty for a minute
makes room for a new battle. A seat's orders may name 600 units a second after a
burst of 60,000, more than a person can order, so nobody can fill the
server's memory. One address may have 10 games open at once. Battles live in memory: a
server that restarts forgets them, and pages say so.

## A battle on the server

`src/online/room.ts`, with no sockets or clock of its own, so tests drive it.
A battle is a lobby, then a battle, then a lobby again (a rematch).

### Seats

One seat per corner: two on a two-player map, four on a four-player one, in
the usual colours. Each has a team (none, A or B) and what plays it if nobody
sits there: an AI (difficulty and style) or, for green and purple, nobody. Blue
and red always play, as in a skirmish. The first settings come from the menu's
**Opponents** of whoever makes the battle.

Each person has a key, a random text their browser keeps for that battle. The
key is what gives them their seat back after a reload, a lost connection or a
Leave. It is never shown to the others.

- Opening the link seats you in the first free corner. Tap another free one to
  move there.
- You choose your seat's team. The **leader** also chooses for the empty seats:
  their AI's difficulty, or nobody, and their team.
- The leader is whoever has been in the battle longest and is here now, so the
  battle isn't stuck when its maker goes away.
- Start seats AIs in the empty corners. Teams that leave nobody to fight (all
  on one team) mean every side for itself, and the lobby says so before Start.

### The turn log

The battle is a log that every page steps in order (`src/online/match.ts`):
orders stamped with their seat's side, seats handed to an AI or back, and the
end of each tick. The server seals the ticks, ten a second on its own clock,
each with the orders that have reached it. A page may step a tick once it holds
its end.

- **AIs aren't in the log.** Every page runs them on the same world from the
  same seed, so they order the same things everywhere.
- **A page's orders are numbered** and sent again after a reconnect until the
  server acknowledges them, so each arrives once.
- **The record** (📋 Copy replay JSON) holds every side's orders as stepped,
  the AIs' too, so it replays in the viewer without them.

- **Start.** The clock waits until everyone's page has loaded the battle, for 20 s
  at most.
- **A player falling behind** by more than 4 s of play makes everyone wait, for
  8 s at most; then the battle goes on.
- **A player gone for 12 s**, or more than 30 s of play behind, gets a Normal AI
  in their seat. They have it back once they have caught up.
- **Nobody there:** the battle stops where it is until somebody comes back.
- **The end.** The server doesn't play the battle, so it doesn't know who won:
  each page says when its battle is decided. When all have, the battle is over.
- **Rematch** goes back to the lobby with the same people in the same seats and
  the same link. Someone still looking at the report is shown as away; if the
  battle starts without them, an AI plays for them until they press Rematch.
- **Out of step.** Pages send a check number of their world every 10 s of play.
  One that differs from the majority is put out ("OUT OF SYNC") and an AI plays
  its seat; opening the link again gets it back. If there
  is no majority (two players), the battle ends for both with no result.

### Leaving

**Leave** in the pause menu hands your seat to an AI and goes to the menu, which
then offers **↩ Back to your battle** while the battle is on. Nobody's leaving
ends the battle for the rest.

### Same build

All pages of a battle must be the same build of the game: the first one sets
it. Another is told to reload.

## The lobby

One sheet for everyone:

```
🌐 Online battle
Compass Rose · 🌫 Fog of War
[ http://…/#play=K7QM2XP4 ]  [📋 Copy] [📤 Share] [QR]
Your name [ Jack        ]

● Blue    bottom left   Jack (you) · leads       Team [A ▾]
● Green   top left      Ann ● here · Air wing    Team [A ▾]
● Red     top right     [Normal AI ▾] [Sit here] Team [B ▾]
● Purple  bottom right  [Hard AI ▾]   [Sit here] Team [B ▾]
🤝 Jack + Ann vs Red + Purple

Your starting build  [Blitz] [Industry] [Air wing]
[Leave]                         [▶ Start · 2 players, 2 AIs]
```

Others see **Waiting for Jack to start…** in place of Start. On a two-player
map there are no teams, and the empty seat is an AI's if nobody comes.

In the battle the pause menu is titled **MENU**: the battle goes on behind it.

The page's address becomes the invite link, so a reload comes back to it. The
link's text is there to select, because browsers only allow a Copy button on
https or localhost; on the home network it falls back to an older way of
copying.

## What goes

The four-player battle's host and guest pages (`src/ffa/`, now `src/online/`),
the sound duel's online mode (`#vs=` links, `net-transport.ts`), the old relay
(`relay/`, `src/net/`) and its browser tests. The sound duel keeps its own two
practice links.

## Running it

- **Docker:** `docker compose up --build -d`, then `http://<this computer>:8080`.
- **Without:** `npm run build && npm run serve` (one file, `dist-server/server.mjs`,
  that needs only Node).
- **Developing:** `npm run dev` serves battles too. A change to `src/online`
  reaches the server's side when the dev server restarts.

A page checks its links and its server beside itself, so nothing needs to be
set for an address or a sub-folder. A fault in one battle ends that battle and is
logged; the others go on.

## Measured

`tools/online-load.ts`, four players to a battle, the server at the lowest
priority on this PC (2026-12-22):

| Battles | Players | Processor (of one core) | Memory | How late a tick arrives (99% of them) |
|---|---|---|---|---|
| 50 | 200 | 5% | 67 MB | 31 ms |
| 100 | 400 | 6% | 84 MB | 31 ms |
| 200 | 800 | 14% | 93 MB | 32 ms |
| 400 | 1,600 | 26% | 110 MB | 33 ms |

About 0.75 KB a second goes to each player, most of it the ticks themselves. The
limit of 200 is a safety stop, not what it can carry. Memory grows with the
length of the battles, as each keeps its whole log. The Docker image is 334 MB,
of which the game is 45.

## Testing

- `tests/online-*.test.ts`: messages and what is refused; the room (seats, holds,
  stand-ins, check numbers, rematch); many battles on one server, floods and
  forgetting; whole battles with real pages' code over a fake network that drops,
  delays and reconnects; the lobby's words. `tests/server.test.ts`: the server
  over real sockets.
- `npx vite-node tools/online-smoke.ts` (part of `npm run lab -- check --full`):
  three browsers play a two against two through our server: a reload, a Leave and
  back, a page offline, the end, a rematch; somebody alone who reloads; then a duel.

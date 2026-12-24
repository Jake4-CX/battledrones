# A list of games to join

Status: **approved** by the player on 2026-12-24 (plans/2026-12-24-public-games.md).
Step 4 of the five in [ONLINE.md](ONLINE.md) "Status".

## Why

An online battle could only be joined through a link somebody sent. Now anyone on the
server can see which games are waiting for players, and join one with a tap.

## Goals

- **🌐 Play online** on the menu shows the games waiting for players.
- Everyone is a **Guest** with a number until they type a name. The browser remembers it.
- A game is **public** or for **friends with the link**: whoever makes it chooses, and can
  change it in the lobby.
- Whoever leads can **remove** somebody, and a **sound** says that somebody came in.
- One address can't fill the list.

**Not in this step:** joining a battle under way, watching, chat, automatic matchmaking,
accounts and stats, a filter for names. Nor does it put the game on the internet: at home
the list shows the games at home.

**Must not change:** links already sent, coming back to a battle, rematches.

## The list

```
🌐 Play online
Playing as [ Guest 4821      ]

Compass Rose · 🌫 Fog of War          [Join]
Ann's game · 2 of 4 players · teams
Riverlands                            [Join]
Guest 1307's game · 1 of 2 players
3 battles being fought right now

New games: Riverlands (chosen on the menu)
[➕ New public game]  [🔗 Invite friends only]
```

A game is on it while all of these hold:

- It is public, and in its lobby: a new game, or one between a battle and its rematch.
- Somebody is there.
- A corner that plays is free. One that whoever leads marked **Nobody** isn't, so a game can
  be kept smaller than its map.
- It runs the same version of the game as the page that asks.

The one that has waited longest comes first, and new ones go to the end, so the list doesn't
move under a finger. It holds 50 at most.

Leaving a lobby entered from here comes back here.

## In the lobby

- **Who can join:** `🌐 Anyone` or `🔗 Only with the link`, for whoever leads. The others see
  which it is.
- **Remove**, on the corner of somebody who is there. It asks once more. They are told, and
  that browser neither sees the game any more nor gets in through its link. Somebody
  determined can come back with a fresh browser.
- Only somebody who is there can be removed. Whoever has been there longest leads, so nobody
  can remove a person who came before them and whose phone is locked for a moment.
- **A sound** when one more person is there than a moment ago.

## The server

- **`/play/list?build=<build>`**, a plain request: the games, and how many battles are being
  fought. The page asks every 3 s while the list is on screen.
- **At most 10 games open at once from one address** (`PER_ADDRESS`, 0: no limit). A lobby of
  theirs that nobody has been in for a minute gives way. An IPv6 home has many addresses, so
  its first half (/64) counts.
- **Behind a proxy** every connection comes from the proxy. `PROXY=1` takes the address the
  proxy reports (the last in `X-Forwarded-For`). Without a proxy it must stay off: anyone
  could claim any address.
- **Docker** may show everyone as one address. For more than 10 games at once there, raise
  the limit.

## Approaches

1. **Ask for the list every few seconds** (chosen). Simple and cheap; a few seconds old.
2. **A connection that sends each change.** Instant, but everybody who only looks would hold
   a connection to the server.

## Known limits

- Names are shown as typed.
- A page of another version sees no games of this one, and isn't told that there are some.

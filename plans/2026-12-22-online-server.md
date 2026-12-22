# Online Server Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans (inline), one fresh review at the end.

**Goal:** our own game server for every online match, 1v1 to four players, with teams, one invite link, and a seat you can always come back to.

**Architecture:** the server (Node, `ws`) keeps each battle's lobby and turn log in a `Room`, an engine-free class in `src/online/` shared with the game and driven by tests; pages step the log as they do now. One lobby sheet for everyone. The sound duel loses its online mode and nothing else.

**Tech Stack:** TypeScript, Node 22+, `ws` 8, esbuild (bundling the server), Vite, Vitest, Docker.

**Spec:** ONLINE.md

## Global Constraints
- Limits: 200 battles (`MAX_BATTLES`), 16 KB messages, 40 messages/s after a burst of 120, battles of 6 h, empty battles kept 10 min.
- Ticks: 10/s; wait at 40 ticks behind for ≤ 8 s; an AI after 12 s unheard or 300 ticks behind; seat back within 12 ticks; start waits ≤ 20 s for pages to load; hash every 100 ticks.
- Blue and red always play; green and purple may be left empty.
- `src/sim` unchanged. The sound duel, single player and records unchanged.
- Only `ws` is added to package.json. Nothing connects to the old relay.
- Works over plain http on the home network (no clipboard, no `crypto.randomUUID`, no `navigator.share` there).
- Tests through the lab (`npm run lab -- check`).

## Review Focus
- A page that reloads at any moment (lobby, loading, battle, knocked out, report, somebody else's rematch) ends up where it belongs, orders neither lost nor doubled.
- Two tabs or devices with the same key; two people taking one corner at once; the leader leaving at Start.
- Hostile messages: other sides' orders, floods, huge or malformed JSON, guessed codes, foreign origins, paths out of `dist/`.
- Everyone leaving and coming back; a server restart mid-battle; a page in the background for minutes.
- Teams where local isn't blue: labels, sight, the report, a knocked-out ally; everyone on one team; corners emptied.

## Interfaces
- `src/online/protocol.ts` (from `src/ffa/`): `PROTO = 2`; `battleUrl(loc, code)` / `parseBattle(hash)` (`#play=<code>`); `BattleSetup` = `FfaSetup` + `teams?`, 2–4 seats; `Fill = {difficulty, style} | null`; `SeatView {side, fill, team, name|null, pick, online}`; `Plan {map, mutators, difficulty, seats: Partial<Record<Faction,{fill, team}>>}`; `ServerMsg` = lobby/start/ev/pong/wait/end; `ClientMsg` = create/hello/name/pick/sit/team/fill/start/ready/cmd/at/hash/over/ping/bye; `readClientMsg`, `readServerMsg`; `sanitizeCommand`, `splitOrder`, `chunk` as they are.
- `src/online/match.ts`: `BattleMatch(setup)`, as `FfaMatch`, without the hashes in the log.
- `src/online/room.ts`: `interface Link { send(text): void; close(code, why): void; buffered(): number }`; `class Room { constructor({code, build, plan, now, random}); enter(link, hello); receive(link, msg); lost(link); pump(); phase; emptySince }`.
- `src/online/battles.ts`: `class Battles { constructor({max, now, random}); connect(link): Session; pump(); status(code); count }`; `Session { message(text): void; closed(): void }`.
- `src/online/socket.ts`: `GameSocket({url, onMessage, …})`, from `RelaySocket`.
- `src/online/client.ts`: `OnlineClient({url, build, name, key, code | plan, …})`, from `FfaGuest`; `lobby`, `match`, `phase`, `sit/setTeam/setFill/setPick/setName/start/orders/leave`.
- `src/online/feed.ts`: `OnlineFeed({client, …})`. `src/online/lobby.ts`: `openBattle(o: LobbyHooks & ({plan} | {code}))`. `src/online/saved.ts`: the key and code this browser keeps.
- `server/serve.ts`: `attachBattles(httpServer, opts)`, `gameServer({root, port, host, …})`. `server/main.ts`: the program. `server/dev.ts`: the Vite plugin.

## Tasks

### Task 1: The protocol and the match — `git mv src/ffa src/online`; `protocol.ts`, `match.ts`; `tests/online.test.ts`
- [ ] Tests: the link both ways; setups with 2 to 4 seats and teams; every client message read, its malformed twins refused; a match with teams and an empty corner sets the world up so.
### Task 2: The room: lobby — `room.ts`
- [ ] Tests: first free corner; moving; two for one corner; team and fill rights; leader passing on and back; name cleaning; build check; a key gets its seat back; the same key twice closes the first; Start's setup (AIs, empties, teams, openers the rules allow, personalities the rules fit).
### Task 3: The room: battle — `room.ts`
- [ ] Tests: waits for loading; seals ten a second; four pages play the same battle with teams; the lag wait and its limit; a drop and the seat back; far behind counts as gone; everyone gone stops the clock; reload; orders once each; odd one out by majority, a tie ends it; the end, the rematch lobby, a page still on the report; a bye comes back.
### Task 4: Many battles — `battles.ts`
- [ ] Tests: create gives a code; unknown code; the limit; flooding and big messages; empty battles forgotten; 6 h.
### Task 5: The server — `ws`; `server/serve.ts`, `main.ts`, `dev.ts`; `package.json` scripts `serve`, `build:server`
- [ ] Tests (real sockets on a free port): the game's files with type, compression and caching; no path out of the folder; a battle over WebSockets; a foreign origin refused; status and health.
### Task 6: The page — `socket.ts`, `client.ts`, `feed.ts`, `saved.ts`
- [ ] Tests: ported from the four-player feed's; reconnect resumes; a server that forgot the battle; labels with teams.
### Task 7: The lobby and the menu — `lobby.ts`, `lobby.css`, `main.ts`, `GameScene.ts` texts
- [ ] Browser check at 360×740, 390×844, 844×390, 1280×720.
### Task 8: What goes — the duel's online mode, `src/net`, `relay/`, their tests and tools, CI
- [ ] The sound duel's tests and `duel-smoke` pass.
### Task 9: A browser battle and the load — `tools/online-smoke.mjs` (in the lab's full check), `tools/online-load.ts`
- [ ] Three pages, 2v2 with an AI: lobby, teams, battle, a reload, a leave and back, the end, the rematch. 1v1 on a two-player map.
- [ ] 50, 100, 200 battles of four: processor, memory, tick lateness.
### Task 10: Docker — `Dockerfile`, `.dockerignore`, `compose.yaml`; built and played
### Task 11: Docs — ONLINE.md "Measured", FFA.md, TEAMS.md, README, DESIGN, SOUND-DUEL.md, MULTIPLAYER.md, the help text
### Closing: `check --full`; review; one fix pass; `lab save`

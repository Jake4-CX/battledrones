# Public Games Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans (inline), one fresh review at the end.

**Goal:** a list of games to join, guests' names, public or link-only games, Remove, a sound, a limit per address.

**Architecture:** a `Room` knows whether it is open and describes itself for the list; `Battles` lists them and counts games by address; `server/serve.ts` answers `/play/list` and says where a connection comes from. The page's list is a dialog of its own (`src/online/games.ts`), which opens the lobby there already is.

**Tech Stack:** TypeScript, ws, Vitest. No new packages.

**Spec:** PUBLIC-GAMES.md

## Global Constraints
- `PROTO` goes to 4. The simulation, the turn log and saved records stay as they are.
- The list names only open games, never a link-only one's code.
- 10 games an address (`PER_ADDRESS`, 0: none), 50 on the list, asked every 3000 ms.
- Names go through `cleanName`, and are escaped where shown.
- No simulated matches: nothing here changes a battle.

## Review Focus
- A removed person: their page's reconnect, a reload, the link again, "Back to your battle", the rematch.
- Who may remove whom while people come and go (whoever leads is away; a page on the report; oneself).
- The list while it changes under a finger; the server gone and back; a page left on the list for hours; a hidden tab.
- Addresses: IPv6, ::ffff:, a forged X-Forwarded-For, none at all; a limit reached by lobbies left empty.
- Names and maps from strangers in the list (markup, unknown or random maps, a huge answer).

## Interfaces
- `protocol.ts`: `create` gains `open?: true`; `ClientMsg` gains `{ t: "open"; on: boolean }`, `{ t: "remove"; side }`; `lobby` gains `open: boolean`; `END_WHY` gains `"removed"`, `"many"`. `interface Listing { code; by; map; mutators; people; of; teams }`, `interface GameList { games: Listing[]; fighting: number }`, `readList(x: unknown): GameList | null`.
- `room.ts`: `RoomOptions` gains `open?: boolean`, `from?: string | null`; `room.from`; `room.listing(): Listing | null`.
- `battles.ts`: `BattlesOptions.perAddress?: number`; `connect(link, from?: string | null)`; `list(build): GameList`.
- `server/address.ts`: `addressOf(remote: string | undefined, forwarded: string | undefined, proxy: boolean): string | null`.
- `src/online/names.ts`: `guestName(random?)`, `loadName()`, `saveName(name)`.
- `saved.ts`: `shutOut(code, s)`, `isShutOut(code, s)`.
- `lobby-text.ts`: `gameText(l: Listing): { title; line }`, `cameIn(before, after): boolean`.
- `src/online/games.ts`: `openGames(o)`.

## Tasks
### Task 1: Messages and the room
- [ ] Tests (`online-protocol`, `online-room`): the new messages read and refused; open or not, by whom; what is listed and when not; removing, and who can't be; the removed don't come back.
### Task 2: The server's list and limit
- [ ] Tests (`online-battles`, `server`): the order, builds, 50; the count of battles; ten an address, an empty lobby giving way; `/play/list` over HTTP; addresses.
### Task 3: Names, words and what the browser remembers
- [ ] Tests (`online-lobby`, `online-client`): guests' names kept; a game's line, random maps; who came in; shut out.
### Task 4: The list and the lobby on screen
- [ ] `games.ts`, `lobby.ts`, `lobby.css`, `main.ts`. `tools/online-smoke.ts`: a public game made and joined from the list, Remove, a link-only game not listed. Pictures on a phone and a desktop.
### Task 5: Settings and docs
- [ ] `server/main.ts`, `compose.yaml`, README, ONLINE.md, FFA.md, `tools/online-load.ts`. Full check, review, one fix pass.

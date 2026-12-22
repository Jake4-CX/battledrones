# Fast Rejoin Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans (inline), one fresh review at the end.

**Goal:** a page that comes back to an online battle opens it from a copy at most ~20 s old instead of playing it from the start.

**Architecture:** pages in turn send the server a packed copy of their battle at a check tick; the server keeps the newest one whose check number is settled, unread. A fresh page gets the copy and the log after it; a page over a minute behind asks for it and is moved in place, the way a replay's seek already puts a world back.

**Tech Stack:** TypeScript, the browser's CompressionStream, Vitest, playwright-core. No new packages.

**Spec:** REJOIN.md

## Global Constraints
- Check ticks every 100; a copy every 200 ticks; given up after 60 s; parts of 12,000 characters, at most 64; jump when more than 600 ticks behind, asked at most every 10 s.
- `PROTO = 3`. The server never unpacks a copy.
- The sim plays exactly as before (every pinned hash the same): only where AI side memory is stored changes.
- Any failure of a copy ends in playing from the log, never in an error on the page.
- Works over plain http. Tests through the lab.

## Review Focus
- A connection lost at any moment: while a copy goes up, comes down, or is being unpacked; log events that arrive meanwhile are neither lost nor doubled.
- Hostile copies: markup, `__proto__`, compressed bombs, huge grids, another battle's, another tick's; parts out of order, from the wrong page, or for a tick nobody asked about.
- The page in place: caches keyed by the world, selection, orders under way, the finale, a side knocked out before the copy, a battle decided meanwhile.
- The clock: a slow upload or a big copy must not make everyone wait.
- The rematch: nothing of the last battle's copy left.

## Interfaces
- `src/sim/ai/memory.ts`: `sideMemory<T extends object | number>(name): { get(s): T | undefined; set(s, v: T): void; has(s): boolean }`; `memoryOf(s): Record<string, unknown>`; `giveMemory(s, m)`.
- `src/online/copy.ts`: `packData(x): string`, `readData(text): unknown` (throws on anything it doesn't know); `interface BattleCopy { tick; world; ais: [Faction, AiState, Record<string, unknown>][]; scene: SceneMemory | null }`.
- `src/online/zip.ts`: `interface Zip { pack(text, done: (data: string | null) => void): void; unpack(data, done: (text: string | null) => void): void }`, `browserZip(): Zip | null`.
- `src/online/match.ts`: `have` (log events up to here), `whole` (it holds the battle from the start), `copy(scene): string`, `jump(text, at: { tick, have, h }): BattleCopy | null`.
- Messages, server: `start` gains `from`; `keep {tick}`; `copy {tick, have, h, n}` then `part {i, d}`. Page: `ready {copies}`; `copy {tick, i, n, d}`; `jump`; `whole {have}`.
- `GameScene`: `memory(): SceneMemory { chronicle, scores }`, `moved(m: SceneMemory | null)`; `MatchFeed.battleRecord(): BattleRecord | null`.

## Tasks

### Task 1: AI side memory in one place — `src/sim/ai/memory.ts`, the six modules, `src/sim/world.ts` (region labels follow a replaced terrain)
- [ ] Tests (`tests/ai-memory.test.ts`): what is given comes back by name; a world and its AIs cloned mid-battle with memory carried play on the same for 600 ticks; no `WeakMap` in `src/sim/ai` but memory.ts; region labels after `terrain` is replaced.
### Task 2: The packer — `copy.ts`, `zip.ts`
- [ ] Tests (`tests/online-copy.test.ts`): every value there and back; shared objects stay one; a function, a class instance or a `$` key refused; hostile text refused; zip both ways, and a bomb refused.
### Task 3: The match — `match.ts`, `src/game/restore.ts`
- [ ] Tests: a copy carried to another match plays on the same, story included; the wrong tick, battle or number changes nothing; `have`, `sealed`, `whole`; no record after a jump.
### Task 4: The server — `protocol.ts`, `room.ts`
- [ ] Tests (`tests/online-room.test.ts`): who is asked and when; parts in order only; kept once settled, not from the odd one out; given up after 60 s; a fresh page gets start, copy, log from there; `jump`, `whole`; nothing left in the rematch.
### Task 5: The page — `client.ts`, `feed.ts`, `socket.ts`
- [ ] Tests (`tests/online-client.test.ts`): a reload with others, alone, damaged, cut half way; minutes away; the upload paced; orders once each.
### Task 6: The screen — `GameScene.ts`, `chronicle.ts`, `hud.ts`
- [ ] Tests: a chronicle put back into a fresh page has the same refs; the replay button gone when there is no record. Browser: smoke script, pictures of a page that came back.
### Task 7: Late on Continent, docs (REJOIN "Measured", ONLINE, CONTINENT), report, review

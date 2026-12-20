# Choosing Opponents Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans (inline), one fresh review at the end.

**Goal:** pick how many AI opponents, and each one's difficulty and style.

**Architecture:** `MatchOptions.sides` seats a four-player map's subset (blue and red always). `src/game/opponents.ts` holds the menu's choice as pure rules (seated sides, each AI's difficulty and style, the career's difficulty, whether it's a full match, the summary line); GameScene builds the AIs from it; the menu shows a row and a panel.

**Spec:** OPPONENTS.md

## Global Constraints
- Two sides are a duel in every rule; three or four a free-for-all (sides.ts `isMulti`).
- No change for matches with every corner filled, records, online, duels, the Daily Op, ops, Last Stand.

## Review Focus
- Every per-side loop on a four-player map with a corner empty: objectives, crates, Ceasefire homes, Nomads, Armada, openers, fog, HUD roster, minimap, end report, awards.
- Replays and battle records of such a match, and old records.
- Saved settings from older builds; a style banned by the mutators.
- Career: stars, medals, the difficulty a result is filed under.
- Phones: the panel fits at 360 px.

## Tasks
### Task 1: Seating — `src/sim/maps.ts`, `src/sim/setup.ts`, `src/arena/record.ts`; `tests/opponents.test.ts`
### Task 2: The choice — `src/game/opponents.ts`, `src/game/mode.ts`; same tests
### Task 3: The AIs and the career — `src/game/GameScene.ts`, `src/game/meta.ts`, `src/game/career.ts`
### Task 4: The menu — `src/main.ts`, `src/ui/style.css`; a look at three sizes
### Task 5: Help, README, DESIGN
### Closing: full suite, build, smokes; review; one fix pass

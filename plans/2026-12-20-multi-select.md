# Multi-Select and Hotkeys Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans (inline), one fresh review at the end.

**Goal:** select several buildings of a kind and order them as one; play the menus from the keyboard.

**Architecture:** `Controller.selectedBuildings` (a Set, in the order selected); `selectedBuilding` stays as its first, so every single-building reader goes on working. Choosing where to train, research and cancel are pure functions. `src/ui/hotkeys.ts` maps key codes to menu slots and lists the factories; `Hud.hotkey(code, shift)` presses.

**Spec:** MULTI-SELECT.md

## Global Constraints
- Nothing in `src/sim` changes (records and duels stay valid); orders are the ordinary ones, one per building.
- One building selected behaves exactly as before.
- Key codes (`e.code`), not characters; labels only under `(hover: hover) and (pointer: fine)`.

## Review Focus
- Buildings lost, sold or finished while selected; a selection left with none.
- A sound duel: orders still on their way (sold buildings, queued units, rally points).
- Keys while typing, paused, placing, aiming a calldown, choosing an opener, spectating, after the end; Tab in menus and dialogs.
- Phones: double-tap doesn't also order troops, nothing grows past the screen.
- Selling by mistake.

## Tasks
### Task 1: The selection — `controller.ts`; `tests/multi-select.test.ts`
### Task 2: Where orders go, the group's summary — `controller.ts`, `src/ui/menus.ts`; same tests
### Task 3: The map: Shift+click, double-tap, outlines, rally lines — `GameScene.ts`
### Task 4: Panel, chips — `hud.ts`, `style.css`
### Task 5: Keys — `src/ui/hotkeys.ts`, `hud.ts`, `GameScene.ts`; `tests/hotkeys.test.ts`
### Task 6: Help, README, DESIGN; a browser check at three sizes
### Closing: full suite, build, smokes, duel smoke; review; one fix pass

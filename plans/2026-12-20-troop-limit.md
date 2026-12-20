# Troop Limit Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans (inline), one fresh review at the end.

**Goal:** an army limit and a Harvester limit that rise with the HQ's level.

**Architecture:** `src/sim/troops.ts` counts a side's troops (field, aboard, queued) and gives its limits; `unitBlocker` and `trainBlocker` ask `troopBlocker`. Counted from the world each time: no new state, hash layout unchanged.

**Spec:** TROOP-LIMIT.md

## Global Constraints
- Numbers only in `balance.ts` `TROOPS`: army [15, 35, 60], harvesters [3, 5, 7], room mastodon 2, hornet 2, goliath 5; Ludicrous Fields doubles the army (`Rules.armyMult`).
- `src/sim` deterministic; tests and panels through `capped.ps1`, one batch at a time.

## Review Focus
- Squads aboard a Condor, and a Goliath's own queue, count.
- The AI with a full army: still gets its Goliath, levels up, attacks; never loops on an order the sim refuses.
- Harvesters: an AI that wants more than its limit isn't stuck "waiting for a Harvester".
- A side over its limit (Drop Pod, lost HQ): nothing breaks, nothing is lost.
- A duel's orders still on their way count, so the button can't offer one too many.

## Tasks
### Task 1: The rules — `src/sim/{troops,balance,rules,economy}.ts`, `src/versus/codec.ts`; `tests/troops.test.ts`
### Task 2: The AI — `src/sim/ai/{commander,goliath}.ts`; `tests/ai-troops.test.ts`
### Task 3: Screen, agents, scripted players — `src/ui/hud.ts`, `style.css`, `src/game/{controller,advisor}.ts`, `src/arena/{orders,observe}.ts`, `tools/*`; look at three sizes
### Task 4: Pacing panel (2 seeds) before and after, with Ludicrous Fields too; Last Stand; docs
### Closing: full suite, build, smokes, duel smoke; review; one fix pass

# Scoreboard Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans (inline), one fresh review at the end.

**Goal:** a live ranking of every side under the minimap.

**Architecture:** `src/game/standings.ts`: `scoreOf(w, f)` and `standings(w, kept)` (sorted, knocked-out sides keep the score they had). The HUD draws it every 2 s; a tap toggles a compact form.

**Spec:** SCOREBOARD.md

## Global Constraints
- Read-only on the world: no sim change, no new state in the world.
- Not in Last Stand or ops. Fits beside the minimap and the power buttons at 390×844, 844×390, 667×375 and 1280×720.

## Review Focus
- Overlap with the minimap, power buttons, versus pill, queue strip and toasts on phones.
- Knocked-out sides, resigning, a side with no HQ (Nomads, Armada), replays and rewinding, playing as red, four-player online names.
- Cost: no per-frame work beyond a cheap check.

## Tasks
### Task 1: The score — `src/game/standings.ts`; `tests/standings.test.ts`
### Task 2: The panel — `src/ui/hud.ts`, `src/ui/style.css`; a look at four sizes
### Task 3: Help, README, DESIGN
### Closing: full suite, build, smokes; review; one fix pass

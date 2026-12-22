# AI Attacks Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans (inline), one fresh review at the end.

**Goal:** fewer, bigger AI attacks that arrive, without making the AI harder for people than its difficulty says.

**Architecture:** two numbers per difficulty in `DIFFICULTY`: `waveShare` (share of the army a wave needs) and `reach` (tiles). `waveBar` in commander.ts turns them into the launch bar; the threat response and the recall filter by `reach`.

**Spec:** AI-ATTACKS.md

> **Changed while building** (the measurements decided, see the spec): Task 2's reach was built and taken out, the share is 0.25 on Normal and Hard, and it applies to four-sided matches only.

## Global Constraints
- `src/sim`: deterministic, `fmath.ts` only.
- Easy: `waveShare: 0, reach: Infinity`, command for command what it was.
- Simulations under the CPU cap, one batch at a time.

## Review Focus
- An army that can never gather its share (guards, Uplink holders, escorts, Goliaths taking units): it must still attack.
- Air War, island maps, full armies, Ops commanders told never to attack, Last Stand, ceasefire.
- A base under attack while the army is far: units on their way home already, or fighting at the enemy's HQ.
- A replay or a watched battle: AI state added must not have to be saved.
- Raids by one or two units on a far harvester with nobody near.

## Tasks
### Task 1: The launch bar — `src/sim/ai/commander.ts`; `tests/ai-attacks.test.ts`
Produces `waveBar(bar: number, armyValue: number, share: number, waited: number): number`; `AiState.gatheredAt?: number`.
- [ ] Tests: Normal with a large army and today's bar staged holds; launches at its share; after 60 s launches at half of it; a small army launches at today's bar; Easy launches at today's bar however large the army.
### Task 2: Reach — same files
- [ ] Tests: a unit 60 tiles from an intruder stays, one 20 tiles off goes; units 60 tiles from home aren't recalled, ones 20 tiles off are; on Easy all are.
### Task 3: Fairness — a scratch tool swaps `DIFFICULTY` between sides
- [ ] New against old, 1v1, sides and personalities balanced; the scripted players of tools/ against old and new; length of 1v1s; Ring of Fire free-for-alls and 2v2s. Turn `waveShare` down until every gate in the spec holds.
### Task 4: Docs — AI-ATTACKS.md numbers, DESIGN.md, README if it describes waves
### Closing: full suite, build, smokes; review; one fix pass

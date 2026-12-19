# Ceasefire, Rich Fields and Ludicrous Fields Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Three mutators: five minutes with no damage and a border nobody crosses, and fields with 3× or 10× the scrap.

**Architecture:** A new `src/sim/ceasefire.ts` answers two questions everything else asks: is it still on, and is this tile open to this side (a per-world mask of which starting base is nearest). Combat, movement, transport, building, harvesting, calldowns and the AI each ask it. The fields are two multipliers in `Rules`. The screen reads the same module.

**Tech Stack:** TypeScript (strict), Vitest, three.js, Vite.

**Spec:** MATCH-OPTIONS.md

## Global Constraints

- `src/sim` is deterministic: `fmath.ts` maths only; no `**`, `Math.pow`, `Math.hypot`, `Math.random`.
- `CEASEFIRE.secs` = 300, in `balance.ts`, the only place the length is written.
- A match without these mutators plays exactly as before, tick for tick.
- Mutator ids `ceasefire`, `richfields`, `ludicrous`, after the twelve there are (the order is part of the duel's pairing message); the last two conflict.
- The line is symmetric: exactly mirrored in a duel, a quarter turn with four.
- `LOBBY_PROTO` 2, mutator field 16 bits, longest frame 161.
- Heavy runs go through `.superpowers/sdd/capped.ps1`.

## Review Focus

1. Every way over the line: move, attack, aircraft, a loaded Condor's drop, a Goliath on a lift, boarding a Condor, crowd pushing, production and rally points, a Harvester fleeing or looking for a field, openers, Nomads and Armada starts.
2. Every way to do damage before 5:00: guns, turrets, projectiles, calldowns, crushing; and the very tick it ends.
3. An attack order given during it: the unit waits at the line and goes in when it ends, rather than forgetting it.
4. A duel stays in step, a replay plays the same, and a phone with the old version is told so instead of pairing.
5. Map and mutator mixes: Archipelago, Compass Rose with four sides, Clear Skies, Robot Love, Air War, Last Stand and Ops untouched.

---

### Task 1: The fields

**Files:** Modify `src/sim/rules.ts` (`MutatorId`s; `Rules.fieldMult: number`, `Rules.digMult: number`, default 1; `richfields`: fieldMult 3; `ludicrous`: fieldMult 10, digMult 2; each other's conflict), `src/sim/maps.ts` (fields filled after the mutators), `src/sim/upgrades.ts` (`carryOf`, `mineRateOf` × digMult), `src/sim/economy.ts` (unloading × digMult), `src/game/three/terrain.ts` (a full pile), `src/versus/pairing.ts` (16 bits, proto 2). Test: create `tests/fields.test.ts`; update `versus-pairing`.

- [ ] **Step 1: Failing tests:** every scrap and crystal tile holds 3× / 10×; with Ludicrous a Harvester carries 200, 250 at Lv 1, and earns over 1.8× as much in two minutes; toggling one switches the other off; a full pile looks full; the pairing message round-trips all fifteen within 161 bits.
- [ ] **Step 2: Run** — Expected: FAIL. **Step 3: Implement.** **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Commit** `Rich Fields and Ludicrous Fields`.

### Task 2: The ceasefire's rules

**Files:** Create `src/sim/ceasefire.ts`; modify `balance.ts`, `rules.ts` (`Rules.ceasefire?: boolean`, `Rules.homes?: Partial<Record<Faction, [number, number]>>`: the centres of the starting HQs), `maps.ts`, `combat.ts`, `movement.ts`, `transport.ts`, `lift.ts`, `economy.ts`, `placement.ts`, `powers.ts`, `goliath.ts`, `types.ts` (`FxEvent` `ceasefireOver`), `sim.ts`. Test: create `tests/ceasefire.test.ts`.

**Interfaces:** Produces
- `ceasefireLeft(w: World): number` — ticks left, 0 when there is none
- `openTo(w: World, f: Faction, x: number, y: number): boolean` — may `f` be on the tile under (x, y) now? (always true without one)
- `borderMask(w: World): { mask: Uint8Array; bit: Record<Faction, number> } | null` — null when it's not on
- `borderSide(w: World, tx: number, ty: number): Faction | null` — whose tile it is, null on the line

- [ ] **Step 1: Failing tests**, one per Review Focus 1–3 case, plus: the mask is symmetric on all seven maps and gives every tile within 8 of an HQ to it; a site over the line is refused with "Over the ceasefire line", uncharged; calldowns say "Locked: ceasefire" while the meter fills; `ceasefireOver` fires once; equal hashes over 6:00 in two worlds; and the same commands without the mutator give the hashes they give on `main`.
- [ ] **Step 2: Run** — Expected: FAIL. **Step 3: Implement.** **Step 4: Run** the suite — Expected: PASS.
- [ ] **Step 5: Commit** `Ceasefire: no damage and a border for the first five minutes`.

### Task 3: The AI

**Files:** Modify `src/sim/ai/commander.ts`, `objectives.ts`, `goliath.ts`. Test: `tests/ceasefire.test.ts`.

- [ ] **Step 1: Failing tests:** for every personality, AI against AI: no order to attack and none to a point over the line before 5:00; no Condor drop; its army at 5:00 is worth more than without a ceasefire; its first wave sets off within 90 s of the end.
- [ ] **Step 2: Run** — Expected: FAIL. **Step 3: Implement:** `buildup` while it's on (no raid, wave, drop, hunt or lift), only Uplinks and crates on its side, the army gathered at its staging point on its own side.
- [ ] **Step 4: Run** — Expected: PASS. **Step 5: Commit** `AI: spends the ceasefire building up`.

### Task 4: On screen

**Files:** Create `src/game/render/border.ts`; modify `GameScene.ts`, `src/ui/hud.ts` and its styles, `src/arena/observe.ts`, `DESIGN.md`, `README.md`, `AGENT-BATTLES.md`. Test: `tests/ceasefire.test.ts`, `tests/arena.test.ts`.

- [ ] **Step 1: Failing tests:** `borderLoops(w)` returns the line between the sides, symmetric; the pill's text ("🕊️ 4:59"); one warning at 1:00, one at 0:10 and one at the end; the agents' briefing explains it while it's on.
- [ ] **Step 2: Run** — Expected: FAIL. **Step 3: Implement** to MATCH-OPTIONS.md "On screen".
- [ ] **Step 4: Look at it** at 1280×720, 390×844 and 844×390: the menu's buttons, the line on the ground and minimap, the pill, the end; and on Compass Rose.
- [ ] **Step 5: Run** the suite, the build, three smoke sizes and the duel smoke — Expected: PASS. **Step 6: Commit** `The ceasefire on screen`.

### Task 5: Are the battles bigger, and does it still run?

- [ ] **Step 1: Run** 120 matches each on four maps: none, Ceasefire, with Rich, with Ludicrous (`tools/pacing.ts --mutators a,b`). Expected: a clearly bigger biggest fight, draws under 10%. If not, stop and tell the player before tuning.
- [ ] **Step 2: Measure** the slowest tick, and the frame rate in the biggest battle, on its own with nothing else running.
- [ ] **Step 3:** results into MATCH-OPTIONS.md. **Step 4: Commit** `Match options: what the battles look like now`.

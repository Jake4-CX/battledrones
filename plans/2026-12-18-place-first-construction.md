# Place-first Construction Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace "build in the sidebar, then place" with AoE-style construction: place a building and it goes up on the map as an attackable site, built one crew at a time, with a construction animation; and make the bottom command grid the landscape default.

**Architecture:** A construction site is an ordinary `Building` in `w.buildings` with an optional `site` field (Approach A in CONSTRUCTION.md). One helper, `isComplete(b)`, gates everything a site must not do. A new `build` command replaces `startBuilding` → `placeBuilding`, and `Faction.pending` goes away. The renderer draws sites from the existing procedural models.

**Tech Stack:** TypeScript (strict), Vitest, three.js, Vite. The sim (`src/sim/`) is deterministic: use `src/sim/fmath.ts`, never `Math.sin/cos/atan2/hypot/pow`.

**Spec:** [CONSTRUCTION.md](../CONSTRUCTION.md). Read it first.

## Global Constraints

- Sites build themselves; **no builder unit**.
- `crews` = **1** per side for now; sites progress in placement order (building id order).
- A site starts at **10%** of the building's HP and gains HP with progress, up to full; damage taken stays taken.
- Cancel refunds **100%** before a site has made any progress, **50%** after.
- Sites never: produce, fire, take drop-offs, unlock tech (`requires`/`requiresAll`), extend base range, keep a side alive, or get repaired by Menders.
- A site holds its footprint from placement (blocks placement and pathing).
- "One per side" (Gantry) counts sites. A Gantry site is always visible (it's a `gantry` building, `alwaysVisible` already covers it).
- Openers' starting buildings start finished.
- Total time to build one building is unchanged (`buildTime × TICK_RATE` ticks, scaled by `rulesOf(w).buildSpeed`).
- Every side (`sidesOf(w)`, two or four), every colour. No new `Math.*` transcendental calls in `src/sim/`.
- Commit after every task on `feature/place-first-construction`. Commit messages: a plain sentence title + a short paragraph; end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Known pre-existing failures: 4 timeouts in `tests/link-rig.test.ts` on this machine (Node 22). Ignore those; everything else must pass.

## Review Focus

1. **A factory site gets a `produce` order** (player tapping a unit button, AI, arena): it must be refused and charge nothing, and `pickProducer` must never choose a site. → Task 1 test `produce at a site is refused`, Task 6 test in `tests/command-ux.test.ts`.
2. **A site is destroyed while waiting or building**: no refund, counted as a building lost/killed, crews move on to the next site at once. → Task 1 test `a destroyed site frees its crew`.
3. **Placing while a unit stands in the footprint, or two sites placed on the same tiles in one tick**: second is refused, no charge. → Task 1 test `overlapping sites in one tick`.
4. **Side knocked out (FFA) or resigns with sites up**: sites self-destruct with everything else, no crash. → Task 2 test in `tests/ffa.test.ts`.
5. **A duel peer's predicted scrap with a build order in flight** (`buildView`): the build button must not offer a second build the scrap can't cover. → Task 6 test in `tests/orders-ahead.test.ts`.

---

### Task 0: Baseline balance numbers (before any sim change)

**Files:** none (record results in the Task 10 commit message and PR notes).

- [ ] **Step 1:** On the current branch head, run `npx vite-node tools/pacing.ts run C:/Users/jake4/AppData/Local/Temp/claude/s/491930169174/scratchpad/pace-before.jsonl --seeds 2` then `npx vite-node tools/pacing.ts summary C:/Users/jake4/AppData/Local/Temp/claude/s/491930169174/scratchpad/pace-before.jsonl`. Save the summary table output to `.../scratchpad/pace-before.txt`.
- [ ] **Step 2:** Run `npm run balance matches riverlands` and save its output to `.../scratchpad/balance-before.txt`.

---

### Task 1: Sites in the sim (types, helpers, lifecycle)

**Files:**
- Modify: `src/sim/types.ts`, `src/sim/world.ts`, `src/sim/balance.ts`, `src/sim/economy.ts`, `src/sim/sim.ts`, `src/sim/checksum.ts`, `src/sim/combat.ts` (`eliminate` only)
- Test: `tests/construction.test.ts` (new); rewrite the "building construction (C&C sidebar flow)" block in `tests/economy.test.ts` to the new flow.

**Interfaces — Produces:**
- `types.ts`: `interface ConstructionSite { built: number }` (ticks of work done, float); `Building.site?: ConstructionSite`. `FactionState.pending` and `PendingBuilding` are **removed**; `FactionState.crews: number` added (init `ECONOMY.crews`).
- Commands: `{ type: "build"; faction: Faction; building: BuildingKind; tx: number; ty: number }` and `{ type: "cancelBuilding"; faction: Faction; buildingId: number }`. `startBuilding` and `placeBuilding` are removed from `Command`.
- FxEvent: `{ type: "sitePlaced"; faction: Faction; id: number }`. `"built"` now fires when a site **completes** (it used to fire on placement); consumers keep their meaning.
- `balance.ts` `ECONOMY`: `crews: 1`, `siteStartHp: 0.1`, `siteCancelRefund: 0.5`.
- `world.ts`:
  - `isComplete(b: Building): boolean`
  - `siteTicks(kind: BuildingKind): number` → `BUILDINGS[kind].buildTime * TICK_RATE`
  - `siteProgress(b: Building): number` → 0..1 (1 when complete)
  - `sitesOf(w: World, faction: Faction): Building[]` → unfinished, ascending id
  - `buildingMaxHp(b: Building): number` → full HP when complete, else `hp × (siteStartHp + (1 − siteStartHp) × progress)`
  - `hasBuilding` → **finished only**. New `hasBuildingOrSite(w, faction, kind): boolean`.
- `economy.ts`: `placeSite(w, faction, kind, tx, ty): Building | null`, `cancelSite(w, faction, buildingId): void`, `tickConstruction(w): void` (rewritten). `startBuilding`, `cancelBuilding`, `placeBuilding` removed.

- [ ] **Step 1: Write the failing tests** in `tests/construction.test.ts` (use `createSkirmishWorld()`, blue HQ at 4,40; `fab-plant` at 8,44 is valid; 8,41 has the starting harvester). Names and assertions:
  - `places a site at once and charges for it`: after `step(w, [{ type: "build", faction: "blue", building: "fab-plant", tx: 8, ty: 44 }])` → a blue `fab-plant` exists with `site.built === 0`, `isComplete` false, `hp === BUILDINGS["fab-plant"].hp * 0.1`, scrap down by 300, a `sitePlaced` fx fired.
  - `builds for buildTime ticks, gains HP, then completes`: after `siteTicks("fab-plant")` more steps → `isComplete` true, `hp === BUILDINGS["fab-plant"].hp`, a `built` fx for its id fired on the completing tick only.
  - `damage taken while building stays taken`: knock 50 HP off at half progress → completes at `full − 50` (±1e-6).
  - `one crew: the second site waits`: place fab-plant and turret (turret at a valid tile, e.g. 2,44) → after 20 ticks the first has `built > 0`, the second `built === 0`; once the first completes the second starts.
  - `crews = 2 builds two at once`: set `w.factions.blue.crews = 2` → both progress.
  - `cancel refunds 100% before progress, 50% after`: place then cancel at once → scrap back to start; place, run 10 ticks, cancel → refund `floor(300 × 0.5)`; building removed and tiles free.
  - `refuses unaffordable, out of range, overlapping, blocked` (port the four cases from the old economy tests): no building added, no charge.
  - `overlapping sites in one tick`: two `build` commands on the same tiles in one `step` → one site, charged once.
  - `a site does not count as its building`: with a Tech Lab site only, `hasBuilding(w,"blue","tech-lab")` false, `buildingBlocker(w,"blue","gantry")` still says it needs a Tech Lab; a Gantry site makes `buildingBlocker(w,"blue","gantry")` return `"One per side"`.
  - `produce at a site is refused`: Fab Plant site + `produce stinger` → queue empty, scrap unchanged.
  - `a site does not extend base range`: a site at the edge of range; `inBaseRange` around a tile only it would reach is false.
  - `a destroyed site frees its crew`: two sites, set first's `hp = 0`, step → it's gone, `stats.buildingsLost` +1, the second has `built > 0` on the next tick.
  - `EMP pauses a site`: stun the site (`w.powers.stunned.set(id, w.tick + 50)`) → `built` unchanged while stunned.
  - `buildSpeed scales construction`: under a rules object with `buildSpeed: 2`, completes in half the ticks.
  - `opener buildings start finished`: a world set up with the Blitz opener (`src/sim/openers.ts`) has a finished Fab Plant (`isComplete` true) at tick 0.
- [ ] **Step 2:** `npx vitest run tests/construction.test.ts` → FAIL (no `build` command).
- [ ] **Step 3:** Implement the types, constants and helpers above. Then in `economy.ts`:
  - `placeSite`: refuse if `buildingBlocker`, if `scrap < cost`, or if `!canPlaceBuilding`; else deduct cost, `spawnBuilding`, set `site = { built: 0 }`, `hp = full × siteStartHp`, set `outpost` exactly as `placeBuilding` did, push `sitePlaced`, `invalidatePathsThrough`.
  - `buildingBlocker`'s unique check uses `hasBuildingOrSite` (drop the `pending` clause).
  - `inBaseRange` skips sites.
  - `cancelSite`: own unfinished site only; refund `cost` if `built === 0` else `floor(cost × siteCancelRefund)`; push `{ type: "sold", id }` so the renderer removes it; `removeBuilding`.
  - `sellBuilding` on a site calls `cancelSite`.
  - `produceUnit` returns early for a building that isn't complete.
  - `tickConstruction`: per side in `sidesOf(w)`, take the first `crews` of `sitesOf`. A stunned site keeps its crew but doesn't progress. Otherwise `built += rulesOf(w).buildSpeed`, and `hp += full × (1 − siteStartHp) × (step / total)`, capped at `buildingMaxHp`. At `built ≥ total`, delete `site`, clamp `hp ≤ full`, push `built`.
  - `applyEconomyCommand`: `build` → `placeSite`; `cancelBuilding` → `cancelSite`.
  - `checksum.ts`: drop the `pending` line and hash `b.site?.built ?? -1` per building.
  - `combat.ts` `eliminate`: drop the `pending = null` line.
- [ ] **Step 4:** Rewrite the old sidebar-flow block in `tests/economy.test.ts` to use `build`; run `npx vitest run tests/construction.test.ts tests/economy.test.ts` → PASS.
- [ ] **Step 5:** Commit this task's files. `npx tsc --noEmit` will still list readers of `pending`/`startBuilding`/`placeBuilding` elsewhere, and their test files fail until Tasks 2–7 port them; that's expected mid-branch. Never skip hooks.

---

### Task 2: Sites do nothing a finished building does

**Files:**
- Modify: `src/sim/combat.ts` (building fire loop ~L451, Mender building repair ~L337), `src/sim/world.ts` (drop-off searches ~L402, ~L441), `src/sim/fog.ts` (own sight ~L77), `src/sim/placement.ts` (~L126 range centres), `src/sim/ai/goliath.ts` (~L707 airpad check)
- Test: `tests/construction.test.ts` (add), `tests/ffa.test.ts` (add one)

**Interfaces — Consumes:** `isComplete` (Task 1).

- [ ] **Step 1: Write the failing tests:**
  - `a turret site doesn't fire`: an enemy unit in range of a red turret site takes no damage over 30 ticks; a finished turret does damage it.
  - `harvesters don't unload at a depot site`: `nearestDropSite(w, side, x, y)` and `nearestDropOff(w, side, x, y)` both skip a depot site beside the point and return the HQ.
  - `Menders don't repair a site`: a Mender beside a damaged site leaves its HP unchanged beyond construction growth (compare against an identical world with no Mender).
  - `a site sees only its footprint`: a radar site's fog stamp radius is `size / 2 + 1`, not 13.
  - `suggested placement ignores sites`: `suggestPlacement` never returns a spot that's only in range of a site.
  - In `tests/ffa.test.ts`: `a knocked-out side's sites go with it` — a Compass Rose world, give green a site, eliminate green → no green buildings left, no throw.
- [ ] **Step 2:** Run them → FAIL.
- [ ] **Step 3:** Add `isComplete` guards at each listed site. In `fog.ts`, a site stamps radius `size / 2 + 1`.
- [ ] **Step 4:** Run `npx vitest run tests/construction.test.ts tests/ffa.test.ts` → PASS.
- [ ] **Step 5:** Commit.

---

### Task 3: The AI commander builds by placing sites

**Files:**
- Modify: `src/sim/ai/commander.ts` (construction block ~L473–496, `reserve` ~L533, `fundCtx` ~L536, extra production ~L698, `producers` filter, range centres ~L1222), `src/sim/ai/goliath.ts` (~L478 `pending?.kind === "gantry"`)
- Test: `tests/ai.test.ts`, `tests/ai-goliath.test.ts` (update uses of `pending`)

**Interfaces — Consumes:** `sitesOf`, `isComplete`, `hasBuildingOrSite`, the `build` / `cancelBuilding` commands.

- [ ] **Step 1: Write the failing test** in `tests/ai.test.ts`: `the AI places at most crews sites at a time and finishes them`. Run an AI-vs-AI Riverlands match for 3 minutes of ticks; every tick assert `sitesOf(w, side).length ≤ crews + 0` for both sides (the AI never stockpiles blueprints), and by 3:00 each side has at least one finished Fab Plant or Airpad.
- [ ] **Step 2:** Run → FAIL (type errors / pending).
- [ ] **Step 3:** Replace the `pending` branches: `const busy = sitesOf(w, faction).length >= f.crews`. If not busy: pick the kind exactly as today (outpost first, else `wanted` if affordable; the Gantry room check stays), compute the spot exactly as the old "ready" branch did (outpost ring → depot site → `findPlacementSpot`), then push `build`. With no spot: don't build; `noteGantryFailed` / `noteNoRoom` as before. `reserve` and the extra-production gate use `busy` where they used `f.pending`. `fundCtx.gantry` is `!!gantry` (a Gantry site is in `myBuildings`). `producers` keeps only `isComplete` buildings. The range centres (~L1222) skip sites. `ai/goliath.ts` L478 uses `hasBuildingOrSite(w, faction, "gantry")`.
- [ ] **Step 4:** `npx vitest run tests/ai.test.ts tests/ai-goliath.test.ts tests/ai-islands.test.ts tests/goliath.test.ts tests/symmetry.test.ts` → PASS (update their `startBuilding`/`pending` uses to `build`/`sitesOf`).
- [ ] **Step 5:** Commit.

---

### Task 4: Agent battles use sites

**Files:**
- Modify: `src/arena/orders.ts` (`cancel` "building" branch ~L252, `build` ~L270), `src/arena/match.ts` (delete `autoPlace` and `placeAtOwn` and their callers), `src/arena/observe.ts` (`pending` field ~L75/L227/L268, the rules text ~L575, the order help ~L602), `AGENT-BATTLES.md`, `llm-tools-battledrones/llm_tools_battledrones.py` (only if its text describes the old flow)
- Test: `tests/arena.test.ts`, `tests/arena-goliath-orders.test.ts`

**Interfaces — Produces:** `observe` replaces `pending` with `sites: { id: number; kind: BuildingKind; at: [number, number]; pct: number; waiting: boolean }[]`.

- [ ] **Step 1: Write failing tests** in `tests/arena.test.ts`:
  - `build with "at" places a site there`: order `{"build":"fab-plant","at":[x,y]}` → a site at that top-left in the side's frame, result text contains `placed`.
  - `build without "at" places at a suggested spot`.
  - `build at a bad spot is refused with the reason` (e.g. `Too far from base`), no charge.
  - `cancel building cancels the newest site and reports the refund`; `{"cancel":"building","at":id}` cancels that site.
  - `observe lists sites`: the text shows `CONSTRUCTION fab-plant #id at x,y 40%` and `waiting for a crew` for a waiting one.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement. Rules text: "Construction: a building goes up where you place it (pay on placing). Sites build one at a time in the order placed; others wait. A site can be attacked; its HP grows as it builds. Cancelling refunds 100% before it starts, 50% after." Keep the existing range/outpost/sell sentences. Update AGENT-BATTLES.md's tools section to match.
- [ ] **Step 4:** `npx vitest run tests/arena*.test.ts` → PASS. Also `npm run arena run -- --blue scripted --red ai:rush:hard` completes without error.
- [ ] **Step 5:** Commit.

---

### Task 5: Network codec and four-player protocol

**Files:**
- Modify: `src/versus/codec.ts` (`COMMAND_TYPES`, encode ~L274–284 and ~L415–426, decode), `src/ffa/protocol.ts` (~L139, ~L179–186)
- Test: `tests/versus-codec.test.ts`, `tests/ffa.test.ts`, `tests/versus-feed.test.ts`

- [ ] **Step 1: Write failing tests:** round-trip `{ type: "build", faction, building: "gantry", tx: 0, ty: W − 1 }` and `{ type: "cancelBuilding", faction, buildingId: 123456 }` through the duel codec (equal after decode) and through `protocol.ts`'s validator; a `build` with a tile off the map throws `CodecError`; an unknown building kind is rejected.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** In `COMMAND_TYPES`, replace `"startBuilding"` with `"build"` in its slot and remove `"placeBuilding"`. `build` = building enum + the two tile fields (as `placeBuilding` wrote them); `cancelBuilding` = an id (as `sell`). Same shapes in `protocol.ts`.
- [ ] **Step 4:** `npx vitest run tests/versus-*.test.ts tests/ffa.test.ts tests/duel-*.test.ts` → PASS.
- [ ] **Step 5:** Commit.

---

### Task 6: Player controls: tap → place → site

**Files:**
- Modify: `src/game/controller.ts` (`BuildView` ~L91, `buildView` ~L102–125, `sameOrder` ~L375, `commitPlacement` ~L645), `src/ui/hud.ts` (build button click ~L455–478, card ~L561 & ~L573, build-button refresh ~L1240–1270, selection chips ~L1209), `src/game/placement-view.ts` (~L90, ~L126), `src/game/callouts.ts` (~L659), `src/game/advisor.ts` (~L164)
- Test: `tests/orders-ahead.test.ts`, `tests/command-ux.test.ts`, `tests/local-side.test.ts`, `tests/voices.test.ts`, `tests/juice.test.ts` (update old command uses)

**Interfaces:**
- `BuildView` drops `pending`; adds `sites(kind: BuildingKind): number` (world sites of `kind` + `build` orders in flight not yet in the world).
- `Controller.commitPlacement(keepPlacing?: boolean): boolean` — enqueues `build { building: placing, tx, ty }`; with `keepPlacing` (Shift held on a mouse) the ghost stays up while the predicted scrap still covers another.

- [ ] **Step 1: Write failing tests:**
  - `orders-ahead`: `buildView` with a `build` fab-plant order in flight → `scrap` down by 300 and `sites("fab-plant") === 1`; a second `build` the remaining scrap can't cover changes nothing.
  - `command-ux`: `pickProducer` never returns a Fab Plant that is a site.
  - `command-ux`: `commitPlacement(true)` with scrap for two keeps `placing` set; with scrap for one clears it.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement:
  - Build button: blocker → toast; `view.scrap < cost` → no-scrap cue + toast; else `ctrl.placing = kind`, clear selection, click sound. No more "Under construction…" / "Already constructing" toasts.
  - Button state: remove `ready`/`busy` styling; show a count badge when `view.sites(kind) > 0`, and the progress fill of the oldest site of that kind.
  - Card: remove "Cancel construction".
  - Selecting your own site: the selection panel shows `Building 40%` or `Waiting for a crew`, and the chip `✕ Cancel +<refund>` (enqueues `cancelBuilding { buildingId }`) replaces `$ Sell`.
  - Shift + click in placement calls `commitPlacement(true)`.
  - `placement-view.ts`: drop the `pending.ready` conditions.
  - `callouts.ts`: "Construction complete" on a `built` fx for a player building (not the old `ready` edge).
  - `advisor.ts` L164: count `sitesOf` of that kind.
- [ ] **Step 4:** `npx vitest run tests/orders-ahead.test.ts tests/command-ux.test.ts tests/local-side.test.ts tests/voices.test.ts tests/juice.test.ts` → PASS.
- [ ] **Step 5:** Commit.

---

### Task 7: Everything else that built the old way compiles and passes

**Files:**
- Modify: `tools/scripted-player.ts`, `tools/smoke.mjs`, `tools/duel-smoke.mjs`, `tools/survival.ts`, `tests/ops-pilots.ts`, and every remaining test that `npx tsc --noEmit` or `grep -rn "startBuilding\|placeBuilding\|\.pending\b" src tests tools` still finds (`features`, `goliath`, `goliath-mutators`, `mutators`, `survival` tests).

- [ ] **Step 1:** `npx tsc --noEmit` → list of errors.
- [ ] **Step 2:** Port each to `build` / `sitesOf`. The scripted player places at the spot it used to place at when ready.
- [ ] **Step 3:** `npx tsc --noEmit` → clean. `npx vitest run` → everything passes except the 4 known `link-rig` timeouts.
- [ ] **Step 4:** `npm run build && npm run smoke` → PASS. Then `npx vite-node tools/ops.ts all 1` and `npx vite-node tools/survival.ts ai riverlands normal 1`: every op still clearable as before, Last Stand still runs.
- [ ] **Step 5:** Commit.

---

### Task 8: How a site looks

**Files:**
- Modify: `src/game/render/entities.ts` (building view create ~L1040–1077, `updateBuilding`), `src/game/three/materials.ts` (a `"blueprint"` variant beside `ghostOk`), `src/game/GameScene.ts` (`built` fx ~L1209 for sites; `sitePlaced` fx → placement confirm sound + dust)
- Create: `src/game/three/scaffold.ts` (scaffolding mesh for a footprint size, built once per size and instanced/cloned)
- Test: `tests/render.test.ts` (add the pure parts)

**Interfaces — Produces:** `scaffold(size: number): THREE.Group`; `BuildingView.site: number | null` (progress shown, null when complete).

- [ ] **Step 1: Write failing tests** (pure, no WebGL): `siteStage(progress)` (export it from `entities.ts` or a small helper) returns `"blueprint"` at 0, `"building"` for 0 < p < 1, `"done"` at 1; the reveal height helper `revealY(progress, height)` is 0 at 0 and `height` at 1 and monotonic.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement the look from CONSTRUCTION.md "What you see and do":
  - Blueprint: the footprint outlined in the team colour + the model in the `blueprint` variant (team-tinted, translucent, scan sheen like `ghostOk`).
  - Building: scaffold around the footprint; the real model revealed bottom-up to `revealY` (a per-view clipping plane on cloned materials is the reference approach; any approach that reads clearly at phone size and doesn't clone per frame is fine); amber work light and occasional welding sparks (`this.fx`) at the build line; the existing health bar shows HP.
  - Done: scaffold removed with the existing dust puff; skip the old 480 ms rise for a building that was a site (keep it for anything spawned finished after tick 1).
  - Enemy sites render the same when seen; fog memory keeps whatever it last saw.
- [ ] **Step 4:** Tests pass; then capture screenshots of a fab-plant site at 0%, 50%, 100% in portrait 390×844 and landscape 1440×810 (adapt the scratchpad `bb-shots.mjs` approach: `channel: "chrome"`, dev server on port 5199) and look at them. Check a red, green and purple site too (Compass Rose).
- [ ] **Step 5:** Commit, with the screenshots copied into `progress-shots/construction/`.

---

### Task 9: Bottom command grid is the landscape default

**Files:**
- Modify: `src/ui/hud.ts` (`buildbarBottom()`, the pause-menu label), `src/ui/style.css` (the experiment block's header comment)

- [ ] **Step 1:** `buildbarBottom()` returns true when the key is unset (`localStorage.getItem(BUILDBAR_KEY) !== "0"`). Pause-menu label: `Build bar: Bottom` / `Build bar: Side`. Rename the CSS block header from "EXPERIMENT" to "Landscape build bar: bottom command grid (default)", and the hud.ts comments likewise.
- [ ] **Step 2:** `npm run smoke` → PASS (the smoke test drives the touch flow; landscape now uses the grid).
- [ ] **Step 3:** Commit.

---

### Task 10: Balance check and docs

**Files:**
- Modify: `README.md` (Features: buildings bullet + a line on placing sites), `DESIGN.md` (Buildings, Economy and "Match flow" mentions of sidebar construction; L530 `unique` note), `CONSTRUCTION.md` (Status: built, and any decisions changed during the build)

- [ ] **Step 1:** Re-run Task 0's two commands into `pace-after.*` / `balance-after.txt`. Compare: the win rate of the side ahead at 4:00 and the median decided-match length should be within a few points / ~30 s of before. If they aren't, stop and report the numbers to the player before tuning anything.
- [ ] **Step 2:** Update the docs.
- [ ] **Step 3:** Full `npx vitest run` and `npm run build`.
- [ ] **Step 4:** Commit with the before/after numbers in the message body.

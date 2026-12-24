# Test lab: faster checks, and a page to watch them

Status: **approved** by the player on 2026-12-22 (plans/2026-12-22-test-lab.md).
Tools only: nothing of the game changes.

## Intent

Checking a change took hours, mostly AI matches played in silence by throwaway scripts.
Make checks quick, play only the matches that answer a question, and show on a page what is
done, what is left and when it should finish. Keep each feature's results with the project.

## Goals

- One command for a feature's checks, and one for a question put to AI matches.
- A match already played on the same game code is never played again.
- A live page, readable on a phone on the home network. It only shows; it can't start or stop anything.
- The computer stays usable: 8 jobs at once on 16 threads, at the lowest priority.

**Not goals:** a faster simulation (a project of its own), running tests online, or
judging whether a match is fun. People still play every change before it is merged.

## Commands

```bash
npm run lab                              # what can be asked, and the last runs
npm run lab -- check                     # while building: types, and the tests the change touches
npm run lab -- check --full              # before a merge: all tests, the build, the browser checks
npm run lab -- ask continent             # put a question to AI matches (tools/lab/questions.ts)
npm run lab -- ask sides --map highgate  # questions about a map, or --tune '{"UNITS.trooper.hp":200}'
npm run lab -- speed                     # crowded battles on this code and on main's: is a step as quick? (SPEED.md)
npm run lab -- save                      # keep the last finished run in reports/tests/<feature>.json
```

The `--` matters: npm keeps options for itself without it. The lab refuses whatever it does not
understand, as an option passed over in silence would answer another question than the one asked.

`--jobs N` (or `LAB_JOBS`) uses fewer jobs. `--all` plays every match even when the answer is clear.
Only one run goes at a time: a second is refused, naming the first.

**The page** is `/lab` on the dev server (`npm run dev`), so nothing else has to be started.

## Questions

A question is declared once: what it asks, its matches, and rules that settle it, such as
"at least 13 of 16 end within 65 minutes". The rules are fixed before the first match.
Matches of one against one are only played on maps for two: on a map for four they would
leave two corners standing with nobody to play them.

| Question | Matches | Settled by |
|---|---|---|
| `continent` | the 16 of CONTINENT.md | matches end |
| `sides` | every AI style against itself, on one map | neither end of the map wins too often |
| `quick` | one on every map but Continent | matches still end |
| `styles` | every pair of styles, on the maps for two (tools/pacing.ts) | blue and red even; the pacing table |
| `beatable` | the scripted beginner against the Easy AI, on the maps for two | the beginner wins often enough |

**Stopping early.** A run stops when no result still to come could change the answer.
`styles` is always played whole: its table would lean if some pairs were missing.
A match itself plays to its end. Ending it once one team was far ahead (4 times the worth of
its rivals for 2 minutes) was tried on 216 matches: never wrong, but only 2% less to play.

## Reuse

A match depends only on the game code, its settings and its seed. The game and the match player
are packed into one file (esbuild, already here with Vite), and a match's key is the hash of
that file and its settings. Change anything a match can feel and every match is new; change
only looks, a comment or a menu and none is played. Tuned numbers are settings, so an A/B run
replays only its B. The store is local (`.lab/`, not in git).

## Speed

- **No thread mask.** Tying work to one thread a core looked careful, but with Windows saving
  power it crowded onto few cores. A count of 8 and the lowest priority halve the time.
- **One packed file** starts and runs quicker than loading the source each time.
- **Long test files are split**, so the last one doesn't hold up the rest.
- **Browser checks draw with the graphics card** (tools/gl.mjs, `PW_GPU=1`). Without it Chrome
  drew on the processor and took about 90% of the whole computer at a raised priority: it
  undoes any limit it is started with. With the card it takes about 8%, so these checks
  now run beside the tests.

| | Before | Now |
|---|---|---|
| 16 whole Continent matches | 16 min | 8 min, then nothing until the rules change |
| Every pair of styles, 300 matches | not timed | 3 min |
| All tests, the build, the browser checks | about 6 min added up, less the sound link's tests | 2 min 10 s, with them |

(Ryzen 7 9700X, 8 cores, 16 threads, Windows saving power, 2026-12-22. The 16 Continent
matches had the same results, to the minute, as before.)

## How it is made

`tools/lab/`: `args.ts`; `types.ts`; `rules.ts` (is it settled, when will it end); `queue.ts` (jobs, slots,
order); `store.ts` (what was played, runs, saved results); `players.ts` and `worker.ts` (one match
in its own process); `questions.ts`; `checks.ts`; `lab.ts` (the command); `page.ts` and `page.html`.
Everything but the command and the page's server is plain code the tests can import.

The run writes its state to `.lab/runs/` once a second and the page reads it. A run that stops
writing for 10 seconds is shown as stopped, not as still going.

**Expected finish:** each job's time in earlier runs, or the average so far, spread over the free
jobs. It is the time to play everything, so a run settled early ends sooner.

**Saved results:** the question, the answer, the counts, the time taken, the commit and the date.

## Approaches

1. **Only fix the speed.** Minutes of work, but no progress to see and no memory of results.
2. **A runner and a page on this computer** (chosen). Shows live progress and reuses matches.
3. **An online test service.** Takes the load off the computer, but progress is hard to show live
   and it needs setting up on GitHub.

# Four-player battles

## Status

Built. **Compass Rose**, **Ring of Fire** (NEW-MAPS.md) and **Continent** (CONTINENT.md) are four-player maps
with four-way rotational symmetry. On them you can:

- play a free-for-all against two or three AI commanders (**▶ Play**; a corner can be left empty, OPPONENTS.md), or a duel against one;
- watch four AIs fight it out (**🤖 Watch AI vs AI**);
- battle up to three friends online (**🌐 Battle friends online (up to 4)**), in
  teams or not: ONLINE.md. Seats nobody takes go to AI commanders.

The sound duel stays two-player: on a four-player map its button is hidden.

Every two-player match plays exactly as before. Each generalisation in the
sim reduces to the old code for blue and red, and a hash-trail regression
run of 55 two-player scenarios (every map, AI pairings, mutators, Last Stand,
ops, openers) came out bit-identical before and after. Saved records and
replays are unaffected.

| Decision | Chosen | Alternatives considered |
|---|---|---|
| Mode | **Free-for-all**: last side standing wins | 2v2 teams (needs alliances, shared vision, team win rules) |
| Sides | **Blue, red, green and purple**, fixed colours on every screen | Gold (clashes with the neutral gold of Uplinks, crates and veterans) |
| Symmetry | **Rotational (90°)**: each corner is the same corner turned | Mirror symmetry (corners differ in handedness, so scan-order ties differ) |
| Online | First **the host's page sealed one turn log for everyone**; now a server of our own does (ONLINE.md) | Peer-to-peer lockstep among four (a full mesh, four-way agreement on every turn) |
| Empty seats | **AI commanders run on every page**, from the same seed | The host runs them and logs their orders (more traffic, same result) |
| A friend who drops | **An AI stand-in plays their side until they're back** | Pause everyone; knock them out |

## Compass Rose

72×72, arctic. Each player starts in a corner: blue bottom left, green top
left, red top right, purple bottom right. Frozen streams run in from the
middle of each edge, offset like a pinwheel, so every quarter has a
neighbour on each side across a stream and the far corner across the open
centre. Each stream has a timber bridge and a shallow ford out by the edge.

The map is painted once, in blue's quarter, and the painter turns every
stroke onto the other three (`Painter` in `src/sim/maps.ts`), so the four
quarters are the same tiles turned. There are five 📡 Uplinks: one on the
centre plateau, ringed by four rich crystal fields, and one by each bridge,
between two neighbours. Supply drops land four crates at once, one in each
quarter's copy of a drop site.

Rules: Robot Love is banned (it needs exactly two sides), and the map offers
no Last Stand. Survival and op worlds stay two-sided.

## Sides and the sim

`src/sim/sides.ts` holds the sides: `FACTIONS` in canonical order (blue,
red, green, purple), `sidesOf(w)` (the sides a world is played by: two on
every older map, four here), each side's quarter turn (`QUARTER`), and
helpers that turn points, tiles and vectors by quarters. Everything that
used to loop over blue and red loops over `sidesOf(w)`, in canonical order,
so entity ids are handed out the same way on every page. `PerSide<T>` types
the per-side records.

A side's frame (`sideFrame`, `world.ts`) turns its view of the map so that
its base is in blue's corner. Every search whose ties go by scan order runs
in that frame, as it already did for red on a two-player map, so no corner
gets better tie-breaks than another.

**Free-for-all rules.** A side is knocked out when its HQ and every Goliath
are gone, or when it resigns. Everything it still has self-destructs (nobody
gets the kills), its Uplinks go neutral, and its player watches the rest
with the fog lifted (the build bar and ⚡ panel go). Kills and knockouts are
credited to whoever made them (`by` on death and knockout events), so the
report and the radio can say who took out whom. The last side standing wins;
if the last two go on the same tick, it's a draw.

**The AI against three rivals.** Each commander picks a focus rival, and its
waves, raids and calldowns go there (`pickFocus` in `ai/commander.ts`). A
side that raids its base hard earns a grudge and becomes the focus at once.
Otherwise the focus holds for 100 s, then moves to the rival that looks
easiest: near, and hurt if its HQ has been seen. A seeded shuffle keeps four
commanders from all piling onto the same one.

**Presentation.** Green and purple have their own model paint, minimap
colours and HUD portraits (`public/assets/icons/green/`, `…/purple/`). The
report shows the finishing order, a four-line chart and four stat columns;
the HUD's versus pill shows all four sides, struck through as they go. The
radio, the report's key moments and the finale name sides by colour ("Green
knocked out", "Red was knocked out by Purple").

## Online

The lobby, the server, the messages, the turn log every page steps, and
leaving and coming back are in ONLINE.md. An online battle of four earns no
XP, medals or stars, and its report is the free-for-all report (or the teams'
one) with "online" in its line and the players' names in the finishing order.

## Code

| Where | What |
|---|---|
| `src/sim/sides.ts` | The sides, their quarters and turns |
| `src/sim/maps.ts` | Compass Rose, the four-way painter, `setupFourCorners` |
| `src/sim/combat.ts` | Knockouts (`eliminate`, `isOut`, `sidesLeft`) and the free-for-all win |
| `src/sim/ai/commander.ts` | The focus rival |

## Testing

- `tests/objectives.test.ts` and others: the four-way Uplinks and crates,
  quarter turns, free-for-all rules.
- Online: ONLINE.md "Testing".

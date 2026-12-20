# Upgrade levels you can see

Status: **built** (plans/2026-12-20-visible-levels.md), as agreed with
the player on 2026-12-20. The models are in `src/game/three/models.ts`,
`infantry.ts` and `recycler.ts`; the map follows levels in
`src/game/render/entities.ts`.

## Intent

A Lv 3 Stinger looked the same as a new one: you had to select a unit to learn
its level (UPGRADES.md), and an enemy's you could never judge. Now the model
itself changes, so an army, or an enemy HQ, can be read from the map.

## Approaches

- **Change the model** (the player's pick): looks best, adds no clutter; each
  kind needs its own parts.
- Markers above units: quicker and clearer, but cluttered, and easily taken
  for the veterans' gold chevrons.

## What a level looks like

| | |
|---|---|
| Lv 1 | Stripes in the side's light colour, lying flat on its painted panels |
| Lv 2 | Pale bolted-on armour (`PLATE`) that changes the outline |
| Lv 3 | Lights in the side's light colour, and a heavier weapon, or bigger tools on what doesn't shoot |
| HQ Lv 2 | A second storey with lit windows under the dome |
| HQ Lv 3 | A command tower on the crown, masts on the corner drums |

- **Not gold, not amber:** gold is the veterans', amber lights are on everything.
- **Judged from above, at phone size.** Walls hardly show from there: roofs,
  outlines and pale plates do.
- **Nothing lies across a hatch or hangs in the air:** a bar over the Stinger's
  turret hatch looked like a mistake (the player, 2026-12-20).
- **No half-repainted sets:** the Scout's front two propeller guards in the pale
  colour looked bad, and all four would have too (the player, 2026-12-20).
- Same footprint, same scale, same moving parts in the same places at every
  level, so a model changes as it stands (`reskin`, `SquadRig.setLevel`).

## On the map

- Everything of a kind changes as its research lands, with a short flash.
- Enemies too, whenever you can see them. An enemy building out of sight keeps
  the level you last saw. Coming out of the fog at a new level isn't a flash.
- Wrecks, the placing ghost, construction sites and squads riding in a Condor
  show the level too. The models page has level buttons.
- The Goliath has no upgrades, so no levels. Looks only: no rule changes, and
  the sim, records and duels are untouched.

## Results

170 units on a phone-sized screen, processor slowed 4×, real graphics card
(2026-12-20): a typical frame took 19 to 20 ms at Lv 0 and 20 to 21 ms at
Lv 3, with no hitch as a level lands.

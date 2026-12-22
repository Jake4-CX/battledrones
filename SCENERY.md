# Sharper ground, better water and lava

Status: **approved** by the player on 2026-12-22
(plans/2026-12-22-scenery.md). Looks only: no rule of a match changes.

## Intent

The ground is a painted picture, and close in it goes soft: there aren't enough pixels.
Water reads as flat blue and lava as flat orange. Make all three look like the real thing
on every map, and let each device choose how much of it to load and draw.

## What you see

- **Ground:** close in, grass has blades, dirt has grit and roads have stones and cracks.
  From high up it looks as it does today.
- **Water:** waves that catch the sun, a current along rivers, a sheen of sky, and
  broken foam at the banks. Lakes and seas drift with the wind instead.
- **Lava:** a crust of real cooled rock carried along by the flow, glowing in its cracks,
  and a warm light on the banks.
- **Icy seas** keep their floes and get the new waves in the open water between them.
- **A new Graphics row, Detail:** Auto, High, Medium or Low. It takes effect at once.

| Detail | Ground and lava material | Extra download, per map style | Water and lava |
|---|---|---|---|
| High | large (1,024 px a material) | 0.5 to 0.95 MB | new |
| Medium | small (512 px a material) | 0.18 to 0.25 MB | new |
| Low | none | nothing | as today |

Lava maps also fetch one crust picture, 115 KB (Medium) or 342 KB (High).
**Auto** is Medium on phones and tablets, High on computers, and Low on a device that
draws without a graphics card. Battery saver uses Low.

## How the ground works

- The painting stays: it gives the colour, the layout and the edges.
- The original materials it was painted from (`art/raw`) are laid over it as light and
  dark detail only. Four of them (ground, rough, road, forest) share one texture, a
  material to each colour channel, so the ground reads two more textures and not eight.
- Which material goes where comes from the map's tiles, so every map gets it, generated
  ones included, and none is repainted.
- Rock keeps the stone it already has. Scrap and crystal fields use the ground's detail.

A trial on Continent and Riverlands gave clearly sharper ground at both sizes, with
Medium close to High, and none of the coloured specks a first, full-colour trial had.

## Pixels per tile

Each map has its own number: Continent is painted at 20 pixels a tile, every other map,
small ones too, at 48. It isn't fixed, but it is what decides the memory:

| Map | Pixels a tile | Graphics memory |
|---|---|---|
| Archipelago, 108 tiles | 48 | 143 MB |
| Continent, 250 tiles | 20 (now) | 133 MB |
| Continent | 30 | 300 MB |
| Continent | 48 | 768 MB |

So the numbers stay as they are. The detail texture is shared by the whole map, adds
about 6 MB at High and 1.4 MB at Medium (twice that on lava maps, with the crust), and is far finer than any of them (more than
200 pixels a tile at High).

## How the liquids work

- **The current** (`src/game/three/flow.ts`) is worked out once a match, like electricity
  through a sheet of metal the shape of the river: it follows bends, splits at forks and
  is still in dead ends. A long river that ends inland runs from there to the edge, or from
  end to end. Lakes and the open sea are still.
- **Waves and crust** are pictures the current carries, two copies set off half a turn
  apart, each shown only while it hasn't been dragged far, so nothing ever stretches.

## Measured (2026-12-22)

- **Low** is the old game, pixel for pixel, on Riverlands, Ashlands and Frostbite, and
  asks for no new file.
- **Drawing time** on this PC's graphics card, at a phone's resolution: no difference to
  be seen. With the processor doing the drawing, which makes the most of it: High and
  Medium take 0 to 14% longer than before (water and lava maps most, Continent none).
- A phone's own speed and warmth can only be tried on a phone.

## Rules

- Nothing in `src/sim` changes, so matches, replays and online play are the same at any
  setting. No AI or balance testing is needed.
- Low looks as the game does today and downloads nothing new.
- A detail texture that fails to load leaves the ground as it is today. A match waits at
  most a second and a half for one, and takes it up when it comes.
- In an Uncharted match lava doesn't light its banks, or it would show where it lies.
- What is hidden under the fog of war stays hidden, the river's current included.
- Units, health bars and markers must stay as easy to read as now.

## Testing

- Unit tests for the choices, the material per tile, the packing and the current.
- Pictures of the same spots before and after, on all five map styles and three zooms.
- Frame time before and after at each Detail level, on the slowed-down test setup, and
  a check on the player's own phone for speed and warmth.
- The full test suite once at the end, and one browser match. No simulated matches.

## Not now

- Hills (next graphics project), heat haze over lava (it needs a second pass over the
  whole screen, dear on a phone), objects mirrored in the water, units making waves.
- Different paintings per Detail level: four times the download and memory for less gain
  than the detail texture gives.

## Approaches considered

- **Detail textures over the painting (proposed).** Small, sharp at any zoom, all maps.
- **Paint every map with more pixels.** Simple, but doubling them means about 100 MB of
  pictures instead of 26, four times the memory, and still soft at the closest zoom.
- **Drop the painting and draw everything from materials.** Sharpest, but loses the
  hand-painted look and costs phones the most.

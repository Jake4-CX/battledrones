# Cheaper drawing

Status: **built** (plans/2026-12-21-drawing.md), as agreed with the player on
2026-12-21.
Lives in `src/game/render/entities.ts` and `src/game/three/scene-group.ts`.

## Intent

Smoother big battles, on phones most of all, and room for the bigger map to come.
The player must not be able to tell: same models, animation, movement and shadows.

## What was measured (2026-12-21)

A late 2v2 on Ludicrous Fields, frozen, a processor slowed four times, a phone's
screen: 178 units on the map, **22 on screen**. A frame took 28 ms: 4.4 posing every
unit on the map, 14.9 drawing, the rest the HUD, marks and effects. Leaving out what
was off screen: 1.3 and 9.6. Not working out again where things that never move are:
8.1.

## Rules

- **Seen and drawn are two things.** Whether the player may see a unit (the fog,
  allies, Snipers in the woods) is as it was, and selecting, control groups, unit
  info, health bars, the minimap and alerts go by that. Whether it is *drawn* also
  asks if it is near the screen.
- **Near the screen** is the camera's view, widened by a few tiles, so a unit, its
  shadow and a building's height are in place before they scroll in.
- **Off screen** a unit still moves, turns, recoils and spins its rotors every frame:
  that is a little arithmetic. What costs waits: feeling the slope under it, a squad's
  skeletons, dust, and working out where every part of it is. Back near the screen it
  leans as the ground does and its robots are in their stride at once.
- **Shots** from off-screen units still leave their barrels.
- **Condors and Goliaths** keep their full animation wherever they are (few of them,
  with passengers, ramps and lifts that others hang on); a Condor just isn't drawn.
- **What stands still** keeps its place in the scene: the parts of a building are
  worked out again only when it rises, turns or sinks.
- The engine isn't touched: replays, online play and match results are the same.

## What it gave

The same late 2v2 on Ludicrous Fields, frozen, before and after:

| Battle | Units (on screen) | Posing | Drawing | Whole frame |
| --- | --- | --- | --- | --- |
| Ring of Fire, phone, processor 4x slower | 215 (18) | 6.1 to 2.0 ms | 10.3 to 5.4 ms | 27.7 to 16.0 ms |
| Compass Rose, phone, processor 4x slower | 156 (23) | 3.5 to 2.2 ms | 10.6 to 6.8 ms | 23.7 to 17.7 ms |
| Ring of Fire, 1920x1080, a fast PC | 234 (50) | 1.1 to 0.6 ms | 3.1 to 1.8 ms | 5.7 to 4.1 ms |

And the pictures: one match played on both versions with a fixed clock, 36 pictures
each of three battles, the camera still, panning, jumping and zoomed out. The old
version against itself matches to the pixel. Old against new differs in where the
robots of a squad that was off screen have got to in their stride and which way they
look, in a hair's lean of a vehicle just back on screen, and in dust that was kicked
up out of view.

## Not now

Drawing many units in one call (instancing), and the engine on its own thread.

## Approaches considered

- **Skip what isn't on screen (chosen).** Most of the gain, and nothing on screen
  goes through different code.
- **Draw units in batches.** At most about 3 ms more on the same test, and every
  model's moving parts and robot's bones would need another way to be drawn.
- **Fewer details far away.** Would show.

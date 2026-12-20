# Several buildings at once, and hotkeys

Status: **built** (plans/2026-12-20-multi-select.md), as agreed with the
player on 2026-12-20. The selection is in `src/game/controller.ts`, the keys in
`src/ui/hotkeys.ts`, what they press in `src/ui/hud.ts`.

## Intent

Three Airpads needed three rally points set one by one, and every order a
trip of the mouse to the build bar. The player asked for both as Age of
Empires has them.

## Selecting several buildings

- **Mouse:** Shift+click adds a building or takes it out. **Double-tap or
  double-click:** every building of that kind on screen.
- **One kind, finished ones only,** so there is always one menu. Anything else
  is refused with a word why, and the selection stays.
- **Rally point:** set once, set for all.
- **Training:** each tap adds one unit to the shortest queue among the selected.
  (With one selected nothing changes: the shortest queue of all of that kind.)
- **Upgrades:** researched at one of the selected, an idle one first, while the
  others go on training. All of them busy: at another of the kind, if one is free.
- **Selling several asks first:** "Sell all 3?", then a second tap (or Delete)
  within 5 s. It's forgotten as soon as the selection changes or another order goes out.
  A double-tap on Sell only asks, and it never asks where the question can't be seen.
- The panel shows how many, what they train between them (a tap cancels one,
  from the longest queue) and any research.

## Hotkeys

| Key | Does |
|---|---|
| Q E R T F, then Z X C V B | The open menu's buttons, in order: train, place or upgrade |
| Tab (Shift+Tab: back) | The menu's next tab; with nothing selected, the first factory |
| N (Shift+N: back) | The next factory, flying there |
| H | The HQ (with none, a Goliath), flying there |

- **By position, not by name:** one layout to learn for every building, and
  several names clash (Stinger, Scout, Sniper). W A S D stay the camera's.
- The key shows in each button's corner, only where there is a mouse.
- While a menu is open its ten keys are the menu's, used or not, so Q (select
  army) and C (cinematic camera) never fire by surprise. No menu: as before.
- Keys go by their place on the keyboard and are labelled as on a QWERTY one:
  on others (AZERTY, QWERTZ) some labels don't match the keycaps.
- A held key presses once. Ctrl, Alt and Cmd combinations stay the browser's.
  Nothing while paused, spectating, or once it's over.

## Approaches

- Keys by position (the player's pick) or a letter per unit: easier to guess,
  but they clash with each other and with the camera.
- Mixed kinds in one selection: no single menu to show; left out.

## Not in it

Building control groups (1-3 stay the army's), box-selecting buildings,
queueing five at once, rebinding keys.

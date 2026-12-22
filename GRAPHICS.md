# Graphics settings

Status: **approved** by the player on 2026-12-21 (plans/2026-12-21-graphics.md).
The choices live in `src/game/graphics.ts`, the panel in `src/ui/graphics-panel.ts`,
the frame limit in `src/game/three/pace.ts`.

## Intent

A phone ran the game smoothly but got warm: the game drew as many frames as the
screen could show, up to 120 a second. Let each device be set up for how it is used:
cooler and longer on battery, or as good as it can look.

## What you see

The pause menu gets a **🖥 Graphics** button. It opens a dialog of its own, and the
pause menu steps aside meanwhile, so each change can be seen on the battlefield behind
it. Done, Escape or a tap beside it goes back to the pause menu. It has five rows:

- **Battery saver:** off or on. On, it draws 30 frames a second, a softer picture,
  low detail and no shadows, whatever the other rows say; off, they are as you left them.
- **Frame rate:** 30, 60, or **Screen** (as fast as the screen goes). Phones and
  tablets start at 60, everything else at Screen.
- **Sharpness:** **Auto**, High, Medium or Low.
- **Detail:** **Auto**, High, Medium or Low: the ground, water and lava (SCENERY.md).
- **Shadows:** **Auto**, On or Off.

Under them, how it runs right now: "Drawing 60 frames a second at full sharpness,
with shadows". Every choice takes effect at once and is remembered on that device.

The dialog is the game's one kind (`src/ui/dialog.ts` openDialog): the menu's Opponents,
Mutators, Career and Replay panels use it too, and whatever comes next can.

## Rules

- **Auto** sharpness and shadows are what the game does today: it gives way when the graphics are behind,
  and only as long as that helps (ROUTES.md). What you set yourself is never changed.
- High is the sharpest the game draws (2 pixels to a point), Medium about two thirds
  of that and Low half, in each direction. The buttons, text and bars stay crisp.
- The limit is on drawing alone. The rules tick ten times a second as ever, so
  matches, replays and online play are the same at any setting.
- On a screen that is no faster than the limit, no frame is ever held back.

## Not now

Effects detail, a frame counter during play, and these settings in the main menu.

## Approaches considered

- **A few plain choices with Auto as the default (chosen).**
- **One quality slider.** Simpler, but a warm phone needs fewer frames, not a worse
  picture, and a slider can't say that.
- **Everything automatic.** A page can't tell how warm a phone is.

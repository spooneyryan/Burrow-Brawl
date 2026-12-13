# Future ideas

Ideas for Burrow Brawl that are wanted but not built. Nothing here is
scheduled. When one is built, move it to "Built" at the end and record what
was done. The numbers stay as they are, gaps and all: they are how the ideas
are asked for ("do items 1, 3, 5, 6").

A note for whoever builds these: anything that changes how the game plays
lives in `src/sim`. It has to stay deterministic and must bump `RULES_VERSION`
(see `AGENTS.md`, "This game"). Anything that only changes what one player
sees or presses (key bindings, the camera) stays outside the simulation and
needs no bump.

## Making things

7. **User-created symbols and avatars.** A sprite editor for team emblems or
   mole avatars. GameBase has pixel, image and vector sprite editors
   (`studio.sprites` in `AGENTS.md`) to start from. Online, the pictures
   would have to travel in the payload with the teams (`src/setup.ts`).

## Built

Moved out of the list above when they were done.

- **1. Free-for-all mode** (2026-12-12). A second mode beside taking turns,
  chosen under Match rules. Each team controls one mole at a time and Tab
  (an input bit) moves to the next; the answers to the turn-based rules are
  a reload of 1.5 s after a weapon's last shot, wind that changes every 20 s,
  ammo kept as before, no retreat timer, the fallen going as soon as they
  land, and a match ending once one team is left and nothing is in the air.
  On one keyboard the keys are split in two. `RULES_VERSION` 2.
- **3. Smooth zooming and panning** (2026-12-12). The wheel, a pinch, + and −
  zoom about the pointer, a drag pans, 0 shows the whole hill; zoomed in, the
  camera follows the shot or your mole until you pan.
- **5. Fullscreen** (2026-12-12). F11 or the corner button.
- **6. FPS counter** (2026-12-12). F2, remembered between visits.
- **2. User-defined teams** (2026-12-12). Two to four teams (`Rules.teams`),
  each with a name, a colour and six mole names, chosen under Settings,
  Teams. They travel with an online match in the payload. Online the two
  players share the teams out, host first: 1 and 3 against 2 and 4.
  Free-for-all stays at two teams, one per pair of hands.
- **4. Change controls** (2026-12-12). Settings, Controls: every key of every
  key set can be rebound, and the choice is kept.
- **8. User-painted land** (2026-12-12). Both raster and vector: brushes and
  a fill paint the bitmap, and lines, rectangles and ellipses are drawn into
  it. Start from a grown hill, blank or flat ground; mirror for a fair map.
  Online the painted map travels in the payload as run-length text
  (`encodeLand`).
- **A. The digger** (2026-12-12). Set off along the aim, it drops until it
  meets earth, then tunnels in a straight line and goes off when it breaks
  out into open air, reaches a mole or has gone its range. Taking turns it
  tunnels a stretch each turn and lies still in between; in free-for-all it
  never stops. Two per team by default.
- **B. Steel shield** (2026-12-12). Cuts blast and shot damage to 15% for
  three of its team's turns (30 s in free-for-all), the turn it goes up in
  included. Falls and water are not stopped. One per team, and raising it
  does not use the turn.
- **Settings menu** (2026-12-12, asked for with the above). Controls, Teams,
  and Advanced rules: every setting in `src/sim/rules.ts`, from the pause
  between turns and walking speed to each weapon's rounds, damage and crater
  size. `RULES_VERSION` 3.
- **C. Rolling bomb** (2026-12-12). The Roller, weapon 7: set down at the
  mole's feet, it rolls the way the mole faces at a steady speed (up steps,
  back off walls, off edges) until its player presses fire again, or for ten
  seconds. A press that sets one off does nothing else. Taking turns, the
  next turn waits for it. Two per team; speed and fuse are settings.
- **D. The digger drops through as a cluster** (2026-12-12). Breaking out
  into open air it no longer bursts where it is: it drops, and bursts on
  what it meets with its own blast and four bomblets (a setting). Reaching
  a mole or its range, it bursts as a cluster where it is. `RULES_VERSION` 4.
- **Saved lands** (2026-12-12, asked for with C and D). The painter saves a
  land by name in the browser (IndexedDB, through GameBase's document
  library), lists the saved ones to open, rename, copy and delete, and
  downloads or imports one as a file. "Saved…" in the menu picks one.
- **The window filled, and a frame rate cap** (2026-12-12). The hill is
  fitted into any window and the sky, hills and sea carry on to its edges.
  Settings, Display caps drawing at 60, 90 or 120 frames a second (120 by
  default), and moles and shots are drawn between ticks so a fast screen
  sees smooth motion.
- **The digger digs on** (2026-12-12). Slower (10 px/s, from 15). After
  breaking out it drops, digs on a second and a half where it lands, then
  bursts as a cluster; a landing that would hurt a mole sets it off at once.
- **E. Molotov** (2026-12-12). Weapon 8: breaks into flames that burn on the
  ground for three turns, each scorching a mole for 6 at most once a turn.
- **F. Poison bomb** (2026-12-12). Weapon 9: a cloud for three turns that
  takes 20 health from every mole in it at the end of each turn, and drifts
  with the wind. Weapons 8 and 9 widened the input's weapon field to four
  bits. `RULES_VERSION` 4 covers all of this round.

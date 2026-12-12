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

## Play

2. **User-defined teams.** Players choose team names, colours and mole names,
   and possibly more than two teams. Team names and colours already come
   from `src/theme.ts`.

## View and controls

4. **Change controls.** Let players rebind the keys and save their choices.
   Only the keys change; the packed input the simulation reads does not.
   The bindings live in `src/controls.ts`, as three key sets: `SHARED`
   (taking turns, and online) and `LEFT` and `RIGHT` (free-for-all on one
   keyboard).

## Making things

7. **User-created symbols and avatars.** A sprite editor for team emblems or
   mole avatars.

8. **User-painted land.** Let players paint their own hill instead of, or on
   top of, the generated one. Open question: raster, vector, or both?
   - The terrain is already a bitmap (`Uint8Array`, one byte per pixel), so
     raster painting fits it directly. Vector shapes would be drawn into that
     bitmap.
   - Online, a painted map has to reach the other player before the match
     starts, because today both sides grow the map from a shared seed.

## Weapon ideas

- **A. Slow, long-acting digger.** It slowly tunnels in the direction it is
  aimed and acts over several turns. When it breaks through into open air, it
  explodes, starts a fire or does something similar. In free-for-all,
  "several turns" becomes a number of seconds. It could be:
  - acid that eats through the earth; or
  - a small critter that slowly digs where it was pointed.
- **B. Steel shield.** Cuts all direct damage to 15% of what it would
  otherwise be. Still to decide: how long it lasts, whether it also stops fall
  and drowning damage, and how many each team gets.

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

# Future ideas

Ideas for Burrow Brawl that are wanted but not built. Nothing here is
scheduled. When one is built, move it out of this list and record what was
done.

A note for whoever builds these: anything that changes how the game plays
lives in `src/sim`. It has to stay deterministic and must bump `RULES_VERSION`
(see `AGENTS.md`, "This game"). Anything that only changes what one player
sees or presses (zoom, fullscreen, key bindings, an FPS counter) stays
outside the simulation and needs no bump.

## Play

1. **Free-for-all mode, no turns.** Every mole can attack at any time, but
   each player controls only one mole at a time and presses Tab to switch to
   another. There is no turn order.
   - This is a second game mode beside the turn-based one, not a change to it.
   - The selected mole is part of the simulation, so switching is an input.
     Tab becomes a bit in the packed input, like the weapon choice.
   - Turn-based rules need new answers here: weapon cooldowns, wind changes,
     ammo, the retreat timer and how a match ends.

2. **User-defined teams.** Players choose team names, colours and mole names,
   and possibly more than two teams. Team names and colours already come
   from `src/theme.ts`.

## View and controls

3. **Smooth zooming and panning.** Zoom in and out and pan around the hill,
   smoothly. The camera can follow the active mole and its shots unless the
   player has moved it.

4. **Change controls.** Let players rebind the keys and save their choices.
   Only the keys change; the packed input the simulation reads does not.

5. **Fullscreen.**

6. **Show FPS.** An optional frame counter, perhaps beside the net stats
   readout (F3).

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
  explodes, starts a fire or does something similar. It could be:
  - acid that eats through the earth; or
  - a small critter that slowly digs where it was pointed.
- **B. Steel shield.** Cuts all direct damage to 15% of what it would
  otherwise be. Still to decide: how long it lasts, whether it also stops fall
  and drowning damage, and how many each team gets.

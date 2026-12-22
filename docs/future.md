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

## Modes and rules

All the modes listed here so far are built (see Built).

## Weapons

There is room for five more weapons in the input's weapon field (15 in all)
before it has to be widened again. The shared keys run Q to P, so an
eleventh weapon has no letter left; the free-for-all halves keep weapons on 1
to 9 and the numpad, so the tenth already has none there (only stepping, or a
key given in Settings). Weapons that need a spot picked
on the map (I and M) need that point carried in the input, a wider input
and a `RULES_VERSION` bump; after the first, the rest come cheap.

- **G. Dirt clod.** A blast that adds earth instead of removing it: bury a
  mole, wall off a tunnel, bridge a gap. The only weapon that builds land.
- **H. Shovel.** A close swing for little damage and a big knock; deadly
  beside a cliff edge or the water.
- **I. Tunnel hop.** The mole dives into the ground and comes up at a spot
  picked within range.
- **J. Mole trap.** Set down, it arms after a moment and snaps shut when an
  enemy walks over it. Reuses the lasting hazards fire and poison brought.
- **K. Sticky bomb.** Sticks to whatever it hits, a mole included, and goes
  off three seconds later.
- **L. Frost bomb.** Moles caught in it skip their next turn, and the ground
  there stays slippery for three turns.
- **M. Rockfall.** Rocks rain down on a column picked on the map.
- **N. Drill beam.** An instant straight line that bores a thin tunnel and
  hits the first mole in its path. No arc, and no wind.
- **O. Rubber ball.** Bounces with barely any loss of speed and bursts on
  the fifth bounce, or when fire is pressed.
- **P. Grub pack.** Heals a mole 25 and ends the turn.
- **Q. Gravity well.** For one turn, pulls moles and shots toward itself.
- **R. Grappling claw.** The mole swings on a line. The best way to get
  about, and the most physics work here.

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
- **14. CPU team** (2026-12-13). Settings, Teams: each team is played by a
  person or the CPU (easy, normal, hard, formidable), taking turns in Play
  here. It rehearses shots in a copy of the match and plays the best:
  shotgun at what it can see, a sweep of every throw of every thrown weapon
  (a quick guess shortlists, rehearsals decide), the roller set off when it
  reaches someone, the digger followed turns ahead, walks and jumps to
  shoot from elsewhere, its shield when hurt. It scores damage and kills
  given and taken, the match, fire and poison left burning, the earth over
  buried moles, and where it is left standing. Formidable fires exactly
  what it rehearsed; lower levels think less and their aim wanders. Thinks
  in a worker. Since: it weighs the next player's best reply to each of its
  best plans (the reply guessed from where that mole will stand, with the
  wind it will have), and tries getting away after the shot by walking,
  jumping or flipping (normal looks at the reply; hard and formidable do
  both). Not yet: free-for-all, online, replies from somewhere the next
  mole walks to.
- **17. Kin** (2026-12-13). Kin per team (Match rules): moles in a knitted
  cap scattered among everybody's, that never take a turn. A team is out once
  all its kin or all its playing moles are gone. Choosing kin lifts health to
  400 when it was at the default; kin have their own (100). The HUD counts
  kin left. Taking turns and free-for-all, at one keyboard and online. The
  CPU counts a point of a kin's health as much more as their health is short
  of a playing mole's, so it hunts kin and guards its own.
- **Zombie Bomb** (2026-12-15). Weapon 10, 1 a match: bursts on contact
  and turns the nearest mole within 36 px into a zombie (`Critter.zombie`,
  ticks since it turned), which nobody controls and which takes no turns. It
  walks at the rules' walking speed towards the nearest mole it can reach
  along the ground (a ghost walk each way every half second, ledges dropped
  off) and goes off with its own blast (44, 50 damage) on touching a mole,
  after a second without moving a pixel sideways, or after 15 s. Turns and
  the end of a free-for-all wait for it; `teamStands` counts it gone. Shared
  key P; none on the free-for-all halves. The CPU throws it (the turned
  mole counted as lost, the rehearsal finds the rest). `RULES_VERSION` 7.
- **Placing moles** (2026-12-17). `Rules.placing` (Place moles in the menu,
  Placing moles in Advanced rules): a `PHASE_PLACE` before the first turn in
  which the teams take turns, one mole each (A1 B1 A2 B2 ...), 20 s each.
  Unplaced moles are `alive = false` with their scattered spot as the
  fallback for the timeout. The input carries a clicked place (bit 15, x and
  y on an 8 px grid above it); the arrows move `State.cursorX/Y`, fire puts
  the mole down. `placeSpot` lifts a point out of shallow earth, drops it to
  the ground, and refuses the water and other moles. The first placer takes
  the first turn. The CPU (`src/cpu/placing.ts`) scores every standing spot
  for distance from the enemy, a little from its own, cover overhead and the
  water, and places after a short look. Kin stay scattered.
  `RULES_VERSION` 8.
- **Direct hits and stacked blasts** (2026-12-18). A blast's damage now
  falls off from the mole's body, not its middle, so a burst touching a mole
  is full damage (a direct rocket hit did 39 to 42 of 46). A shot that
  bursts against a mole (`detonate`'s `direct`) does the Direct hit share
  to it (`Rules.directHit`, 125%): 58 for a rocket. The throw still falls
  off from the middle, so near misses throw no harder. Blasts no longer
  add up past `THROW_SPEED_MAX` (7.5 px a tick at 100% knockback, never
  slowing a faster mole): a cluster's bomblets bursting together on a mole
  used to reach 22 px a tick and fling it 650 px off the map. Not changed:
  a mole knocked off high ground keeps its sideways speed all the way down,
  so a fall from a peak can carry it 400 px. `RULES_VERSION` 9.
- **Teams window** (2026-12-18). The teams (names, colours, the moles'
  names, who plays each) left Settings for a window of their own, opened by
  the **Edit teams** button under the menu's teams count. It
  is the settings card with no tabs (`show(opener, { tab: 'teams' })`), so
  it is modal like Settings and nothing else changed; Settings keeps
  Controls, Advanced rules and Display. Not reachable from the pause menu:
  teams only matter for the next match.
- **3D views** (2026-12-19). The same match in three dimensions, from
  behind the mole in control (third person) or out of its eyes (first
  person), beside the flat view: **V** or Settings, Display goes between
  them at any moment. It is presentation only: one simulation, one
  renderer with a second way to paint the world (`src/render/three/`,
  three.js, fetched when first asked for), so nothing in `src/sim` changed
  and `RULES_VERSION` did not move. The land is a slab: the 2D painter's
  picture on its two faces, and a rim meshed from the terrain mask between
  them, rebuilt (about 6 ms) whenever the ground changes. Played at one
  keyboard, against the CPU, in a free-for-all and online (two tabs, a
  different view each, about 60 frames a second in both). Left for later,
  if wanted: moles are built from spheres rather than modelled, there are
  no cast shadows (a blob under each mole), and the 3D views have no
  parallax hills behind the land.
- **Mirrored land** (2026-12-19). `Rules.mirrored` (Mirrored under Land in
  the menu, Mirrored land in Advanced rules): grown land is grown as usual and
  then its left half copied, turned round, over the right (`mirrorTerrain`;
  pixel x and `WORLD_W - 1 - x` agree), so the left half is the land the
  seed would have grown anyway. Scattered moles stand in mirrored pairs
  (`mirroredPlaces`): spots on the left half kept clear of each other, of
  each other's mirrors and of their own, dealt left to right round the team
  pairs; a pair of teams shares each pair of places, sides alternating, so
  slot for slot each team is the other turned round. A third team without a
  partner is its own mirror. Painted land is never mirrored, but one that
  is its own mirror already (`isMirrored`) gets mirrored places; placing by
  hand is not constrained. `RULES_VERSION` 11.
- **10. Sudden death** (2026-12-20). `Rules.suddenDeath` (turns; 0 off, the
  default), `suddenDeathSeconds` (free-for-all) and `seaRise` (30 px).
  The sea is `State.sea` now, not the WATER_Y constant: in the snapshot and
  the fingerprint, and read wherever the sim, the CPU and the renderers
  meant the waterline. `seaLevel` works out where it should be from the
  turn count (taking turns: a step for every turn played from the set one
  on) or the tick (a step every SEA_FREE_EVERY), never above SEA_TOP; the
  sea is raised as the world settles after a turn, which then settles
  again while the drowned go. A `sea` event; the first raises a banner.
  The drawn sea climbs to it at 45 px/s. Flames it covers go out.
- **13. Forts** (2026-12-20). `Rules.forts` (Forts under Land; Grown land
  in Advanced rules): `generateForts` stands a tower for each team out of
  the sea, flared at the foot, with a parapet at each edge of the roof and
  a room with a window toward the middle. `towerOf` puts partners (first
  and second, third and fourth) on towers that mirror each other, so with
  Mirrored land each partner stands as the other turned round
  (`fortPlaces`); alone in the middle, a team stands in pairs about it.
  Painted land overrides it.
- **15. Supply drops** (2026-12-20). `Rules.crates` (a percent; 0 off, the
  default) and `crateHealth` (25). A crate is a projectile, PROJ_CRATE, so
  the snapshot and fingerprint needed nothing: `budget` holds what is in
  it (0 health, else weapon id + 1), `dug` whether it rests on the ground,
  `team` -1. Dropped as a turn begins (free-for-all: each wind change),
  over a column with land above the sea, at most CRATE_MAX at once; falls
  CRATE_FALL a tick, drifting with the wind; any living, unzombied mole
  within CRATE_REACH takes it (`collect` event). Weapon crates hold only
  weapons the match rations (rounds above 0). Lingering: never waited for,
  never followed by the camera, ignored by the CPU. A box with a
  parachute in 2D and 3D.
- **16. Rule presets** (2026-12-20). `src/ui/presets.ts` (in the test
  build): ten presets, each the defaults plus a few rules, keeping mode,
  teams and placing; a row of buttons at the top of Advanced rules, the
  matching one marked. Also checked this day: pinch zoom in the 3D views,
  with synthetic two-finger touch (not on a real device): fingers apart
  zoom in, together zoom out. `RULES_VERSION` 12 for all four.
- **9, 11, 12. Hold the Hill, Truffle hunt, Guard the Queen** (2026-12-22).
  One rule, `Rules.goal` (GOAL_LAST, GOAL_HILL, GOAL_TRUFFLES,
  GOAL_QUEEN): "To win" on the home screen's steppers and in Advanced
  rules, with `hillPoints` (5), `truffles` (5) and `queenHealth` (200).
  The last team standing always wins too. New state: `score` per team, and
  `hillX`, `hillY`, all in the snapshot and the fingerprint (and copied
  in `cloneState`). The hill is marked once at the start on ground near
  the middle (`hillGround`: no gap of air taller than HILL_GAP under it, so
  never a floating island) and stays put; a team alone on it (`onHill`)
  scores as the world settles after each turn (free-for-all: every
  HILL_FREE_EVERY), and `hillPoints` wins. Truffles are projectiles,
  PROJ_TRUFFLE, lingering like crates: buried with earth all round them
  TRUFFLE_BURY out (so no mole reaches one without digging), apart from
  each other and the moles, in mirrored pairs on mirrored land. One drops
  when the earth under it goes, sinks in the sea, and is claimed by the
  first mole of a standing team within TRUFFLE_REACH; with none left, the
  most claimed wins, or a draw. The Queen is each team's slot 0 (`isQueen`):
  `teamStands` is false once she is gone. The CPU (src/cpu/judge.ts) counts
  a point as POINT, a Queen's health QUEEN times a mole's, and is drawn to
  the hill or to a truffle nearer to it than to any enemy; its long walk
  (pass 5) heads for the goal. Drawn: the hill's glowing column and flag in
  the holder's colour (`src/render/goals.ts`, and a box in 3D), truffles
  with a light that shows through the earth (a halo sprite drawn over the
  land in 3D), a crown and "Queen" on her label, scores beside the team
  bars. Three new presets. `RULES_VERSION` 13.

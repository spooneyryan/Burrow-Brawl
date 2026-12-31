# Burrow Brawl

Two to four burrows of moles lob rockets, grenades and worse across a
landscape that is grown fresh for every match, or painted by you, and blown
apart one crater at a time. Take turns, or play a free-for-all where
everybody fires at once. Last burrow with a mole standing wins.

**Play it at <https://burrow-brawl.azurewebsites.net/>.**

Two people play it on one keyboard, or on two machines online. Built on
[GameBase](https://github.com/spooneyryan/GameBase-public), linked from a
clone of it beside this folder.

## Play

It needs Node 22.13 or later, and the .NET 10 SDK for the online server. GameBase
is not on a public package registry: clone it so that it sits at
`../GameBase/GameBase` from this folder, then build its packages once.

```bash
git clone https://github.com/spooneyryan/GameBase-public.git ../GameBase/GameBase
```

```bash
cd ../GameBase/GameBase && npm install && npm run setup:clone
```

Then, back in this folder:

```bash
npm install
```

```bash
npm run dev
```

Open the address Vite prints, press Enter (or tap) on the title screen,
and choose **Play here** to play on one keyboard. Esc on the menu goes
back to the title. Pick the mode, how many teams and the land under **Match rules**
first (the arrows step through the usual values; **More rules…** has the
rest), and **Controls** shows the keys:

- **Take turns.** One mole moves at a time, and whoever's turn it is uses the
  keys below.
- **Free-for-all.** No turns: both players control one of their moles at the
  same time, and Tab hands control to your next mole. Each weapon reloads for
  a second and a half after its last shot, the wind changes every twenty
  seconds, and a mole out of health goes as soon as it lands. On one keyboard
  the keys are split in two: see the next table. Free-for-all is always two
  teams.
- **Teams.** Two, three or four, taking turns in order. Name them, colour
  them and name their moles with the **Edit teams** button
  under the teams count.
- **Kin.** **Kin per team** adds moles of each team, in a knitted cap
  instead of the hard hat, scattered over the land. They never take a turn:
  turns go round the playing moles only. A team is out once all its kin are
  gone, as it is once all its playing moles are, so the kin are the ones to
  hunt and to guard. Choosing kin lifts **Health** from 100 to 400, so the
  playing moles are hard to kill and the kin (100 each, under **Settings,
  Advanced rules**) are the easier target. The HUD counts each team's kin
  beside its health. Works taking turns and in free-for-all.
- **Placing moles.** **Place moles** (under Mode, or **Placing moles** in
  **Settings, Advanced rules**) has the teams take turns putting their moles
  on the land before the match, one mole each in turn, instead of having
  them scattered. Click where the mole should go (it drops to the ground
  under the point), or move the cursor with the arrow keys (held, it speeds
  up) and press fire. A see-through mole shows where it will land; a red
  cross means it cannot go there (the water, too deep in the earth, or on
  another mole). Each placement has 20 seconds; out of time, the mole goes
  where it would have been scattered. The team that placed first takes the
  first turn. Kin are still scattered. The CPU places its own, away from
  the enemy and under cover. Works taking turns and in free-for-all, at one
  keyboard and online.
- **The CPU.** In the **Edit teams** window (under the teams
  count), each team is **Played by** a person or by the CPU: easy, normal,
  hard or formidable. A CPU team takes
  its own turns in Play here (taking turns, not free-for-all; online, people
  play every team), and **Play here** says who you are up against. The CPU
  stands still a moment to think, then plays: it tries hundreds of shots in
  a copy of the match, from where its mole stands and from places it could
  walk or jump to, and plays the one that does the most. From normal up it
  weighs what you could do back from where your next mole will stand, and
  hard and formidable try walking, jumping or flipping away after the shot.
  Formidable thinks longest and fires exactly what it tried; the lower
  levels think less and their aim wanders. With nothing to hit it digs
  toward buried enemies or sends a digger.
- **Land.** Grown from the seed, **Forts**, or **Painted**. **Forts** is a
  tower for each team standing out of the sea, with open water between
  them, so nobody can walk over and it is all aiming. Each tower has a low
  wall at both edges of its roof to duck behind, and a room inside with a
  window toward the enemy; the moles start spread over their own tower.
  For grown land and Forts, the picture under the choice is the land the
  next match is played on, mirrored when **Mirrored** is on; **Regenerate**
  grows a different one until you like it. Play again and a rematch keep
  it; a new visit grows a new one.
  **Painted**: **Paint…** opens a painter
  with a brush, an eraser, lines, rectangles, ellipses and a fill, a mirror
  for fair maps, and undo. Start from a grown hill, a blank sky, flat
  ground or a saved land. **Save** keeps a land by name in this browser
  (up to 40), and the painter's list opens, renames, copies and deletes
  them; **Download** and **Import** move one between browsers as a file.
  **Saved…** beside the Land choice picks one for the next match.
  **Mirrored** (under Land, or **Mirrored land** in **Settings, Advanced
  rules**) grows the land (hills or forts) with its right half the left half turned round,
  and scatters the moles in mirrored pairs: each team's moles are the
  other's turned round, kin and all, so both sides start with exactly the
  same layout. Four teams pair off (first with second, third with fourth);
  with three, the third team's moles are their own mirror. Painted land is
  played as painted, but a land painted with the painter's mirror gets
  mirrored places too. Moles placed by hand go where they are put.
- **To win.** Beside the counts on the home screen (and in **Settings,
  Advanced rules**). Whatever is chosen, the last team with moles left
  wins.
  - **Last standing**: that alone.
  - **Hold the Hill**: a glowing patch with a flag is marked on the ground
    near the middle at the start, and stays there whatever is blown away
    under it. A team alone on it as a turn ends scores a point (in
    free-for-all, every five seconds), and five points win. The flag and
    the glow take the colour of the team holding it.
  - **Truffle hunt**: five truffles are buried in the land, deep enough
    that no mole can reach one without blasting or digging it free. They
    glow through the earth, so everybody knows where to dig. A mole that
    reaches one claims it for its team; one whose ground is blown away
    drops, and the sea takes one that falls in. When none are left, the
    team with the most wins.
  - **Guard the Queen**: each team's first mole is its Queen, with a crown
    and 200 health. Lose her and the team is out, whoever else is left.
  The number of hill points, truffles and the Queen's health are in
  Advanced rules; the scores show beside the team bars.
- **Sudden death.** **Sudden death after** (in **Settings, Advanced
  rules**; off unless set) a number of turns, the sea rises a step (30 px
  to start with) at the end of every turn, and whoever it reaches drowns,
  so a match cannot drag on. In free-for-all it starts after a number of
  seconds and rises every ten. A banner says when it begins.
- **Supply drops.** With **Supply drops** set (a chance per turn, off
  unless set), a crate may parachute in over the land as a turn begins
  (in free-for-all, as the wind changes). The first mole to touch it, of
  any team, takes it: 25 health (a red cross on the box), or one more
  round of a weapon the match rations (its icon on the box). The sea sinks
  a crate; a blast that takes the ground from under one lets it drift down
  again.

**Settings** has three pages. **Controls**: a controller's buttons, then
every key; click one to change it.
**Advanced rules**: nearly every number the
game plays by, from the pause between turns, walking speed and jump height
to each weapon's rounds, damage and crater size. At its top are
**presets**, a whole set of rules in one click: Standard, Quick match,
Forts, Hold the Hill, Truffle hunt, Guard the Queen, Fair fight, Sudden death, Supply drops, Low gravity, Gale, Shotguns
only and One mole each. A preset is every rule at its default but its own
few, and keeps the mode, the number of teams and placing; the one the
rules match now is marked. **Display**: the view
(side on, or 3D in third or first person; see below), a frame rate
cap of 60, 90 or 120 a second (120 by default; a screen shows no more than
its own refresh rate). Moles and shots move smoothly between the game's 60
steps a second at any rate. And the volume, 20% to start with while the
game is being tested (M still mutes it in a match). Settings are kept in
the browser. The keys below
are the defaults.

The battlefield fills the window whatever its shape: the whole hill fits in,
and the sky, the far hills and the sea carry on past its edges.

| Key | Does |
|---|---|
| ← → | walk |
| ↑ ↓ | aim — tap for fine steps, hold to sweep |
| Space | hold to wind up a throw, release to let go; press to fire the shotgun |
| Enter | jump forward |
| Backspace | backflip, high and backwards |
| Q W E R T Y U I O P, [ ] | choose a weapon (before you use it this turn): the top letter row in the weapon bar's order, or step through them |
| 1–5 | the grenade's or cluster's fuse, in seconds; it stays as set until you change it |
| Tab | free-for-all: control your next mole |
| M | mute |
| Esc | pause |

Free-for-all on one keyboard:

| | Left player | Right player |
|---|---|---|
| walk, aim | A D, W S | ← →, ↑ ↓ |
| fire (hold to wind up) | Space | Enter |
| jump, backflip | F, R | Right Shift, / |
| next mole | Tab | . |
| weapon | 1–9, Q E | Numpad 1–9, , |

The Zombie Bomb, tenth in the bar, has no number here: step to it, or
give it a key in Settings → Controls.

The letter row is the left player's walking and aiming here, so the
weapons stay on the numbers, and the fuse keys are free to give in
Settings → Controls.

With a controller (a gamepad, or a handheld's own buttons):

| | |
|---|---|
| D-pad or left stick | walk, aim |
| A or right trigger | fire (hold to wind up) |
| B, Y | jump, backflip |
| X | next mole |
| LB, RB | previous, next weapon |
| right stick up, down | zoom |
| Select | change view |
| Start | pause, resume |

Every one but Start can be changed in Settings → Controls: choose a cell,
then press the button or push the stick that should do it. What you choose
is kept per controller. The first controller to press a button is
Controller 1 and the next Controller 2: taking turns and online either
plays, and in a free-for-all on one screen they are the left and right
players. The menus work by controller too: the d-pad moves, A presses, B
goes back. Picking a weapon by its own key and setting a fuse are the
keyboard's.

For everyone, in any mode:

| Key or mouse | Does |
|---|---|
| mouse wheel, pinch | zoom in and out about the pointer |
| drag (any button), two fingers | pan |
| + − | zoom in and out |
| 0 | back to the whole hill |
| V | change the view: side on, third person, first person |
| F11, or the corner button | fullscreen |
| F2 | frame rate counter (remembered) |
| F3 | network stats, online |

Zoomed in, the camera follows the shot in the air or your mole, until you pan
it yourself; it picks up again a few seconds later.

### The 3D views

**V** goes round three views of the same match, and so does Settings →
Display, which remembers the one you leave it on. Nothing about the match
changes with the view (online, each player picks their own), so you can
switch in the middle of a shot.

- **Side on (2D)**: the flat picture, as above.
- **Third person (3D)**: the hill stands up as a slab of land in the sea, and
  the camera sits behind and to one side of the mole in control, looking the
  way it faces. It follows a shot in flight and stays on the blast. The wheel
  (or + and −, or a pinch) moves it in and out, a drag swings it round, and 0
  puts it back. A ring shows where the mole is aiming, and dots along the aim
  show the power as it builds.
- **First person (3D)**: out of the eyes of the mole in control, whoever's
  turn it is. The crosshair is the aim and the bar under it the power. Once
  the shot is away and the scramble is over, the camera steps back out to
  watch what happens, and goes into the next mole's eyes when its turn starts. The
  match is still played on a flat plane, so every other mole is straight
  ahead or straight behind: turn round with left and right. A mole hidden
  behind a hill keeps its name, faintly.

In a free-for-all the camera keeps to the mole you are playing rather than
following shots, since nothing stops while you look away. At one keyboard,
where two people play at once, both 3D views stand back and square to the
land to keep both players' moles on screen, each with its own marker and aim.

Placing moles in a 3D view, the camera stands back to show the whole land
so that any spot can be clicked. The 3D views need WebGL; where a browser
has none the game says so and stays side on. Their code (three.js) is only
downloaded the first time a 3D view is chosen.

Taking turns, once a shot is away you have three seconds to scramble clear;
then everything has to lie still before the next turn. Getting hurt ends your
turn. Water is fatal, and so is running out of health — a fallen mole goes
off with a small bang of its own. (All of these are settings.)

### The weapons

| Weapon | Ammo | |
|---|---|---|
| Rocket | unlimited | flies with the wind, bursts on contact |
| Grenade | unlimited | bounces, bursts after three seconds |
| Cluster | 3 a match | a grenade that scatters five bomblets |
| Shotgun | unlimited | two instant shots per turn (per reload in free-for-all), straight along the aim |
| Digger | 2 a match | tunnels slowly (ten pixels a second) along the aim, a stretch each turn. When it breaks out into open air (a cave, a crater, the sky) it drops through, digs on for a second and a half where it lands, and bursts like a cluster bomb, scattering four bomblets. A drop long enough to hurt a mole sets it off as it lands; so does a mole, or reaching the end of its range. In free-for-all it never stops |
| Shield | 1 a match | cuts blast and shot damage to 15% for three of your team's turns (30 s in free-for-all). Falls and water still count. Raising it does not use your turn |
| Roller | 2 a match | set down at your feet, it rolls the way you face at a steady speed: up small steps, back off walls, over edges. **Press fire again to set it off**, or it goes off by itself after ten seconds. The countdown and its blinking lamp show how long is left; the water puts it out. Taking turns, the next turn waits for it |
| Molotov | 2 a match | breaks on whatever it touches into fourteen flames that spread about 230 px wide on flat ground, settle and burn for three turns, the one it is thrown in included. Each flame scorches a mole that touches it for 6, at most once a turn, and the mole hops out. Water puts flames out |
| Poison | 2 a match | a small burst, and a green cloud that lasts three turns, the one it is thrown in included, and drifts with the wind. At the end of every turn each mole in it loses 20 health. The cloud shows the turns it has left |
| Zombie Bomb | 1 a match | bursts on whatever it touches and turns the mole it hit (or the nearest within a short reach) into a zombie, green with its paws out. Nobody controls a zombie and it takes no turns: it walks towards the nearest mole it can reach along the ground, down off ledges included, and goes off with a grenade-sized blast when it touches one. If it stands still for a second (walled in, or nobody to reach) it goes off where it is, and it goes off after fifteen seconds whatever happens. So the mole it turns is lost, and often takes another with it. Taking turns, the next turn waits for it |

A blast hurts every mole in reach, less the further it is from them: full
damage to a mole it goes off against, down to nothing at one and a half
times its size. A shot that bursts on a mole itself (a direct hit) does a
quarter more to that mole, so a rocket does 58 there and 46 beside it.
However many blasts go off at once, they never throw a mole harder than one
blast at point blank could.

Rounds, damage and crater size are per weapon under **Settings, Advanced
rules**, and so are **Knockback** and **Direct hit** (the share a direct hit
does, 125% unless changed).

## Play online

Online play needs the relay, a small .NET server that pairs two players and
passes their inputs back and forth. It never runs the game: each browser runs
the whole simulation and only the keys pressed cross the wire, so the two
machines agree because they compute the same thing, not because a server
tells them. It needs the .NET 10 SDK.

**On one machine, to try it** — two browser windows side by side:

```bash
npm run build
```

```bash
npm run serve
```

Open <http://localhost:5123> twice. In one choose **Host online**, in
the other **Join online**. The joiner plays by the host's rules, teams
and land. With three or four teams the host plays teams 1 and 3 and the
joiner 2 and 4. (`npm run dev` works too while the relay is
running: Vite passes the WebSocket through to it.)

**On your home network** — the same, with the server listening beyond this
machine:

```bash
npm run serve:lan
```

The other player opens `http://<this machine's address>:5123`. Windows asks
once whether to let the server through the firewall; allow it on private
networks.

**Over the internet**, the relay has to run somewhere both players can reach
— a small cloud host, or a port forwarded on your router to 5123. The game
finds the relay beside the page it was served from, so whoever hosts the page
hosts the relay too, and nothing in the game needs changing.

A **private** lobby stays out of the public list and gives a four-letter code
to read out; the other player types it into **Join**.

**A direct connection.** In a game joined by code, the two browsers also try
to connect to each other directly, through GameBase's `@ccllc/coop/direct`.
Every input still goes through the relay as well, and whichever copy arrives
first is the one played, so the lag can only go down; when no direct path can
be made, the game plays through the relay as before. F3 shows which path is
in use (`direct`, or `relay` and why).

It shares each player's IP address with the other, and with Cloudflare's STUN
server (`stun.cloudflare.com`), which the browsers ask for their public
addresses. So it happens only when **both** players allow it: **Settings →
Display → Online → Direct connection** is *Games joined by code* (the
default), *Every online game* or *Never*. Nothing that reveals an address is
made before both have said yes. It needs a relay from GameBase 2.0.56 or
later, which passes on the browsers' negotiation; an older one keeps every
game on the relay.

## How it is built

| | |
|---|---|
| `src/sim/` | the simulation: terrain, moles, weapons, turns and free-for-all. Deterministic — no clock, no `Math.random`, no `Math.sin` — so both machines compute the same match from the same seed and inputs |
| `src/render/` | everything you see and hear. Reads the simulation, never changes it |
| `src/render/three/` | the 3D views, in three.js: the same state drawn as a slab of land, with a camera behind the mole or in its eyes. Loaded on demand |
| `src/net/session.ts` | GameBase's co-op session with rollback: your own keys act at once, the other player's are predicted, and a wrong guess is rewound and replayed invisibly |
| `src/sim/rules.ts` | every setting, with its range and default; the Advanced rules page is built from it |
| `src/cpu/` | the CPU player: it rehearses shots in a copy of the match (the simulation being deterministic, a rehearsal is exactly what will happen), scores each, and plays the best. It thinks in a worker (`src/cpu-worker.ts`) |
| `src/setup.ts` | what one match is built from — rules, teams, land — and what travels to the other player |
| `src/main.ts`, `src/ui/`, `src/controls.ts`, `src/pad.ts` | the page, menus, settings, land painter, lobby, keyboard and controllers |
| `host/` | the relay server, compiled from the GameBase clone |
| `tests/` | the simulation against itself, the CPU, and two players over simulated bad links |
| `demos/` | the GameBase feature demos this project started with, still runnable |

The ground is a bitmap, one byte a pixel, so any explosion can remove any
part of it — tunnels and overhangs included. Rollback saves the whole match
every tick; the ground is shared between saves and only copied when a crater
is dug, which keeps a save at about ten microseconds.

## Commands

| | |
|---|---|
| `npm run dev` | the game, with hot reload |
| `npm test` | the simulation tests and the two-player network tests |
| `npm run build` | typecheck and build into `host/wwwroot` |
| `npm run serve` | the built game and the relay on <http://localhost:5123> |
| `npm run serve:lan` | the same, reachable from other machines |

## Where it is published

An Azure App Service, `burrow-brawl` in `max12charact_group`, on the
`max12charact-servplan` B1 plan the other .NET games share: Linux,
`DOTNETCORE|10.0`, HTTPS only, WebSockets and Always On switched on (the
relay keeps matches in memory, so an app that unloads when idle would drop
them), started with `dotnet Host.dll`. `/health/relay` shows the relay's
counters, and its log is on (`az webapp log tail -g max12charact_group -n
burrow-brawl`).

There is no pipeline, because the build needs the GameBase clone beside this
folder. To publish again, from this folder:

1. `npm run build` and `npm test`.
2. `dotnet publish host -c Release -o <payload folder>`. The build put the
   game in `host/wwwroot`, so it rides along.
3. Zip the *contents* of that folder with forward-slash paths (Linux reads
   the zip): Python's `zipfile`, or `tar.exe -a -cf payload.zip -C <payload
   folder> *` from `System32`, not GNU tar.
4. `az webapp deploy -g max12charact_group -n burrow-brawl --type zip
   --src-path payload.zip --clean true --restart true`.
5. Check <https://burrow-brawl.azurewebsites.net/health/relay> answers.

Players on an older tab must reload after a deploy that moves
`RULES_VERSION`, or the two builds will not pair.

## GameBase is linked, not copied

`package.json` points at `../GameBase/GameBase/packages/*`, and
`host/Host.csproj` compiles the relay from the same folder.

- **Keep the clone where it is.** The paths are relative, so this folder and
  the clone can move together. If they come apart, correct the `file:` paths
  in `package.json` and the `Compile Include` in `host/Host.csproj`, then run
  `npm install` again.
- **Update by pulling there.** `git pull` in the clone and this project is on
  the new code.
- **`@ccllc/coop` and `@ccllc/coop-testkit` are compiled.** In the clone, run
  `npm run setup:clone` after every pull.
- **Another machine needs the same layout**, or the package feed.
  `docs/GAMEMAKER.md` in the clone says how to move to the feed.

`builder-selection.json` records what GameMaker was asked for, and
`AGENTS.md` is the guide for an agent working on this project.

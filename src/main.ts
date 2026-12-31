/// <reference types="vite/client" />
// THE GAME SHELL: the page, the loop, and which match is on screen.
//
// Three modes, and the loop asks which one it is in every frame:
//
//   menu     — the title screen first (src/ui/title.ts), then the menu card
//              over a still battlefield. Nothing steps.
//   hotseat  — two players, one keyboard. This file steps the simulation on a
//              fixed timestep (createLoop). Taking turns, the same keys go to
//              both seats and the simulation obeys only the team whose turn it
//              is; in a free-for-all the keyboard is split, one half a seat.
//              A team the CPU plays (the menu's Teams window) takes its own turns: the
//              pilot (src/cpu/pilot.ts) feeds its seat, and nobody the other.
//   online   — GameBase's lockstep session owns the clock (src/net/session.ts).
//              The loop only pumps it, and the local accumulator steps nothing.
//
// The simulation decides what happens (src/sim); the renderer shows it
// (src/render). This file decides neither: it builds matches, carries keys in
// and events out, and puts the right overlay up. Who won and whose turn it is
// are read from the state, never inferred from events.
//
// A match is built from a MatchSetup (src/setup.ts): the saved rules, teams
// and painted land (src/ui/store.ts) at this keyboard, and the host's online,
// which the joiner plays too. Its teams become the current theme
// (src/theme.ts setTeams) before anything of it is drawn.

import { createLoop } from '@ccllc/arcade/core'
import { createFrameCap, createPadNav } from '@ccllc/arcade/platform'
import { mintSeed } from '@ccllc/coop/determinism'
import { createControls, keyLabel, weaponAction, type WeaponSelection } from './controls.js'
import { createPads } from './pad.js'
import { CPU_PERSON, createPilot } from './cpu/index.js'
import { createSession } from './net/session.js'
import { VIEW_MODES, type ViewInfo } from './render/api.js'
import { createRenderer } from './render/renderer.js'
import { buildMatch, defaultSetup, teamsInPlay, type MatchSetup, type TeamSetup } from './setup.js'
import { MODE_FREE, PHASE_PLACE, TPS, WINNER_DRAW, drainEvents, isFinished, seatOf, step, type State } from './sim/index.js'
import { setTeams, teamTheme, teamThemes } from './theme.js'
import { part } from './ui/dom.js'
import { createMenu } from './ui/menu.js'
import { createNetReadout } from './ui/netReadout.js'
import { createOverlays } from './ui/overlays.js'
import { createTitle } from './ui/title.js'
import { createScreen } from './ui/screen.js'
import { createSettings } from './ui/settings.js'
import { VIEW_LABELS } from './ui/settingsDisplay.js'
import { createSettingsStore } from './ui/store.js'
import { createWeaponBar } from './ui/weaponBar.js'
import { createBrowserThinker } from './ui/cpuThinker.js'

type Mode = 'menu' | 'hotseat' | 'online'

/** Every team shares this screen. Built when a match starts: the names are the players', and the CPU's say so. */
function hotseatView(players: readonly number[] = []): ViewInfo {
  return {
    localSeat: null,
    online: false,
    teamNames: teamThemes().map((team, index) => ((players[index] ?? CPU_PERSON) !== CPU_PERSON ? `${team.name} (CPU)` : team.name)),
  }
}

/** This screen plays `seat`: its teams say so. */
function onlineView(seat: number): ViewInfo {
  return {
    localSeat: seat,
    online: true,
    teamNames: teamThemes().map((team, index) => (seatOf(index) === seat ? `${team.name} (you)` : team.name)),
  }
}

/**
 * The team colours, from src/theme.ts into CSS, so the menus wear exactly
 * what the canvas does and there is one palette to change. All four slots,
 * whatever the match uses.
 */
function paintTeams(root: HTMLElement): void {
  teamThemes().forEach((team, index) => {
    root.style.setProperty(`--team-${index}`, team.color)
    root.style.setProperty(`--team-${index}-dark`, team.dark)
    root.style.setProperty(`--team-${index}-light`, team.light)
  })
}

/** "A", "A and B", "A, B and C". */
function listNames(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? ''
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
}

/** One press of + or −: a quarter closer, or back out by as much. */
const ZOOM_STEP = 1.25

const sentence = (text: string): string => (text ? text.charAt(0).toUpperCase() + text.slice(1) : text)

function startGame(doc: Document): void {
  const win = doc.defaultView ?? window
  const page = doc.documentElement

  // What a match is played with: saved in this browser, changed in the menus.
  // A complaint about saving can come before the menus exist (a browser that
  // keeps nothing says so at once); it waits for them.
  let early: string[] | null = []
  const store = createSettingsStore((message) => (early ? early.push(message) : reportError(message)))

  /** Make `teams` the current ones, on the canvas and in the menus. */
  function wearTeams(teams: readonly TeamSetup[]): void {
    setTeams(teams)
    paintTeams(page)
  }
  wearTeams(store.teams)

  const arena = part(doc, '#arena', HTMLElement)
  const titleRoot = part(doc, '#title', HTMLElement)
  const menuRoot = part(doc, '#menu', HTMLElement)
  const pauseRoot = part(doc, '#pause', HTMLElement)
  const overRoot = part(doc, '#over', HTMLElement)
  const noticeRoot = part(doc, '#notice', HTMLElement)
  const settingsRoot = part(doc, '#settings', HTMLElement)

  const renderer = createRenderer({
    canvas: part(arena, '#arena-canvas', HTMLCanvasElement),
    hud: part(arena, '#hud', HTMLElement),
    notice: (text) => overlays.toast(text),
  })

  let mode: Mode = 'menu'
  // What the renderer draws. Before the first match it is a match nobody is
  // playing, so the menu sits over a landscape rather than over nothing; after
  // one, the last match stays there, still, under the menu.
  let shown: State = buildMatch(mintSeed(), defaultSetup())
  let view: ViewInfo = hotseatView()
  /** What the hot-seat match on screen was built from, for Play again. */
  let hotSetup: MatchSetup | null = null
  /** Who plays each team in the hot-seat match on screen, fixed when it starts. */
  let hotPlayers: readonly number[] = []
  /** This screen's view for each seat online, rebuilt when a match is. */
  let onlineViews: ViewInfo[] = [onlineView(0), onlineView(1)]
  let hotPaused = false
  /** The hot-seat loop's last fixed step stepped the match: its alpha means something. */
  let hotStepping = false
  let overShown = false
  let desyncShown = false
  // Whose socket went, while a match is held open: the other player's, or
  // ours. GameBase reports both through `interrupted`; only the first comes
  // with the relay's hold time (`peer-dropped`), and our own reconnect comes
  // with none.
  let interrupted: 'peer' | 'self' | null = null

  const focusArena = (): void => arena.focus({ preventScroll: true })

  // The CPU, for the teams it plays here. Free-for-all and online: nobody's.
  const pilot = createPilot(() => hotPlayers, createBrowserThinker())

  // -- the pieces ------------------------------------------------------------

  const overlays = createOverlays(
    {
      pause: pauseRoot,
      over: overRoot,
      notice: noticeRoot,
      banner: part(arena, '#banner', HTMLElement),
      toast: part(arena, '#toast', HTMLElement),
    },
    {
      resume,
      leave: toMenu,
      again: playAgain,
      menu: toMenu,
      settings: (opener) => settings.show(opener, { inMatch: true }),
    },
  )

  // Controllers: what they play with is theirs to change, in Settings.
  const pads = createPads({ target: win })
  const settings = createSettings(settingsRoot, store, pads)

  /** A setting could not be kept: say so wherever the player is looking. */
  function reportError(message: string): void {
    if (settings.open) settings.status(message, true)
    if (mode === 'menu') menu.status(message, 'error')
    else overlays.toast(message)
  }

  const controls = createControls({
    target: win,
    live: () => mode !== 'menu' && !overlays.blocking && !settings.open,
    bindings: store.bindings,
    pads,
    selection: (player): WeaponSelection | null => {
      if (mode === 'menu') return null
      // Online the keys always act for this seat. At one keyboard, for the
      // team whose turn it is, or split in a free-for-all, each half for its own.
      const team = keysFor(player)
      if (team < 0) return null
      return { weapon: shown.weapon[team] ?? 0, ammo: shown.ammo[team] ?? [] }
    },
    onPause: pause,
    onMute: () => {
      renderer.muted = !renderer.muted
      overlays.toast(renderer.muted ? 'Sound off' : 'Sound on')
    },
    onNetStats: () => {
      const on = netReadout.toggle()
      overlays.toast(!on ? 'Net stats off' : mode === 'online' ? 'Net stats on' : 'Net stats show in online matches')
    },
    onZoom: (direction) => {
      if (direction === 0) renderer.camera.reset()
      else renderer.camera.zoomBy(direction > 0 ? ZOOM_STEP : 1 / ZOOM_STEP)
    },
    onView: () => {
      const next = VIEW_MODES[(VIEW_MODES.indexOf(store.view) + 1) % VIEW_MODES.length]!
      store.setView(next)
      overlays.toast(VIEW_LABELS[next])
    },
  })

  // The screens by controller, which is GameBase's createPadNav: the d-pad
  // or stick moves, A presses, B goes back, Start is Esc (pause, resume).
  // Whatever is on top is the screen; in a match with nothing over it there
  // is none, and the controller is the match's (src/pad.ts).
  createPadNav({
    screen: () => {
      if (!settingsRoot.hidden) return settingsRoot
      const modal = doc.querySelector('dialog[open]')
      if (modal) return modal
      for (const root of [noticeRoot, overRoot, pauseRoot, titleRoot, menuRoot]) if (!root.hidden) return root
      return null
    },
    // The title screen has one thing to do, and it listens for Enter.
    ownKeys: (screen) => screen === titleRoot,
    // A controller cell in Settings is asking for a button: it is not a click.
    suspended: () => settings.capturingPad,
  }).start()

  /** The team a player's keys act for: see `selection` above. -1 for nobody. */
  function keysFor(player: number): number {
    if (mode === 'online') {
      const seat = session.seat
      // A free-for-all is two teams, one a seat. Taking turns, the team whose
      // turn it is, if it is one of this seat's.
      if (shown.rules.mode === MODE_FREE) return seat
      const team = shown.activeTeam
      return team >= 0 && seatOf(team) === seat ? team : -1
    }
    if (controls.layout === 'split') return player
    return shown.activeTeam
  }

  /** Is a mole being placed by somebody at this screen (not the CPU, not the other machine)? */
  function placingHere(): boolean {
    if (mode === 'menu' || shown.phase !== PHASE_PLACE || overlays.blocking || settings.open) return false
    const team = shown.activeTeam
    if (mode === 'online') return seatOf(team) === session.seat
    return (hotPlayers[team] ?? CPU_PERSON) === CPU_PERSON
  }

  // Placing moles with the pointer: a click on the world (a press and release
  // that did not drag the view) puts the mole there, and while the mouse is
  // over the world the mole is shown landing under it.
  let pressX = 0
  let pressY = 0
  let pressed = false
  arena.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return
    pressed = true
    pressX = event.clientX
    pressY = event.clientY
  })
  arena.addEventListener('pointerup', (event) => {
    if (event.button !== 0 || !pressed) return
    pressed = false
    if (Math.hypot(event.clientX - pressX, event.clientY - pressY) > 6 || !placingHere()) return
    const point = renderer.worldAt(event.clientX, event.clientY)
    controls.place(point.x, point.y)
  })
  arena.addEventListener('pointercancel', () => {
    pressed = false
  })
  arena.addEventListener('pointermove', (event) => {
    renderer.placeHover(event.pointerType === 'mouse' && placingHere() ? renderer.worldAt(event.clientX, event.clientY) : null)
  })
  arena.addEventListener('pointerleave', () => renderer.placeHover(null))

  const screen = createScreen(
    doc,
    { fullscreenButton: part(doc, '#fullscreen', HTMLButtonElement), fps: part(arena, '#fps', HTMLElement) },
    {
      toast: (text) => overlays.toast(text),
      refocus: () => {
        if (mode !== 'menu' && !overlays.blocking && !settings.open) focusArena()
      },
    },
  )

  const session = createSession({
    renderer,
    // Online the keyboard is never split: one player, one seat.
    localInput: () => controls.sample()[0] ?? 0,
    view: (seat) => onlineViews[seat] ?? onlineViews[0]!,
    directLink: () => store.directLink,
    on: {
      status: (text, kind) => {
        menu.status(sentence(text), kind)
        // The relay's answer to `host` carries the code, and is announced here.
        menu.setCode(session.coop.hostedCode)
        if (mode === 'online') overlays.toast(sentence(text))
      },
      lobbies: (joinable, others) => menu.lobbies(joinable, others),
      match: (seat) => {
        const sim = session.sim
        // The joiner plays the host's teams: they came with the setup.
        wearTeams(session.setup?.teams ?? store.teams)
        onlineViews = [onlineView(0), onlineView(1)]
        if (sim) enterMatch('online', sim, onlineViews[seat] ?? onlineView(seat))
      },
      started: (seat) => {
        const setup = session.setup
        const mine = setup ? teamsInPlay(setup).filter((_, team) => seatOf(team) === seat).map((team) => team.name) : []
        overlays.toast(mine.length > 0 ? `You play ${listNames(mine)}. Good luck!` : 'Good luck!')
      },
      ended: (reason) => {
        const dropped = interrupted
        interrupted = null
        overlays.banner(null)
        // `left` is our own Leave or Menu, which has already moved on.
        if (reason === 'left') return
        if (mode === 'online') {
          // A match that silently stops is indistinguishable from one that
          // broke, so this is a dialog, not a toast.
          controls.release()
          settings.hide(false)
          overlays.hidePause()
          overlays.hideOver()
          overlays.showNotice({
            // The relay holds a seat on any socket close, a deliberate
            // leave included, so the other player leaving arrives as a drop
            // that was never resumed.
            title:
              reason === 'no-connection' || dropped === 'self'
                ? 'The connection was lost'
                : dropped === 'peer'
                  ? 'The other player did not come back'
                  : 'The other player left',
            detail: 'The match is over.',
            primary: { label: 'Back to menu', run: toMenu },
          })
        } else {
          // Still in the lobby. The session has already said why in `status`;
          // `no-connection` names the address it tried.
          menu.hostingStopped()
          if (reason === 'peer-gone') menu.status('Lost the connection to the server.', 'error')
        }
      },
      desync: (tick, detail, report) => {
        if (mode !== 'online' || desyncShown) return
        desyncShown = true
        // The flight recorder: @ccllc/coop/replay can find where it began.
        console.error(`Burrow Brawl: the two games diverged at tick ${tick} (${detail}).`, report)
        controls.release()
        settings.hide(false)
        overlays.showNotice({
          title: 'The two games no longer match',
          detail:
            `From tick ${tick} on, your screen and the other player's disagree (` +
            (detail === 'fingerprint' ? 'the game states differ' : 'a correction came too late to apply') +
            '). What you see may not be what they see.',
          primary: { label: 'Leave match', run: toMenu },
          secondary: {
            label: 'Keep playing',
            run: () => {
              overlays.hideNotice()
              focusArena()
            },
          },
        })
      },
      paused: (paused) => {
        if (mode !== 'online') return
        if (paused) {
          controls.release()
          overlays.showPause('Paused by the other player', 'Either of you can resume.')
        } else if (overlays.pauseOpen) {
          // Resumed from the other end: a settings dialog opened over the
          // pause goes with it, or it would sit over a running match.
          settings.hide(false)
          overlays.hidePause()
          overlays.toast('Play resumed')
          if (!overlays.blocking) focusArena()
        }
      },
      interrupted: (on, ms) => {
        interrupted = !on ? null : ms > 0 ? 'peer' : 'self'
        overlays.banner(
          interrupted === 'peer'
            ? `The other player dropped — holding their seat (up to ${Math.ceil(ms / 1000)} s)…`
            : interrupted === 'self'
              ? 'Connection lost — reconnecting…'
              : null,
        )
      },
    },
  })

  const menu = createMenu(menuRoot, store, {
    playHere: () => startHotseat(store.setup()),
    host: (choice) => session.host({ ...choice, setup: store.setup() }),
    cancelHost: () => session.cancel(),
    list: () => session.list(),
    join: (id) => session.join(id),
    joinByCode: (code) => session.joinByCode(code),
    leaveLobby: () => {
      if (!session.running) session.leave()
    },
    openSettings: (opener, tab) => settings.show(opener, { tab }),
    title: () => {
      menu.hide()
      title.show()
    },
  })

  renderer.volume = store.volume / 100
  renderer.view = store.view
  store.subscribe((what) => {
    if (what === 'display' && renderer.view !== store.view) renderer.view = store.view
    if (what === 'keys') controls.bindings = store.bindings
    if (what === 'display' && renderer.volume !== store.volume / 100) {
      renderer.volume = store.volume / 100
      // So the player hears what they chose.
      renderer.sampleSound()
    }
    // The menu wears the teams being chosen; a match keeps its own.
    if (what === 'teams' && mode === 'menu') wearTeams(store.teams)
  })

  /**
   * A weapon's key on a bar: the first key of it in the set that plays, read
   * live (the bar asks on every update), so a key rebound shows at once.
   */
  const weaponKey =
    (set: 'main' | 'right') =>
    (id: number): string => {
      const { bindings } = controls
      const keys = set === 'right' ? bindings.right : controls.layout === 'split' ? bindings.left : bindings.shared
      const code = keys[weaponAction(id)]?.[0]
      return code ? keyLabel(code) : '·'
    }
  const weaponBar = createWeaponBar(part(arena, '#weapon-bar', HTMLElement), { keyLabel: weaponKey('main') })
  // The right-hand player's, in a free-for-all at one keyboard.
  const weaponBarRight = createWeaponBar(part(arena, '#weapon-bar-right', HTMLElement), { keyLabel: weaponKey('right') })
  const netReadout = createNetReadout(part(arena, '#net-readout', HTMLElement))

  // Browsers start sound only from a gesture. Every button on every card
  // counts, so whichever one starts the first match has already unlocked it.
  const unlockAudio = (event: Event): void => {
    if (event.target instanceof Element && event.target.closest('button')) renderer.resumeAudio()
  }
  for (const root of [menuRoot, pauseRoot, overRoot, noticeRoot, settingsRoot]) root.addEventListener('click', unlockAudio)

  // -- matches -----------------------------------------------------------------

  function enterMatch(next: Mode, state: State, nextView: ViewInfo): void {
    mode = next
    shown = state
    view = nextView
    hotPaused = false
    overShown = false
    desyncShown = false
    overlays.hideAll()
    settings.hide(false)
    menu.hide()
    // Two people at one keyboard at once need a half each. Online, never.
    controls.layout = next === 'hotseat' && state.rules.mode === MODE_FREE ? 'split' : 'shared'
    controls.release()
    focusArena()
  }

  function startHotseat(setup: MatchSetup): void {
    // A lobby left open would start an online match on top of this one when
    // somebody joined it.
    session.leave()
    hotSetup = setup
    hotPlayers = setup.rules.mode === MODE_FREE ? [] : [...store.players]
    pilot.reset()
    const sim = buildMatch(mintSeed(), setup)
    wearTeams(setup.teams)
    renderer.reset()
    const hotView = hotseatView(hotPlayers)
    enterMatch('hotseat', sim, hotView)
    // Building a match reports its first turn.
    const opening = drainEvents(sim)
    if (opening.length > 0) renderer.handleEvents(opening, sim, hotView)
    // The 80 ms the terrain took to grow is not time the match owes.
    loop.reset()
  }

  /** One hot-seat tick. Events go straight to the renderer: nothing here rewinds. */
  function tickHotseat(): void {
    hotStepping = false
    if (mode !== 'hotseat' || hotPaused || overShown) return
    const sim = shown
    if (isFinished(sim)) return
    hotStepping = true
    const inputs = controls.sample()
    const cpu = pilot.drive(sim)
    if (cpu) {
      // The CPU's turn: its keys in its seat and nothing in the other, which
      // is exactly what it rehearsed against.
      const seats = [0, 0]
      seats[cpu.seat] = cpu.input
      step(sim, seats)
    } else {
      // Taking turns, one keyboard plays both teams: the same input in both
      // seats, of which the simulation obeys only the active team's. Split, a
      // half each.
      const left = inputs[0] ?? 0
      step(sim, [left, controls.layout === 'split' ? (inputs[1] ?? 0) : left])
    }
    renderer.capture(sim)
    const events = drainEvents(sim)
    if (events.length > 0) renderer.handleEvents(events, sim, view)
    if (isFinished(sim)) showGameOver()
  }

  function showGameOver(): void {
    overShown = true
    controls.release()
    const state = shown
    const winner = state.winner
    if (winner === WINNER_DRAW || winner < 0) {
      overlays.showOver({ title: 'Draw', color: null, detail: 'Nobody is left standing.' })
      return
    }
    const theme = teamTheme(winner)
    let standing = 0
    for (const critter of state.critters) if (critter.alive && critter.team === winner) standing += 1
    const moles = `${standing} mole${standing === 1 ? '' : 's'}`
    if (mode === 'online') {
      overlays.showOver({
        title: seatOf(winner) === session.seat ? 'You win!' : 'You lose',
        color: theme.color,
        detail: `${theme.name} holds the hill with ${moles} standing.`,
      })
    } else {
      overlays.showOver({ title: `${theme.name} wins!`, color: theme.color, detail: `${sentence(moles)} left standing.` })
    }
  }

  function pause(): void {
    if (mode === 'menu' || overShown) return
    controls.release()
    if (mode === 'hotseat') {
      hotPaused = true
      overlays.showPause('Paused', 'The hill will wait.')
    } else {
      // Travels to the other player, whose screen says who paused it.
      session.setPaused(true)
      overlays.showPause('Paused', 'The match is paused for both of you.')
    }
  }

  function resume(): void {
    overlays.hidePause()
    if (mode === 'hotseat') hotPaused = false
    else if (mode === 'online') session.setPaused(false)
    controls.release()
    if (!overlays.blocking && !settings.open) focusArena()
  }

  function playAgain(): void {
    if (mode === 'hotseat') {
      // A fresh seed, the same setup: rules, teams and land.
      startHotseat(hotSetup ?? store.setup())
    } else if (mode === 'online') {
      if (!session.running) {
        toMenu()
        return
      }
      // Either player may ask; the host mints the seed and both rebuild, which
      // arrives here as `match` and takes this card down.
      session.rematch()
      overlays.overWaiting('Starting a new match…')
    }
  }

  function toMenu(): void {
    pilot.reset()
    if (mode === 'online') session.leave()
    mode = 'menu'
    view = hotseatView()
    hotPaused = false
    interrupted = null
    overlays.hideAll()
    controls.release()
    menu.show('home')
  }

  // -- the frame ---------------------------------------------------------------

  /** Every animation frame, stepped or not. */
  function frame(now: number, loopAlpha: number): void {
    // Online, the session steps whatever ticks are due (re-simulation
    // included) and then plays what has settled. Not running, it does nothing.
    session.frame(now)
    pilot.frame()

    if (mode === 'online' && !overShown) {
      // Read from the state, and only once every tick stepped has settled: a
      // finish reached on a guess could still be rolled back.
      const sim = session.sim
      if (sim && isFinished(sim) && session.settled >= sim.tick - 1) showGameOver()
    }

    // Between ticks, how far on to draw the moles and shots. Paused or over,
    // the newest pose as it is.
    const alpha = mode === 'online' ? session.alpha : mode === 'hotseat' && hotStepping ? loopAlpha : 1
    renderer.draw(shown, view, now, alpha)
    screen.frame(now)
    const playing = mode !== 'menu' && !overShown ? shown : null
    weaponBar.update(playing, keysFor(0))
    weaponBarRight.update(controls.layout === 'split' ? playing : null, 1)
    netReadout.update(now, mode === 'online' ? session.coop : null, mode === 'online' ? session.direct : null)
  }

  // The loop's own accumulator steps only the hot-seat match. Online,
  // `tickHotseat` returns at once, so it banks nothing: the session's clock is
  // the only one running (GameBase docs/INTEGRATION.md, section 4).
  const frames = createFrameCap({
    cap: () => store.frameCap,
    requestFrame: (callback) => win.requestAnimationFrame(callback),
    cancelFrame: (handle) => win.cancelAnimationFrame(handle),
  })
  const loop = createLoop({
    fixedStep: 1 / TPS,
    update: tickHotseat,
    render: (_dt, alpha, context) => frame(context.timestamp, alpha),
    requestFrame: frames.request,
    cancelFrame: frames.cancel,
  })

  // In development only: `coop.lagMs = 150` from the console plays against a
  // link that behaves like one, which is the only way to meet the rollback
  // path on one machine.
  if (import.meta.env.DEV) Object.assign(win, { coop: session.coop })

  // The game opens on the title; its button puts the menu up, and the press
  // is the gesture that lets the sound start.
  const title = createTitle(titleRoot, {
    enter() {
      renderer.sampleSound()
      menu.show('home')
    },
    canReturn: () => mode === 'menu' && menu.atRest && !settings.open && !overlays.blocking,
    leaveMenu: () => menu.hide(),
  })
  title.show()
  // The menu's pictures load while the title is up, once the title's own have,
  // so the menu arrives whole.
  if (doc.readyState === 'complete') menu.preload()
  else win.addEventListener('load', () => menu.preload(), { once: true })
  for (const message of early) reportError(message)
  early = null
  loop.start()
}

startGame(document)

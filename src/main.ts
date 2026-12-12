/// <reference types="vite/client" />
// THE GAME SHELL: the page, the loop, and which match is on screen.
//
// Three modes, and the loop asks which one it is in every frame:
//
//   menu     — the title card over a still battlefield. Nothing steps.
//   hotseat  — two players, one keyboard. This file steps the simulation on a
//              fixed timestep (createLoop). Taking turns, the same keys go to
//              both seats and the simulation obeys only the team whose turn it
//              is; in a free-for-all the keyboard is split, one half a seat.
//   online   — GameBase's lockstep session owns the clock (src/net/session.ts).
//              The loop only pumps it, and the local accumulator steps nothing.
//
// The simulation decides what happens (src/sim); the renderer shows it
// (src/render). This file decides neither: it builds matches, carries keys in
// and events out, and puts the right overlay up. Who won and whose turn it is
// are read from the state, never inferred from events.

import { createLoop } from '@ccllc/arcade/core'
import { mintSeed } from '@ccllc/coop/determinism'
import { createControls, type WeaponSelection } from './controls.js'
import { createSession } from './net/session.js'
import type { ViewInfo } from './render/api.js'
import { createRenderer } from './render/renderer.js'
import {
  DEFAULT_RULES,
  MODE_FREE,
  TPS,
  WINNER_DRAW,
  createSim,
  drainEvents,
  isFinished,
  step,
  type Rules,
  type State,
} from './sim/index.js'
import { TEAMS, teamTheme } from './theme.js'
import { part } from './ui/dom.js'
import { createMenu } from './ui/menu.js'
import { createNetReadout } from './ui/netReadout.js'
import { createOverlays } from './ui/overlays.js'
import { createScreen } from './ui/screen.js'
import { createWeaponBar } from './ui/weaponBar.js'

type Mode = 'menu' | 'hotseat' | 'online'

const TEAM_NAMES: readonly string[] = TEAMS.map((team) => team.name)

/** Both teams share this screen. */
const HOTSEAT_VIEW: ViewInfo = { localTeam: null, online: false, teamNames: TEAM_NAMES }

/** One per seat, made once rather than every frame. */
const ONLINE_VIEWS: readonly ViewInfo[] = TEAMS.map((_, seat) => ({
  localTeam: seat,
  online: true,
  teamNames: TEAMS.map((team, index) => (index === seat ? `${team.name} (you)` : team.name)),
}))

const onlineView = (seat: number): ViewInfo => ONLINE_VIEWS[seat] ?? ONLINE_VIEWS[0]!

/**
 * The team colours, from src/theme.ts into CSS, so the menus wear exactly
 * what the canvas does and there is one palette to change.
 */
function paintTeams(root: HTMLElement): void {
  TEAMS.forEach((team, index) => {
    root.style.setProperty(`--team-${index}`, team.color)
    root.style.setProperty(`--team-${index}-dark`, team.dark)
    root.style.setProperty(`--team-${index}-light`, team.light)
  })
}

/** One press of + or −: a quarter closer, or back out by as much. */
const ZOOM_STEP = 1.25

const sentence = (text: string): string => (text ? text.charAt(0).toUpperCase() + text.slice(1) : text)

function startGame(doc: Document): void {
  const win = doc.defaultView ?? window
  paintTeams(doc.documentElement)

  const arena = part(doc, '#arena', HTMLElement)
  const menuRoot = part(doc, '#menu', HTMLElement)
  const pauseRoot = part(doc, '#pause', HTMLElement)
  const overRoot = part(doc, '#over', HTMLElement)
  const noticeRoot = part(doc, '#notice', HTMLElement)

  const renderer = createRenderer({
    canvas: part(arena, '#arena-canvas', HTMLCanvasElement),
    hud: part(arena, '#hud', HTMLElement),
  })

  let mode: Mode = 'menu'
  // What the renderer draws. Before the first match it is a match nobody is
  // playing, so the menu sits over a landscape rather than over nothing; after
  // one, the last match stays there, still, under the menu.
  let shown: State = createSim(mintSeed(), DEFAULT_RULES)
  let view: ViewInfo = HOTSEAT_VIEW
  let hotPaused = false
  let overShown = false
  let desyncShown = false
  // Whose socket went, while a match is held open: the other player's, or
  // ours. GameBase reports both through `interrupted`; only the first comes
  // with the relay's hold time (`peer-dropped`), and our own reconnect comes
  // with none.
  let interrupted: 'peer' | 'self' | null = null

  const focusArena = (): void => arena.focus({ preventScroll: true })

  // -- the pieces ------------------------------------------------------------

  const overlays = createOverlays(
    {
      pause: pauseRoot,
      over: overRoot,
      notice: noticeRoot,
      banner: part(arena, '#banner', HTMLElement),
      toast: part(arena, '#toast', HTMLElement),
    },
    { resume, leave: toMenu, again: playAgain, menu: toMenu },
  )

  const controls = createControls({
    target: win,
    live: () => mode !== 'menu' && !overlays.blocking,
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
  })

  /** The team a player's keys act for: see `selection` above. -1 for nobody. */
  function keysFor(player: number): number {
    if (mode === 'online') return session.seat
    if (controls.layout === 'split') return player
    return shown.activeTeam
  }

  const screen = createScreen(
    doc,
    { fullscreenButton: part(doc, '#fullscreen', HTMLButtonElement), fps: part(arena, '#fps', HTMLElement) },
    {
      toast: (text) => overlays.toast(text),
      refocus: () => {
        if (mode !== 'menu' && !overlays.blocking) focusArena()
      },
    },
  )

  const session = createSession({
    renderer,
    // Online the keyboard is never split: one player, one seat.
    localInput: () => controls.sample()[0] ?? 0,
    view: onlineView,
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
        if (sim) enterMatch('online', sim, onlineView(seat))
      },
      started: (seat) => overlays.toast(`You are ${teamTheme(seat).name}. Good luck!`),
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

  const menu = createMenu(menuRoot, {
    playHere: (rules) => startHotseat(rules),
    host: (choice) => session.host(choice),
    cancelHost: () => session.cancel(),
    list: () => session.list(),
    join: (id) => session.join(id),
    joinByCode: (code) => session.joinByCode(code),
    leaveLobby: () => {
      if (!session.running) session.leave()
    },
  })

  const weaponBar = createWeaponBar(part(arena, '#weapon-bar', HTMLElement))
  // The right-hand player's, in a free-for-all at one keyboard.
  const weaponBarRight = createWeaponBar(part(arena, '#weapon-bar-right', HTMLElement), {
    keyLabel: (id) => `Num${id + 1}`,
  })
  const netReadout = createNetReadout(part(arena, '#net-readout', HTMLElement))

  // Browsers start sound only from a gesture. Every button on every card
  // counts, so whichever one starts the first match has already unlocked it.
  const unlockAudio = (event: Event): void => {
    if (event.target instanceof Element && event.target.closest('button')) renderer.resumeAudio()
  }
  for (const root of [menuRoot, pauseRoot, overRoot, noticeRoot]) root.addEventListener('click', unlockAudio)

  // -- matches -----------------------------------------------------------------

  function enterMatch(next: Mode, state: State, nextView: ViewInfo): void {
    mode = next
    shown = state
    view = nextView
    hotPaused = false
    overShown = false
    desyncShown = false
    overlays.hideAll()
    menu.hide()
    // Two people at one keyboard at once need a half each. Online, never.
    controls.layout = next === 'hotseat' && state.rules.mode === MODE_FREE ? 'split' : 'shared'
    controls.release()
    focusArena()
  }

  function startHotseat(rules: Rules): void {
    // A lobby left open would start an online match on top of this one when
    // somebody joined it.
    session.leave()
    const sim = createSim(mintSeed(), rules)
    renderer.reset()
    enterMatch('hotseat', sim, HOTSEAT_VIEW)
    // Building a match reports its first turn.
    const opening = drainEvents(sim)
    if (opening.length > 0) renderer.handleEvents(opening, sim, HOTSEAT_VIEW)
    // The 80 ms the terrain took to grow is not time the match owes.
    loop.reset()
  }

  /** One hot-seat tick. Events go straight to the renderer: nothing here rewinds. */
  function tickHotseat(): void {
    if (mode !== 'hotseat' || hotPaused || overShown) return
    const sim = shown
    if (isFinished(sim)) return
    const inputs = controls.sample()
    // Taking turns, one keyboard plays both teams: the same input in both
    // seats, of which the simulation obeys only the active team's. Split, a
    // half each.
    const left = inputs[0] ?? 0
    step(sim, [left, controls.layout === 'split' ? (inputs[1] ?? 0) : left])
    const events = drainEvents(sim)
    if (events.length > 0) renderer.handleEvents(events, sim, HOTSEAT_VIEW)
    if (isFinished(sim)) showGameOver()
  }

  function showGameOver(): void {
    overShown = true
    controls.release()
    const state = shown
    const winner = state.winner
    const theme = TEAMS[winner]
    if (winner === WINNER_DRAW || !theme) {
      overlays.showOver({ title: 'Draw', color: null, detail: 'Nobody is left standing.' })
      return
    }
    let standing = 0
    for (const critter of state.critters) if (critter.alive && critter.team === winner) standing += 1
    const moles = `${standing} mole${standing === 1 ? '' : 's'}`
    if (mode === 'online') {
      overlays.showOver({
        title: winner === session.seat ? 'You win!' : 'You lose',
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
    if (!overlays.blocking) focusArena()
  }

  function playAgain(): void {
    if (mode === 'hotseat') {
      // A fresh landscape, the same rules.
      startHotseat(shown.rules)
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
    if (mode === 'online') session.leave()
    mode = 'menu'
    view = HOTSEAT_VIEW
    hotPaused = false
    interrupted = null
    overlays.hideAll()
    controls.release()
    menu.show('home')
  }

  // -- the frame ---------------------------------------------------------------

  /** Every animation frame, stepped or not. */
  function frame(now: number): void {
    // Online, the session steps whatever ticks are due (re-simulation
    // included) and then plays what has settled. Not running, it does nothing.
    session.frame(now)

    if (mode === 'online' && !overShown) {
      // Read from the state, and only once every tick stepped has settled: a
      // finish reached on a guess could still be rolled back.
      const sim = session.sim
      if (sim && isFinished(sim) && session.settled >= sim.tick - 1) showGameOver()
    }

    renderer.draw(shown, view, now)
    screen.frame(now)
    const playing = mode !== 'menu' && !overShown ? shown : null
    weaponBar.update(playing, keysFor(0))
    weaponBarRight.update(controls.layout === 'split' ? playing : null, 1)
    netReadout.update(now, mode === 'online' ? session.coop : null)
  }

  // The loop's own accumulator steps only the hot-seat match. Online,
  // `tickHotseat` returns at once, so it banks nothing: the session's clock is
  // the only one running (GameBase docs/INTEGRATION.md, section 4).
  const loop = createLoop({
    fixedStep: 1 / TPS,
    update: tickHotseat,
    render: (_dt, _alpha, context) => frame(context.timestamp),
  })

  // In development only: `coop.lagMs = 150` from the console plays against a
  // link that behaves like one, which is the only way to meet the rollback
  // path on one machine.
  if (import.meta.env.DEV) Object.assign(win, { coop: session.coop })

  menu.show('home')
  loop.start()
}

startGame(document)

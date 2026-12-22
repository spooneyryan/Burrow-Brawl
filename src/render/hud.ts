// THE HUD: the screen-anchored readouts, as a document for @ccllc/arcade/hud.
//
//   top-left / top-right   each team's total health, as a bar in its colour:
//                          the first seat's teams (1 and 3) on the left, the
//                          second seat's (2 and 4) on the right, side by side
//                          and a little slimmer once there are more than two,
//                          so every team reads at a glance. The
//                          team whose turn it is wears a ring in its colour.
//                          With kin (`Rules.kin`) the bar is the playing
//                          moles' health, and a slimmer one beside it counts
//                          the team's kin left. With a goal that scores
//                          (Hold the Hill, Truffle hunt) a number beside
//                          it: hill points of those that win, or truffles
//   top-centre             one panel: seconds left in the turn (or the
//                          retreat; blank in free-for-all, which has no
//                          turns), and under it the wind as a word, an
//                          arrow and a two-sided bar
//   bottom-left            a team's weapon (with its icon) and its
//                          ammunition: taking turns, the active team's; in
//                          free-for-all online, this player's; in free-for-all
//                          at one keyboard, hidden, because a tag under each
//                          mole says it. Beside them, for a grenade or a
//                          cluster, the fuse it will be thrown with
//
// Bottom-centre and bottom-right are left empty on purpose: the shell keeps
// its weapon bar and its network readout there, anchored to the window.
//
// The wind is signed and a HUD bar fills one way, so it is two bars back to
// back with the left one mirrored by the document's own CSS — the escape
// hatch the hud module publishes its hooks for. Team colours come from
// theme.ts into that same CSS, so the HUD cannot drift from the canvas; a
// change of team count, name or colour builds a new document. The weapon
// icons are data: images in the same CSS, chosen by an attribute on the root.
//
// Layout is in WORLD units. The HUD is mounted into a frame scaled as the
// world is, and as big as the whole window in those units (1600 x 900 in a
// 16:9 window, wider or taller in another): the readouts sit in the window's
// corners, over the world or the sky and sea drawn around it, and grow and
// shrink with the world.

import { mountHud, normalizeHud, type HudDefinition, type HudView } from '@ccllc/arcade/hud'
import type { Display, Viewport } from '@ccllc/arcade/platform'
import {
  GOAL_HILL,
  GOAL_QUEEN,
  GOAL_TRUFFLES,
  MAX_TEAMS,
  MODE_FREE,
  PHASE_FREE,
  PHASE_PLACE,
  PHASE_RETREAT,
  PHASE_TURN,
  TPS,
  WEAPONS,
  WIND_MAX,
  WORLD_H,
  WORLD_W,
  isKin,
  seatOf,
  settableFuse,
  type State,
} from '../sim/index.js'
import { teamTheme } from '../theme.js'
import type { ViewInfo } from './api.js'
import { FONT_STACK } from './canvas-util.js'
import { weaponIconUrl } from './weapon-icons.js'

const teamField = (team: number): string => `team-${team}`
const kinField = (team: number): string => `kin-${team}`
const scoreField = (team: number): string => `score-${team}`
/** Set on the HUD's root while the weapon readout is hidden. */
const NO_WEAPON = 'data-no-weapon'
/** The weapon shown, by id, for its icon. */
const WEAPON_ATTR = 'data-weapon'
/** Set while the weapon shown has no fuse to set. */
const NO_FUSE = 'data-no-fuse'
/** Set while the weapon shown has no rounds left. */
const EMPTY_ATTR = 'data-empty'
/** The team whose turn it is, for its ring. */
const ACTIVE_ATTR = 'data-active'
/** The strongest wind any rules allow (RULE_FIELDS windMax). */
const WIND_LIMIT = 20

interface TeamLook {
  name: string
  color: string
  light: string
}

/** The score readout's label for a goal, or '' for a goal with no score. */
function scoreLabel(goal: number): string {
  return goal === GOAL_HILL ? 'Hill' : goal === GOAL_TRUFFLES ? 'Truffles' : ''
}

function buildHud(teams: readonly TeamLook[], kin: number, goal: number): HudDefinition {
  const count = teams.length
  const crowded = count > 2
  const teamCss: string[] = []
  const fields: object[] = []
  for (let team = 0; team < count; team += 1) {
    const look = teams[team]!
    const sel = `.hud-field[data-field="${teamField(team)}"]`
    const kinSel = `.hud-field[data-field="${kinField(team)}"]`
    const scoreSel = `.hud-field[data-field="${scoreField(team)}"]`
    teamCss.push(`${sel}, ${kinSel}, ${scoreSel} { --hud-accent: ${look.color}; --hud-label-color: ${look.light}; border-radius: 8px; }`)
    teamCss.push(`${kinSel} { --hud-bar-width: ${crowded ? 90 : 110}px; --hud-bar-height: ${crowded ? 6 : 8}px; }`)
    // The right-hand side's bars drain toward the screen edge, mirroring the left's.
    if (seatOf(team) === 1) teamCss.push(`${sel} .hud-bar, ${kinSel} .hud-bar { transform: scaleX(-1); }`)
    teamCss.push(`.hud[${ACTIVE_ATTR}="${team}"] ${sel} { box-shadow: 0 0 0 2px ${look.color}; }`)
  }
  const side = (seat: number): void => {
    for (let team = 0; team < count; team += 1) {
      if (seatOf(team) !== seat) continue
      fields.push({
        id: teamField(team),
        kind: 'bar',
        label: teams[team]!.name,
        slot: seat === 0 ? 'top-left' : 'top-right',
        low: 0.25,
        readout: 'value',
      })
      if (scoreLabel(goal)) {
        fields.push({
          id: scoreField(team),
          kind: 'text',
          label: scoreLabel(goal),
          slot: seat === 0 ? 'top-left' : 'top-right',
          size: 'small',
          maxLength: 7,
        })
      }
      if (kin > 0) {
        fields.push({
          id: kinField(team),
          kind: 'bar',
          label: 'Kin',
          slot: seat === 0 ? 'top-left' : 'top-right',
          low: 0.34,
          readout: 'value',
        })
      }
    }
  }
  side(0)
  // No label: a big number in the middle of the top edge needs none.
  fields.push({ id: 'timer', kind: 'text', label: 'Time', showLabel: false, slot: 'top-center', size: 'large', maxLength: 3, placeholder: '–' })
  fields.push({ id: 'wind', kind: 'text', label: 'Wind', slot: 'top-center', size: 'small', maxLength: 8 })
  fields.push({ id: 'wind-left', kind: 'bar', label: '', showLabel: false, slot: 'top-center', full: WIND_MAX, low: 0 })
  fields.push({ id: 'wind-right', kind: 'bar', label: '', showLabel: false, slot: 'top-center', full: WIND_MAX, low: 0 })
  side(1)
  fields.push({ id: 'weapon', kind: 'text', label: 'Weapon', slot: 'bottom-left', maxLength: 16 })
  fields.push({ id: 'ammo', kind: 'text', label: 'Ammo', slot: 'bottom-left', maxLength: 4 })
  fields.push({ id: 'fuse', kind: 'text', label: 'Fuse', slot: 'bottom-left', maxLength: 6 })

  const iconCss = WEAPONS.map(
    (weapon) =>
      `.hud[${WEAPON_ATTR}="${weapon.id}"] .hud-field[data-field="weapon"] .hud-value::before { background-image: url("${weaponIconUrl(weapon.id)}"); }`,
  )

  return normalizeHud({
    id: 'burrow-brawl',
    name: 'Burrow Brawl',
    fields,
    style: {
      font: FONT_STACK,
      labelFont: FONT_STACK,
      size: 28,
      labelSize: crowded ? 12 : 14,
      color: '#fff8ec',
      labelColor: '#dbe6ef',
      accent: '#ffd166',
      dim: '#25313b',
      low: '#ff5d5d',
      panel: '#0e1a24',
      panelAlpha: 0.62,
      borderWidth: 0,
      radius: 10,
      padding: crowded ? 7 : 10,
      gap: crowded ? 6 : 12,
      inset: 16,
      letterSpacing: 0.04,
      uppercase: true,
      shadow: 2,
      barWidth: crowded ? 210 : 230,
      barHeight: crowded ? 10 : 13,
    },
    css: [
      '.hud { font-weight: 700; }',
      ...teamCss,
      `.hud-field[data-kind="bar"] .hud-readout { font-size: ${crowded ? 0.6 : 0.7}em; }`,
      // The top-centre slot is one panel on a two-column grid: the timer and
      // the wind's word span it, and the wind's two bars meet in the middle,
      // the left one mirrored so it fills outward from the centre.
      '.hud-slot[data-slot="top-center"] { display: grid; grid-template-columns: auto auto; column-gap: 3px; row-gap: 6px; justify-content: center; align-content: start; padding: 8px 14px 11px; border-radius: 10px; background: var(--hud-panel-fill); }',
      '.hud-slot[data-slot="top-center"] .hud-field { padding: 0; background: none; }',
      '.hud-field[data-field="timer"], .hud-field[data-field="wind"] { grid-column: 1 / -1; }',
      '.hud-field[data-field="timer"] .hud-value { min-width: 1.6em; justify-content: center; }',
      '.hud-field[data-field="wind"] { flex-direction: row; align-items: baseline; justify-content: center; gap: 8px; }',
      '.hud-field[data-field="wind"] .hud-value { font-size: 18px; }',
      '.hud-field[data-field="wind-left"], .hud-field[data-field="wind-right"] { --hud-bar-width: 96px; --hud-bar-height: 9px; --hud-accent: #e9f6ff; }',
      '.hud-field[data-field="wind-left"] { justify-self: end; }',
      '.hud-field[data-field="wind-right"] { justify-self: start; }',
      '.hud-field[data-field="wind-left"] .hud-bar { transform: scaleX(-1); }',
      // The weapon's icon, before its name.
      '.hud-field[data-field="weapon"] .hud-value { display: inline-flex; align-items: center; gap: 8px; }',
      `.hud-field[data-field="weapon"] .hud-value::before { content: ""; flex: none; width: 1.05em; height: 1.05em; background: no-repeat center / contain; }`,
      ...iconCss,
      // Nothing left of the weapon in hand: greyed, as on the weapon bar.
      `.hud[${EMPTY_ATTR}] .hud-field[data-field="weapon"], .hud[${EMPTY_ATTR}] .hud-field[data-field="ammo"] { opacity: 0.45; }`,
      // Only a weapon whose fuse is set shows one.
      `.hud[${NO_FUSE}] .hud-field[data-field="fuse"] { display: none; }`,
      // Free-for-all at one keyboard: the weapons are on the moles instead.
      `.hud[${NO_WEAPON}] .hud-slot[data-slot="bottom-left"] { display: none; }`,
    ].join('\n'),
  })
}

/** "◀ 7", "7 ▶" or "Calm", for every wind the rules allow. */
const WIND_TEXT: readonly string[] = Array.from({ length: WIND_LIMIT * 2 + 1 }, (_, i) => {
  const wind = i - WIND_LIMIT
  return wind < 0 ? `◀ ${-wind}` : wind > 0 ? `${wind} ▶` : 'Calm'
})

/** Small numbers as text, made once: the timer and the ammo count use them every frame. */
const SECONDS_TEXT: readonly string[] = Array.from({ length: 121 }, (_, n) => String(n))

/** A bar's value. One object per bar, rewritten in place: the view reads it as it is handed over. */
interface BarValue {
  value: number
  max: number
}

export interface GameHud {
  update(state: State, view: ViewInfo): void
  dispose(): void
}

export function createGameHud(host: HTMLElement, display: Display): GameHud {
  const frame = host.ownerDocument.createElement('div')
  frame.style.cssText =
    `position:absolute;left:0;top:0;width:${WORLD_W}px;height:${WORLD_H}px;` +
    'transform-origin:0 0;pointer-events:none;overflow:hidden;'
  host.append(frame)

  // The teams the document was built for: how many, and each one's look.
  let looks: TeamLook[] = currentLooks(null, 2)
  let kinBuilt = 0
  let goalBuilt = 0
  let view: HudView = mountHud(frame, buildHud(looks, kinBuilt, goalBuilt))

  // What each readout last showed, so a frame where nothing moved touches nothing.
  const bars: BarValue[] = []
  const barShown: number[] = []
  const kinBars: BarValue[] = []
  const kinShown: number[] = []
  const scoreShown: string[] = []
  for (let team = 0; team < MAX_TEAMS; team += 1) {
    bars.push({ value: 0, max: 1 })
    barShown.push(NaN)
    kinBars.push({ value: 0, max: 1 })
    kinShown.push(NaN)
    scoreShown.push('')
  }
  const windLeft: BarValue = { value: 0, max: WIND_MAX }
  const windRight: BarValue = { value: 0, max: WIND_MAX }
  let timerShown = ''
  let weaponShown = ''
  let ammoShown = ''
  let fuseShown = ''
  let windShown = NaN
  let windMaxShown = NaN
  let weaponHidden: boolean | null = null
  let iconShown = -2
  let emptyShown: boolean | null = null
  let activeShown = -2

  function forget(): void {
    barShown.fill(NaN)
    kinShown.fill(NaN)
    scoreShown.fill('\u0000')
    timerShown = '\u0000'
    weaponShown = '\u0000'
    ammoShown = '\u0000'
    fuseShown = '\u0000'
    windShown = NaN
    windMaxShown = NaN
    weaponHidden = null
    iconShown = -2
    emptyShown = null
    activeShown = -2
  }
  forget()

  // The page's own controls at the window's edges: the weapon bars along the
  // bottom (or up the sides, two players at one keyboard) and the fullscreen
  // button in the top right. The frame stops short of them, so no readout
  // sits under one.
  const doc = host.ownerDocument
  const arena = host.parentElement
  const edgeBars = arena ? Array.from(arena.querySelectorAll<HTMLElement>('.weapon-bar')) : []
  const corner = doc.querySelector<HTMLElement>('.corner-btn')
  const GAP = 6

  function layout(viewport: Viewport = display.viewport): void {
    const canvasBox = display.canvas.getBoundingClientRect()
    const hostBox = host.getBoundingClientRect()
    const scale = viewport.scale || 1
    let top = 0
    let bottom = 0
    if (corner && !corner.hidden) {
      const box = corner.getBoundingClientRect()
      if (box.height > 0) top = Math.max(0, box.bottom - canvasBox.top + GAP)
    }
    for (const bar of edgeBars) {
      if (bar.hidden) continue
      const box = bar.getBoundingClientRect()
      if (box.height > 0) bottom = Math.max(bottom, canvasBox.bottom - box.top + GAP)
    }
    // Never so much that nothing is left.
    const height = Math.max(viewport.cssHeight / 2, viewport.cssHeight - top - bottom)
    if (top + height > viewport.cssHeight) top = Math.max(0, viewport.cssHeight - height)
    frame.style.width = `${viewport.cssWidth / scale}px`
    frame.style.height = `${height / scale}px`
    frame.style.transform = `translate(${canvasBox.left - hostBox.left}px, ${canvasBox.top - hostBox.top + top}px) scale(${scale})`
  }
  const unsubscribe = display.subscribe(layout)
  // A bar shown, hidden or turned on its side changes size.
  const watch = typeof ResizeObserver === 'function' ? new ResizeObserver(() => layout()) : null
  for (const bar of edgeBars) watch?.observe(bar)
  if (corner) watch?.observe(corner)
  layout(display.viewport)

  return {
    update(state, info) {
      const count = Math.max(1, Math.min(MAX_TEAMS, state.rules.teams | 0))
      // The shell may name the teams (or rename them for a rematch), and a new
      // match may bring more teams or new colours; all of that is part of the
      // document, so any change means a new document.
      const kin = Math.max(0, state.rules.kin | 0)
      const goal = state.rules.goal | 0
      let changed = count !== looks.length || kin !== kinBuilt || goal !== goalBuilt
      for (let team = 0; !changed && team < count; team += 1) {
        const look = looks[team]!
        const theme = teamTheme(team)
        if (teamName(info, team) !== look.name || theme.color !== look.color || theme.light !== look.light) changed = true
      }
      if (changed) {
        looks = currentLooks(info, count)
        kinBuilt = kin
        goalBuilt = goal
        view.apply(buildHud(looks, kin, goal))
        forget()
      }
      const root = view.element

      // Team health: the living playing moles, against what they started
      // with. And the kin left, against how many there were.
      const per = state.rules.crittersPerTeam
      const full = Math.max(1, goal === GOAL_QUEEN ? state.rules.queenHealth + state.rules.health * (per - 1) : state.rules.health * per)
      const scoring = scoreLabel(goal) !== ''
      for (let team = 0; team < count; team += 1) {
        let sum = 0
        let kinLeft = 0
        for (const critter of state.critters) {
          if (critter.team !== team || !critter.alive) continue
          if (isKin(critter)) kinLeft += 1
          else sum += Math.max(0, critter.hp)
        }
        const bar = bars[team]!
        if (sum !== barShown[team] || bar.max !== full) {
          bar.value = sum
          bar.max = full
          barShown[team] = sum
          view.set(teamField(team), bar)
        }
        if (scoring) {
          const points = state.score[team] ?? 0
          const text = goal === GOAL_HILL ? `${points} / ${state.rules.hillPoints}` : String(points)
          if (text !== scoreShown[team]) {
            scoreShown[team] = text
            view.set(scoreField(team), text)
          }
        }
        if (kin > 0 && kinLeft !== kinShown[team]) {
          const kinBar = kinBars[team]!
          kinBar.value = kinLeft
          kinBar.max = kin
          kinShown[team] = kinLeft
          view.set(kinField(team), kinBar)
        }
      }

      // Turns are timed; free-for-all is not (its turnTicks counts to the next
      // change of wind, which is no countdown for a player to race), so the
      // timer stays blank there.
      const free = state.rules.mode === MODE_FREE || state.phase === PHASE_FREE
      const timing = state.phase === PHASE_PLACE || (!free && (state.phase === PHASE_TURN || state.phase === PHASE_RETREAT))
      const seconds = timing ? Math.max(0, Math.ceil(state.turnTicks / TPS)) : -1
      const timer = seconds < 0 ? '' : seconds < SECONDS_TEXT.length ? SECONDS_TEXT[seconds]! : String(seconds)
      if (timer !== timerShown) {
        timerShown = timer
        view.set('timer', timer)
      }

      const active = !free && state.activeTeam >= 0 && state.activeTeam < count ? state.activeTeam : -1
      if (active !== activeShown) {
        activeShown = active
        if (active >= 0) root.setAttribute(ACTIVE_ATTR, String(active))
        else root.removeAttribute(ACTIVE_ATTR)
      }

      // Whose weapon: taking turns, the active team's (none between turns);
      // in free-for-all, this player's online, and nobody's at one keyboard.
      const team = free ? localTeamOf(info.localSeat, count) : state.activeTeam
      const hidden = free && info.localSeat === null
      if (hidden !== weaponHidden) {
        weaponHidden = hidden
        root.toggleAttribute(NO_WEAPON, hidden)
      }
      const known = team >= 0 && team < state.weapon.length
      const weaponId = known ? (state.weapon[team] ?? 0) : -1
      const weapon = weaponId >= 0 ? WEAPONS[weaponId] : undefined
      const weaponName = weapon ? weapon.name : ''
      if (weaponName !== weaponShown) {
        weaponShown = weaponName
        view.set('weapon', weaponName)
      }
      const icon = weapon ? weapon.id : -1
      if (icon !== iconShown) {
        iconShown = icon
        if (icon >= 0) root.setAttribute(WEAPON_ATTR, String(icon))
        else root.removeAttribute(WEAPON_ATTR)
      }
      const rounds = known && weaponId >= 0 ? (state.ammo[team]?.[weaponId] ?? -1) : -1
      const ammo = !weapon ? '' : rounds < 0 ? '∞' : rounds < SECONDS_TEXT.length ? SECONDS_TEXT[rounds]! : String(rounds)
      const ticks = known && weaponId >= 0 && settableFuse(weaponId) ? (state.fuse[team]?.[weaponId] ?? 0) : 0
      const fuse = ticks > 0 ? `${Math.round((ticks / TPS) * 10) / 10} s` : ''
      if (fuse !== fuseShown) {
        fuseShown = fuse
        root.toggleAttribute(NO_FUSE, fuse === '')
        if (fuse) view.set('fuse', fuse)
      }
      if (ammo !== ammoShown) {
        ammoShown = ammo
        view.set('ammo', ammo)
      }
      const empty = Boolean(weapon) && rounds === 0
      if (empty !== emptyShown) {
        emptyShown = empty
        root.toggleAttribute(EMPTY_ATTR, empty)
      }

      // The wind, against the strongest these rules allow (which may be 0).
      const windMax = Math.max(1, Math.min(WIND_LIMIT, state.rules.windMax | 0))
      const wind = Math.max(-WIND_LIMIT, Math.min(WIND_LIMIT, Math.round(state.wind)))
      if (wind !== windShown || windMax !== windMaxShown) {
        windShown = wind
        windMaxShown = windMax
        windLeft.value = wind < 0 ? -wind : 0
        windLeft.max = windMax
        windRight.value = wind > 0 ? wind : 0
        windRight.max = windMax
        view.update({
          wind: WIND_TEXT[wind + WIND_LIMIT] ?? '',
          'wind-left': windLeft,
          'wind-right': windRight,
        })
      }
    },

    dispose() {
      unsubscribe()
      watch?.disconnect()
      view.dispose()
      frame.remove()
    },
  }
}

/** Online, the first team this screen's seat plays; -1 at a shared keyboard. */
function localTeamOf(localSeat: number | null, count: number): number {
  if (localSeat === null) return -1
  for (let team = 0; team < count; team += 1) if (seatOf(team) === localSeat) return team
  return -1
}

/** A team's display name: the shell's, or the theme's when the shell gives none. */
function teamName(info: ViewInfo | null, team: number): string {
  const given = info?.teamNames[team]
  return given && /\S/.test(given) ? given : teamTheme(team).name
}

function currentLooks(info: ViewInfo | null, count: number): TeamLook[] {
  const looks: TeamLook[] = []
  for (let team = 0; team < count; team += 1) {
    const theme = teamTheme(team)
    looks.push({ name: teamName(info, team), color: theme.color, light: theme.light })
  }
  return looks
}

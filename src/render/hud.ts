// THE HUD: the screen-anchored readouts, as a document for @ccllc/arcade/hud.
//
//   top-left / top-right   each team's total health, as a bar in its colour
//   top-centre             one panel: seconds left in the turn (or the
//                          retreat; blank in free-for-all, which has no
//                          turns), and under it the wind as a word, an
//                          arrow and a two-sided bar
//   bottom-left            a team's weapon and its ammunition: taking
//                          turns, the active team's; in free-for-all online,
//                          this player's; in free-for-all at one keyboard,
//                          hidden, because a tag under each mole says it
//
// Bottom-centre and bottom-right are left empty on purpose: the shell keeps
// its weapon bar and its network readout there, anchored to the window.
//
// The wind is signed and a HUD bar fills one way, so it is two bars back to
// back with the left one mirrored by the document's own CSS — the escape
// hatch the hud module publishes its hooks for. Team colours come from
// theme.ts into that same CSS, so the HUD cannot drift from the canvas.
//
// Layout is in WORLD units. The HUD is mounted into a 1600 x 900 frame that is
// moved and scaled onto the letterboxed viewport whenever the display
// resizes, so it sits on the play field exactly and grows and shrinks with it,
// never over the letterbox bars.

import { mountHud, normalizeHud, type HudDefinition, type HudView } from '@ccllc/arcade/hud'
import type { Display, Viewport } from '@ccllc/arcade/platform'
import {
  MODE_FREE,
  PHASE_FREE,
  PHASE_RETREAT,
  PHASE_TURN,
  TEAM_COUNT,
  TPS,
  WEAPONS,
  WIND_MAX,
  WORLD_H,
  WORLD_W,
  type State,
} from '../sim/index.js'
import { teamTheme } from '../theme.js'
import type { ViewInfo } from './api.js'
import { FONT_STACK } from './canvas-util.js'

const teamField = (team: number): string => `team-${team}`
/** Set on the HUD's root while the weapon readout is hidden. */
const NO_WEAPON = 'data-no-weapon'

function buildHud(names: readonly string[]): HudDefinition {
  const teamCss: string[] = []
  const fields: object[] = []
  for (let team = 0; team < TEAM_COUNT; team += 1) {
    const theme = teamTheme(team)
    teamCss.push(`.hud-field[data-field="${teamField(team)}"] { --hud-accent: ${theme.color}; --hud-label-color: ${theme.light}; }`)
    // The right-hand team's bar drains toward the screen edge, mirroring the left's.
    if (team > 0) teamCss.push(`.hud-field[data-field="${teamField(team)}"] .hud-bar { transform: scaleX(-1); }`)
  }
  fields.push({ id: teamField(0), kind: 'bar', label: names[0] ?? '', slot: 'top-left', low: 0.25, readout: 'value' })
  // No label: a big number in the middle of the top edge needs none.
  fields.push({ id: 'timer', kind: 'text', label: 'Time', showLabel: false, slot: 'top-center', size: 'large', maxLength: 3, placeholder: '–' })
  fields.push({ id: 'wind', kind: 'text', label: 'Wind', slot: 'top-center', size: 'small', maxLength: 8 })
  fields.push({ id: 'wind-left', kind: 'bar', label: '', showLabel: false, slot: 'top-center', full: WIND_MAX, low: 0 })
  fields.push({ id: 'wind-right', kind: 'bar', label: '', showLabel: false, slot: 'top-center', full: WIND_MAX, low: 0 })
  for (let team = 1; team < TEAM_COUNT; team += 1) {
    fields.push({ id: teamField(team), kind: 'bar', label: names[team] ?? '', slot: 'top-right', low: 0.25, readout: 'value' })
  }
  fields.push({ id: 'weapon', kind: 'text', label: 'Weapon', slot: 'bottom-left', maxLength: 16 })
  fields.push({ id: 'ammo', kind: 'text', label: 'Ammo', slot: 'bottom-left', maxLength: 4 })

  return normalizeHud({
    id: 'burrow-brawl',
    name: 'Burrow Brawl',
    fields,
    style: {
      font: FONT_STACK,
      labelFont: FONT_STACK,
      size: 28,
      labelSize: 14,
      color: '#fff8ec',
      labelColor: '#dbe6ef',
      accent: '#ffd166',
      dim: '#25313b',
      low: '#ff5d5d',
      panel: '#0e1a24',
      panelAlpha: 0.62,
      borderWidth: 0,
      radius: 10,
      padding: 10,
      gap: 12,
      inset: 16,
      letterSpacing: 0.04,
      uppercase: true,
      shadow: 2,
      barWidth: 230,
      barHeight: 13,
    },
    css: [
      '.hud { font-weight: 700; }',
      ...teamCss,
      '.hud-field[data-kind="bar"] .hud-readout { font-size: 0.7em; }',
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
      // Free-for-all at one keyboard: the weapons are on the moles instead.
      `.hud[${NO_WEAPON}] .hud-slot[data-slot="bottom-left"] { display: none; }`,
    ].join('\n'),
  })
}

/** "◀ 7", "7 ▶" or "Calm", for every wind the simulation can blow. */
const WIND_TEXT: readonly string[] = Array.from({ length: WIND_MAX * 2 + 1 }, (_, i) => {
  const wind = i - WIND_MAX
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

  let names = currentNames(null)
  let view: HudView = mountHud(frame, buildHud(names))

  // What each readout last showed, so a frame where nothing moved touches nothing.
  const bars: BarValue[] = []
  const barShown: number[] = []
  for (let team = 0; team < TEAM_COUNT; team += 1) {
    bars.push({ value: 0, max: 1 })
    barShown.push(NaN)
  }
  let timerShown = ''
  let weaponShown = ''
  let ammoShown = ''
  let windShown = NaN
  let weaponHidden: boolean | null = null

  function forget(): void {
    barShown.fill(NaN)
    timerShown = '\u0000'
    weaponShown = '\u0000'
    ammoShown = '\u0000'
    windShown = NaN
    weaponHidden = null
  }
  forget()

  function layout(viewport: Viewport): void {
    const canvasBox = display.canvas.getBoundingClientRect()
    const hostBox = host.getBoundingClientRect()
    const left = canvasBox.left - hostBox.left + viewport.offsetX
    const top = canvasBox.top - hostBox.top + viewport.offsetY
    frame.style.transform = `translate(${left}px, ${top}px) scale(${viewport.scale})`
  }
  const unsubscribe = display.subscribe(layout)
  layout(display.viewport)

  return {
    update(state, info) {
      // The shell may name the teams (or rename them for a rematch); the labels
      // are part of the document, so a new name means a new document.
      let renamed = false
      for (let team = 0; team < TEAM_COUNT; team += 1) if (teamName(info, team) !== names[team]) renamed = true
      if (renamed) {
        names = currentNames(info)
        view.apply(buildHud(names))
        forget()
      }

      // Team health: the living, against what the team started with.
      const full = Math.max(1, state.rules.health * state.rules.crittersPerTeam)
      for (let team = 0; team < TEAM_COUNT; team += 1) {
        let sum = 0
        for (const critter of state.critters) if (critter.team === team && critter.alive) sum += Math.max(0, critter.hp)
        const bar = bars[team]!
        if (sum !== barShown[team] || bar.max !== full) {
          bar.value = sum
          bar.max = full
          barShown[team] = sum
          view.set(teamField(team), bar)
        }
      }

      // Turns are timed; free-for-all is not (its turnTicks counts to the next
      // change of wind, which is no countdown for a player to race), so the
      // timer stays blank there.
      const free = state.rules.mode === MODE_FREE || state.phase === PHASE_FREE
      const timing = !free && (state.phase === PHASE_TURN || state.phase === PHASE_RETREAT)
      const seconds = timing ? Math.max(0, Math.ceil(state.turnTicks / TPS)) : -1
      const timer = seconds < 0 ? '' : seconds < SECONDS_TEXT.length ? SECONDS_TEXT[seconds]! : String(seconds)
      if (timer !== timerShown) {
        timerShown = timer
        view.set('timer', timer)
      }

      // Whose weapon: taking turns, the active team's (none between turns);
      // in free-for-all, this player's online, and nobody's at one keyboard.
      const team = free ? (info.localTeam ?? -1) : state.activeTeam
      const hidden = free && info.localTeam === null
      if (hidden !== weaponHidden) {
        weaponHidden = hidden
        view.element.toggleAttribute(NO_WEAPON, hidden)
      }
      const known = team >= 0 && team < state.weapon.length
      const weaponId = known ? (state.weapon[team] ?? 0) : -1
      const weapon = weaponId >= 0 ? WEAPONS[weaponId] : undefined
      const weaponName = weapon ? weapon.name : ''
      if (weaponName !== weaponShown) {
        weaponShown = weaponName
        view.set('weapon', weaponName)
      }
      const rounds = known && weaponId >= 0 ? (state.ammo[team]?.[weaponId] ?? -1) : -1
      const ammo = !weapon ? '' : rounds < 0 ? '∞' : rounds < SECONDS_TEXT.length ? SECONDS_TEXT[rounds]! : String(rounds)
      if (ammo !== ammoShown) {
        ammoShown = ammo
        view.set('ammo', ammo)
      }

      const wind = Math.max(-WIND_MAX, Math.min(WIND_MAX, Math.round(state.wind)))
      if (wind !== windShown) {
        windShown = wind
        view.update({
          wind: WIND_TEXT[wind + WIND_MAX] ?? '',
          'wind-left': wind < 0 ? -wind : 0,
          'wind-right': wind > 0 ? wind : 0,
        })
      }
    },

    dispose() {
      unsubscribe()
      view.dispose()
      frame.remove()
    },
  }
}

/** A team's display name: the shell's, or the theme's when the shell gives none. */
function teamName(info: ViewInfo | null, team: number): string {
  const given = info?.teamNames[team]
  return given && /\S/.test(given) ? given : teamTheme(team).name
}

function currentNames(info: ViewInfo | null): string[] {
  const names: string[] = []
  for (let team = 0; team < TEAM_COUNT; team += 1) names.push(teamName(info, team))
  return names
}

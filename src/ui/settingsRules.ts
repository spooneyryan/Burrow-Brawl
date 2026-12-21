// SETTINGS, the Advanced rules tab: every rule a match is played by.
//
// Built entirely from RULE_FIELDS (grouped by RULE_GROUPS) and WEAPON_RULES in
// src/sim/rules.ts, so a rule added there appears here with its label, range,
// unit and help and nothing in this file to touch. Every change goes through
// the store, which clamps it with normalizeRules, and every control is then
// re-shown from the result: what this page shows is what will be played.
//
// Units: 'ticks' are stored in ticks and shown in seconds; everything else is
// shown as stored, with its unit beside it.

import {
  MODE_FREE,
  RULE_FIELDS,
  RULE_GROUPS,
  TPS,
  WEAPONS,
  WEAPON_RULES,
  type RuleField,
  type RuleKey,
  type Rules,
  type WeaponRuleColumn,
} from '../sim/index.js'
import { RULE_PRESETS, isPreset, presetRules } from './presets.js'
import type { SettingsStore } from './store.js'

export interface RulesPanel {
  refresh(): void
}

/** Shown value, in the unit people read. */
function toShown(field: Pick<RuleField, 'unit'>, stored: number): number {
  return field.unit === 'ticks' ? Math.round((stored / TPS) * 100) / 100 : stored
}

function toStored(field: Pick<RuleField, 'unit'>, shown: number): number {
  return field.unit === 'ticks' ? Math.round(shown * TPS) : Math.round(shown)
}

const UNIT_TEXT: Partial<Record<RuleField['unit'], string>> = {
  ticks: 's',
  seconds: 's',
  percent: '%',
  px: 'px',
  pxps: 'px/s',
  turns: 'turns',
}

/** A value with its unit, for "default 45 s" and the like. */
export function describeRule(field: RuleField, stored: number): string {
  if (field.unit === 'toggle') return stored ? 'on' : 'off'
  if (field.unit === 'choice') return field.choices?.[stored - field.min] ?? String(stored)
  const unit = UNIT_TEXT[field.unit]
  const shown = toShown(field, stored)
  if (!unit) return String(shown)
  return field.unit === 'percent' ? `${shown}%` : `${shown} ${unit}`
}

/** Rules that only one mode reads: dimmed, not disabled, in the other. */
const TURNS_ONLY = new Set<RuleKey>(['suddenDeath', 'turnSeconds', 'retreatSeconds', 'turnPause', 'hurtEndsTurn', 'shieldTurns', 'diggerPerTurn', 'fireTurns', 'poisonTurns'])
const FREE_ONLY = new Set<RuleKey>(['suddenDeathSeconds', 'shieldSeconds', 'freeReload', 'windChange', 'fireSeconds', 'poisonSeconds'])

interface Row {
  update(rules: Rules): void
}

let ids = 0
const nextId = (stem: string): string => `${stem}-${(ids += 1)}`

export function createRulesPanel(root: HTMLElement, store: SettingsStore, status: (text: string) => void): RulesPanel {
  const doc = root.ownerDocument
  const rows: Row[] = []

  const head = doc.createElement('div')
  head.className = 'rules-head'
  const summary = doc.createElement('p')
  summary.className = 'panel-note'
  const resetAll = doc.createElement('button')
  resetAll.type = 'button'
  resetAll.className = 'btn btn-small'
  resetAll.textContent = 'Reset all rules'
  resetAll.addEventListener('click', () => {
    store.resetRules()
    status('Every rule is back to its default.')
  })
  head.append(summary, resetAll)
  root.append(head)

  // -- presets: a whole set of rules in one click ---------------------------------
  const presets = doc.createElement('div')
  presets.className = 'rule-presets'
  presets.setAttribute('role', 'group')
  presets.setAttribute('aria-label', 'Presets')
  const presetsLabel = doc.createElement('span')
  presetsLabel.className = 'rule-presets-label'
  presetsLabel.textContent = 'Presets'
  presets.append(presetsLabel)
  const presetButtons = RULE_PRESETS.map((preset) => {
    const button = doc.createElement('button')
    button.type = 'button'
    button.className = 'btn btn-small rule-preset'
    button.textContent = preset.name
    button.title = `${preset.blurb} Keeps the mode, the teams and placing.`
    button.addEventListener('click', () => {
      store.patchRules(presetRules(preset, store.rules))
      status(`${preset.name}: ${preset.blurb}`)
    })
    presets.append(button)
    return { preset, button }
  })
  root.append(presets)

  const patch = (key: string, value: number): void => {
    store.patchRules({ [key]: value } as Partial<Rules>)
  }

  // -- one row per rule ---------------------------------------------------------

  function resetButton(label: string, run: () => void): HTMLButtonElement {
    const button = doc.createElement('button')
    button.type = 'button'
    button.className = 'rule-reset'
    button.textContent = '↺'
    button.addEventListener('click', run)
    button.setAttribute('aria-label', label)
    return button
  }

  function fieldRow(field: RuleField): HTMLElement {
    const row = doc.createElement('div')
    row.className = 'rule-row'
    const id = nextId(`rule-${field.key}`)
    const labelId = `${id}-label`
    const label = doc.createElement(field.unit === 'choice' ? 'span' : 'label')
    label.className = 'rule-label'
    label.id = labelId
    label.textContent = field.label
    if (label instanceof HTMLLabelElement) label.htmlFor = id

    const control = doc.createElement('div')
    control.className = 'rule-control'
    const reset = resetButton(`${field.label}: back to ${describeRule(field, field.default)}`, () => patch(field.key, field.default))
    reset.title = `Default: ${describeRule(field, field.default)}`

    let show: (value: number, rules: Rules) => void

    if (field.unit === 'toggle') {
      const wrap = doc.createElement('span')
      wrap.className = 'check'
      const box = doc.createElement('input')
      box.type = 'checkbox'
      box.id = id
      box.addEventListener('change', () => patch(field.key, box.checked ? 1 : 0))
      const text = doc.createElement('span')
      wrap.append(box, text)
      control.append(wrap)
      show = (value) => {
        box.checked = value !== 0
        text.textContent = value ? 'On' : 'Off'
      }
    } else if (field.unit === 'choice') {
      const group = doc.createElement('div')
      group.className = 'seg-options'
      group.setAttribute('role', 'radiogroup')
      group.setAttribute('aria-labelledby', labelId)
      const radios: HTMLInputElement[] = []
      const name = nextId(`rule-${field.key}-choice`)
      for (let value = field.min; value <= field.max; value += 1) {
        const option = doc.createElement('label')
        const radio = doc.createElement('input')
        radio.type = 'radio'
        radio.name = name
        radio.value = String(value)
        radio.addEventListener('change', () => {
          if (radio.checked) patch(field.key, value)
        })
        const pill = doc.createElement('span')
        pill.className = 'seg-pill'
        pill.textContent = field.choices?.[value - field.min] ?? String(value)
        option.append(radio, pill)
        group.append(option)
        radios.push(radio)
      }
      control.append(group)
      show = (value) => {
        for (const radio of radios) radio.checked = Number(radio.value) === value
      }
    } else {
      const range = doc.createElement('input')
      range.type = 'range'
      range.min = String(field.min)
      range.max = String(field.max)
      range.step = String(field.step)
      range.tabIndex = -1
      range.setAttribute('aria-hidden', 'true')
      range.addEventListener('input', () => patch(field.key, Number(range.value)))

      const number = doc.createElement('input')
      number.type = 'number'
      number.id = id
      number.className = 'rule-number'
      number.min = String(toShown(field, field.min))
      number.max = String(toShown(field, field.max))
      number.step = field.unit === 'ticks' ? 'any' : String(field.step)
      number.inputMode = field.unit === 'ticks' ? 'decimal' : 'numeric'
      const unit = doc.createElement('span')
      unit.className = 'rule-unit'
      unit.textContent = UNIT_TEXT[field.unit] ?? ''
      number.addEventListener('change', () => {
        const shown = Number.parseFloat(number.value)
        if (Number.isFinite(shown)) patch(field.key, toStored(field, shown))
        else update(store.rules)
      })
      control.append(range, number, unit)
      show = (value) => {
        range.value = String(value)
        if (doc.activeElement !== number || number.value === '') number.value = String(toShown(field, value))
        else if (Number.parseFloat(number.value) !== toShown(field, value)) number.value = String(toShown(field, value))
      }
    }

    row.append(label, control, reset)
    if (field.help) {
      const help = doc.createElement('p')
      help.className = 'rule-help'
      help.id = `${id}-help`
      help.textContent = field.help
      row.append(help)
      control.querySelector('input:not([type="range"])')?.setAttribute('aria-describedby', help.id)
    }

    function update(rules: Rules): void {
      const value = rules[field.key]
      show(value, rules)
      const changed = value !== field.default
      row.classList.toggle('is-changed', changed)
      reset.hidden = !changed
      const free = rules.mode === MODE_FREE
      const idle = (free && TURNS_ONLY.has(field.key)) || (!free && FREE_ONLY.has(field.key))
      row.classList.toggle('is-idle', idle)
      row.title = idle ? (free ? 'Not used in a free-for-all.' : 'Used only in a free-for-all.') : ''
      // Free-for-all is always two teams.
      if (field.key === 'teams') {
        for (const input of control.querySelectorAll('input')) input.disabled = free
        row.classList.toggle('is-locked', free)
      }
    }
    rows.push({ update })
    return row
  }

  for (const group of RULE_GROUPS) {
    const fields = RULE_FIELDS.filter((f) => f.group === group)
    if (fields.length === 0) continue
    const set = doc.createElement('fieldset')
    set.className = 'panel rules-group'
    const legend = doc.createElement('legend')
    legend.className = 'panel-title'
    legend.textContent = group
    set.append(legend, ...fields.map(fieldRow))
    root.append(set)
    // The weapons table sits with the other weapon rules.
    if (group === 'Weapons') root.append(weaponTable())
  }
  if (!RULE_GROUPS.includes('Weapons')) root.append(weaponTable())

  // -- the weapons table -------------------------------------------------------

  function weaponTable(): HTMLElement {
    const set = doc.createElement('fieldset')
    set.className = 'panel rules-group'
    const legend = doc.createElement('legend')
    legend.className = 'panel-title'
    legend.textContent = 'Each weapon'
    const table = doc.createElement('table')
    table.className = 'weapon-rules'
    const thead = doc.createElement('thead')
    const headRow = doc.createElement('tr')
    const corner = doc.createElement('th')
    corner.textContent = 'Weapon'
    headRow.append(corner)
    for (const column of WEAPON_RULES) {
      const th = doc.createElement('th')
      th.scope = 'col'
      th.textContent = column.unit === 'percent' ? `${column.label} %` : column.label
      if (column.help) th.title = column.help
      headRow.append(th)
    }
    thead.append(headRow)
    const tbody = doc.createElement('tbody')
    for (const weapon of WEAPONS) {
      const tr = doc.createElement('tr')
      const th = doc.createElement('th')
      th.scope = 'row'
      th.textContent = weapon.name
      th.title = weapon.blurb
      tr.append(th)
      for (const column of WEAPON_RULES) tr.append(weaponCell(weapon.id, weapon.name, weapon.kind, column))
      tbody.append(tr)
    }
    table.append(thead, tbody)
    const note = doc.createElement('p')
    note.className = 'rule-help'
    note.textContent =
      'Rounds per team for the whole match: “No limit”, or a number, where 0 leaves the weapon out. Damage and crater size are percent of normal.'
    set.append(legend, table, note)
    return set
  }

  function weaponCell(id: number, name: string, kind: string, column: WeaponRuleColumn): HTMLElement {
    const td = doc.createElement('td')
    const fallback = column.defaults[id] ?? 0
    // A shield does no damage and digs no crater, and a molotov digs none:
    // nothing to scale.
    const blastless = WEAPONS[id]?.blast === 0
    if ((kind === 'shield' && column.key !== 'ammo') || (blastless && column.key === 'blast')) {
      td.textContent = '—'
      td.className = 'weapon-na'
      td.title = kind === 'shield' ? 'A shield does no damage and leaves no crater.' : 'It leaves no crater.'
      return td
    }
    const write = (value: number): void => {
      const list = [...store.rules[column.key]]
      list[id] = value
      store.patchRules({ [column.key]: list } as Partial<Rules>)
    }
    const cell = doc.createElement('div')
    cell.className = 'weapon-cell'
    const number = doc.createElement('input')
    number.type = 'number'
    number.className = 'rule-number'
    number.min = String(column.key === 'ammo' ? 0 : column.min)
    number.max = String(column.max)
    number.step = String(column.step)
    number.setAttribute('aria-label', `${name}: ${column.label.toLowerCase()}`)
    cell.append(number)

    let unlimited: HTMLInputElement | null = null
    let none: HTMLElement | null = null
    if (column.key === 'ammo') {
      const wrap = doc.createElement('label')
      wrap.className = 'check check-small'
      unlimited = doc.createElement('input')
      unlimited.type = 'checkbox'
      const text = doc.createElement('span')
      text.textContent = '∞'
      text.title = 'No limit'
      wrap.title = 'No limit'
      unlimited.setAttribute('aria-label', `${name}: no limit`)
      wrap.append(unlimited, text)
      none = doc.createElement('span')
      none.className = 'weapon-none'
      none.textContent = 'none'
      cell.append(wrap, none)
      const box = unlimited
      box.addEventListener('change', () => {
        // Back from "no limit" to its own number, or a handful if it never had one.
        write(box.checked ? -1 : fallback >= 0 ? fallback : 10)
      })
    } else {
      const unit = doc.createElement('span')
      unit.className = 'rule-unit'
      unit.textContent = '%'
      cell.append(unit)
    }
    const reset = resetButton(`${name} ${column.label.toLowerCase()}: back to default`, () => write(fallback))
    reset.title = `Default: ${fallback < 0 ? 'no limit' : column.unit === 'percent' ? `${fallback}%` : fallback}`
    cell.append(reset)
    td.append(cell)

    number.addEventListener('change', () => {
      const value = Number.parseInt(number.value, 10)
      if (Number.isFinite(value)) write(value)
      else update(store.rules)
    })

    function update(rules: Rules): void {
      const value = rules[column.key][id] ?? fallback
      const isUnlimited = column.key === 'ammo' && value < 0
      if (unlimited) unlimited.checked = isUnlimited
      number.disabled = isUnlimited
      number.placeholder = isUnlimited ? '∞' : ''
      const text = isUnlimited ? '' : String(value)
      if (number.value !== text) number.value = text
      if (none) none.hidden = value !== 0
      const changed = value !== fallback
      td.classList.toggle('is-changed', changed)
      reset.hidden = !changed
    }
    rows.push({ update })
    return td
  }

  function refresh(): void {
    const rules = store.rules
    for (const row of rows) row.update(rules)
    const changed =
      RULE_FIELDS.filter((f) => rules[f.key] !== f.default).length +
      WEAPON_RULES.reduce((n, column) => n + column.defaults.filter((d, id) => rules[column.key][id] !== d).length, 0)
    summary.textContent =
      changed === 0
        ? 'Every rule is at its default. Changes are saved in this browser and used by Play here and Host.'
        : `${changed} rule${changed === 1 ? ' differs' : 's differ'} from the default (marked). Saved in this browser; used by Play here and Host.`
    resetAll.disabled = changed === 0
    for (const { preset, button } of presetButtons) {
      const on = isPreset(preset, rules)
      button.classList.toggle('is-current', on)
      button.setAttribute('aria-pressed', String(on))
    }
  }

  refresh()
  return { refresh }
}

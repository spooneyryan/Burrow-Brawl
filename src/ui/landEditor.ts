// THE LAND PAINTER: paint your own hill, from a grown one, a blank sky or a
// flat field.
//
// The land is the simulation's bitmap (WORLD_W x WORLD_H bytes, 1 = earth),
// and every tool writes straight into it: brushes as strokes, and line,
// rectangle and ellipse as shapes that are previewed as vectors while they
// are dragged and drawn into the bitmap when they are let go. So what is
// painted is exactly what the match plays on, and exactly what
// `encodeLand` sends to the other player.
//
// Drawing is cheap by construction. The picture of the world lives in one
// ImageData the size of the world; a change repaints only the rectangle it
// touched (plus the few pixels around it whose shading depends on it) and
// puts only that rectangle back. The canvas on screen just scales that image
// to fit, once a frame, and draws the guides, the preview and the cursor on
// top.
//
// Undo keeps, per step, the rectangle a change touched as it was before. Undo
// and redo SWAP that rectangle with the land, so one buffer serves both ways.
//
// Presentation only: nothing here is part of the simulation, so Math.random
// and Math.sin are fine.

import './land-editor.css'
import { MAX_LAND_TEXT, WATER_Y, WORLD_H, WORLD_W, decodeLand, encodeLand, generateLand } from '../sim/index.js'
import { createTerrainTexture } from '../render/terrain-painter.js'
import { trapTab } from './dom.js'
import {
  MAX_LAND_NAME,
  SHELF_LIMIT,
  UNTITLED_LAND,
  cleanLandName,
  createLandSession,
  landErrorText,
  landShelf,
  savedAtText,
  type LandDocument,
  type LandEntry,
} from './landLibrary.js'

/** A saved land, by name and shelf id. */
export interface SavedLandRef {
  name: string
  id: string | null
}

export interface LandEditorOptions {
  /** The land to start from: the last painted one, or null for a freshly generated hill. */
  initial: Uint8Array | null
  /** The saved land `initial` is, if it is one: the painter opens it under its name. */
  saved?: SavedLandRef | null
  /**
   * The player pressed "Use this land": the painted bitmap (WORLD_W*WORLD_H
   * bytes, 0/1), and the saved land it is exactly, or null when what is used
   * differs from everything on the shelf.
   */
  onDone(land: Uint8Array, saved: SavedLandRef | null): void
  /** The player left without using it. */
  onCancel(): void
}

/** The biggest file Import reads: a land at the cap, as JSON, with room to spare. */
const MAX_IMPORT_BYTES = MAX_LAND_TEXT * 2 + 64 * 1024

const W = WORLD_W
const H = WORLD_H
const N = W * H

const MIN_SIZE = 4
const MAX_SIZE = 120
const START_SIZE = 36
/** Undo steps kept. A step is at most one world's bytes (1.4 MB), when it replaced everything. */
const HISTORY_STEPS = 30
/** "Flat ground" is earth from here down. */
const FLAT_Y = 640
/** Fewer earth pixels than this above the water, and the painter warns. */
const STANDING_MIN = 6000

type Tool = 'brush' | 'eraser' | 'line' | 'rect' | 'ellipse' | 'fill'

const TOOLS: readonly { id: Tool; label: string; key: string; help: string; icon: string }[] = [
  {
    id: 'brush',
    label: 'Brush',
    key: 'B',
    help: 'Drag to paint earth.',
    icon: '<circle cx="12" cy="12" r="6.5" fill="currentColor" stroke="none"/>',
  },
  {
    id: 'eraser',
    label: 'Eraser',
    key: 'E',
    help: 'Drag to dig earth away, back to sky.',
    icon: '<circle cx="12" cy="12" r="6.5" stroke-dasharray="3 2.4"/>',
  },
  {
    id: 'line',
    label: 'Line',
    key: 'L',
    help: 'Drag from one end to the other. The size is its thickness; Shift keeps it to 45°.',
    icon: '<line x1="5" y1="19" x2="19" y2="5"/>',
  },
  {
    id: 'rect',
    label: 'Rectangle',
    key: 'R',
    help: 'Drag from corner to corner for a solid block. Shift makes a square.',
    icon: '<rect x="4" y="6.5" width="16" height="11" rx="1"/>',
  },
  {
    id: 'ellipse',
    label: 'Ellipse',
    key: 'O',
    help: 'Drag out a solid round. Shift makes a circle.',
    icon: '<ellipse cx="12" cy="12" rx="8.5" ry="6"/>',
  },
  {
    id: 'fill',
    label: 'Fill',
    key: 'F',
    help: 'Click earth to clear the whole piece it belongs to, or sky to fill that pocket with earth.',
    icon: '<path d="M4.5 11.5 11 5l7.5 7.5-6.5 6.5z"/><path d="M19.5 15.5c1 1.5 1.5 2.4 1.5 3.1a1.5 1.5 0 0 1-3 0c0-.7.5-1.6 1.5-3.1z" fill="currentColor"/>',
  },
]

const isShape = (tool: Tool): boolean => tool === 'line' || tool === 'rect' || tool === 'ellipse'

// -- colour ------------------------------------------------------------------
//
// Close to the game's own ground (src/render/terrain-painter.ts) and sky
// (src/render/scene.ts), using the painter's per-pixel tone so the strata and
// speckle sit where the match will show them.

type Rgb = readonly [number, number, number]

const LITTLE_ENDIAN = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1
const clampByte = (v: number): number => (v < 0 ? 0 : v > 255 ? 255 : Math.round(v))
function pack(c: Rgb): number {
  const R = clampByte(c[0])
  const G = clampByte(c[1])
  const B = clampByte(c[2])
  return LITTLE_ENDIAN ? ((255 << 24) | (B << 16) | (G << 8) | R) >>> 0 : ((R << 24) | (G << 16) | (B << 8) | 255) >>> 0
}
const scale = (c: Rgb, f: number): Rgb => [c[0] * f, c[1] * f, c[2] * f]
const mix = (a: Rgb, b: Rgb, t: number): Rgb => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]

const SOIL: readonly Rgb[] = [
  [150, 104, 62],
  [139, 94, 56],
  [160, 114, 70],
  [129, 88, 53],
]
const PEBBLE: Rgb = [170, 150, 122]
const TURF: readonly Rgb[] = [
  [44, 88, 30],
  [128, 194, 70],
  [108, 174, 58],
  [93, 156, 49],
  [74, 128, 41],
]
const ROOTS: Rgb = [92, 84, 44]
const SPECKLE = [1, 1.1, 0.87, 1]

const SKY_STOPS: readonly (readonly [number, Rgb])[] = [
  [0, [75, 143, 198]],
  [0.5, [147, 200, 230]],
  [1, [228, 239, 228]],
]
const WATER_TOP: Rgb = [62, 146, 196]
const WATER_BOTTOM: Rgb = [18, 58, 108]
/** How much of the water's colour lies over earth under the waterline: enough to read as drowned, not to hide it. */
const WATER_OVER_EARTH = 0.55

const TONES = 16
const TURF_ROWS = TURF.length
const ROOT_ROW = TURF_ROWS
const TOPSOIL_ROW = TURF_ROWS + 1
const TOPSOIL_RUN = TURF_ROWS + 4
const RIM_ROW = TURF_ROWS + 2
const SOIL_ROW = TURF_ROWS + 3
const SOIL_ROWS = 24
const LUT_ROWS = SOIL_ROW + SOIL_ROWS
const SHADE_FROM_Y = 330
/** A pixel's look depends on this many pixels of earth above it at most. */
const RUN_CAP = TOPSOIL_RUN + 1

function skyRgb(y: number): Rgb {
  const t = Math.max(0, Math.min(1, y / WATER_Y))
  for (let s = 1; s < SKY_STOPS.length; s += 1) {
    const [at, colour] = SKY_STOPS[s]!
    const [from, prev] = SKY_STOPS[s - 1]!
    if (t <= at) return mix(prev, colour, (t - from) / (at - from))
  }
  return SKY_STOPS[SKY_STOPS.length - 1]![1]
}

/** The water as the game draws it, over the bottom of the sky. */
function waterRgb(y: number): Rgb {
  const t = Math.max(0, Math.min(1, (y - (WATER_Y - 8)) / (H - (WATER_Y - 8))))
  const alpha = 0.82 + (0.96 - 0.82) * t
  return mix(skyRgb(WATER_Y), mix(WATER_TOP, WATER_BOTTOM, t), alpha)
}

const airRgb = (y: number): Rgb => (y < WATER_Y ? skyRgb(y) : waterRgb(y))

interface Palette {
  /** Per pixel: stratum * 4 + speckle, as the game's painter has it. */
  tone: Uint8Array
  /** LUT_ROWS * TONES packed colours, above the water. */
  lut: Uint32Array
  /** The same per row under the water, tinted: (y - WATER_Y) * LUT_ROWS * TONES + ... */
  lutUnder: Uint32Array
  /** Per row: the soil row's first entry in a lut. */
  soilBase: Uint16Array
  /** Per row: the packed colour of air. */
  air: Uint32Array
}

let cachedPalette: Palette | null = null

function earthColours(): Rgb[] {
  const rows: Rgb[] = new Array<Rgb>(LUT_ROWS * TONES)
  for (let t = 0; t < TONES; t += 1) {
    const stratum = SOIL[t >> 2]!
    const speckle = t & 3
    const soil = speckle === 3 ? PEBBLE : scale(stratum, SPECKLE[speckle]!)
    const grass = speckle === 3 ? 1 : SPECKLE[speckle]!
    for (let row = 0; row < TURF_ROWS; row += 1) rows[row * TONES + t] = scale(TURF[row]!, row === 0 ? 1 : grass)
    rows[ROOT_ROW * TONES + t] = mix(ROOTS, soil, 0.35)
    rows[TOPSOIL_ROW * TONES + t] = scale(soil, 0.84)
    rows[RIM_ROW * TONES + t] = mix(scale(stratum, 0.42), [40, 24, 14], 0.35)
    for (let k = 0; k < SOIL_ROWS; k += 1) {
      rows[(SOIL_ROW + k) * TONES + t] = scale(soil, 1 - 0.34 * (k / (SOIL_ROWS - 1)))
    }
  }
  return rows
}

function palette(): Palette {
  if (cachedPalette) return cachedPalette
  const tone = createTerrainTexture().tone
  const colours = earthColours()
  const lut = new Uint32Array(colours.length)
  for (let i = 0; i < colours.length; i += 1) lut[i] = pack(colours[i]!)
  const underRows = H - WATER_Y
  const lutUnder = new Uint32Array(underRows * colours.length)
  for (let r = 0; r < underRows; r += 1) {
    const water = waterRgb(WATER_Y + r)
    for (let i = 0; i < colours.length; i += 1) {
      lutUnder[r * colours.length + i] = pack(mix(colours[i]!, water, WATER_OVER_EARTH))
    }
  }
  const soilBase = new Uint16Array(H)
  const air = new Uint32Array(H)
  for (let y = 0; y < H; y += 1) {
    const depth = Math.max(0, Math.min(1, (y - SHADE_FROM_Y) / (H - SHADE_FROM_Y)))
    soilBase[y] = (SOIL_ROW + Math.round(depth * (SOIL_ROWS - 1))) * TONES
    air[y] = pack(airRgb(y))
  }
  cachedPalette = { tone, lut, lutUnder, soilBase, air }
  return cachedPalette
}

// -- the thumbnail -------------------------------------------------------------

/** Paints a small preview of a land into a canvas of any size (keeps 16:9, sky and water shown). */
export function drawLandThumbnail(canvas: HTMLCanvasElement, land: Uint8Array): void {
  const cw = canvas.width
  const ch = canvas.height
  const ctx = canvas.getContext('2d')
  if (!ctx || cw < 1 || ch < 1) return
  let tw = cw
  let th = Math.round((cw * H) / W)
  if (th > ch) {
    th = ch
    tw = Math.max(1, Math.round((ch * W) / H))
  }
  th = Math.max(1, th)
  const ox = Math.floor((cw - tw) / 2)
  const oy = Math.floor((ch - th) / 2)
  ctx.clearRect(0, 0, cw, ch)

  // Earth coverage of each thumbnail pixel, as a share of the world pixels it covers.
  const cover = new Float32Array(tw * th)
  if (land.length === N) {
    if (tw <= W && th <= H) {
      const col = new Int32Array(W)
      const colCount = new Float32Array(tw)
      for (let x = 0; x < W; x += 1) {
        const tx = Math.min(tw - 1, Math.floor((x * tw) / W))
        col[x] = tx
        colCount[tx] = colCount[tx]! + 1
      }
      const rowCount = new Float32Array(th)
      for (let y = 0; y < H; y += 1) {
        const ty = Math.min(th - 1, Math.floor((y * th) / H))
        rowCount[ty] = rowCount[ty]! + 1
        const base = ty * tw
        const row = y * W
        for (let x = 0; x < W; x += 1) {
          if (land[row + x] === 1) {
            const at = base + col[x]!
            cover[at] = cover[at]! + 1
          }
        }
      }
      for (let ty = 0; ty < th; ty += 1) {
        for (let tx = 0; tx < tw; tx += 1) {
          const at = ty * tw + tx
          cover[at] = cover[at]! / (colCount[tx]! * rowCount[ty]! || 1)
        }
      }
    } else {
      for (let ty = 0; ty < th; ty += 1) {
        const y = Math.min(H - 1, Math.floor(((ty + 0.5) * H) / th))
        for (let tx = 0; tx < tw; tx += 1) {
          const x = Math.min(W - 1, Math.floor(((tx + 0.5) * W) / tw))
          cover[ty * tw + tx] = land[y * W + x] === 1 ? 1 : 0
        }
      }
    }
  }

  const image = ctx.createImageData(tw, th)
  const out = image.data
  const turf = TURF[2]!
  for (let ty = 0; ty < th; ty += 1) {
    const y = ((ty + 0.5) * H) / th
    const air = airRgb(y)
    const depth = Math.max(0, Math.min(1, (y - SHADE_FROM_Y) / (H - SHADE_FROM_Y)))
    const soil = scale(SOIL[0]!, 1 - 0.34 * depth)
    const water = y >= WATER_Y ? waterRgb(y) : null
    for (let tx = 0; tx < tw; tx += 1) {
      const i = ty * tw + tx
      const f = cover[i]!
      let c: Rgb = air
      if (f > 0) {
        const above = ty > 0 ? cover[i - tw]! : 0
        const earth = above < 0.5 && f >= 0.35 ? turf : soil
        c = mix(air, earth, f)
        if (water) c = mix(c, water, WATER_OVER_EARTH * f)
      }
      const o = i * 4
      out[o] = clampByte(c[0])
      out[o + 1] = clampByte(c[1])
      out[o + 2] = clampByte(c[2])
      out[o + 3] = 255
    }
  }
  ctx.putImageData(image, ox, oy)
}

/** Thumbnails of saved lands, drawn once each: a shelf redraws often and a land is 1.4 M pixels. */
const thumbCache = new Map<string, HTMLCanvasElement>()
const THUMB_W = 128
const THUMB_H = 72

/** A fresh canvas showing a saved land. */
export function savedLandThumbnail(doc: Document, entry: LandEntry): HTMLCanvasElement {
  const key = `${entry.id}|${entry.savedAt}|${entry.document.land.length}`
  let source = thumbCache.get(key)
  if (!source) {
    source = doc.createElement('canvas')
    source.width = THUMB_W
    source.height = THUMB_H
    const bitmap = decodeLand(entry.document.land)
    if (bitmap) drawLandThumbnail(source, bitmap)
    if (thumbCache.size > 120) thumbCache.clear()
    thumbCache.set(key, source)
  }
  const canvas = doc.createElement('canvas')
  canvas.width = THUMB_W
  canvas.height = THUMB_H
  canvas.className = 'le-thumb'
  canvas.setAttribute('aria-hidden', 'true')
  canvas.getContext('2d')?.drawImage(source, 0, 0)
  return canvas
}

// -- the editor ------------------------------------------------------------------

/** A rectangle of the world, end-exclusive. Empty when x0 >= x1. */
interface Box {
  x0: number
  y0: number
  x1: number
  y1: number
}

const emptyBox = (): Box => ({ x0: W, y0: H, x1: 0, y1: 0 })

function grow(box: Box, x0: number, y0: number, x1: number, y1: number): void {
  box.x0 = Math.max(0, Math.min(box.x0, x0))
  box.y0 = Math.max(0, Math.min(box.y0, y0))
  box.x1 = Math.min(W, Math.max(box.x1, x1))
  box.y1 = Math.min(H, Math.max(box.y1, y1))
}

/** An undo step: a rectangle of the land as it is NOT now. Undo and redo swap it in. */
interface Step {
  x: number
  y: number
  w: number
  h: number
  data: Uint8Array
}

interface Point {
  x: number
  y: number
}

interface Drag {
  pointer: number
  tool: Tool
  /** What it draws: 1 earth, 0 air. */
  value: 0 | 1
  start: Point
  last: Point
  shift: boolean
}

let nextId = 0
const randomSeed = (): number => Math.floor(Math.random() * 0x7fffffff)

/** Opens a full-viewport editor overlay over everything (the menu included) and returns a handle. */
export function openLandEditor(doc: Document, options: LandEditorOptions): { close(): void } {
  const win = doc.defaultView ?? window
  const id = `land-editor-${(nextId += 1)}`
  const pal = palette()

  // -- the land and its history --------------------------------------------------

  const land = new Uint8Array(N)
  if (options.initial && options.initial.length === N) {
    const from = options.initial
    for (let i = 0; i < N; i += 1) land[i] = from[i] === 1 ? 1 : 0
  } else {
    land.set(generateLand(randomSeed()))
  }
  /** The land as it was when the change in progress began. */
  const before = new Uint8Array(N)
  let op: Box | null = null
  const undo: Step[] = []
  const redo: Step[] = []
  /** The undo depth at which the land is what the editor opened with; -1 once that is out of reach. */
  let cleanDepth = 0

  // -- settings ------------------------------------------------------------------

  let tool: Tool = 'brush'
  let shapeEarth = true
  let size = START_SIZE
  let mirror = false

  // -- the DOM -------------------------------------------------------------------

  const ac = new AbortController()
  const on = <K extends keyof HTMLElementEventMap>(
    target: HTMLElement,
    type: K,
    listener: (event: HTMLElementEventMap[K]) => void,
  ): void => target.addEventListener(type, listener, { signal: ac.signal })

  function el<K extends keyof HTMLElementTagNameMap>(
    tag: K,
    className?: string,
    text?: string,
  ): HTMLElementTagNameMap[K] {
    const node = doc.createElement(tag)
    if (className) node.className = className
    if (text !== undefined) node.textContent = text
    return node
  }
  function button(className: string, label: string): HTMLButtonElement {
    const b = el('button', className, label)
    b.type = 'button'
    return b
  }
  function kbd(key: string): HTMLElement {
    return el('kbd', undefined, key)
  }

  const root = el('div', 'land-editor')
  root.setAttribute('role', 'dialog')
  root.setAttribute('aria-modal', 'true')
  root.setAttribute('aria-labelledby', `${id}-title`)
  root.setAttribute('aria-describedby', `${id}-sub`)
  root.tabIndex = -1

  const card = el('div', 'le-card')
  root.append(card)

  // Header
  const head = el('header', 'le-head')
  const headText = el('div', 'le-head-text')
  headText.append(el('p', 'le-eyebrow', 'Land painter'))
  const title = el('h2', 'le-title', 'Paint your land')
  title.id = `${id}-title`
  const sub = el(
    'p',
    'le-sub',
    'Moles are dropped onto the earth when the match starts. Anything below the water line drowns.',
  )
  sub.id = `${id}-sub`
  headText.append(title, sub)
  head.append(headText)
  card.append(head)

  // The document bar: this land's name, and the shelf it is saved on.
  const docBar = el('div', 'le-docbar')
  docBar.setAttribute('role', 'group')
  docBar.setAttribute('aria-label', 'This land')
  const nameLabel = el('label', 'le-name')
  const nameInput = el('input', 'le-name-input')
  nameInput.type = 'text'
  nameInput.maxLength = MAX_LAND_NAME
  nameInput.spellcheck = false
  nameInput.autocomplete = 'off'
  const docState = el('span', 'le-doc-state')
  docState.id = `${id}-state`
  nameInput.setAttribute('aria-describedby', docState.id)
  nameLabel.append(el('span', 'le-name-caption', 'Name'), nameInput)
  const saveButton = button('btn btn-small', 'Save')
  saveButton.title = 'Save on the shelf of saved lands (Ctrl+S)'
  const saveAsButton = button('btn btn-small', 'Save as…')
  saveAsButton.title = 'Save a copy under a new name'
  const shelfButton = button('btn btn-small', 'Saved lands…')
  const downloadButton = button('btn btn-small', 'Download')
  downloadButton.title = 'Download this land as a file'
  const importButton = button('btn btn-small', 'Import…')
  importButton.title = 'Open a land file'
  const fileInput = el('input')
  fileInput.type = 'file'
  fileInput.accept = '.json,application/json'
  fileInput.hidden = true
  fileInput.tabIndex = -1
  docBar.append(nameLabel, docState, saveButton, saveAsButton, shelfButton, downloadButton, importButton, fileInput)
  head.append(docBar)

  const body = el('div', 'le-body')
  card.append(body)

  // Side: the tools
  const side = el('div', 'le-side')
  body.append(side)

  function group(name: string): HTMLElement {
    const section = el('section', 'le-group')
    const heading = el('h3', 'le-group-title', name)
    heading.id = `${id}-${name.toLowerCase().replace(/\W+/g, '-')}`
    section.setAttribute('aria-labelledby', heading.id)
    section.append(heading)
    side.append(section)
    return section
  }

  const toolGroup = group('Tools')
  const toolGrid = el('div', 'le-tools')
  toolGroup.append(toolGrid)
  const toolButtons = new Map<Tool, HTMLButtonElement>()
  for (const t of TOOLS) {
    const b = button('le-tool', '')
    b.dataset.tool = t.id
    b.title = `${t.label} (${t.key})`
    b.innerHTML = `<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${t.icon}</svg>`
    b.append(el('span', 'le-tool-name', t.label), kbd(t.key))
    on(b, 'click', () => setTool(t.id))
    toolButtons.set(t.id, b)
    toolGrid.append(b)
  }

  const drawsGroup = group('Shapes draw')
  const drawsRow = el('div', 'le-pair')
  const earthButton = button('le-toggle', 'Earth')
  const airButton = button('le-toggle', 'Air')
  drawsRow.append(earthButton, airButton, kbd('X'))
  drawsGroup.append(drawsRow)
  on(earthButton, 'click', () => setShapeEarth(true))
  on(airButton, 'click', () => setShapeEarth(false))

  const sizeGroup = group('Size')
  const sizeRow = el('div', 'le-size')
  const sizeInput = el('input', 'le-range')
  sizeInput.type = 'range'
  sizeInput.min = String(MIN_SIZE)
  sizeInput.max = String(MAX_SIZE)
  sizeInput.step = '1'
  sizeInput.setAttribute('aria-labelledby', `${id}-size`)
  const sizeOut = el('output', 'le-size-value')
  sizeRow.append(sizeInput, sizeOut)
  const sizeKeys = el('p', 'le-note')
  sizeKeys.append(kbd('['), ' ', kbd(']'), ' smaller, bigger')
  sizeGroup.append(sizeRow, sizeKeys)
  on(sizeInput, 'input', () => setSize(Number(sizeInput.value)))

  const mirrorLabel = el('label', 'le-check')
  const mirrorInput = el('input')
  mirrorInput.type = 'checkbox'
  mirrorLabel.append(mirrorInput, el('span', undefined, 'Mirror left and right'), kbd('M'))
  side.append(mirrorLabel)
  on(mirrorInput, 'change', () => setMirror(mirrorInput.checked))

  const historyRow = el('div', 'le-pair')
  const undoButton = button('btn btn-small', 'Undo')
  undoButton.title = 'Undo (Ctrl+Z)'
  const redoButton = button('btn btn-small', 'Redo')
  redoButton.title = 'Redo (Ctrl+Y)'
  historyRow.append(undoButton, redoButton)
  side.append(historyRow)
  on(undoButton, 'click', () => stepHistory(undo, redo))
  on(redoButton, 'click', () => stepHistory(redo, undo))

  const startGroup = group('Start from')
  const startList = el('div', 'le-starts')
  const grownButton = button('btn btn-small', 'New grown hill')
  const blankButton = button('btn btn-small', 'Blank')
  const flatButton = button('btn btn-small', 'Flat ground')
  const savedStartButton = button('btn btn-small', 'A saved land…')
  startList.append(grownButton, blankButton, flatButton, savedStartButton)
  const startNote = el('p', 'le-note', 'Replaces the picture. Undo brings it back.')
  startGroup.append(startList, startNote)
  on(grownButton, 'click', () => replaceLand(generateLand(randomSeed())))
  on(blankButton, 'click', () => replaceLand(null))
  on(flatButton, 'click', () => {
    const flat = new Uint8Array(N)
    flat.fill(1, FLAT_Y * W)
    replaceLand(flat)
  })

  const help = el('div', 'le-help')
  const toolHelp = el('p', 'le-help-tool')
  toolHelp.setAttribute('aria-live', 'polite')
  const generalHelp = el('p', 'le-note')
  generalHelp.append(
    'Right-click (or a pen’s eraser) paints the opposite. ',
    kbd('Ctrl'),
    '+',
    kbd('Z'),
    ' undo, ',
    kbd('Ctrl'),
    '+',
    kbd('Y'),
    ' redo.',
  )
  help.append(toolHelp, generalHelp)
  side.append(help)

  // Stage: the picture
  const stage = el('div', 'le-stage')
  const canvas = el('canvas', 'le-canvas')
  canvas.tabIndex = 0
  canvas.setAttribute('role', 'img')
  canvas.setAttribute('aria-label', 'The land. Paint on it with the pointer.')
  stage.append(canvas)
  body.append(stage)

  // The shelf: a sheet over the tools and the picture.
  const sheet = el('section', 'le-shelf')
  sheet.hidden = true
  const sheetTitle = el('h3', 'le-shelf-title', 'Saved lands')
  sheetTitle.id = `${id}-shelf`
  sheet.setAttribute('aria-labelledby', sheetTitle.id)
  const sheetHead = el('div', 'le-shelf-head')
  const sheetCount = el('span', 'le-shelf-count')
  const sheetTitles = el('div', 'le-shelf-titles')
  sheetTitles.append(sheetTitle, sheetCount)
  const sheetImport = button('btn btn-small', 'Import a file…')
  const sheetClose = button('btn btn-small', 'Close')
  sheetHead.append(sheetTitles, sheetImport, sheetClose)
  const sheetNote = el('p', 'le-note le-shelf-note')
  const undoBar = el('div', 'le-shelf-undo')
  undoBar.hidden = true
  undoBar.setAttribute('role', 'status')
  const undoText = el('span')
  const undoRemoveButton = button('btn btn-small', 'Undo')
  undoBar.append(undoText, undoRemoveButton)
  const shelfList = el('ul', 'le-shelf-list')
  shelfList.setAttribute('aria-labelledby', sheetTitle.id)
  const shelfEmpty = el('p', 'le-shelf-empty')
  sheet.append(sheetHead, sheetNote, undoBar, shelfList, shelfEmpty)
  body.append(sheet)

  // "Save as…": a small form under the document bar.
  const askBox = el('form', 'le-ask')
  askBox.hidden = true
  askBox.noValidate = true
  const askLabel = el('label', 'le-ask-label')
  const askCaption = el('span')
  const askInput = el('input', 'le-name-input')
  askInput.type = 'text'
  askInput.maxLength = MAX_LAND_NAME
  askInput.spellcheck = false
  askInput.autocomplete = 'off'
  askLabel.append(askCaption, askInput)
  const askError = el('p', 'le-ask-error')
  askError.setAttribute('role', 'alert')
  const askRow = el('div', 'le-pair')
  const askOk = button('btn btn-small btn-primary', 'Save')
  askOk.type = 'submit'
  const askCancel = button('btn btn-small', 'Cancel')
  askRow.append(askCancel, askOk)
  askBox.append(askLabel, askError, askRow)
  card.append(askBox)

  // Footer
  const foot = el('footer', 'le-foot')
  const status = el('p', 'le-status')
  status.setAttribute('role', 'status')
  const actions = el('div', 'le-actions')
  const cancelButton = button('btn', 'Cancel')
  const useButton = button('btn btn-primary', 'Use this land')
  actions.append(cancelButton, useButton)
  const confirm = el('div', 'le-confirm')
  confirm.hidden = true
  confirm.setAttribute('role', 'group')
  confirm.setAttribute('aria-label', 'Leave without using this land?')
  const confirmText = el('p', 'le-confirm-text', 'Leave without using this land? What you painted will be lost.')
  const keepButton = button('btn', 'Keep painting')
  const leaveButton = button('btn le-danger', 'Leave')
  confirm.append(confirmText, keepButton, leaveButton)
  foot.append(status, actions, confirm)
  card.append(foot)
  on(cancelButton, 'click', requestCancel)
  on(useButton, 'click', useLand)
  on(keepButton, 'click', hideConfirm)
  on(leaveButton, 'click', () => {
    const action = onConfirm
    hideConfirm()
    action?.()
  })

  // -- the picture of the world ----------------------------------------------------

  const worldCanvas = doc.createElement('canvas')
  worldCanvas.width = W
  worldCanvas.height = H
  const worldCtx = worldCanvas.getContext('2d')
  const ctx = canvas.getContext('2d')
  if (!worldCtx || !ctx) throw new Error('Burrow Brawl: the land painter needs a 2D canvas.')
  const image = worldCtx.createImageData(W, H)
  const pixels = new Uint32Array(image.data.buffer)
  const run = new Uint8Array(W)
  /** What changed in `pixels` since it was last put on the world canvas. */
  const unput = emptyBox()

  /** Recolour a rectangle of the picture from the land. Bounds are clamped, end-exclusive. */
  function paintPixels(x0: number, y0: number, x1: number, y1: number): void {
    const { tone, lut, lutUnder, soilBase, air } = pal
    for (let x = x0; x < x1; x += 1) {
      let r = 0
      let k = (y0 - 1) * W + x
      while (r < RUN_CAP && k >= 0 && land[k] === 1) {
        r += 1
        k -= W
      }
      run[x] = r
    }
    const span = LUT_ROWS * TONES
    for (let y = y0; y < y1; y += 1) {
      const row = y * W
      const sky = air[y]!
      const under = y >= WATER_Y
      const table = under ? lutUnder : lut
      const offset = under ? (y - WATER_Y) * span : 0
      const soil = soilBase[y]!
      const below = y < H - 1 ? W : 0
      for (let x = x0; x < x1; x += 1) {
        const i = row + x
        if (land[i] !== 1) {
          run[x] = 0
          pixels[i] = sky
          continue
        }
        const r = run[x]! < RUN_CAP ? run[x]! + 1 : RUN_CAP
        run[x] = r
        let base: number
        if (r <= TURF_ROWS) base = (r - 1) * TONES
        else if ((x > 0 && land[i - 1] !== 1) || (x < W - 1 && land[i + 1] !== 1) || land[i + below] !== 1)
          base = RIM_ROW * TONES
        else if (r === TURF_ROWS + 1) base = ROOT_ROW * TONES
        else if (r <= TOPSOIL_RUN) base = TOPSOIL_ROW * TONES
        else base = soil
        pixels[i] = table[offset + base + tone[i]!]!
      }
    }
  }

  /** The land changed inside this rectangle: repaint it and what its shading depends on. */
  function touched(x0: number, y0: number, x1: number, y1: number): void {
    // A pixel's colour reads one pixel to each side, one below and RUN_CAP above.
    const a = Math.max(0, x0 - 1)
    const b = Math.max(0, y0 - 1)
    const c = Math.min(W, x1 + 1)
    const d = Math.min(H, y1 + RUN_CAP)
    if (a >= c || b >= d) return
    paintPixels(a, b, c, d)
    grow(unput, a, b, c, d)
    requestDraw()
  }

  // -- drawing into the land ---------------------------------------------------------

  function beginChange(): void {
    before.set(land)
    op = emptyBox()
  }

  /** A filled capsule: every pixel within `r` of the segment a-b. */
  function capsule(ax: number, ay: number, bx: number, by: number, r: number, v: 0 | 1): void {
    const x0 = Math.max(0, Math.floor(Math.min(ax, bx) - r))
    const y0 = Math.max(0, Math.floor(Math.min(ay, by) - r))
    const x1 = Math.min(W, Math.ceil(Math.max(ax, bx) + r) + 1)
    const y1 = Math.min(H, Math.ceil(Math.max(ay, by) + r) + 1)
    if (x0 >= x1 || y0 >= y1) return
    const dx = bx - ax
    const dy = by - ay
    const len2 = dx * dx + dy * dy
    const r2 = r * r
    for (let y = y0; y < y1; y += 1) {
      const py = y + 0.5 - ay
      const row = y * W
      for (let x = x0; x < x1; x += 1) {
        const px = x + 0.5 - ax
        let t = len2 > 0 ? (px * dx + py * dy) / len2 : 0
        t = t < 0 ? 0 : t > 1 ? 1 : t
        const ex = px - t * dx
        const ey = py - t * dy
        if (ex * ex + ey * ey <= r2) land[row + x] = v
      }
    }
    mark(x0, y0, x1, y1)
  }

  function rect(ax: number, ay: number, bx: number, by: number, v: 0 | 1): void {
    const x0 = Math.max(0, Math.ceil(Math.min(ax, bx) - 0.5))
    const x1 = Math.min(W, Math.floor(Math.max(ax, bx) - 0.5) + 1)
    const y0 = Math.max(0, Math.ceil(Math.min(ay, by) - 0.5))
    const y1 = Math.min(H, Math.floor(Math.max(ay, by) - 0.5) + 1)
    if (x0 >= x1 || y0 >= y1) return
    for (let y = y0; y < y1; y += 1) land.fill(v, y * W + x0, y * W + x1)
    mark(x0, y0, x1, y1)
  }

  function ellipse(ax: number, ay: number, bx: number, by: number, v: 0 | 1): void {
    const cx = (ax + bx) / 2
    const cy = (ay + by) / 2
    const rx = Math.abs(bx - ax) / 2
    const ry = Math.abs(by - ay) / 2
    if (rx < 0.5 || ry < 0.5) return
    const y0 = Math.max(0, Math.floor(cy - ry))
    const y1 = Math.min(H, Math.ceil(cy + ry) + 1)
    let left = W
    let right = 0
    for (let y = y0; y < y1; y += 1) {
      const t = (y + 0.5 - cy) / ry
      if (t < -1 || t > 1) continue
      const half = rx * Math.sqrt(1 - t * t)
      const xs = Math.max(0, Math.ceil(cx - half - 0.5))
      const xe = Math.min(W, Math.floor(cx + half - 0.5) + 1)
      if (xs >= xe) continue
      land.fill(v, y * W + xs, y * W + xe)
      left = Math.min(left, xs)
      right = Math.max(right, xe)
    }
    if (left < right) mark(left, y0, right, y1)
  }

  /** Flood the connected region of (sx, sy)'s value with the other value. Scanline, iterative. */
  function flood(sx: number, sy: number): void {
    if (sx < 0 || sy < 0 || sx >= W || sy >= H) return
    const target = land[sy * W + sx]!
    const into = target === 1 ? 0 : 1
    const stack: number[] = [sx, sy]
    let x0 = W
    let y0 = H
    let x1 = 0
    let y1 = 0
    while (stack.length > 0) {
      const y = stack.pop()!
      const x = stack.pop()!
      const row = y * W
      if (land[row + x] !== target) continue
      let l = x
      while (l > 0 && land[row + l - 1] === target) l -= 1
      let r = x
      while (r < W - 1 && land[row + r + 1] === target) r += 1
      land.fill(into, row + l, row + r + 1)
      if (l < x0) x0 = l
      if (r + 1 > x1) x1 = r + 1
      if (y < y0) y0 = y
      if (y + 1 > y1) y1 = y + 1
      for (let ny = y - 1; ny <= y + 1; ny += 2) {
        if (ny < 0 || ny >= H) continue
        const nrow = ny * W
        let inRun = false
        for (let xx = l; xx <= r; xx += 1) {
          if (land[nrow + xx] === target) {
            if (!inRun) {
              stack.push(xx, ny)
              inRun = true
            }
          } else {
            inRun = false
          }
        }
      }
    }
    if (x0 < x1) mark(x0, y0, x1, y1)
  }

  function mark(x0: number, y0: number, x1: number, y1: number): void {
    if (op) grow(op, x0, y0, x1, y1)
    touched(x0, y0, x1, y1)
  }

  const flipX = (x: number): number => W - x

  /** End the change in progress: keep what it touched, as it was, for undo. */
  function commitChange(): void {
    const box = op
    op = null
    if (!box || box.x0 >= box.x1 || box.y0 >= box.y1) return
    const w = box.x1 - box.x0
    const h = box.y1 - box.y0
    const data = new Uint8Array(w * h)
    let changed = false
    for (let r = 0; r < h; r += 1) {
      const from = (box.y0 + r) * W + box.x0
      data.set(before.subarray(from, from + w), r * w)
      if (!changed) {
        for (let c = 0; c < w; c += 1) {
          if (land[from + c] !== data[r * w + c]) {
            changed = true
            break
          }
        }
      }
    }
    if (!changed) return
    if (cleanDepth > undo.length) cleanDepth = -1
    undo.push({ x: box.x0, y: box.y0, w, h, data })
    redo.length = 0
    if (undo.length > HISTORY_STEPS) {
      undo.shift()
      cleanDepth = cleanDepth > 0 ? cleanDepth - 1 : -1
    }
    afterChange()
  }

  function stepHistory(from: Step[], to: Step[]): void {
    if (drag) return
    const step = from.pop()
    if (!step) return
    const { x, y, w, h, data } = step
    for (let r = 0; r < h; r += 1) {
      const a = (y + r) * W + x
      const b = r * w
      for (let c = 0; c < w; c += 1) {
        const t = land[a + c]!
        land[a + c] = data[b + c]!
        data[b + c] = t
      }
    }
    to.push(step)
    touched(x, y, x + w, y + h)
    afterChange()
  }

  function replaceLand(next: Uint8Array | null): void {
    if (drag) return
    beginChange()
    if (next) land.set(next)
    else land.fill(0)
    mark(0, 0, W, H)
    commitChange()
  }

  /** Open another land outright: a saved one or a file. Its own history starts here. */
  function loadLand(next: Uint8Array): void {
    land.set(next)
    undo.length = 0
    redo.length = 0
    cleanDepth = 0
    touched(0, 0, W, H)
    afterChange()
  }

  // -- settings ------------------------------------------------------------------------

  function setTool(next: Tool): void {
    tool = next
    for (const [t, b] of toolButtons) b.setAttribute('aria-pressed', String(t === next))
    drawsGroup.classList.toggle('is-idle', !isShape(next))
    toolHelp.textContent = TOOLS.find((t) => t.id === next)?.help ?? ''
    requestDraw()
  }

  function setShapeEarth(earth: boolean): void {
    shapeEarth = earth
    earthButton.setAttribute('aria-pressed', String(earth))
    airButton.setAttribute('aria-pressed', String(!earth))
    requestDraw()
  }

  function setSize(next: number): void {
    size = Math.max(MIN_SIZE, Math.min(MAX_SIZE, Math.round(Number.isFinite(next) ? next : START_SIZE)))
    sizeInput.value = String(size)
    sizeOut.textContent = `${size} px`
    requestDraw()
  }

  function setMirror(next: boolean): void {
    mirror = next
    mirrorInput.checked = next
    requestDraw()
  }

  // -- status, leaving -------------------------------------------------------------------

  let notice: { text: string; kind: 'error' | 'warn' | 'info' } | null = null

  /** Painted since it was opened or last saved. */
  const dirty = (): boolean => undo.length !== cleanDepth

  function say(text: string, kind: 'error' | 'warn' | 'info' = 'info'): void {
    notice = { text, kind }
    refresh()
  }

  function earthAboveWater(): number {
    let n = 0
    const end = WATER_Y * W
    for (let i = 0; i < end; i += 1) n += land[i]!
    return n
  }

  function afterChange(): void {
    notice = null
    refresh()
  }

  function refresh(): void {
    undoButton.disabled = undo.length === 0
    redoButton.disabled = redo.length === 0
    let text = ''
    let kind = ''
    if (notice) {
      text = notice.text
      kind = notice.kind
    } else if (earthAboveWater() < STANDING_MIN) {
      text = 'Moles need somewhere to stand: there is almost no earth above the water.'
      kind = 'warn'
    }
    status.textContent = text
    status.className = kind ? `le-status is-${kind}` : 'le-status'
    refreshDoc()
  }

  /** The land as text, or null (and a notice) when it is too detailed to play on. */
  function landText(): string | null {
    const text = encodeLand(land)
    if (text.length > MAX_LAND_TEXT) {
      const over = Math.max(1, Math.ceil((text.length / MAX_LAND_TEXT - 1) * 100))
      say(
        `This land is too detailed to send online (${over}% over). Fewer specks and ragged edges bring it down: smooth it with a big brush, or Fill the speckled pockets.`,
        'error',
      )
      return null
    }
    return text
  }

  function useLand(): void {
    if (drag) return
    if (landText() === null) return
    const out = land.slice()
    const state = session.state
    const saved = state.id !== null && !dirty() && !state.renamed ? { name: state.name, id: state.id } : null
    close()
    options.onDone(out, saved)
  }

  function requestCancel(): void {
    if (dirty()) ask('Leave without using this land? Unsaved painting will be lost.', 'Leave', cancel)
    else cancel()
  }

  function cancel(): void {
    close()
    options.onCancel()
  }

  /** What the footer's question does when it is answered yes. */
  let onConfirm: (() => void) | null = null

  /** Ask in the footer; `yes` names the button that goes ahead. */
  function ask(text: string, yes: string, action: () => void): void {
    onConfirm = action
    confirmText.textContent = text
    confirm.setAttribute('aria-label', text)
    leaveButton.textContent = yes
    actions.hidden = true
    confirm.hidden = false
    keepButton.focus()
  }

  function hideConfirm(): void {
    if (confirm.hidden) return
    onConfirm = null
    confirm.hidden = true
    actions.hidden = false
    cancelButton.focus()
  }

  // -- the saved lands -----------------------------------------------------------------

  const shelf = landShelf()
  const session = createLandSession(options.saved?.name || UNTITLED_LAND, land)
  /** IndexedDB has loaded: the shelf can be read and written. */
  let shelfReady = false
  /** The entry being renamed in the list, if any. */
  let renaming: string | null = null
  /** The element that opened the sheet or the Save-as form, which gets focus back. */
  let sheetOpener: HTMLElement = shelfButton
  let askOpener: HTMLElement = saveAsButton
  let askSubmit: ((name: string) => string | null) | null = null
  /** The name of the land Delete last took off the shelf, for its Undo. */
  let lastDeleted = ''

  const quoted = (name: string): string => `“${name}”`
  const fullText = `The shelf holds ${SHELF_LIMIT} lands, which is as many as it keeps. Delete one first.`

  /** The name, the state beside it, and which verbs can be used. */
  function refreshDoc(): void {
    const state = session.state
    if (doc.activeElement !== nameInput) nameInput.value = state.name
    let text: string
    if (!shelfReady) text = 'loading…'
    else if (state.id === null) text = 'not saved'
    else if (dirty() || state.renamed) text = 'unsaved changes'
    else text = 'saved'
    docState.textContent = text
    docState.classList.toggle('is-saved', text === 'saved')
    for (const b of [saveButton, saveAsButton, shelfButton, importButton, sheetImport, savedStartButton]) b.disabled = !shelfReady
    undoBar.hidden = !state.canUndoRemove
    if (!state.canUndoRemove && doc.activeElement === undoRemoveButton) sheetClose.focus()
  }

  /** The name field, applied to the open land. */
  function commitName(): string {
    const name = cleanLandName(nameInput.value)
    nameInput.value = name
    if (name !== session.state.name) session.rename(name)
    return name
  }

  /** After a write: say so if the browser turned out not to keep it. */
  function checkKept(): void {
    void shelf.library.flush().then(() => {
      if (!closed && !shelf.persistent) {
        say('This browser is not keeping saved lands: they last only until you close this tab.', 'warn')
      }
    })
  }

  /** The land on screen, as the open document. */
  function currentDocument(name: string, text: string): LandDocument {
    return { ...session.state.doc, name, land: text }
  }

  function save(): void {
    if (!shelfReady || drag) return
    const name = commitName()
    const state = session.state
    if (state.id === null && shelf.nameTaken(name)) {
      // A new land whose name is taken: ask for another rather than refuse.
      openAsk('Save as', shelf.library.uniqueName(name, { maxLength: MAX_LAND_NAME }), saveButton, saveAs)
      askError.textContent = `There is already a land called ${quoted(name)}.`
      return
    }
    if (shelf.nameTaken(name, state.id)) {
      say(`There is already a land called ${quoted(name)}. Choose another name, or use Save as….`, 'error')
      nameInput.focus()
      return
    }
    if (state.id === null && shelf.full()) {
      say(fullText, 'error')
      return
    }
    const text = landText()
    if (text === null) return
    try {
      session.update(currentDocument(name, text))
      const entry = session.save()
      if (!entry) {
        say('This browser would not keep the land: its storage may be full.', 'error')
        return
      }
      cleanDepth = undo.length
      shelf.changed()
      say(`Saved ${quoted(entry.name)}.`)
      checkKept()
      renderShelf()
    } catch (error) {
      say(landErrorText(error), 'error')
    }
  }

  /** Save what is on screen as a new land called `name`. An error sentence, or null when it worked. */
  function saveAs(raw: string): string | null {
    const name = cleanLandName(raw)
    if (shelf.nameTaken(name)) return `There is already a land called ${quoted(name)}.`
    if (shelf.full()) return fullText
    const text = landText()
    if (text === null) return 'This land is too detailed to save: see the note at the bottom.'
    try {
      session.openDocument(currentDocument(name, text), { name, force: true })
      const entry = session.save()
      if (!entry) return 'This browser would not keep the land: its storage may be full.'
      cleanDepth = undo.length
      shelf.changed()
      say(`Saved ${quoted(entry.name)}.`)
      checkKept()
      renderShelf()
      return null
    } catch (error) {
      return landErrorText(error)
    }
  }

  function download(): void {
    if (drag) return
    const name = commitName()
    const text = landText()
    if (text === null) return
    try {
      const filename = shelf.format.download(currentDocument(name, text), name)
      say(`Downloaded ${filename}.`)
    } catch (error) {
      say(landErrorText(error), 'error')
    }
  }

  /** Open a land that is not on the screen; asks first when there are unsaved changes. */
  function replaceWith(question: string, yes: string, go: () => void): void {
    if (dirty()) ask(question, yes, go)
    else go()
  }

  function openEntry(entry: LandEntry): void {
    const state = session.state
    if (entry.id === state.id && !dirty()) {
      closeSheet()
      say(`${quoted(entry.name)} is already open.`)
      return
    }
    const question =
      entry.id === state.id
        ? `Go back to the saved ${quoted(entry.name)}? What you painted since will be lost.`
        : `Open ${quoted(entry.name)}? Unsaved painting on this land will be lost.`
    replaceWith(question, 'Open', () => {
      try {
        if (!session.open(entry.id, { force: true })) {
          say(`${quoted(entry.name)} is not on the shelf any more.`, 'error')
          renderShelf()
          return
        }
        const bitmap = decodeLand(session.state.doc.land)
        if (!bitmap) throw new Error('unreadable')
        loadLand(bitmap)
        closeSheet(false)
        canvas.focus({ preventScroll: true })
        say(`Opened ${quoted(entry.name)}.`)
      } catch (error) {
        say(landErrorText(error), 'error')
      }
    })
  }

  async function importFile(file: File): Promise<void> {
    if (file.size > MAX_IMPORT_BYTES) {
      say('That file is far bigger than any land: it is not one.', 'error')
      return
    }
    let parsed: LandDocument
    try {
      parsed = await shelf.format.readFile(file)
    } catch (error) {
      say(landErrorText(error), 'error')
      return
    }
    if (closed) return
    const bitmap = decodeLand(parsed.land)
    if (!bitmap) {
      say('The land in this file is damaged and cannot be read.', 'error')
      return
    }
    const name = shelf.library.uniqueName(parsed.name, { suffix: 'imported', maxLength: MAX_LAND_NAME })
    replaceWith(`Open the file's land, ${quoted(parsed.name)}? Unsaved painting on this land will be lost.`, 'Open', () => {
      try {
        session.openDocument(parsed, { name, force: true })
        loadLand(bitmap)
        closeSheet(false)
        canvas.focus({ preventScroll: true })
        say(`Imported ${quoted(name)}. Save it to keep it on the shelf.`)
      } catch (error) {
        say(landErrorText(error), 'error')
      }
    })
  }

  function chooseFile(): void {
    if (!shelfReady) return
    fileInput.value = ''
    fileInput.click()
  }

  // -- the sheet -----------------------------------------------------------------------

  function openSheet(opener: HTMLElement): void {
    if (!shelfReady || drag) return
    closeAsk()
    sheetOpener = opener
    sheet.hidden = false
    side.inert = true
    stage.inert = true
    renderShelf()
    const first = shelfList.querySelector<HTMLButtonElement>('.le-shelf-open')
    ;(first ?? sheetImport).focus()
  }

  function closeSheet(refocus = true): void {
    if (sheet.hidden) return
    sheet.hidden = true
    renaming = null
    side.inert = false
    stage.inert = false
    if (refocus) sheetOpener.focus()
  }

  /** Redraw the list (when it is showing), then focus `focusId`'s `action` button if asked. */
  function renderShelf(focus?: { id: string; action: string }): void {
    if (sheet.hidden || !shelfReady) return
    const entries = shelf.entries()
    const openId = session.state.id
    sheetCount.textContent = `${entries.length} of ${SHELF_LIMIT}`
    sheetNote.textContent = shelf.persistent
      ? 'Kept in this browser. Download a land to keep it anywhere else, or to give it to a friend.'
      : 'This browser is not keeping saved lands: they last only until you close this tab.'
    sheetNote.classList.toggle('is-warn', !shelf.persistent)
    shelfEmpty.hidden = entries.length > 0
    shelfEmpty.textContent = 'Nothing saved yet. Save the land you are painting, or import a file.'
    shelfList.replaceChildren(...entries.map((entry) => shelfRow(entry, entry.id === openId)))
    if (focus) {
      const target =
        shelfList.querySelector<HTMLElement>(`[data-id="${CSS.escape(focus.id)}"] .le-shelf-${focus.action}`) ??
        shelfList.querySelector<HTMLElement>('.le-shelf-open') ??
        sheetClose
      target.focus()
    }
  }

  function shelfRow(entry: LandEntry, isOpen: boolean): HTMLLIElement {
    const row = el('li', 'le-shelf-row')
    row.dataset.id = entry.id
    if (isOpen) row.classList.add('is-open')
    const info = el('div', 'le-shelf-info')
    const meta = el('span', 'le-shelf-meta', [savedAtText(entry.savedAt), isOpen ? 'open now' : ''].filter(Boolean).join(' · '))
    if (renaming === entry.id) {
      const input = el('input', 'le-name-input le-shelf-rename-input')
      input.type = 'text'
      input.maxLength = MAX_LAND_NAME
      input.spellcheck = false
      input.value = entry.name
      input.setAttribute('aria-label', `New name for ${quoted(entry.name)}`)
      let done = false
      const finish = (keep: boolean): void => {
        if (done) return
        if (keep) {
          const name = cleanLandName(input.value)
          if (name !== entry.name) {
            if (shelf.nameTaken(name, entry.id)) {
              say(`There is already a land called ${quoted(name)}.`, 'error')
              input.focus()
              return
            }
            try {
              if (!session.renameEntry(entry.id, name)) {
                say('This browser would not keep the new name.', 'error')
              } else {
                shelf.changed()
                say(`Renamed to ${quoted(name)}.`)
              }
            } catch (error) {
              say(landErrorText(error), 'error')
            }
          }
        }
        done = true
        renaming = null
        renderShelf({ id: entry.id, action: 'rename' })
      }
      input.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') {
          event.preventDefault()
          finish(true)
        } else if (event.key === 'Escape') {
          event.preventDefault()
          finish(false)
        }
      })
      input.addEventListener('blur', () => {
        if (!sheet.hidden && !done) finish(true)
      })
      info.append(input, meta)
      queueMicrotask(() => {
        input.focus()
        input.select()
      })
    } else {
      info.append(el('span', 'le-shelf-name', entry.name), meta)
    }
    const actionsBox = el('div', 'le-shelf-actions')
    const verb = (action: string, label: string, run: () => void): void => {
      const b = button(`btn btn-small le-shelf-${action}`, label)
      b.setAttribute('aria-label', `${label} ${quoted(entry.name)}`)
      b.addEventListener('click', run)
      actionsBox.append(b)
    }
    verb('open', 'Open', () => openEntry(entry))
    verb('rename', 'Rename', () => {
      renaming = entry.id
      renderShelf()
    })
    verb('duplicate', 'Duplicate', () => {
      if (shelf.full()) {
        say(fullText, 'error')
        return
      }
      try {
        const copy = session.duplicateEntry(entry.id)
        if (!copy) {
          say('This browser would not keep the copy: its storage may be full.', 'error')
          return
        }
        shelf.changed()
        say(`Copied to ${quoted(copy.name)}.`)
        renderShelf({ id: copy.id, action: 'rename' })
      } catch (error) {
        say(landErrorText(error), 'error')
      }
    })
    verb('delete', 'Delete', () => {
      if (!session.remove(entry.id)) {
        say(`Could not delete ${quoted(entry.name)}.`, 'error')
        return
      }
      shelf.changed()
      lastDeleted = entry.name
      undoText.textContent = `Deleted ${quoted(entry.name)}.`
      notice = null
      refresh()
      renderShelf()
      undoBar.hidden = false
      undoRemoveButton.focus()
    })
    row.append(savedLandThumbnail(doc, entry), info, actionsBox)
    return row
  }

  // -- the Save-as form ------------------------------------------------------------------

  function openAsk(caption: string, value: string, opener: HTMLElement, submit: (name: string) => string | null): void {
    askOpener = opener
    askSubmit = submit
    askCaption.textContent = caption
    askInput.value = value
    askError.textContent = ''
    // Under the document bar, at its right-hand end.
    const cardBox = card.getBoundingClientRect()
    const barBox = docBar.getBoundingClientRect()
    askBox.style.top = `${Math.round(barBox.bottom - cardBox.top + 6)}px`
    askBox.style.right = `${Math.max(8, Math.round(cardBox.right - barBox.right))}px`
    askBox.hidden = false
    askInput.focus()
    askInput.select()
  }

  function closeAsk(refocus = false): void {
    if (askBox.hidden) return
    askBox.hidden = true
    askSubmit = null
    if (refocus) askOpener.focus()
  }

  on(askBox, 'submit', (event) => {
    event.preventDefault()
    const submit = askSubmit
    if (!submit) return
    const error = submit(askInput.value)
    if (error) {
      askError.textContent = error
      askInput.focus()
      return
    }
    closeAsk(true)
  })
  on(askCancel, 'click', () => closeAsk(true))
  on(askInput, 'keydown', (event) => {
    if (event.key === 'Escape') {
      event.preventDefault()
      closeAsk(true)
    }
  })

  // -- wiring --------------------------------------------------------------------------

  on(nameInput, 'change', () => commitName())
  on(nameInput, 'keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault()
      commitName()
      canvas.focus({ preventScroll: true })
    } else if (event.key === 'Escape' && nameInput.value !== session.state.name) {
      event.preventDefault()
      nameInput.value = session.state.name
    }
  })
  on(saveButton, 'click', save)
  on(saveAsButton, 'click', () => {
    if (!shelfReady) return
    const name = commitName()
    openAsk('Save a copy as', shelf.library.uniqueName(name, { maxLength: MAX_LAND_NAME }), saveAsButton, saveAs)
  })
  on(shelfButton, 'click', () => (sheet.hidden ? openSheet(shelfButton) : closeSheet()))
  on(savedStartButton, 'click', () => openSheet(savedStartButton))
  on(downloadButton, 'click', download)
  on(importButton, 'click', chooseFile)
  on(sheetImport, 'click', chooseFile)
  on(sheetClose, 'click', () => closeSheet())
  on(undoRemoveButton, 'click', () => {
    if (session.undoRemove()) {
      shelf.changed()
      say(`Put back ${quoted(lastDeleted)}.`)
    }
    renderShelf()
    const first = shelfList.querySelector<HTMLButtonElement>('.le-shelf-open')
    ;(first ?? sheetClose).focus()
  })
  on(fileInput, 'change', () => {
    const file = fileInput.files?.[0]
    fileInput.value = ''
    if (file) void importFile(file)
  })
  const unsubscribeSession = session.subscribe(() => refreshDoc())

  void shelf.ready.then(() => {
    if (closed) return
    shelfReady = true
    // Opened on a saved land, untouched since: it is that entry, by id.
    const from = options.saved
    if (from?.id && !dirty() && undo.length === 0) {
      const entry = shelf.entries().find((e) => e.id === from.id)
      if (entry && entry.document.land === encodeLand(land)) session.open(entry.id, { force: true })
    }
    refresh()
  })

  // -- the view ------------------------------------------------------------------------

  /** CSS pixels per world pixel, and where the world's corner sits in the canvas (CSS px). */
  let view = { scale: 1, ox: 0, oy: 0, dpr: 1 }
  let raf = 0
  let hover: Point | null = null
  let drag: Drag | null = null

  function layout(): void {
    const box = stage.getBoundingClientRect()
    const dpr = win.devicePixelRatio || 1
    const cssW = Math.max(1, box.width)
    const cssH = Math.max(1, box.height)
    canvas.width = Math.max(1, Math.round(cssW * dpr))
    canvas.height = Math.max(1, Math.round(cssH * dpr))
    const s = Math.min(cssW / W, cssH / H)
    // The corner on a whole device pixel, so the picture's edge is crisp.
    view = {
      scale: s,
      ox: Math.round(((cssW - W * s) / 2) * dpr) / dpr,
      oy: Math.round(((cssH - H * s) / 2) * dpr) / dpr,
      dpr,
    }
    requestDraw()
  }

  function requestDraw(): void {
    if (!raf && !closed) raf = win.requestAnimationFrame(draw)
  }

  function draw(): void {
    raf = 0
    if (unput.x0 < unput.x1 && unput.y0 < unput.y1) {
      worldCtx!.putImageData(image, 0, 0, unput.x0, unput.y0, unput.x1 - unput.x0, unput.y1 - unput.y0)
      Object.assign(unput, emptyBox())
    }
    const c = ctx!
    const { scale: s, ox, oy, dpr } = view
    const k = s * dpr
    c.setTransform(1, 0, 0, 1, 0, 0)
    c.clearRect(0, 0, canvas.width, canvas.height)
    c.setTransform(k, 0, 0, k, ox * dpr, oy * dpr)
    c.imageSmoothingEnabled = k < 1
    c.imageSmoothingQuality = 'high'
    c.drawImage(worldCanvas, 0, 0)

    // A faint grid, every hundred pixels of world.
    c.lineWidth = 1 / k
    c.strokeStyle = 'rgba(255, 255, 255, 0.07)'
    c.beginPath()
    for (let x = 100; x < W; x += 100) {
      c.moveTo(x, 0)
      c.lineTo(x, H)
    }
    for (let y = 100; y < H; y += 100) {
      c.moveTo(0, y)
      c.lineTo(W, y)
    }
    c.stroke()

    // The mirror's axis.
    if (mirror) {
      c.save()
      c.setLineDash([10 / k, 7 / k])
      c.lineWidth = 2 / k
      c.strokeStyle = 'rgba(249, 243, 200, 0.8)'
      c.beginPath()
      c.moveTo(W / 2, 0)
      c.lineTo(W / 2, H)
      c.stroke()
      c.restore()
    }

    // The water line.
    c.lineWidth = 2 / k
    c.strokeStyle = 'rgba(214, 240, 255, 0.95)'
    c.beginPath()
    c.moveTo(0, WATER_Y)
    c.lineTo(W, WATER_Y)
    c.stroke()

    if (drag && isShape(drag.tool)) drawPreview(c, drag, k)
    drawCursor(c, k)

    // Labels in screen pixels.
    c.setTransform(dpr, 0, 0, dpr, 0, 0)
    c.font = '700 11px system-ui, -apple-system, "Segoe UI", sans-serif'
    c.textBaseline = 'bottom'
    c.fillStyle = 'rgba(18, 12, 8, 0.6)'
    const label = 'water line'
    const lx = ox + 7
    const ly = oy + WATER_Y * s - 4
    c.fillText(label, lx + 1, ly + 1)
    c.fillStyle = 'rgba(232, 246, 255, 0.95)'
    c.fillText(label, lx, ly)
  }

  /** The shape a drag would draw, from its start to its last point. */
  function shapeEnds(d: Drag): [Point, Point] {
    const a = d.start
    let bx = d.last.x
    let by = d.last.y
    if (d.shift) {
      const dx = bx - a.x
      const dy = by - a.y
      if (d.tool === 'line') {
        const step = Math.PI / 4
        const angle = Math.round(Math.atan2(dy, dx) / step) * step
        const len = Math.hypot(dx, dy)
        bx = a.x + Math.cos(angle) * len
        by = a.y + Math.sin(angle) * len
      } else {
        const m = Math.max(Math.abs(dx), Math.abs(dy))
        bx = a.x + (dx < 0 ? -m : m)
        by = a.y + (dy < 0 ? -m : m)
      }
    }
    return [a, { x: bx, y: by }]
  }

  function drawPreview(c: CanvasRenderingContext2D, d: Drag, k: number): void {
    const [a, b] = shapeEnds(d)
    const earth = d.value === 1
    const fill = earth ? 'rgba(150, 104, 62, 0.82)' : 'rgba(147, 200, 230, 0.8)'
    const edge = earth ? 'rgb(128, 194, 70)' : 'rgb(240, 248, 255)'
    const copies: [Point, Point][] = [[a, b]]
    if (mirror) copies.push([{ x: flipX(a.x), y: a.y }, { x: flipX(b.x), y: b.y }])
    c.save()
    for (const [p, q] of copies) {
      c.beginPath()
      if (d.tool === 'line') {
        c.lineCap = 'round'
        c.lineWidth = size
        c.strokeStyle = fill
        c.moveTo(p.x, p.y)
        c.lineTo(q.x, q.y)
        c.stroke()
        continue
      }
      if (d.tool === 'rect') {
        c.rect(Math.min(p.x, q.x), Math.min(p.y, q.y), Math.abs(q.x - p.x), Math.abs(q.y - p.y))
      } else {
        c.ellipse((p.x + q.x) / 2, (p.y + q.y) / 2, Math.abs(q.x - p.x) / 2, Math.abs(q.y - p.y) / 2, 0, 0, Math.PI * 2)
      }
      c.fillStyle = fill
      c.fill()
      c.setLineDash(earth ? [] : [6 / k, 4 / k])
      c.lineWidth = 1.5 / k
      c.strokeStyle = edge
      c.stroke()
    }
    c.restore()
  }

  function drawCursor(c: CanvasRenderingContext2D, k: number): void {
    const at = drag ? drag.last : hover
    if (!at) return
    const spots = [at]
    if (mirror) spots.push({ x: flipX(at.x), y: at.y })
    const round = tool === 'brush' || tool === 'eraser' || tool === 'line'
    c.save()
    spots.forEach((p, n) => {
      c.globalAlpha = n === 0 ? 1 : 0.5
      c.beginPath()
      if (round && !(drag && drag.tool === 'line')) {
        c.arc(p.x, p.y, size / 2, 0, Math.PI * 2)
      } else {
        const arm = 7 / k
        c.moveTo(p.x - arm, p.y)
        c.lineTo(p.x + arm, p.y)
        c.moveTo(p.x, p.y - arm)
        c.lineTo(p.x, p.y + arm)
      }
      c.lineWidth = 3 / k
      c.strokeStyle = 'rgba(18, 12, 8, 0.7)'
      c.stroke()
      c.lineWidth = 1.5 / k
      c.strokeStyle = 'rgba(255, 255, 255, 0.95)'
      c.stroke()
    })
    c.restore()
  }

  function toWorld(event: PointerEvent): Point {
    const box = canvas.getBoundingClientRect()
    return {
      x: (event.clientX - box.left - view.ox) / view.scale,
      y: (event.clientY - box.top - view.oy) / view.scale,
    }
  }

  // -- pointer ---------------------------------------------------------------------------

  function stroke(a: Point, b: Point, v: 0 | 1): void {
    const r = size / 2
    capsule(a.x, a.y, b.x, b.y, r, v)
    if (mirror) capsule(flipX(a.x), a.y, flipX(b.x), b.y, r, v)
  }

  on(canvas, 'pointerdown', (event) => {
    if (drag || closed) return
    // Primary paints; right button and a pen's eraser end paint the opposite.
    const invert = event.button === 2 || event.button === 5
    if (event.button !== 0 && !invert) return
    event.preventDefault()
    hideConfirm()
    canvas.focus({ preventScroll: true })
    const p = toWorld(event)
    hover = p
    let value: 0 | 1 = tool === 'brush' ? 1 : tool === 'eraser' ? 0 : shapeEarth ? 1 : 0
    if (invert) value = value === 1 ? 0 : 1

    if (tool === 'fill') {
      const sx = Math.floor(p.x)
      const sy = Math.floor(p.y)
      if (sx < 0 || sy < 0 || sx >= W || sy >= H) return
      // Fill always swaps the clicked value; the opposite button has nothing to invert.
      const target = land[sy * W + sx]
      beginChange()
      flood(sx, sy)
      if (mirror && land[sy * W + (W - 1 - sx)] === target) flood(W - 1 - sx, sy)
      commitChange()
      return
    }

    try {
      canvas.setPointerCapture(event.pointerId)
    } catch {
      // A pointer that is already gone: the drag still works until pointerup.
    }
    drag = { pointer: event.pointerId, tool, value, start: p, last: p, shift: event.shiftKey }
    if (tool === 'brush' || tool === 'eraser') {
      beginChange()
      stroke(p, p, value)
    }
    requestDraw()
  })

  on(canvas, 'pointermove', (event) => {
    if (drag && event.pointerId === drag.pointer) {
      const d = drag
      if (d.tool === 'brush' || d.tool === 'eraser') {
        const samples = typeof event.getCoalescedEvents === 'function' ? event.getCoalescedEvents() : []
        for (const sample of samples.length > 0 ? samples : [event]) {
          const p = toWorld(sample)
          stroke(d.last, p, d.value)
          d.last = p
        }
      } else {
        d.last = toWorld(event)
        d.shift = event.shiftKey
      }
      requestDraw()
      return
    }
    if (!drag && event.pointerType !== 'touch') {
      hover = toWorld(event)
      requestDraw()
    }
  })

  function endDrag(event: PointerEvent, keep: boolean): void {
    const d = drag
    if (!d || event.pointerId !== d.pointer) return
    drag = null
    if (d.tool === 'brush' || d.tool === 'eraser') {
      commitChange()
    } else if (keep) {
      d.last = toWorld(event)
      d.shift = event.shiftKey
      const [a, b] = shapeEnds(d)
      beginChange()
      drawShape(d.tool, a, b, d.value)
      if (mirror) drawShape(d.tool, { x: flipX(a.x), y: a.y }, { x: flipX(b.x), y: b.y }, d.value)
      commitChange()
    }
    if (event.pointerType === 'touch') hover = null
    requestDraw()
  }

  function drawShape(t: Tool, a: Point, b: Point, v: 0 | 1): void {
    if (t === 'line') capsule(a.x, a.y, b.x, b.y, size / 2, v)
    else if (t === 'rect') rect(a.x, a.y, b.x, b.y, v)
    else if (t === 'ellipse') ellipse(a.x, a.y, b.x, b.y, v)
  }

  on(canvas, 'pointerup', (event) => endDrag(event, true))
  on(canvas, 'pointercancel', (event) => endDrag(event, false))
  on(canvas, 'lostpointercapture', (event) => endDrag(event, true))
  on(canvas, 'pointerleave', () => {
    if (!drag) {
      hover = null
      requestDraw()
    }
  })
  on(canvas, 'contextmenu', (event) => event.preventDefault())

  // -- keys ------------------------------------------------------------------------------

  /** Act on a key meant for the painter. True when it was one. */
  function handleKey(event: KeyboardEvent): boolean {
    const key = event.key
    // Typing a name: the painter's letter keys are letters there.
    const typing = event.target instanceof HTMLInputElement && event.target.type === 'text'
    if (key === 'Escape') {
      if (!confirm.hidden) hideConfirm()
      else if (!askBox.hidden) closeAsk(true)
      else if (!sheet.hidden) closeSheet()
      else if (drag) {
        // Esc mid-drag drops the shape (a brush stroke is kept: it is already painted).
        const d = drag
        drag = null
        if (d.tool === 'brush' || d.tool === 'eraser') commitChange()
        try {
          canvas.releasePointerCapture(d.pointer)
        } catch {
          // Not captured any more.
        }
        requestDraw()
      } else requestCancel()
      return true
    }
    const mod = event.ctrlKey || event.metaKey
    const lower = key.toLowerCase()
    if (mod && !event.altKey && lower === 's') {
      if (!event.repeat && askBox.hidden) save()
      return true
    }
    if (typing || !sheet.hidden || !askBox.hidden) return false
    if (mod && !event.altKey) {
      if (lower === 'z') {
        if (event.shiftKey) stepHistory(redo, undo)
        else stepHistory(undo, redo)
        return true
      }
      if (lower === 'y') {
        stepHistory(redo, undo)
        return true
      }
      return false
    }
    if (event.altKey) return false
    if (key === '[' || key === ']') {
      const step = Math.max(2, Math.round(size * 0.15))
      setSize(size + (key === ']' ? step : -step))
      return true
    }
    if (event.repeat) return false
    const found = TOOLS.find((t) => t.key.toLowerCase() === lower)
    if (found) {
      setTool(found.id)
      return true
    }
    if (lower === 'x') {
      if (tool === 'brush') setTool('eraser')
      else if (tool === 'eraser') setTool('brush')
      else setShapeEarth(!shapeEarth)
      return true
    }
    if (lower === 'm') {
      setMirror(!mirror)
      return true
    }
    return false
  }

  // F11 is the browser's (and the game's) fullscreen, wanted here too. Every
  // other key stops at the painter, so the game behind it never sees one.
  const passes = (event: KeyboardEvent): boolean => event.key === 'F11'

  on(root, 'keydown', (event) => {
    if (passes(event)) return
    event.stopPropagation()
    trapTab(root, event)
    if (event.defaultPrevented) return
    if (handleKey(event)) event.preventDefault()
  })
  on(root, 'keyup', (event) => {
    if (!passes(event)) event.stopPropagation()
  })

  // Focus can still end up outside the dialog (on the page body, say). Keys
  // from there are caught on their way down, before the game's listeners.
  const fromOutside = (event: Event): boolean => !(event.target instanceof Node && root.contains(event.target))
  const onWindowKeyDown = (event: KeyboardEvent): void => {
    if (!fromOutside(event) || passes(event)) return
    event.stopPropagation()
    trapTab(root, event)
    if (event.defaultPrevented) return
    if (handleKey(event)) event.preventDefault()
  }
  const onWindowKeyUp = (event: KeyboardEvent): void => {
    if (fromOutside(event) && !passes(event)) event.stopPropagation()
  }
  win.addEventListener('keydown', onWindowKeyDown, { capture: true, signal: ac.signal })
  win.addEventListener('keyup', onWindowKeyUp, { capture: true, signal: ac.signal })

  // -- open ----------------------------------------------------------------------------

  const returnFocus = doc.activeElement instanceof HTMLElement ? doc.activeElement : null
  let closed = false
  const resize = typeof ResizeObserver === 'function' ? new ResizeObserver(layout) : null

  function close(): void {
    if (closed) return
    closed = true
    drag = null
    if (raf) win.cancelAnimationFrame(raf)
    raf = 0
    resize?.disconnect()
    unsubscribeSession()
    session.dispose()
    ac.abort()
    root.remove()
    if (returnFocus && returnFocus.isConnected) returnFocus.focus({ preventScroll: true })
  }

  setTool('brush')
  setShapeEarth(true)
  setSize(START_SIZE)
  setMirror(false)
  paintPixels(0, 0, W, H)
  grow(unput, 0, 0, W, H)
  doc.body.append(root)
  if (resize) resize.observe(stage)
  else win.addEventListener('resize', layout, { signal: ac.signal })
  layout()
  refresh()
  toolButtons.get('brush')?.focus({ preventScroll: true })

  return { close }
}

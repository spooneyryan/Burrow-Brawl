// THE WEAPON ICONS: one small picture per weapon, drawn once as data and used
// in three places — the DOM weapon bar (as inline SVG), the HUD's weapon
// readout (as a data: image in the HUD document's CSS) and the canvas (the
// free-for-all weapon tags, and the digger itself in flight, through Path2D).
// One description, so the three can never drift apart.
//
// Each icon is a few filled parts on a 20 x 20 box, centred on (10, 10), and
// anything with a direction points to the right (+x), so the canvas can turn
// it along a heading. Colours match the in-world drawings in projectiles.ts
// and critters.ts.

import { WEAPON_CLUSTER, WEAPON_DIGGER, WEAPON_GRENADE, WEAPON_ROCKET, WEAPON_SHIELD, WEAPON_SHOTGUN } from '../sim/index.js'

export const ICON_SIZE = 20
const OUTLINE = '#1a1512'

interface Part {
  /** SVG path data, in the 20 x 20 box. */
  readonly d: string
  readonly fill: string
  /** Outline width; 0 for none. */
  readonly stroke: number
  /** Stroke only, no fill (for grooves and glints). */
  readonly line?: string
}

const part = (d: string, fill: string, stroke = 1): Part => ({ d, fill, stroke })
const line = (d: string, colour: string, width: number): Part => ({ d, fill: 'none', stroke: width, line: colour })

/** A circle as path data, so every part is one kind of thing. */
const circle = (cx: number, cy: number, r: number): string =>
  `M${cx + r} ${cy}A${r} ${r} 0 1 0 ${cx - r} ${cy}A${r} ${r} 0 1 0 ${cx + r} ${cy}Z`

const ICONS: Readonly<Record<number, readonly Part[]>> = {
  [WEAPON_ROCKET]: [
    part('M0.8 10L5 7.6L5 12.4Z', '#ff9f2e', 0),
    part('M3.6 4.8L8 8L8 12L3.6 15.2Z', '#8c2f26'),
    part('M5 7.4H13V12.6H5Z', '#d8dde2'),
    part('M13 7.4Q18 8.2 19.2 10Q18 11.8 13 12.6Z', '#d9483b'),
  ],
  [WEAPON_GRENADE]: [
    part('M8.6 3.2H11.4V6.6H8.6Z', '#b9bfc6'),
    part(circle(10, 11.4, 5.8), '#4a7a3a'),
    part(circle(8, 9.4, 1.6), 'rgba(255,255,255,0.4)', 0),
  ],
  [WEAPON_CLUSTER]: [
    part('M8.6 2.8H11.4V6.2H8.6Z', '#b9bfc6'),
    part(circle(10, 11.2, 6.2), '#c2452f'),
    part('M4.2 10H15.8V12.4H4.2Z', '#f2c94c', 0),
    part(circle(3, 16.6, 1.7), '#3a3433', 0.8),
    part(circle(17, 16.6, 1.7), '#3a3433', 0.8),
  ],
  [WEAPON_SHOTGUN]: [
    part('M1 9.4H8.4V12.6L3.4 15L1 13.4Z', '#7a4a26'),
    part('M7.4 8H19.2V10.8H7.4Z', '#3b3c42'),
    part('M9 10.8H12V13H9Z', '#3b3c42', 0.8),
  ],
  // An original burrowing gadget: an amber shell on stubby legs with a ribbed
  // drill cone for a nose and a little lamp eye.
  [WEAPON_DIGGER]: [
    line('M4 13.6L2.6 16.4M7.6 14.2L7 17M11 13.8L11.8 16.6', '#4a3424', 1.4),
    part('M2 10Q2 5.4 7.6 5.2H12.4V14.8H7.6Q2 14.6 2 10Z', '#d39a2c'),
    line('M7.4 5.6V14.4', '#8a5a18', 0.9),
    part('M12.4 5.2L19.4 10L12.4 14.8Z', '#c9cfd6'),
    line('M14.6 6.9L15.6 13.2M16.8 8.5L17.3 11.6', '#5c6168', 0.9),
    part(circle(10.2, 8.2, 1.3), '#ffe27a', 0.6),
  ],
  // A crest-shaped shield in sky blue with a pale stripe of light.
  [WEAPON_SHIELD]: [
    part('M10 1.6L17.2 4.2V9.8Q17.2 15.6 10 18.6Q2.8 15.6 2.8 9.8V4.2Z', '#4fa3de'),
    part('M10 4L14.8 5.8V9.8Q14.8 13.8 10 16.2Z', '#8fd0f6', 0),
    line('M5.6 6.4V10', 'rgba(255,255,255,0.85)', 1.4),
  ],
}

const partsOf = (id: number): readonly Part[] => ICONS[id] ?? ICONS[WEAPON_ROCKET]!

// -- SVG ---------------------------------------------------------------------

function svgMarkup(id: number): string {
  const body = partsOf(id)
    .map((p) => {
      if (p.line) return `<path d='${p.d}' fill='none' stroke='${p.line}' stroke-width='${p.stroke}' stroke-linecap='round'/>`
      const stroke = p.stroke > 0 ? ` stroke='${OUTLINE}' stroke-width='${p.stroke}' stroke-linejoin='round'` : ''
      return `<path d='${p.d}' fill='${p.fill}'${stroke}/>`
    })
    .join('')
  return `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 ${ICON_SIZE} ${ICON_SIZE}'>${body}</svg>`
}

/**
 * The icon as a `data:image/svg+xml` URL, fully percent-encoded: no angle
 * bracket, quote or `#` is left in it, so it passes the HUD's CSS sanitizer.
 */
export function weaponIconUrl(id: number): string {
  return `data:image/svg+xml,${encodeURIComponent(svgMarkup(id)).replace(/'/g, '%27').replace(/\(/g, '%28').replace(/\)/g, '%29')}`
}

const SVG_NS = 'http://www.w3.org/2000/svg'

/** The icon as an `<svg>` element, `size` CSS pixels square. */
export function weaponIconElement(doc: Document, id: number, size = 18): SVGSVGElement {
  const svg = doc.createElementNS(SVG_NS, 'svg')
  svg.setAttribute('viewBox', `0 0 ${ICON_SIZE} ${ICON_SIZE}`)
  svg.setAttribute('width', String(size))
  svg.setAttribute('height', String(size))
  svg.setAttribute('aria-hidden', 'true')
  svg.style.flex = 'none'
  svg.style.display = 'block'
  for (const p of partsOf(id)) {
    const path = doc.createElementNS(SVG_NS, 'path')
    path.setAttribute('d', p.d)
    if (p.line) {
      path.setAttribute('fill', 'none')
      path.setAttribute('stroke', p.line)
      path.setAttribute('stroke-width', String(p.stroke))
      path.setAttribute('stroke-linecap', 'round')
    } else {
      path.setAttribute('fill', p.fill)
      if (p.stroke > 0) {
        path.setAttribute('stroke', OUTLINE)
        path.setAttribute('stroke-width', String(p.stroke))
        path.setAttribute('stroke-linejoin', 'round')
      }
    }
    svg.append(path)
  }
  return svg
}

// -- canvas ------------------------------------------------------------------

let paths: Map<number, Path2D[]> | null = null

function pathsOf(id: number): Path2D[] {
  paths ??= new Map()
  let list = paths.get(id)
  if (!list) {
    list = partsOf(id).map((p) => new Path2D(p.d))
    paths.set(id, list)
  }
  return list
}

/**
 * Draw weapon `id`'s icon centred on (x, y), `size` world pixels square,
 * turned by `angle` (radians; the icon points along +x at 0). Leaves the
 * context as it found it, apart from the path.
 */
export function drawWeaponIcon(
  ctx: CanvasRenderingContext2D,
  id: number,
  x: number,
  y: number,
  size: number,
  angle = 0,
): void {
  if (typeof Path2D === 'undefined') return
  const parts = partsOf(id)
  const list = pathsOf(id)
  const k = size / ICON_SIZE
  ctx.save()
  ctx.translate(x, y)
  if (angle !== 0) ctx.rotate(angle)
  ctx.scale(k, k)
  ctx.translate(-ICON_SIZE / 2, -ICON_SIZE / 2)
  ctx.lineJoin = 'round'
  ctx.lineCap = 'round'
  for (let i = 0; i < parts.length; i += 1) {
    const p = parts[i]!
    const path = list[i]!
    if (p.line) {
      ctx.lineWidth = p.stroke
      ctx.strokeStyle = p.line
      ctx.stroke(path)
      continue
    }
    ctx.fillStyle = p.fill
    ctx.fill(path)
    if (p.stroke > 0) {
      ctx.lineWidth = p.stroke
      ctx.strokeStyle = OUTLINE
      ctx.stroke(path)
    }
  }
  ctx.restore()
}

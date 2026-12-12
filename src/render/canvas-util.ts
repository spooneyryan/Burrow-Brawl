// Small drawing helpers shared by the painters in this folder.

/** The one typeface everything drawn on the canvas uses. The HUD names the same stack. */
export const FONT_STACK = "'Trebuchet MS', 'Segoe UI', ui-sans-serif, system-ui, sans-serif"

/** The outline every world-anchored label wears, so it reads over sky and soil alike. */
export const TEXT_OUTLINE = 'rgba(22, 15, 10, 0.92)'

/**
 * A rounded rectangle as the current path. `ctx.roundRect` would do, but it is
 * recent enough that a slightly older browser would lose every panel to it.
 */
export function roundRectPath(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  const radius = Math.max(0, Math.min(r, w / 2, h / 2))
  ctx.beginPath()
  ctx.moveTo(x + radius, y)
  ctx.lineTo(x + w - radius, y)
  ctx.arcTo(x + w, y, x + w, y + radius, radius)
  ctx.lineTo(x + w, y + h - radius)
  ctx.arcTo(x + w, y + h, x + w - radius, y + h, radius)
  ctx.lineTo(x + radius, y + h)
  ctx.arcTo(x, y + h, x, y + h - radius, radius)
  ctx.lineTo(x, y + radius)
  ctx.arcTo(x, y, x + radius, y, radius)
  ctx.closePath()
}

/**
 * Text with an outline. The caller sets font, alignment, `lineWidth` and
 * `strokeStyle` once for a batch; this only picks the fill.
 */
export function outlinedText(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, fill: string): void {
  ctx.strokeText(text, x, y)
  ctx.fillStyle = fill
  ctx.fillText(text, x, y)
}

/** `#rrggbb` to `rgba(r, g, b, a)`, for the few places a team colour needs transparency. */
export function withAlpha(hex: string, alpha: number): string {
  const value = parseInt(hex.slice(1, 7), 16)
  if (!Number.isFinite(value)) return `rgba(255, 255, 255, ${alpha})`
  return `rgba(${(value >> 16) & 255}, ${(value >> 8) & 255}, ${value & 255}, ${alpha})`
}

export const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v)

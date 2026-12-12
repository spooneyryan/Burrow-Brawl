// THE CAMERA'S POINTER INPUT: wheel, pinch and drag, on the arena.
//
// Listens on the element that holds the canvas and the HUD layer (#arena),
// so it hears the canvas and anything laid over it that lets pointer events
// through. Ignores anything aimed at a button or a form field.
//
//   wheel                 zoom about the pointer (eased by the camera)
//   ctrl + wheel          a trackpad pinch: the same, more sensitive
//   drag, any button      pan; past a few pixels only, so a click stays a click
//   one-finger drag       pan
//   two-finger pinch      zoom about the fingers and pan with them, at once
//
// A right-button drag eats the context menu that follows it; a plain right
// click keeps it. A left drag eats the click that follows it. The keyboard is
// the shell's: it calls `renderer.camera.zoomBy` and `reset`.

import type { Camera, DesignPoint } from './camera.js'

/** Pixels (CSS) a pointer must move with a button down before it counts as a drag. */
const DRAG_SLOP = 5
/** Zoom per pixel of wheel: a mouse notch (100 px) is about x0.78 or x1.28. */
const WHEEL_RATE = 0.0025
/** A trackpad pinch reports small ctrl-wheel deltas; it wants more per pixel. */
const PINCH_RATE = 0.011
/** A context menu or click this soon after a drag ended belongs to the drag. */
const AFTER_DRAG_MS = 400

const IGNORE = 'button, input, select, textarea, label, a[href], [contenteditable=""], [contenteditable="true"]'

function ignored(target: EventTarget | null): boolean {
  const element = target as { closest?: (selector: string) => unknown } | null
  return !!element && typeof element.closest === 'function' && !!element.closest(IGNORE)
}

const now = (): number => (typeof performance !== 'undefined' ? performance.now() : Date.now())

/**
 * Wire pointer input on `element` to `camera`. `toDesign` maps client
 * coordinates to design space. Returns a function that removes every listener.
 */
export function attachCameraInput(
  element: HTMLElement,
  camera: Camera,
  toDesign: (clientX: number, clientY: number, out: DesignPoint) => void,
  designPerCss: () => number,
): () => void {
  // One mouse or pen drag at a time.
  let dragId = -1
  let dragButton = -1
  let dragging = false
  let startX = 0
  let startY = 0
  let lastX = 0
  let lastY = 0
  let rightDragEndedAt = -Infinity
  let leftDragEndedAt = -Infinity

  // Up to two touches. A third finger is ignored.
  const touchId = [-1, -1]
  const touchX = [0, 0]
  const touchY = [0, 0]
  let touchDragging = false
  let touchStartX = 0
  let touchStartY = 0

  const a: DesignPoint = { x: 0, y: 0 }
  const b: DesignPoint = { x: 0, y: 0 }

  function capture(id: number): void {
    try {
      element.setPointerCapture(id)
    } catch {
      // A pointer that is already gone cannot be captured; the drag still works.
    }
  }

  function touchCount(): number {
    return (touchId[0]! >= 0 ? 1 : 0) + (touchId[1]! >= 0 ? 1 : 0)
  }

  function onWheel(event: WheelEvent): void {
    if (ignored(event.target)) return
    event.preventDefault()
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 800 : 1
    const delta = event.deltaY * unit
    if (!Number.isFinite(delta) || delta === 0) return
    let factor = Math.exp(-delta * (event.ctrlKey ? PINCH_RATE : WHEEL_RATE))
    factor = factor < 0.5 ? 0.5 : factor > 2 ? 2 : factor
    camera.zoomBy(factor, event.clientX, event.clientY)
  }

  function onPointerDown(event: PointerEvent): void {
    if (ignored(event.target)) return
    if (event.pointerType === 'touch') {
      const slot = touchId[0]! < 0 ? 0 : touchId[1]! < 0 ? 1 : -1
      if (slot < 0) return
      touchId[slot] = event.pointerId
      touchX[slot] = event.clientX
      touchY[slot] = event.clientY
      if (touchCount() === 2) {
        // A pinch starts: it is a camera gesture from the first moment.
        touchDragging = true
        camera.hold(true)
      } else {
        touchDragging = false
        touchStartX = event.clientX
        touchStartY = event.clientY
      }
      return
    }
    if (dragId >= 0) return
    if (event.button !== 0 && event.button !== 1 && event.button !== 2) return
    dragId = event.pointerId
    dragButton = event.button
    dragging = false
    startX = lastX = event.clientX
    startY = lastY = event.clientY
  }

  function onPointerMove(event: PointerEvent): void {
    if (event.pointerType === 'touch') {
      const slot = touchId[0] === event.pointerId ? 0 : touchId[1] === event.pointerId ? 1 : -1
      if (slot < 0) return
      if (touchCount() === 2) {
        const other = 1 - slot
        const ox = touchX[other]!
        const oy = touchY[other]!
        const before = Math.hypot(touchX[slot]! - ox, touchY[slot]! - oy)
        const after = Math.hypot(event.clientX - ox, event.clientY - oy)
        toDesign((touchX[slot]! + ox) / 2, (touchY[slot]! + oy) / 2, a)
        toDesign((event.clientX + ox) / 2, (event.clientY + oy) / 2, b)
        touchX[slot] = event.clientX
        touchY[slot] = event.clientY
        camera.pinch(a.x, a.y, b.x, b.y, before > 0 && after > 0 ? after / before : 1)
        return
      }
      if (!touchDragging) {
        if (Math.hypot(event.clientX - touchStartX, event.clientY - touchStartY) < DRAG_SLOP) return
        touchDragging = true
        camera.hold(true)
      }
      const scale = designPerCss()
      camera.panBy((event.clientX - touchX[slot]!) * scale, (event.clientY - touchY[slot]!) * scale)
      touchX[slot] = event.clientX
      touchY[slot] = event.clientY
      return
    }
    if (event.pointerId !== dragId) return
    if (!dragging) {
      if (Math.hypot(event.clientX - startX, event.clientY - startY) < DRAG_SLOP) return
      dragging = true
      capture(event.pointerId)
      camera.hold(true)
    }
    const scale = designPerCss()
    camera.panBy((event.clientX - lastX) * scale, (event.clientY - lastY) * scale)
    lastX = event.clientX
    lastY = event.clientY
  }

  function onPointerEnd(event: PointerEvent): void {
    if (event.pointerType === 'touch') {
      const slot = touchId[0] === event.pointerId ? 0 : touchId[1] === event.pointerId ? 1 : -1
      if (slot < 0) return
      touchId[slot] = -1
      if (touchCount() === 0) {
        if (touchDragging) camera.hold(false)
        touchDragging = false
      } else {
        // Back to one finger after a pinch: it carries on panning from where it is.
        const rest = touchId[0]! >= 0 ? 0 : 1
        touchStartX = touchX[rest]!
        touchStartY = touchY[rest]!
      }
      return
    }
    if (event.pointerId !== dragId) return
    if (dragging) {
      camera.hold(false)
      if (dragButton === 2) rightDragEndedAt = now()
      else if (dragButton === 0) leftDragEndedAt = now()
    }
    dragId = -1
    dragButton = -1
    dragging = false
  }

  function onContextMenu(event: MouseEvent): void {
    // Only a menu that ends a right-button drag. (Where the menu opens on
    // press rather than release, a drag cannot be told from a click yet, so
    // the menu shows and the drag does not happen.)
    if ((dragging && dragButton === 2) || now() - rightDragEndedAt < AFTER_DRAG_MS) {
      event.preventDefault()
      rightDragEndedAt = -Infinity
    }
  }

  function onClick(event: MouseEvent): void {
    if (now() - leftDragEndedAt < AFTER_DRAG_MS) {
      event.preventDefault()
      event.stopPropagation()
      leftDragEndedAt = -Infinity
    }
  }

  // The middle button: no autoscroll on press, no paste or link on release.
  function onMiddle(event: MouseEvent): void {
    if (event.button === 1 && !ignored(event.target)) event.preventDefault()
  }

  element.addEventListener('wheel', onWheel, { passive: false })
  element.addEventListener('pointerdown', onPointerDown)
  element.addEventListener('pointermove', onPointerMove)
  element.addEventListener('pointerup', onPointerEnd)
  element.addEventListener('pointercancel', onPointerEnd)
  element.addEventListener('contextmenu', onContextMenu)
  element.addEventListener('click', onClick, true)
  element.addEventListener('mousedown', onMiddle)
  element.addEventListener('auxclick', onMiddle)

  return () => {
    element.removeEventListener('wheel', onWheel)
    element.removeEventListener('pointerdown', onPointerDown)
    element.removeEventListener('pointermove', onPointerMove)
    element.removeEventListener('pointerup', onPointerEnd)
    element.removeEventListener('pointercancel', onPointerEnd)
    element.removeEventListener('contextmenu', onContextMenu)
    element.removeEventListener('click', onClick, true)
    element.removeEventListener('mousedown', onMiddle)
    element.removeEventListener('auxclick', onMiddle)
  }
}

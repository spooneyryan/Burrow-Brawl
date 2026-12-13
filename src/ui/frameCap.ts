// THE FRAME CAP: animation frames, at most `cap()` a second. The browser
// offers one per screen refresh (60, 120, 144 a second...); a frame offered
// before the next one is due is passed over and the browser asked again.
// Frames are due on a steady beat, `1000 / cap` ms apart, so 90 on a 120 Hz
// screen draws three refreshes in four rather than every other one.

export interface FrameLimiter {
  request(callback: (timestamp: number) => void): number
  cancel(handle: number): void
}

/** A refresh this close to the beat counts as on it: refresh times wobble by a fraction of a millisecond. */
const SLACK_MS = 1

export function createFrameCap(win: Window, cap: () => number): FrameLimiter {
  let handle = 0
  let due = -Infinity

  return {
    request(callback) {
      const offered = (timestamp: number): void => {
        const interval = 1000 / Math.max(1, cap())
        if (timestamp < due - SLACK_MS) {
          handle = win.requestAnimationFrame(offered)
          return
        }
        // On the beat; and a beat fallen far behind (a slow screen, a tab in
        // the background) starts again from now rather than catching up.
        due = timestamp - due > interval ? timestamp + interval : due + interval
        callback(timestamp)
      }
      handle = win.requestAnimationFrame(offered)
      return handle
    },
    cancel() {
      win.cancelAnimationFrame(handle)
    },
  }
}

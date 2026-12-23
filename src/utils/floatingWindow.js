// Where the floating video window sits and how big it is, kept on screen and
// never taking over the page: a size remembered on a big monitor can't fill an
// iPad, and a window dragged near an edge stays reachable after a resize.

export const MIN_W = 180
export const MIN_H = 120
export const BAR_H = 32 // the title bar: all that shows while hidden
const MARGIN = 16

/** The largest the window may be: 40% of a small screen, half of a big one. */
export function maxWindowSize(vw, vh) {
  const small = vw < 1400 || vh < 900
  const f = small ? 0.4 : 0.5
  return { w: Math.max(MIN_W, Math.round(vw * f)), h: Math.max(MIN_H, Math.round(vh * f)) }
}

const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), Math.max(lo, hi))
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null)

/**
 * The window's position and size for this viewport, from what was saved
 * ({pos:{x,y}, size:{w,h}}, or nothing): the size within the limits, and the
 * window wholly on screen. With no saved position it sits in the bottom-right
 * corner, placed from its size.
 */
export function fitWindow(saved, vw, vh, { defaults = { w: 300, h: 210 }, collapsed = false } = {}) {
  const max = maxWindowSize(vw, vh)
  const w = clamp(num(saved?.size?.w) ?? defaults.w, MIN_W, max.w)
  const h = clamp(num(saved?.size?.h) ?? defaults.h, MIN_H, max.h)
  const shownH = collapsed ? BAR_H : h
  const x0 = num(saved?.pos?.x) ?? vw - w - MARGIN
  const y0 = num(saved?.pos?.y) ?? vh - h - MARGIN
  return {
    pos: { x: Math.round(clamp(x0, 0, vw - w)), y: Math.round(clamp(y0, 0, vh - shownH)) },
    size: { w: Math.round(w), h: Math.round(h) },
    max,
  }
}

/**
 * A toggle that ignores a second press within `ms` (an iPad tap can arrive
 * as two clicks, which hid the window and showed it again at once).
 */
export function debouncedToggle(ms = 500, now = () => Date.now()) {
  let last = -Infinity
  return (fn) => {
    const t = now()
    if (t - last < ms) return false
    last = t
    fn()
    return true
  }
}

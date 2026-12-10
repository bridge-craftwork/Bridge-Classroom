// The stage: the teacher's lesson page and ink, mirrored to the class.
// Protocol: bridge-table-service docs/stage-protocol.md. Pure helpers here;
// the socket wiring is useStage.js, drawing is components/stage/.

const WS_URL = import.meta.env.VITE_TABLE_WS_URL || 'wss://tables.bridge-craftwork.com/ws'

/** The table service's HTTP base, from its WebSocket URL (ws(s)://host/ws → http(s)://host). */
export const STAGE_HTTP = WS_URL.replace(/^ws/, 'http').replace(/\/ws\/?$/, '')
export const STAGE_WS = WS_URL

export const blobUrl = (hash) => `${STAGE_HTTP}/stage/blob/${hash}`

export function emptyStage() {
  return { doc: null, page: 0, strokes: {}, presenter: false, view: null }
}

/**
 * Fold one stage frame into the state (returns a new object; the old one is untouched).
 * `stage` replaces everything; `stage_ev` applies one change.
 */
export function applyStageFrame(state, msg) {
  if (!msg) return state
  if (msg.t === 'stage' || msg.t === 'stage_welcome') {
    const s = msg.t === 'stage' ? msg : msg.stage || {}
    return { doc: s.doc || null, page: s.page || 0, strokes: s.strokes || {}, presenter: !!s.presenter, view: s.view || null }
  }
  if (msg.t !== 'stage_ev') return state
  const key = String(msg.page)
  switch (msg.kind) {
    case 'page': return { ...state, page: msg.page, view: null } // a page turn shows the whole page
    case 'view': return { ...state, view: msg.view || null }
    case 'stroke': return { ...state, strokes: { ...state.strokes, [key]: [...(state.strokes[key] || []), msg.stroke] } }
    case 'erase': {
      const gone = new Set(msg.ids || [])
      return { ...state, strokes: { ...state.strokes, [key]: (state.strokes[key] || []).filter((s) => !gone.has(s.id)) } }
    }
    case 'clear': {
      const next = { ...state.strokes }
      delete next[key]
      return { ...state, strokes: next }
    }
    case 'presenter': return { ...state, presenter: !!msg.connected }
    default: return state
  }
}

/**
 * An SVG path for a stroke in a w × h box: points are page-relative (0–1),
 * smoothed with quadratic curves through the midpoints, as PencilKit-ish ink.
 */
export function strokePath(points, w, h) {
  if (!points || !points.length) return ''
  const P = points.map(([x, y]) => [x * w, y * h])
  if (P.length === 1) {
    const [x, y] = P[0]
    return `M${x.toFixed(1)} ${y.toFixed(1)} l0.01 0`
  }
  let d = `M${P[0][0].toFixed(1)} ${P[0][1].toFixed(1)}`
  for (let i = 1; i < P.length - 1; i++) {
    const mx = (P[i][0] + P[i + 1][0]) / 2
    const my = (P[i][1] + P[i + 1][1]) / 2
    d += ` Q${P[i][0].toFixed(1)} ${P[i][1].toFixed(1)} ${mx.toFixed(1)} ${my.toFixed(1)}`
  }
  const last = P[P.length - 1]
  d += ` L${last[0].toFixed(1)} ${last[1].toFixed(1)}`
  return d
}

/** Upload a PDF or picture for the stage. Returns its content hash. */
export async function uploadBlob(code, fileOrBlob) {
  const res = await fetch(`${STAGE_HTTP}/stage/blob`, { method: 'POST', headers: { 'x-stage-code': code }, body: fileOrBlob })
  if (res.status === 403) throw new Error('That pairing code isn’t current — get a new one from the console.')
  if (!res.ok) throw new Error(`Upload failed (${res.status})`)
  const j = await res.json()
  return j.hash
}

/** True when a stroke's points carry their own pen widths ([x, y, w]: pressure). */
export const hasPressure = (s) => s.tool !== 'highlighter' && Array.isArray(s.points?.[0]) && s.points[0].length > 2

/**
 * A pressure stroke as one filled shape: a disc at every point (its diameter
 * the pen's width there) joined to the next by the band between them. Every
 * piece winds the same way, so with the default nonzero fill they merge into
 * one solid stroke that thickens and thins as the pen pressed. SVG strokes
 * have one width, which flattened the presenter's pressure.
 */
export function strokeOutline(points, w, h) {
  const P = points.map(([x, y, pw]) => [x * w, y * h, Math.max(0.15, ((pw || 0.003) * w) / 2)])
  const f = (n) => n.toFixed(2)
  const disc = ([x, y, r]) => `M${f(x - r)} ${f(y)}a${f(r)} ${f(r)} 0 1 0 ${f(2 * r)} 0a${f(r)} ${f(r)} 0 1 0 ${f(-2 * r)} 0Z`
  let d = disc(P[0])
  for (let i = 1; i < P.length; i++) {
    const [x0, y0, r0] = P[i - 1]
    const [x1, y1, r1] = P[i]
    const len = Math.hypot(x1 - x0, y1 - y0)
    if (len > Math.abs(r1 - r0)) {
      // the band touching both discs: outer tangents, for discs of different sizes
      const ux = (x1 - x0) / len, uy = (y1 - y0) / len
      const k = (r0 - r1) / len, m = Math.sqrt(1 - k * k)
      const nx = k * ux - m * uy, ny = k * uy + m * ux // one side's normal
      const ox = k * ux + m * uy, oy = k * uy - m * ux // the other side's
      d += `M${f(x0 + nx * r0)} ${f(y0 + ny * r0)}L${f(x1 + nx * r1)} ${f(y1 + ny * r1)}L${f(x1 + ox * r1)} ${f(y1 + oy * r1)}L${f(x0 + ox * r0)} ${f(y0 + oy * r0)}Z`
    }
    d += disc(P[i])
  }
  return d
}

/** Drop near-duplicate points (under ~0.15% of the page) so strokes stay small. */
export function thinPoints(points, min = 0.0015) {
  const out = []
  for (const p of points) {
    const q = out[out.length - 1]
    if (!q || Math.hypot(p[0] - q[0], p[1] - q[1]) >= min) out.push(p)
  }
  if (out.length && points.length && out[out.length - 1] !== points[points.length - 1]) out.push(points[points.length - 1])
  return out
}

export const MAX_ZOOM = 8

/** A zoom kept in range: z in 1..MAX_ZOOM, the centre where the zoomed page still fills the view. Null = the whole page. */
export function clampView(z, cx, cy) {
  z = Math.min(MAX_ZOOM, Math.max(1, z))
  if (z < 1.001) return null
  const half = 0.5 / z
  const c = (x) => Math.min(1 - half, Math.max(half, x))
  return { z, cx: c(cx), cy: c(cy) }
}

/**
 * A view as the region of the page it shows: { cx, cy, w, h }, page-relative.
 * Takes the service's region views, zoom-only ones ({ z, cx, cy }, a page-shaped
 * region 1/z across) and null (the whole page).
 */
export function regionOf(view) {
  const whole = { cx: 0.5, cy: 0.5, w: 1, h: 1 }
  if (!view) return whole
  const side = (x) => Math.min(1, Math.max(1 / MAX_ZOOM, x))
  const z = Math.min(MAX_ZOOM, Math.max(1, view.z || 1))
  const w = side(view.w ?? 1 / z)
  const h = side(view.h ?? 1 / z)
  if (w >= 1 && h >= 1) return whole
  const c = (x, span) => Math.min(1 - span / 2, Math.max(span / 2, x ?? 0.5))
  return { cx: c(view.cx, w), cy: c(view.cy, h), w, h }
}

/**
 * Zoom and pan as one gesture: the page point that was under `from` (box-relative
 * 0–1, under the view `view0`) ends up under `to` at zoom `newZ`. A pinch passes
 * the starting and current finger midpoints; zooming about a cursor passes the
 * same point twice. Returns the new view (or null for the whole page).
 */
export function pinchView(view0, newZ, from, to) {
  const z0 = view0?.z || 1
  const c0 = view0 ? [view0.cx, view0.cy] : [0.5, 0.5]
  const p = [0, 1].map((i) => c0[i] + (from[i] - 0.5) / z0)
  const z = Math.min(MAX_ZOOM, Math.max(1, newZ))
  return clampView(z, p[0] - (to[0] - 0.5) / z, p[1] - (to[1] - 0.5) / z)
}
export const zoomAbout = (view, newZ, at) => pinchView(view, newZ, at, at)

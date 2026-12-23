// The stage: the teacher's lesson page and ink, mirrored to the class.
// Protocol: bridge-table-service docs/stage-protocol.md. Pure helpers here;
// the socket wiring is useStage.js, drawing is components/stage/.

const WS_URL = import.meta.env.VITE_TABLE_WS_URL || 'wss://tables.bridge-craftwork.com/ws'

/** The table service's HTTP base, from its WebSocket URL (ws(s)://host/ws → http(s)://host). */
export const STAGE_HTTP = WS_URL.replace(/^ws/, 'http').replace(/\/ws\/?$/, '')
export const STAGE_WS = WS_URL

export const blobUrl = (hash) => `${STAGE_HTTP}/stage/blob/${hash}`

export function emptyStage() {
  return { doc: null, page: 0, strokes: {}, presenter: false, view: null, focus: 'tables', video: null, feature: null }
}

/** Where the console's Present | Screen | Tables | Featured switch can send the class. */
export const FOCI = ['present', 'screen', 'tables', 'feature']

export const SEATS = ['N', 'E', 'S', 'W']
/** The hands the class sees at a featured table until the teacher changes it. */
export const FEATURE_SHOW = ['N', 'S']

/** The featured table, `{table, show}`, or null. */
export function cleanFeature(f) {
  if (!f || typeof f.table !== 'string' || !f.table) return null
  const show = Array.isArray(f.show) ? SEATS.filter((s) => f.show.includes(s)) : FEATURE_SHOW
  return { table: f.table, show }
}

/** The class video's join details, `{session, token}`, or null. */
const cleanVideo = (v) => (v && typeof v.session === 'string' && typeof v.token === 'string' ? { session: v.session, token: v.token } : null)

/**
 * Fold one stage frame into the state (returns a new object; the old one is untouched).
 * `stage` replaces everything; `stage_ev` applies one change.
 */
export function applyStageFrame(state, msg) {
  if (!msg) return state
  if (msg.t === 'stage' || msg.t === 'stage_welcome') {
    const s = msg.t === 'stage' ? msg : msg.stage || {}
    // `focus`: where the console's switch sends the class (a service without
    // the switch: the stage whenever something is on it)
    const feature = cleanFeature(s.feature)
    let focus = FOCI.includes(s.focus) ? s.focus : s.doc ? 'present' : 'tables'
    if (focus === 'feature' && !feature) focus = 'tables'
    return { doc: s.doc || null, page: s.page || 0, strokes: s.strokes || {}, presenter: !!s.presenter, view: s.view || null, focus, video: cleanVideo(s.video), feature: focus === 'feature' ? feature : null }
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
    case 'focus': {
      if (!FOCI.includes(msg.focus)) return state
      const feature = msg.focus === 'feature' ? cleanFeature(msg.feature) : null
      if (msg.focus === 'feature' && !feature) return state
      return { ...state, focus: msg.focus, feature }
    }
    case 'feature': {
      const feature = cleanFeature(msg.feature)
      return feature && state.focus === 'feature' ? { ...state, feature } : state
    }
    case 'video': return { ...state, video: cleanVideo(msg.video) }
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
  if (res.status === 413) throw new Error('the file is too big to send to the class. Try a smaller one (fewer pages, or smaller pictures).')
  if (!res.ok) {
    let why = ''
    try { why = (await res.text()).slice(0, 200).trim() } catch { /* no body */ }
    throw new Error(`the upload failed (${res.status}${why ? `: ${why}` : ''})`)
  }
  const j = await res.json()
  return j.hash
}

/**
 * "Class sees …" for the presenter in the console: what the class was sent, as
 * the service echoed it back to the console (`echo`: the console's stage,
 * {doc, page}), against what the presenter has open (`open`). `settled`:
 * the two have had time to agree, so a difference is real.
 *
 * @returns null (nothing to say) | { text, warn, title }
 */
export function classSees(open, echo, { settled = true } = {}) {
  if (!echo) return null
  const sent = echo.doc || null
  const mine = open?.doc || null
  if (!sent && !mine) return null
  const name = (d) => d?.name || 'a page'
  const text = sent ? `Class sees: ${name(sent)}, page ${echo.page || 1}` : 'Class sees: nothing yet'
  const same = !!sent && !!mine && sent.hash === mine.hash && (echo.page || 1) === (open.page || 1)
  if (same || !settled) return { text, warn: false, title: 'What the class has, as the table service reports it' }
  const want = mine ? `${name(mine)}, page ${open.page || 1}` : 'nothing'
  return { text: `⚠ ${text}`, warn: true, title: `You have ${want} open, but the class hasn’t received it. Turn the page again, or reopen the file.` }
}

/**
 * The sender keeps only the points a stroke's shape needs, so on a gentle
 * curve they can be far apart, and joining them straight shows as facets
 * (small bumps along both edges) once the class zooms in. Fill each gap with
 * points on a centripetal Catmull-Rom curve through its neighbours (no
 * overshoot when the spacing is uneven), the radius blended along, about
 * every 2 units of the 1000-wide drawing.
 */
export function smoothCentre(P) {
  if (P.length < 3) return P
  const out = [P[0]]
  const at = (i) => P[Math.max(0, Math.min(P.length - 1, i))]
  for (let i = 0; i < P.length - 1; i++) {
    const p0 = at(i - 1), p1 = at(i), p2 = at(i + 1), p3 = at(i + 2)
    const len = Math.hypot(p2[0] - p1[0], p2[1] - p1[1])
    const n = Math.min(16, Math.floor(len / 2))
    const knot = (a, b) => Math.sqrt(Math.hypot(b[0] - a[0], b[1] - a[1])) || 1e-6
    const t1 = knot(p0, p1), t2 = t1 + knot(p1, p2), t3 = t2 + knot(p2, p3)
    const lerp = (a, b, ta, tb, t) => [0, 1].map((k) => ((tb - t) * a[k] + (t - ta) * b[k]) / (tb - ta))
    for (let j = 1; j <= n; j++) {
      const t = t1 + ((t2 - t1) * j) / (n + 1)
      const a1 = lerp(p0, p1, 0, t1, t), a2 = lerp(p1, p2, t1, t2, t), a3 = lerp(p2, p3, t2, t3, t)
      const b1 = lerp(a1, a2, 0, t2, t), b2 = lerp(a2, a3, t1, t3, t)
      const c = lerp(b1, b2, t1, t2, t)
      out.push([c[0], c[1], p1[2] + ((p2[2] - p1[2]) * j) / (n + 1)])
    }
    out.push(p2)
  }
  return out
}

/** True when a stroke's points carry their own pen widths ([x, y, w]: pressure). */
export const hasPressure = (s) => s.tool !== 'highlighter' && Array.isArray(s.points?.[0]) && s.points[0].length > 2

/**
 * A pressure stroke as one filled shape: both edges of the line, each the
 * centre offset by the pen's half-width there, closed by round ends. The centre
 * is filled in along a smooth curve and the width is smoothed along the
 * stroke, so the edges come out smooth: pressure readings wobble a little from
 * point to point, and drawing each point's own disc showed that as bumps.
 * A disc is added at any sharp turn, where the inside edge folds over itself.
 */
export function strokeOutline(points, w, h) {
  const P = smoothCentre(points.map(([x, y, pw]) => [x * w, y * h, Math.max(0.15, ((pw || 0.003) * w) / 2)]))
  const f = (n) => n.toFixed(2)
  const disc = ([x, y, r]) => `M${f(x - r)} ${f(y)}a${f(r)} ${f(r)} 0 1 0 ${f(2 * r)} 0a${f(r)} ${f(r)} 0 1 0 ${f(-2 * r)} 0Z`
  if (P.length < 2) return disc(P[0])
  // smooth over a few pen-widths: real pressure changes over much longer runs
  const mid = [...P.map((p) => p[2])].sort((a, b) => a - b)[P.length >> 1]
  const R = smoothRadii(P, Math.max(6, 8 * mid))
  const L = [], Rt = []
  for (let i = 0; i < P.length; i++) {
    const a = P[Math.max(0, i - 1)], b = P[Math.min(P.length - 1, i + 1)]
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
    const nx = -(b[1] - a[1]) / len, ny = (b[0] - a[0]) / len
    L.push(`${f(P[i][0] + nx * R[i])} ${f(P[i][1] + ny * R[i])}`)
    Rt.push(`${f(P[i][0] - nx * R[i])} ${f(P[i][1] - ny * R[i])}`)
  }
  let d = `M${L.join('L')}L${Rt.reverse().join('L')}Z`
  d += disc([P[0][0], P[0][1], R[0]]) + disc([P.at(-1)[0], P.at(-1)[1], R.at(-1)])
  for (let i = 1; i < P.length - 1; i++) {
    const ux = P[i][0] - P[i - 1][0], uy = P[i][1] - P[i - 1][1]
    const vx = P[i + 1][0] - P[i][0], vy = P[i + 1][1] - P[i][1]
    const turn = Math.abs(Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy))
    if (turn > 0.35) d += disc([P[i][0], P[i][1], R[i]])
  }
  return d
}

/** Each point's radius averaged with its neighbours' within `span` along the stroke (a triangle window). */
export function smoothRadii(P, span) {
  const s = [0]
  for (let i = 1; i < P.length; i++) s.push(s[i - 1] + Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]))
  return P.map((_, i) => {
    let sum = 0, wsum = 0
    for (let j = i; j >= 0 && s[i] - s[j] <= span; j--) { const wt = 1 - (s[i] - s[j]) / span + 1e-6; sum += P[j][2] * wt; wsum += wt }
    for (let j = i + 1; j < P.length && s[j] - s[i] <= span; j++) { const wt = 1 - (s[j] - s[i]) / span + 1e-6; sum += P[j][2] * wt; wsum += wt }
    return sum / wsum
  })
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

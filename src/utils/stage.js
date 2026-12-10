// The stage: the teacher's lesson page and ink, mirrored to the class.
// Protocol: bridge-table-service docs/stage-protocol.md. Pure helpers here;
// the socket wiring is useStage.js, drawing is components/stage/.

const WS_URL = import.meta.env.VITE_TABLE_WS_URL || 'wss://tables.bridge-craftwork.com/ws'

/** The table service's HTTP base, from its WebSocket URL (ws(s)://host/ws → http(s)://host). */
export const STAGE_HTTP = WS_URL.replace(/^ws/, 'http').replace(/\/ws\/?$/, '')
export const STAGE_WS = WS_URL

export const blobUrl = (hash) => `${STAGE_HTTP}/stage/blob/${hash}`

export function emptyStage() {
  return { doc: null, page: 0, strokes: {}, presenter: false }
}

/**
 * Fold one stage frame into the state (returns a new object; the old one is untouched).
 * `stage` replaces everything; `stage_ev` applies one change.
 */
export function applyStageFrame(state, msg) {
  if (!msg) return state
  if (msg.t === 'stage' || msg.t === 'stage_welcome') {
    const s = msg.t === 'stage' ? msg : msg.stage || {}
    return { doc: s.doc || null, page: s.page || 0, strokes: s.strokes || {}, presenter: !!s.presenter }
  }
  if (msg.t !== 'stage_ev') return state
  const key = String(msg.page)
  switch (msg.kind) {
    case 'page': return { ...state, page: msg.page }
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

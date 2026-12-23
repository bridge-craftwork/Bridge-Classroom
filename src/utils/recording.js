// Recording the class from the teacher's browser (RecordView, #/tables/record).
// The recorder is a second window of the teacher's: it shows what a student
// would see — the teacher's page, the shared window, or Table 1 — with the
// teacher's camera in the corner and made-up names for the students, and
// records itself (tab capture) into a folder on the teacher's computer, one
// folder per class named like Zoom's local recordings, so a job that uploads
// Zoom recordings picks these up too.
//
// Over the display relay (utils/display.js):
//   rec       set by the recorder to 'teacher' every few seconds:
//             { state: 'ready' | 'recording', startedAt?, folder?, at }
//   rec.cmd   set by the console to 'teacher': { stop: <ms> } — stop and save
//   rec.on    set by the recorder to 'all' while recording: { on: true } —
//             students see "This class is being recorded"

import { finalContract, isComplete } from '@bridge-craftwork/bridge-components/core'

export const REC_KEY = 'rec'
export const REC_CMD_KEY = 'rec.cmd'
export const REC_ALL_KEY = 'rec.on'
/** How often the recorder says it's alive, and how long the console trusts it. */
export const HEARTBEAT_MS = 10000
export const STALE_MS = 30000

const pad = (n) => String(n).padStart(2, '0')

/** "2026-12-16 12.00.32 LLNL Tuesday Bridge Lesson": Zoom's local-recording folder name, local time. */
export function folderName(date, title) {
  const d = date instanceof Date ? date : new Date(date)
  const stamp = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}.${pad(d.getMinutes())}.${pad(d.getSeconds())}`
  const clean = String(title || '').replace(/[/\\:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim()
  return clean ? `${stamp} ${clean}` : stamp
}

/** The best format the browser records: MP4 (what YouTube and the upload job want), else WebM. */
export function pickFormat(isTypeSupported = (t) => globalThis.MediaRecorder?.isTypeSupported?.(t)) {
  const options = [
    { mimeType: 'video/mp4;codecs=avc1.42E01F,mp4a.40.2', ext: 'mp4' },
    { mimeType: 'video/mp4;codecs=avc1,mp4a', ext: 'mp4' },
    { mimeType: 'video/mp4', ext: 'mp4' },
    { mimeType: 'video/webm;codecs=vp9,opus', ext: 'webm' },
    { mimeType: 'video/webm', ext: 'webm' },
  ]
  for (const o of options) {
    try { if (isTypeSupported(o.mimeType)) return o } catch { /* keep looking */ }
  }
  return null
}

/** The recorder's last word, from the console's side: { live, recording, startedAt }. */
export function recorderStatus(value, now = Date.now()) {
  const live = !!value && typeof value.at === 'number' && now - value.at < STALE_MS
  return { live, recording: live && value.state === 'recording', startedAt: live ? value.startedAt || null : null }
}

/** "1:02:09" / "4:05". */
export function clock(ms) {
  const s = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  return h ? `${h}:${pad(m)}:${pad(s % 60)}` : `${m}:${pad(s % 60)}`
}

// ── made-up names, so the recording doesn't identify students ──────────────

export const ALIAS_POOL = [
  'Avery', 'Blake', 'Casey', 'Dana', 'Ellis', 'Finley', 'Gray', 'Harper', 'Indigo', 'Jules',
  'Kendall', 'Lane', 'Morgan', 'Noel', 'Oakley', 'Parker', 'Quinn', 'Reese', 'Sage', 'Tatum',
  'Umber', 'Vale', 'Wren', 'Xen', 'Yarrow', 'Zephyr', 'Arden', 'Briar', 'Cove', 'Dale',
  'Emery', 'Fern', 'Glen', 'Hollis', 'Ivory', 'Jory', 'Kit', 'Linden', 'Marlo', 'Nico',
]

function hash(s) {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) }
  return h >>> 0
}

/**
 * A name → made-up name function that keeps each student's alias for the
 * whole recording (and, with a stored map, across recordings). `keep` names
 * (the teacher) are shown as they are.
 */
export function makeAliaser(saved = {}, keep = []) {
  const map = { ...saved }
  const kept = new Set(keep.map((n) => String(n).trim().toLowerCase()).filter(Boolean))
  const fn = (name) => {
    const key = String(name || '').trim().toLowerCase()
    if (!key) return name
    if (kept.has(key)) return name
    if (map[key]) return map[key]
    const used = new Set(Object.values(map))
    const start = hash(key) % ALIAS_POOL.length
    let pick = null
    for (let i = 0; i < ALIAS_POOL.length && !pick; i++) {
      const cand = ALIAS_POOL[(start + i) % ALIAS_POOL.length]
      if (!used.has(cand)) pick = cand
    }
    map[key] = pick || `Student ${Object.keys(map).length + 1}`
    return map[key]
  }
  fn.map = map
  return fn
}

// ── Table 1, as a student at South would see it ────────────────────────────

const DEAL_RE = /^[NESW]:\S+(\s+\S+){3}$/
const PARTNER = { N: 'S', S: 'N', E: 'W', W: 'E' }

/** The table the recording follows: Table 1 (the lowest number), or the first. */
export function recordedTable(lobby, featured = null) {
  const tables = (lobby?.tables || []).filter((t) => DEAL_RE.test(String(t.deal || '').trim()))
  // a featured table is what the class watches
  const f = featured && tables.find((t) => t.table_id === featured)
  if (f) return f
  const num = (t) => Number(String(t.table_id).match(/-t(\d+)$/)?.[1] ?? Infinity)
  return tables.slice().sort((a, b) => num(a) - num(b))[0] || null
}

/**
 * A lobby table as the scene a student at `viewer` sees: their own hand, and
 * dummy once the opening lead is down (both North and South when South is
 * dummy); the players' names made up. `shown` (a featured table): the hands
 * the teacher shows the class instead, with dummy after the lead.
 */
export function recordTableScene(t, { alias = (n) => n, viewer = 'S', shown = null } = {}) {
  if (!t) return null
  const auction = t.auction || []
  const dealer = t.dealer || 'N'
  const contract = isComplete(auction) ? finalContract(auction, dealer) : null
  const played = t.plays || []
  // Dummy once the lead is down; and when South is dummy, North's hand too
  // (someone watching wants to see declarer play it).
  const show = shown ? [...shown] : [viewer]
  if (contract && played.length) {
    for (const s of [PARTNER[contract.declarer], !shown && PARTNER[viewer] === contract.declarer ? contract.declarer : null]) {
      if (s && !show.includes(s)) show.push(s)
    }
  }
  const names = {}
  for (const s of ['N', 'E', 'S', 'W']) {
    const occ = t.seats?.[s]
    names[s] = occ && occ.kind === 'human' ? alias(occ.name) : 'Bot'
  }
  return {
    board: t.board_no || 1, dealer, vul: t.vulnerable || 'None', deal: String(t.deal).trim(),
    // South at the bottom with no "You" labels (a watcher, not a player), and no side panel
    auction, played, viewer: null, orientation: 'compass', show, names, panel: false,
    ...(t.phase === 'complete' ? { stage: 'review' } : {}),
  }
}

// ── the folder the recordings go into, remembered (IndexedDB) ──────────────

const DB = 'bc-recorder'
function idb() {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(DB, 1)
    r.onupgradeneeded = () => r.result.createObjectStore('kv')
    r.onsuccess = () => resolve(r.result)
    r.onerror = () => reject(r.error)
  })
}
async function kv(mode, fn) {
  const db = await idb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction('kv', mode)
    const req = fn(tx.objectStore('kv'))
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}
export async function savedFolder() {
  try { return (await kv('readonly', (s) => s.get('folder'))) || null } catch { return null }
}
export async function saveFolder(handle) {
  try { await kv('readwrite', (s) => s.put(handle, 'folder')) } catch { /* remembered next time, maybe */ }
}

/** Whether this browser can save into a folder the teacher picks (Chrome and Edge can). */
export const canPickFolder = () => typeof globalThis.showDirectoryPicker === 'function'

// ── the recording's sound ─────────────────────────────────────────────────

/**
 * Every sound in the recording goes through one AudioContext into one track:
 * the tab's sound (the class video plays here) and, without the class video,
 * this computer's microphone (behind `micGain`, which goes to 0 once the
 * class video carries the teacher's voice).
 *
 * Why: the tab's own audio track only makes frames once something plays, and
 * the class's sound starts seconds after the picture. MediaRecorder starts
 * each track at its first frame, so the sound sat several seconds early for
 * the whole recording. The context's destination makes frames all the time,
 * silence included, from before the recorder starts, so sound and picture
 * share a clock from the first moment.
 *
 * @param ctx        a running AudioContext
 * @param tabAudio   the tab capture's audio tracks
 * @param mic        a microphone MediaStream, or null
 * @returns {{ track: MediaStreamTrack, micGain: GainNode|null }}
 */
export function mixAudio(ctx, tabAudio = [], mic = null) {
  const out = ctx.createMediaStreamDestination()
  if (tabAudio.length) ctx.createMediaStreamSource(new MediaStream(tabAudio)).connect(out)
  let micGain = null
  if (mic) {
    micGain = ctx.createGain()
    ctx.createMediaStreamSource(mic).connect(micGain).connect(out)
  }
  return { track: out.stream.getAudioTracks()[0], micGain }
}

/** Resume an AudioContext and wait until it runs (at most `ms`). */
export async function ensureRunning(ctx, ms = 2000) {
  if (ctx.state === 'running') return true
  try { await Promise.race([ctx.resume(), new Promise((r) => setTimeout(r, ms))]) } catch { /* reported below */ }
  return ctx.state === 'running'
}

/** The recorder window's warning after it was hidden for `ms` while recording (or '' for a moment's blink). */
export function hiddenWarning(ms) {
  if (ms < 2000) return ''
  return `This window was hidden for ${clock(ms)}. Chrome slows hidden windows down, so the recording may be jerky for that stretch. Keep this window showing: don’t minimize it or cover it completely.`
}

// usePeek — 📸 a student's screen (utils/peek.js has the protocol).
//
// Student: answerPeeks() on the class page answers the teacher's requests with
// a picture of this window. Console: peek(sub, name) asks one student; the
// picture (or a timeout) lands in `peekView`, which PeekViewer shows.
//
// Singleton pattern (module-level state) per project convention.

import { markRaw, reactive } from 'vue'
import { useTableSocket } from './useTableSocket.js'
import { captureWindow, PEEK_TIMEOUT_MS, CAPTURE_DEADLINE_MS } from '../utils/peek.js'
import { openPeekWindow } from '../utils/peekWindow.js'

const socket = useTableSocket()

// ── the student's side ──────────────────────────────────────────────────

let answering = null
let busy = false

/** Answer the teacher's 📸 requests with a picture of this window. Returns a stop function. */
export function answerPeeks(capture = captureWindow) {
  if (answering) return answering
  const off = socket.onMessage(async (msg) => {
    if (msg?.t !== 'peek' || !msg.id || busy) return
    busy = true
    try {
      // a picture that never finishes would leave the teacher waiting and block
      // every later request: give up after a while and say so
      let late
      const shot = await Promise.race([
        capture(),
        new Promise((_, no) => { late = setTimeout(() => no(new Error(`the picture took over ${CAPTURE_DEADLINE_MS / 1000} seconds`)), CAPTURE_DEADLINE_MS) }),
      ]).finally(() => clearTimeout(late))
      socket.send({ t: 'peek_shot', id: msg.id, ...shot })
    } catch (e) {
      console.warn('[peek] couldn’t take the picture', e)
      socket.send({ t: 'peek_shot', id: msg.id, image: null, error: String(e?.message || e), w: window.innerWidth, h: window.innerHeight, dpr: window.devicePixelRatio || 1, ua: navigator.userAgent })
    } finally {
      busy = false
    }
  })
  answering = () => { off(); answering = null }
  return answering
}

// ── the console's side ──────────────────────────────────────────────────

const peekView = reactive({
  open: false,
  sub: null,
  name: '',
  waiting: false,
  shot: null, // { image, w, h, dpr, ua, at }
  error: '',
  win: null, // the picture's own window (peekWindow.js); null: shown over the console
})
let timer = null
let listening = null

const PEEK_ERRORS = {
  not_here: (n) => `${n} isn’t connected to the class right now.`,
  rate_limited: () => 'That was too quick: wait a couple of seconds and take another.',
  bad_peek: (n) => `Couldn’t ask ${n}’s page for a picture.`,
  not_host: () => 'Only the class’s teacher can see a student’s screen.',
}

function onShot(msg) {
  if (!peekView.open) return
  // the service took the request: from now on, match the answer by its id
  if (msg?.t === 'peek_sent') {
    peekView.id = msg.id || null
    if (msg.sub) peekView.sub = msg.sub
    return
  }
  if (msg?.t === 'error' && peekView.waiting && PEEK_ERRORS[msg.code]) {
    clearTimeout(timer)
    peekView.waiting = false
    peekView.error = PEEK_ERRORS[msg.code](peekView.name)
    return
  }
  if (msg?.t !== 'peek_shot') return
  if (peekView.id && msg.id && msg.id !== peekView.id) return
  if (!peekView.id && peekView.sub && msg.sub && msg.sub !== peekView.sub) return
  if (!peekView.id && peekView.target?.token && msg.token && msg.token !== peekView.target.token) return
  clearTimeout(timer)
  peekView.waiting = false
  if (!msg.image) {
    peekView.error = `${peekView.name || 'The student'}’s page couldn’t take the picture${msg.error ? ` (${msg.error})` : ''}.`
    return
  }
  peekView.error = ''
  peekView.shot = { image: msg.image, w: msg.w, h: msg.h, dpr: msg.dpr, ua: msg.ua || '', at: Date.now() }
}

/**
 * Console: ask a student for a picture of their screen. `target` is {sub}
 * (someone in the lobby, from the lobby frame's kibitzers), {table, seat}
 * (whoever sits there: the lobby frame has no subs for seats, and the roster
 * only covers the table the console watches) or {token} (a roster token).
 */
function peek(target, name = '', { ownWindow = true } = {}) {
  if (!listening) listening = socket.onMessage(onShot)
  // its own window, opened now while this is still the click (later is a blocked pop-up)
  const w = ownWindow ? (peekView.win && !peekView.win.closed ? peekView.win : openPeekWindow()) : null
  peekView.win = w ? markRaw(w) : null // a Window must not be made reactive
  const t = typeof target === 'string' ? { sub: target } : target || {}
  clearTimeout(timer)
  Object.assign(peekView, { open: true, sub: t.sub || null, id: null, name: name || 'the student', waiting: true, shot: null, error: '', target: t })
  const msg = t.table && t.seat ? { t: 'peek', table: t.table, seat: t.seat }
    : t.token ? { t: 'peek', token: t.token } : t.sub ? { t: 'peek', sub: t.sub } : null
  if (!msg) {
    peekView.waiting = false
    peekView.error = `Couldn’t find ${peekView.name}’s connection: they may have just left. Try again in a moment.`
    return
  }
  if (!socket.send(msg)) {
    peekView.waiting = false
    peekView.error = 'Not connected to the class right now: try again in a moment.'
    return
  }
  timer = setTimeout(() => {
    if (!peekView.waiting) return
    peekView.waiting = false
    peekView.error = `No picture from ${peekView.name} after ${Math.round(PEEK_TIMEOUT_MS / 1000)} seconds. Their connection may have dropped, or their page is an older version: ask them to reload.`
  }, PEEK_TIMEOUT_MS)
}

/** Console: ask again. */
function again() {
  if (peekView.target) peek(peekView.target, peekView.name)
}

function close() {
  clearTimeout(timer)
  Object.assign(peekView, { open: false, waiting: false, shot: null, error: '' })
}

/**
 * A seated student's roster token: the live connection with their name that
 * holds this seat (the roster lists seat letters, not tables), else any
 * connection with their name.
 */
export function seatToken(roster, name, seat) {
  const mine = (roster || []).filter((r) => r && r.token && r.name === name)
  const live = mine.filter((r) => r.connected !== false)
  const pick = live.find((r) => (r.seats || []).includes(seat)) || live[0] || mine.find((r) => (r.seats || []).includes(seat)) || mine[0]
  return pick ? pick.token : null
}

export function usePeek() {
  return { peekView, peek, again, close }
}

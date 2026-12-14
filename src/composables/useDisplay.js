// useDisplay — the display relay (GUI-only settings and messages) for
// everyone in a session: folds `display` / `display_state` frames from the
// table socket and sends `display` frames. See utils/display.js.
//
// Singleton pattern (module-level state) per project convention.

import { ref } from 'vue'
import { useTableSocket } from './useTableSocket.js'
import { applyDisplayFrame, displayLog, displayLogAll, displaySetWith, displayValue, emptyDisplay } from '../utils/display.js'

const socket = useTableSocket()
const display = ref(emptyDisplay())
let unsubscribe = null

function handle(msg) {
  // A (re)welcome means a new table or seat: the service follows it with
  // what's addressed there now (or nothing), so start clean.
  if (msg.t === 'welcome' || (msg.t === 'event' && msg.kind === 'session_closed')) display.value = emptyDisplay()
  else if (msg.t === 'display' || msg.t === 'display_state') display.value = applyDisplayFrame(display.value, msg)
}

function attach() {
  if (!unsubscribe) unsubscribe = socket.onMessage(handle)
}
// Listen from the start: the service sends what's set right after the welcome,
// possibly before any component asks.
attach()

/** Set (or with value null, clear) a setting for `to`: 'all', 'table:ID', 'seat:ID:S'. */
function set(to, key, value) {
  return value == null
    ? socket.send({ t: 'display', to, key, op: 'clear' })
    : socket.send({ t: 'display', to, key, op: 'set', value })
}

/** Add a message to the log under `key` for `to` (chat). */
function append(to, key, value) {
  return socket.send({ t: 'display', to, key, op: 'append', value })
}

export function useDisplay() {
  attach()
  return {
    display,
    set,
    append,
    value: (key, where) => displayValue(display.value, key, where),
    /** The messages under `key` that reach `where` ({tableId, seats}), oldest first. */
    log: (key, where) => displayLog(display.value, key, where),
    /** Every message under `key`, wherever sent (the console). */
    logAll: (key) => displayLogAll(display.value, key),
    /** The set frames addressed `to` with keys starting `prefix`. */
    setWith: (to, prefix) => displaySetWith(display.value, to, prefix),
    /** What's set for everyone (the console's own controls). */
    forAll: (key) => display.value.set[`all|${key}`]?.value,
  }
}

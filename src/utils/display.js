// The display relay's state, folded from the table service's `display` and
// `display_state` frames (bridge-table-service src/display.rs). The service
// stores and forwards these without reading them; what each key means is ours:
//
//   cards.show   'all' | null      students see all four hands
//   script.must  { auction, play } students must bid / play the file's calls and cards
//
// Design: documentation/design/board-script-and-display-relay.md.

/** An empty relay state: `set` entries by `${to}|${key}`, `logs` likewise. */
export function emptyDisplay() {
  return { set: {}, logs: {} }
}

/** Fold one frame (`display` or `display_state`) into the state; returns the new state. */
export function applyDisplayFrame(st, msg) {
  if (msg.t === 'display_state') {
    let out = emptyDisplay()
    for (const f of msg.items || []) out = applyDisplayFrame(out, { ...f, t: 'display' })
    return out
  }
  if (msg.t !== 'display') return st
  const k = `${msg.to}|${msg.key}`
  const set = { ...st.set }
  const logs = { ...st.logs }
  if (msg.op === 'clear') {
    delete set[k]
    delete logs[k]
  } else if (msg.op === 'append') {
    logs[k] = [...(logs[k] || []), msg].slice(-50)
  } else {
    set[k] = msg
  }
  return { set, logs }
}

/**
 * A setting's value for one seat at one table: the seat's own over the
 * table's over everyone's. Undefined when nothing is set.
 */
export function displayValue(st, key, { tableId = null, seats = [] } = {}) {
  for (const s of seats) {
    const f = st.set[`seat:${tableId}:${s}|${key}`]
    if (f) return f.value
  }
  const t = tableId && st.set[`table:${tableId}|${key}`]
  if (t) return t.value
  return st.set[`all|${key}`]?.value
}

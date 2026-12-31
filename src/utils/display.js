// The display relay's state, folded from the table service's `display` and
// `display_state` frames (bridge-table-service src/display.rs). The service
// stores and forwards these without reading them; what each key means is ours:
//
//   cards.show       'all' | null      students see all four hands
//   script.must      { auction, play } students must bid / play the file's calls and cards
//   auction.hide     true | null       the auction is hidden during the play
//   trick.hideLast   true | null       a finished trick leaves the table at once
//   source.show      true | null       in a class, students see the deal source's name (hidden by default)
//   claim.off        true | null       students can't claim
//   undo.off         true | null       students can't undo
//   class            { teacher }       set by the console: this is a class (Help! goes somewhere)
//   chat             append { text }   to 'all' (the teacher) or 'table:ID' (that table)
//   help.<table>.<S> set { } to 'teacher': that seat asked for help; cleared when done
//   help.ack         set <ms>          to 'table:ID': the teacher has seen the table's Help!
//   poll             set { id, kind, question, … } to 'all': the teacher's poll (utils/poll.js)
//   poll.ans.<cid>   set { id, value } to 'teacher': one browser's answer
//   poll.results     set { id, tally } to 'all': the class's answers, shown without names
//   away             { on: true } | null to 'all': the teacher has stepped away (☕ in the class video)
//   rec, rec.cmd, rec.on  the class recorder and the console's ⏺ (utils/recording.js)
//
// Design: documentation/design/board-script-and-display-relay.md.

export const AWAY_KEY = 'away'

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

/**
 * The messages logged under `key` that reach one seat at one table (everyone's,
 * the table's and the seat's), oldest first.
 */
export function displayLog(st, key, { tableId = null, seats = [] } = {}) {
  const where = ['all', ...(tableId ? [`table:${tableId}`] : []), ...seats.map((s) => `seat:${tableId}:${s}`)]
  return where.flatMap((to) => st.logs[`${to}|${key}`] || []).sort((a, b) => (a.at || 0) - (b.at || 0))
}

/** Every message logged under `key`, wherever it was sent (the console sees them all), oldest first. */
export function displayLogAll(st, key) {
  return Object.entries(st.logs)
    .filter(([k]) => k.endsWith(`|${key}`))
    .flatMap(([, log]) => log)
    .sort((a, b) => (a.at || 0) - (b.at || 0))
}

/** The `set` frames addressed `to` whose key starts with `prefix`. */
export function displaySetWith(st, to, prefix) {
  return Object.values(st.set).filter((f) => f.to === to && String(f.key).startsWith(prefix))
}

/**
 * A `chat` frame as a ChatBox message. `me` is { name, seats } (a student) or
 * null (the console, whose own messages come from the teacher); `tableName`
 * names a table for the console's "· Table 3".
 */
export function chatMessage(f, { me = null, tableName = null } = {}) {
  const from = f.from || {}
  const teacher = from.role === 'teacher'
  const mine = me ? !teacher && from.name === me.name && (me.seats || []).includes(from.seat) : teacher
  const to = String(f.to || '')
  const where = tableName
    ? (to === 'all' ? 'to everyone' : to.startsWith('table:') ? (teacher ? `to ${tableName(to.slice(6))}` : tableName(to.slice(6))) : '')
    : ''
  return {
    id: `${f.at}|${from.name}|${to}`,
    who: mine ? 'You' : teacher ? `${from.name || 'Teacher'} (teacher)` : from.name || 'Player',
    where,
    text: String(f.value?.text ?? f.value ?? ''),
    mine,
    teacher,
    at: f.at || 0,
  }
}

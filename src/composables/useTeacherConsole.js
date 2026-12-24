// useTeacherConsole — the teacher's side of a table session, layered over
// the same socket as useRemoteTable. The server recognizes the session
// owner (or any teacher-role ticket) at hello time and sends `lobby` frames
// (full session state: every table's board/phase/tricks/seats plus
// the kibitzer roster) on join and on every change. This composable folds
// those frames and exposes the teacher control messages; per-table game
// state for the kibitzed table still flows through useRemoteTable (the
// teacher connection receives that table's snapshot + events after a
// {t:"kibitz"} request).
//
// Singleton pattern (module-level state) per project convention.

import { ref, computed } from 'vue'
import { useTableSocket } from './useTableSocket.js'

const socket = useTableSocket()

// The latest lobby frame, parsed:
// { session_id, set_label, loaded, boards: {total, open, index},
//   tables: [{ table_id, board_no, board_index, phase, tricks: {ns, ew},
//              next_to_act, seats }],
//   kibitzers: [{ sub, name, table_id }] }
const lobby = ref(null)

// Loaded-set status for the console header + reconnect: the server carries
// set_label + the lockstep board index/total in every lobby frame, so this
// survives a teacher disconnect/reconnect for free (roadmap §Phase 3.1).
const deck = computed(() => {
  const l = lobby.value
  if (!l) return { loaded: false, label: null, board: 0, total: 0 }
  return {
    loaded: !!l.loaded,
    label: l.set_label || null,
    board: l.boards?.index || 0, // 1-based current board (0 = idle)
    total: l.boards?.total || 0,
  }
})

// Live session settings surfaced in the lobby frame (survive reconnect).
const settings = computed(() => {
  const l = lobby.value
  return {
    seatPolicy: l?.seat_policy || 'first_free',
    botMode: l?.bot_mode || 'rules',
    botsPaused: !!l?.bots_paused,
    waitToSeat: !!l?.wait_to_seat,
    boardMode: l?.board_mode || 'bid-and-play',
    fileLead: !!l?.file_lead,
    // where the lesson's hand goes; null from a service that can't turn boards
    seatHot: l?.seat_hot || null,
  }
})
// The table the console is currently kibitzing (table_id or null).
const kibitzTableId = ref(null)

let unsubscribe = null

function handleMessage(msg) {
  if (msg.t === 'lobby') {
    lobby.value = msg
  } else if (msg.t === 'event' && msg.kind === 'session_closed') {
    lobby.value = null
    kibitzTableId.value = null
  }
}

// Start folding lobby frames (idempotent). Call before/with the socket
// connect; useRemoteTable.join() owns the actual connection.
function attach() {
  if (!unsubscribe) unsubscribe = socket.onMessage(handleMessage)
}

function detach() {
  if (unsubscribe) { unsubscribe(); unsubscribe = null }
  lobby.value = null
  kibitzTableId.value = null
}

// ── Teacher control messages ───────────────────────────────────────────
// All fire-and-forget: state changes come back as lobby frames / events;
// rejections come back as {t:"error"} frames (surfaced by useRemoteTable).

// Widen the open-board window to `count` (absolute; never narrows). Adhoc
// sessions only — teacher_set is lockstep (use load/goto/next/prev below).
function openBoards(count) {
  return socket.send({ t: 'open_boards', count })
}

// ── Runtime deal source + lockstep board navigation (roadmap §Phase 3.1) ──
// All force EVERY table together. The server replies with lobby/board frames.

// Change the deal source: replace the loaded set (materialized PBN) and its
// label; resets all tables to board 1. `mode` (optional: 'bid-and-play' |
// 'bid-only' | 'play-only') carries the "play the hand after bidding" choice —
// omitted, the server keeps the session's current board mode.
function loadBoards(boardsPbn, label, mode) {
  const msg = { t: 'load_boards', boards_pbn: boardsPbn, label }
  if (mode) msg.mode = mode
  return socket.send(msg)
}

// Jump every table to a 1-based board number (Shark "go to").
function gotoBoard(index) {
  return socket.send({ t: 'goto_board', index })
}

// Advance / back up every table one board (Shark "Next Deal" / redo).
function nextBoard() {
  return socket.send({ t: 'next_board' })
}
function prevBoard() {
  return socket.send({ t: 'prev_board' })
}

// ── Dynamic tables + lobby (roadmap §Phase 3.2) ────────────────────────────

// Seat every WAITING (non-parked) lobby member onto tables (auto-creating).
function seatStudents() {
  return socket.send({ t: 'seat_students' })
}

// Zoom-style waiting room: arrivals wait in the lobby until Seat students.
function setWaitToSeat(on) {
  return socket.send({ t: 'wait_to_seat', on: !!on })
}

// Add N empty tables (testing: fill with bots when nobody's connecting).
function addTables(count) {
  return socket.send({ t: 'add_tables', count })
}

// Where students sit (a SEAT_POLICIES key). Remembered for the next class.
// Changing it moves nobody: reseatAll does that.
export const SEAT_POLICY_KEY = 'bc.console.seatPolicy'
function setSeatPolicy(policy) {
  try { localStorage.setItem(SEAT_POLICY_KEY, policy) } catch { /* private mode */ }
  return socket.send({ t: 'set_seat_policy', policy })
}
// Seat every seated student again under the current seating choice.
function reseatAll() {
  return socket.send({ t: 'reseat_all' })
}
// Take a table away: its students go to the lobby, its bots stop.
function removeTable(tableId) {
  return socket.send({ t: 'remove_table', table: tableId })
}

// Bot backend for every table (rules | real | random | slow) + pause/resume.
function setBotMode(mode) {
  return socket.send({ t: 'set_bot_mode', mode })
}
// Flip the board mode LIVE (bid-and-play | bid-only | play-only) without
// re-loading the set — the service applies it mid-hand and resyncs, so board
// numbers are untouched. `lead` (optional): play the file's opening lead.
function setBoardMode(mode, lead) {
  const msg = { t: 'set_board_mode', mode }
  if (typeof lead === 'boolean') msg.lead = lead
  return socket.send(msg)
}
// Where each board's hot seat (the lesson's hand) goes: 'as-dealt' | 'auto' |
// 'N' | 'E' | 'S' | 'W' | 'NS' | 'EW'. Tables nobody has bid or played at turn
// now; the others from their next board.
function setSeatHot(seat) {
  return socket.send({ t: 'seat_hot', seat })
}
// Make the call or play the card for the seat on turn at a table: a bot that
// strays from the lesson (pause the bots, play it, resume), or an absent player.
function bidFor(tableId, call) {
  return socket.send({ t: 'bid', table: tableId, call })
}
function playFor(tableId, card) {
  return socket.send({ t: 'play', table: tableId, card })
}

// The master Start/Stop for every table's bots; pressing it resyncs each table.
function pauseBots(on) {
  return socket.send({ t: 'pause_bots', on: !!on })
}
// One table's bots: true runs them, false stops them, null follows the master again.
function tableBots(tableId, on) {
  return socket.send({ t: 'table_bots', table: tableId, on })
}

// Advance one table to its next board.
function forceAdvance(tableId) {
  return socket.send({ t: 'force_advance', table: tableId })
}

// A teacher-directed claim at one table (a director's ruling, not checked by
// the server): `seat`'s side takes `tricks` of those still to play. The
// console works the number out (Claimable / Makable / All, TeacherClaimMenu)
// and passes `playsSeen`, the card count it was worked out at — the server
// refuses it as stale if the table has played on since.
function claimRuling(tableId, seat, tricks, playsSeen) {
  return socket.send({ t: 'claim_ruling', table: tableId, seat, tricks, plays_seen: playsSeen })
}

// Seat someone from the lobby (`sub`, from the lobby frame) at table/seat.
// Whoever held the seat goes to the lobby.
function assignSeat(tableId, seat, sub) {
  return socket.send({ t: 'assign_seat', table: tableId, seat, sub })
}

// Move a seated person to another seat, at the same table or another one. A bot
// takes the seat they leave; if someone holds the new seat, they change places.
function moveSeat(from, to) {
  return socket.send({ t: 'assign_seat', from_table: from.tableId, from: from.seat, table: to.tableId, seat: to.seat })
}

// Vacate a seat: a bot takes it (without `bot` the service leaves an open chair
// and the table waits on it), and the person waits in the lobby, still watching.
function boot(tableId, seat) {
  return socket.send({ t: 'boot', table: tableId, seat, bot: true })
}

// Watch one table: the server replies with a see-all snapshot and streams
// that table's events until we kibitz another.
function kibitz(tableId) {
  const ok = socket.send({ t: 'kibitz', table: tableId })
  if (ok) kibitzTableId.value = tableId
  return ok
}

function stopKibitz() {
  // Client-side only: the server keeps streaming the last kibitzed table's
  // events, but useRemoteTable drops frames for tables it isn't viewing.
  kibitzTableId.value = null
}

export function useTeacherConsole() {
  return {
    lobby,
    deck,
    settings,
    kibitzTableId,
    attach,
    detach,
    openBoards,
    loadBoards,
    gotoBoard,
    nextBoard,
    prevBoard,
    seatStudents,
    setWaitToSeat,
    addTables,
    setSeatPolicy,
    reseatAll,
    removeTable,
    setBotMode,
    setBoardMode,
    setSeatHot,
    pauseBots,
    tableBots,
    bidFor,
    playFor,
    forceAdvance,
    claimRuling,
    assignSeat,
    moveSeat,
    boot,
    kibitz,
    stopKibitz,
    // exposed for unit tests
    _handleMessage: handleMessage,
  }
}

// useRemoteTable — mirrors server events from the bridge-table-service into
// the reactive shape the presentation components (BridgeTable, BiddingBox,
// AuctionTable, TrickArea) already consume in solo mode. The server is the
// sole authority: this composable never decides legality, it only tracks
// state from events and replaces it wholesale whenever a snapshot arrives
// (join, reconnect, undo). Client-side legality via cardplayRules.js is a
// UX hint only — illegal sends would be rejected by the server anyway.
//
// Singleton pattern (module-level state) per project convention.

import { ref, reactive, computed } from 'vue'
import { useTableSocket } from './useTableSocket.js'
import { getLegalCards, handToCards } from '../utils/cardplayRules.js'
import { buildClaimPosition } from '../utils/claimPosition.js'

const SEAT_ORDER = ['N', 'E', 'S', 'W']
const SUIT_KEY = { S: 'spades', H: 'hearts', D: 'diamonds', C: 'clubs' }
const RANK_VALUE = {
  A: 14, K: 13, Q: 12, J: 11, T: 10,
  9: 9, 8: 8, 7: 7, 6: 6, 5: 5, 4: 4, 3: 3, 2: 2,
}

// How long a completed trick stays face-up before it clears. The server
// paces bots ~1s between tricks, so this fills the gap without hiding the
// next trick's opening play (an incoming play clears it immediately).
const TRICK_LINGER_MS = 1200

const socket = useTableSocket()

// ── Module-level singleton state ───────────────────────────────────────

const sessionId = ref(null)
const tableId = ref(null)
const yourName = ref('')
const role = ref('')
// Every seat this connection occupies. A player may hold MORE than one (BBO-
// style "Sit"): the GUI reveals all held hands and activates whichever is on
// turn. yourSeat is the primary (first) seat, kept for display/compat.
const yourSeats = ref([])
const yourSeat = computed(() => yourSeats.value[0] || null)
// This connection's opaque token (server-minted; never the sub). Used to address
// self in seat ops ("Sit" = assign my token to a seat).
const myToken = ref(null)
// Full table roster from the server: [{ token, name, connected, seats:[...] }]
// — seated AND waiting people (empty seats[] = waiting/kibitzing). Drives the
// host seat-management UI + the waiting list; replayed to every new client.
const roster = ref([])
// True for teacher connections (see-all, never seated).
const seeAll = ref(false)
// True when this connection may control the table (session owner or teacher).
// From the welcome's is_host flag — gates host-only UI (Next deal, seat moves).
const isHost = ref(false)
// Server-confirmed bot backend for empty seats ('' until the welcome says).
const botMode = ref('')
// Board mode from the snapshot: 'bid-and-play' | 'bid-only' | 'play-only'.
const boardMode = ref('bid-and-play')
// What the source file says this board's auction and play are (the board
// script): { auction: { calls, synthetic } | null, play: { N: [cards], … } | null }.
const script = ref(null)

const seq = ref(0)
const board = ref(null) // { number, dealer, vulnerable }
const phase = ref(null) // 'bidding' | 'play' | 'complete'
const auction = ref([]) // PBN calls: '1H', '1N', 'Pass', 'X', 'XX'
// What each bot call means, index-aligned with `auction`: { alert, explanation }
// for a bot's call (Rusty), null for a human's (bridge-table-service#22).
const auctionNotes = ref([])
const contract = ref(null) // { text, declarer } or null
const nextToAct = ref(null)
// Visible hands per seat: { spades: [...], ... } or null when hidden.
const hands = ref({ N: null, E: null, S: null, W: null })
// Remaining-card counts per seat (also tracked for hidden hands).
const handCounts = ref({ N: 0, E: 0, S: 0, W: 0 })
const currentTrick = reactive({ leader: null, plays: [] }) // plays: [{seat, suit, rank}]
const lastFinishedTrick = ref(null) // { leader, plays, winner }
const tricksTaken = ref({ NS: 0, EW: 0 })
// The original deal (PBN) and every card played, in order, from the snapshot
// (+ card_played events): the position a claim is checked against.
const originalDeal = ref(null)
const plays = ref([])
// The claim that ended the play: { seat, tricks, ruling, at_trick, at_card }.
const claim = ref(null)
// { N: {kind:'human',name,connected} | {kind:'bot'} | {kind:'reserved',name} |
// {kind:'empty'}, ... } — see the service's seats_json.
const seats = ref({})
// Sides whose bots always pass in the auction (PassBot), e.g. ['EW']. From the
// snapshot / seat_update. Host toggles it via sendPassSides.
const passSides = ref([])
// Bots paused (Shark "Stop play"): bots stop acting, and undo steps back one
// action at a time (any actor) so the host can override a bot. From welcome +
// the bots_paused event; host toggles via sendPauseBots.
const botsPaused = ref(false)

// ── Session round state (teacher-gated boards; absent on the demo room) ──
// { open, total } from the boards_open event (null until the teacher opens
// a round while we're connected — the server doesn't send it on join).
const boardsOpen = ref(null)
// The loaded set label from the welcome (roadmap §Phase 3.1). `dealLoaded` is
// derived from the board number below (placeholder board = 0, real ≥ 1), so it
// can never desync from what's actually on the table.
const setLabel = ref(null)
// Result banner from the board_complete event:
// { boardNo, passedOut, contract: {text, declarer, declarerTricks, made}|null,
//   tricks: {ns, ew} } — cleared when the board advances.
const boardComplete = ref(null)
// The teacher closed the session (or it no longer exists on the service).
const sessionClosed = ref(false)

const errorMessage = ref('')
const undoBy = ref('')

let trickLingerTimer = null
let errorTimer = null
let undoTimer = null
// One dummy-reveal resync per opening lead (see below).
let dummyResyncRequested = false
let unsubscribe = null
// The claim this connection sent and is waiting on: { resolve, reject, timer }.
// Settled by the server's `claim` event or by an error frame.
let pendingClaim = null
const CLAIM_TIMEOUT_MS = 15000

// ── Small pure helpers ─────────────────────────────────────────────────

function codeToPlay(seat, code) {
  return { seat, suit: code[0], rank: code[1] }
}

// ["SA","HK",...] → { spades:['A',...], hearts:[...], ... }, ranks high→low.
function cardsToHand(codes) {
  const hand = { spades: [], hearts: [], diamonds: [], clubs: [] }
  for (const code of codes) {
    const key = SUIT_KEY[code[0]]
    if (key) hand[key].push(code[1])
  }
  for (const key of Object.keys(hand)) {
    hand[key].sort((a, b) => RANK_VALUE[b] - RANK_VALUE[a])
  }
  return hand
}

function removeCardFromHand(hand, suit, rank) {
  const key = SUIT_KEY[suit]
  if (!hand || !key) return
  const idx = hand[key].indexOf(rank)
  if (idx !== -1) hand[key].splice(idx, 1)
}

// Client-side auction folding — only used between the auction-ending pass
// and the next snapshot (bid_made events don't carry the contract).
function isAuctionOver(calls) {
  if (calls.length < 4) return false
  if (!calls.slice(-3).every(c => c === 'Pass')) return false
  if (calls.every(c => c === 'Pass')) return calls.length === 4
  return calls.slice(0, -3).some(c => c !== 'Pass')
}

// Notes padded / trimmed to the auction's length (an older service sends none).
export function alignNotes(notes, n) {
  const out = (notes || []).slice(0, n)
  while (out.length < n) out.push(null)
  return out
}

function seatAtIndex(dealer, idx) {
  return SEAT_ORDER[(SEAT_ORDER.indexOf(dealer) + idx) % 4]
}

function determineContract(calls, dealer) {
  if (calls.every(c => c === 'Pass')) return null // passed out
  let last = null
  let lastIdx = -1
  for (let i = calls.length - 1; i >= 0; i--) {
    if (calls[i] !== 'Pass' && calls[i] !== 'X' && calls[i] !== 'XX') {
      last = calls[i]
      lastIdx = i
      break
    }
  }
  if (!last) return null
  let dbl = ''
  for (let i = calls.length - 1; i > lastIdx; i--) {
    if (calls[i] === 'XX') { dbl = 'XX'; break }
    if (calls[i] === 'X') { dbl = 'X'; break }
  }
  const strain = last.replace(/^\d/, '')
  const lastSeat = seatAtIndex(dealer, lastIdx)
  const side = (lastSeat === 'N' || lastSeat === 'S') ? ['N', 'S'] : ['E', 'W']
  // Declarer: first player on the winning side to name the final strain.
  for (let i = 0; i < calls.length; i++) {
    const c = calls[i]
    if (c === 'Pass' || c === 'X' || c === 'XX') continue
    if (c.replace(/^\d/, '') === strain && side.includes(seatAtIndex(dealer, i))) {
      return { text: last + dbl, declarer: seatAtIndex(dealer, i) }
    }
  }
  return { text: last + dbl, declarer: lastSeat }
}

function partnerOf(seat) {
  return SEAT_ORDER[(SEAT_ORDER.indexOf(seat) + 2) % 4]
}

// BiddingBox emits notrump as '1NT'; the wire protocol (like PBN and the
// snapshot auction) uses '1N'. Exported for tests.
export function toServerCall(call) {
  return call.replace(/^(\d)NT$/, '$1N')
}

function clearTrickLinger() {
  if (trickLingerTimer) { clearTimeout(trickLingerTimer); trickLingerTimer = null }
  lastFinishedTrick.value = null
}

function showError(msg) {
  errorMessage.value = msg
  if (errorTimer) clearTimeout(errorTimer)
  errorTimer = setTimeout(() => { errorMessage.value = '' }, 5000)
}

// ── Derived ────────────────────────────────────────────────────────────

// Is at least one seat held by a human? Undo only makes sense when a human has
// acted (otherwise every "undo" is instantly re-played by the bots), so the UI
// greys Undo out at an all-bot table.
const hasHumanSeat = computed(() =>
  SEAT_ORDER.some(s => seats.value[s]?.kind === 'human'))

const dealer = computed(() => board.value?.dealer || null)
const vulnerable = computed(() => board.value?.vulnerable || 'None')
const boardNumber = computed(() => board.value?.number ?? null)
// A real deal is loaded iff the board number is ≥ 1. The idle "no deal"
// placeholder board is number 0, so this is always in sync with the table.
const dealLoaded = computed(() => boardNumber.value != null && boardNumber.value > 0)
const declarer = computed(() => contract.value?.declarer || null)
const dummySeat = computed(() => (declarer.value ? partnerOf(declarer.value) : null))

const hiddenSeats = computed(() => SEAT_ORDER.filter(s => !hands.value[s]))

// The seat whose cards this viewer may click: your own seat on your turn;
// dummy's when you're declarer and dummy is on turn; and the DECLARER's
// when you're a human dummy for a bot declarer (the human plays the hand —
// the server enforces the same controller chain).
const clickableSeat = computed(() => {
  const mine = yourSeats.value
  if (phase.value !== 'play' || mine.length === 0 || !nextToAct.value) return null
  // One of your seats is on turn → play from it.
  if (mine.includes(nextToAct.value)) return nextToAct.value
  // You're declarer and dummy is on turn → you play dummy.
  if (mine.includes(declarer.value) && nextToAct.value === dummySeat.value) {
    return dummySeat.value
  }
  // You're a human dummy for a BOT-CONTROLLED declarer → you play the
  // declarer's hand too. Bot-controlled = a bot seat, a seat reserved for an
  // invited friend (a bot fills it until they arrive), an empty seat, OR a
  // disconnected human (a ghost, greyed 🤖): a bot is covering it, so the human
  // dummy runs both hands. The same goes for a declarer who has stepped away. Mirrors the server's declarer_side_controller (which
  // treats a disconnected-past-grace declarer as a bot). Anything narrower leaves
  // the human dummy unable to play and the bot declining (server says the human
  // controls it) — a stuck hand.
  const decl = seats.value[declarer.value]
  const declIsBot = !decl || ['bot', 'reserved', 'empty'].includes(decl.kind) ||
    decl.connected === false || decl.away
  if (
    mine.includes(dummySeat.value) &&
    nextToAct.value === declarer.value &&
    declIsBot
  ) {
    return declarer.value
  }
  return null
})

// Legal-card hints for the clickable seat (follow-suit filtering).
const legalCards = computed(() => {
  const seat = clickableSeat.value
  if (!seat || !hands.value[seat]) return []
  return getLegalCards(handToCards(hands.value[seat]), currentTrick.plays)
})

// Tricks still to play, counting the one in progress.
const remainingTricks = computed(() =>
  phase.value === 'play' ? 13 - tricksTaken.value.NS - tricksTaken.value.EW : 0)

// The seat this viewer claims for: declarer when they hold it, else their own
// seat (a dummy's claim is declarer's side's claim). Kibitzers can't claim.
const claimSeat = computed(() => {
  const mine = yourSeats.value
  if (!mine.length) return null
  return mine.includes(declarer.value) ? declarer.value : mine[0]
})

// The claim position for solverClient.validateClaimAt / claimLimitAt, or null
// when there's nothing to claim (not in the play, no seat, no deal yet).
const claimPosition = computed(() => {
  if (phase.value !== 'play') return null
  return buildClaimPosition({
    deal: originalDeal.value,
    contract: contract.value,
    plays: plays.value,
    tricks: tricksTaken.value,
    claimer: claimSeat.value,
  })
})

const isYourBid = computed(() =>
  phase.value === 'bidding' && yourSeats.value.includes(nextToAct.value))

// Which of your seats you should act for right now (multi-seat "Sit": the GUI
// focuses whichever held seat is on turn). Null when it's not your turn.
const activeSeat = computed(() =>
  phase.value === 'bidding'
    ? (isYourBid.value ? nextToAct.value : null)
    : clickableSeat.value)

// BiddingBox props, mirrored from the solo view's trailing-pass logic.
const lastSuitBid = computed(() => {
  for (let i = auction.value.length - 1; i >= 0; i--) {
    const c = auction.value[i]
    if (c !== 'Pass' && c !== 'X' && c !== 'XX') return c
  }
  return null
})

function trailingSinceLastNonPass() {
  const trailing = []
  for (let i = auction.value.length - 1; i >= 0; i--) {
    if (auction.value[i] === 'Pass') trailing.push('Pass')
    else { trailing.push(auction.value[i]); break }
  }
  return trailing
}

const canDouble = computed(() => {
  const trailing = trailingSinceLastNonPass()
  const lastNonPass = trailing[trailing.length - 1]
  if (!lastNonPass || lastNonPass === 'Pass') return false
  if (lastNonPass === 'X' || lastNonPass === 'XX') return false
  return trailing.length % 2 === 1
})

const canRedouble = computed(() => {
  const trailing = trailingSinceLastNonPass()
  if (trailing[trailing.length - 1] !== 'X') return false
  return trailing.length % 2 === 1
})

// ── Server message handling ────────────────────────────────────────────

function applySnapshot(state) {
  seq.value = state.seq
  board.value = state.board
  phase.value = state.phase
  script.value = state.script || null
  auction.value = [...(state.auction || [])]
  auctionNotes.value = alignNotes(state.auction_notes, auction.value.length)
  contract.value = state.contract
    ? { text: state.contract.text, declarer: state.contract.declarer }
    : null
  nextToAct.value = state.next_to_act || null

  const newHands = { N: null, E: null, S: null, W: null }
  const newCounts = { N: 0, E: 0, S: 0, W: 0 }
  for (const seat of SEAT_ORDER) {
    const h = state.hands?.[seat]
    if (!h) continue
    if (h.visible) {
      newHands[seat] = cardsToHand(h.cards)
      newCounts[seat] = h.cards.length
    } else {
      newCounts[seat] = h.count
    }
  }
  hands.value = newHands
  handCounts.value = newCounts

  clearTrickLinger()
  if (state.current_trick) {
    currentTrick.leader = state.current_trick.leader
    currentTrick.plays = state.current_trick.plays.map(p => codeToPlay(p.seat, p.card))
  } else {
    currentTrick.leader = null
    currentTrick.plays = []
  }
  tricksTaken.value = { NS: state.tricks?.ns ?? 0, EW: state.tricks?.ew ?? 0 }
  originalDeal.value = state.deal || null
  plays.value = [...(state.plays || [])]
  claim.value = state.claim || null
  if (state.your_seats) yourSeats.value = state.your_seats
  else if (state.your_seat) yourSeats.value = [state.your_seat]

  // Re-arm the dummy-reveal resync only while the opening lead hasn't been
  // made in this (possibly rewound) state. If the snapshot already reflects
  // a made lead, the server has shown everything it will show — never
  // re-request, or a redaction disagreement would loop resyncs.
  const playedCount =
    (tricksTaken.value.NS + tricksTaken.value.EW) * 4 + currentTrick.plays.length
  dummyResyncRequested = playedCount > 0
}

// Bid/play events carry the table seq. Stale events (replays after a
// snapshot already covered them) are dropped; a gap means we missed
// events, so we resync rather than apply out of order.
function guardSeq(ev) {
  if (typeof ev.seq !== 'number') return true
  if (ev.seq <= seq.value) return false
  if (ev.seq > seq.value + 1) {
    socket.resync()
    return false
  }
  seq.value = ev.seq
  return true
}

function handleBidMade(ev) {
  if (!guardSeq(ev)) return
  auction.value = [...auction.value, ev.call]
  auctionNotes.value = [
    ...alignNotes(auctionNotes.value, auction.value.length - 1),
    ev.explanation ? { alert: !!ev.alert, explanation: ev.explanation } : null,
  ]
  nextToAct.value = ev.next_to_act || null
  if (isAuctionOver(auction.value)) {
    // Events don't carry the contract — fold it client-side until the next
    // snapshot corrects any drift. (Server rule: first on the winning side
    // to name the final strain declares.)
    const c = determineContract(auction.value, dealer.value)
    if (c) {
      contract.value = c
      phase.value = 'play'
    } else {
      contract.value = null
      phase.value = 'complete' // passed out
    }
  }
}

function handleCardPlayed(ev) {
  if (!guardSeq(ev)) return
  clearTrickLinger() // an incoming play must never hide behind a lingering trick
  const play = codeToPlay(ev.seat, ev.card)
  plays.value = [...plays.value, ev.card]
  if (currentTrick.plays.length === 0) currentTrick.leader = play.seat
  currentTrick.plays.push(play)

  removeCardFromHand(hands.value[play.seat], play.suit, play.rank)
  handCounts.value = {
    ...handCounts.value,
    [play.seat]: Math.max(0, handCounts.value[play.seat] - 1),
  }

  nextToAct.value = ev.next_to_act || null
  if (ev.tricks) tricksTaken.value = { NS: ev.tricks.ns, EW: ev.tricks.ew }

  if (ev.trick_winner) {
    lastFinishedTrick.value = {
      leader: currentTrick.leader,
      plays: currentTrick.plays.slice(),
      winner: ev.trick_winner,
    }
    currentTrick.leader = ev.trick_winner
    currentTrick.plays = []
    trickLingerTimer = setTimeout(() => {
      trickLingerTimer = null
      lastFinishedTrick.value = null
    }, TRICK_LINGER_MS)
  }

  if (tricksTaken.value.NS + tricksTaken.value.EW === 13) {
    phase.value = 'complete'
  }

  // PROTOCOL GAP WORKAROUND: the server reveals dummy in snapshots once the
  // opening lead is made, but never pushes a snapshot at that moment — the
  // card_played event can't carry dummy's cards (it's broadcast, snapshots
  // are per-viewer). Rejoining fetches a fresh redacted snapshot, so we
  // resync once when dummy should now be visible but isn't.
  if (
    phase.value === 'play' &&
    dummySeat.value &&
    !hands.value[dummySeat.value] &&
    !dummyResyncRequested
  ) {
    dummyResyncRequested = true
    socket.resync()
  }
}

// A claim ended the play (any seat's, or the teacher's ruling). The result
// and a fresh snapshot follow.
function handleClaim(ev) {
  if (!guardSeq(ev)) return
  claim.value = ev.claim || null
  if (ev.tricks) tricksTaken.value = { NS: ev.tricks.ns, EW: ev.tricks.ew }
  nextToAct.value = null
  phase.value = 'complete'
  settleClaim(null)
}

function settleClaim(error) {
  if (!pendingClaim) return
  const { resolve, reject, timer } = pendingClaim
  pendingClaim = null
  clearTimeout(timer)
  if (error) reject(error)
  else resolve()
}

function handleMessage(msg) {
  switch (msg.t) {
    case 'welcome':
      // A welcome can RE-ARRIVE mid-connection: the teacher reseated (or
      // booted) us and the connection re-resolved its table/seat. Reset all
      // board-scoped state — the fresh snapshot that always follows a
      // welcome repopulates it for the (possibly different) table.
      resetBoardState()
      sessionId.value = msg.session_id || null
      tableId.value = msg.table_id || null
      yourName.value = msg.name
      role.value = msg.role
      seeAll.value = !!msg.see_all
      isHost.value = !!msg.is_host
      myToken.value = msg.token || null
      yourSeats.value = msg.your_seats || (msg.seat ? [msg.seat] : [])
      roster.value = msg.roster || []
      botMode.value = msg.bot_mode || ''
      botsPaused.value = !!msg.bots_paused
      // Idle session (no deal loaded) → show the waiting overlay. Absent
      // field (demo room) means always-loaded.
      setLabel.value = msg.set_label || null
      // Seed our own chip from the welcome (the join's seat_update broadcast
      // happens before this connection subscribes). The snapshot's seats map
      // replaces this a frame later.
      seats.value = msg.seat
        ? { [msg.seat]: { kind: 'human', name: msg.name, connected: true } }
        : {}
      break
    case 'snapshot':
      if (msg.table_id) tableId.value = msg.table_id
      if (msg.board_mode) boardMode.value = msg.board_mode
      applySnapshot(msg.state)
      if (msg.seats) seats.value = msg.seats
      if (msg.pass_sides) passSides.value = msg.pass_sides
      if (msg.roster) roster.value = msg.roster
      break
    case 'event':
      // Kibitz-switching (teacher console) can interleave one table's late
      // events with another's snapshot; drop frames for a table we're no
      // longer viewing. session_closed has no table_id and must pass.
      if (msg.table_id && tableId.value && msg.table_id !== tableId.value) break
      switch (msg.kind) {
        case 'seat_update':
          seats.value = msg.seats || {}
          if (msg.pass_sides) passSides.value = msg.pass_sides
          if (msg.roster) roster.value = msg.roster
          break
        case 'roster_update':
          roster.value = msg.roster || []
          break
        case 'bots_paused':
          botsPaused.value = !!msg.on
          break
        case 'bid_made':
          handleBidMade(msg)
          break
        case 'card_played':
          handleCardPlayed(msg)
          break
        case 'claim':
          handleClaim(msg)
          break
        case 'boards_open':
          boardsOpen.value = { open: msg.open, total: msg.total }
          break
        case 'board_advanced': {
          // Fresh board: clear board-scoped state but keep the seats map
          // (occupants don't change on advance). The per-viewer snapshot the
          // server broadcasts right after this repopulates hands/auction.
          const keptSeats = seats.value
          resetBoardState()
          seats.value = keptSeats
          board.value = { number: msg.board_no, dealer: null, vulnerable: 'None' }
          break
        }
        case 'board_complete':
          boardComplete.value = {
            boardNo: msg.board_no,
            passedOut: !!msg.passed_out,
            bidOnly: !!msg.bid_only,
            contract: msg.contract
              ? {
                  text: msg.contract.text,
                  declarer: msg.contract.declarer,
                  declarerTricks: msg.contract.declarer_tricks,
                  made: msg.contract.made,
                }
              : null,
            tricks: { NS: msg.tricks?.ns ?? 0, EW: msg.tricks?.ew ?? 0 },
            claim: msg.claim || null,
          }
          phase.value = 'complete'
          break
        case 'session_closed':
          sessionClosed.value = true
          // The server hangs up after this; don't reconnect into a session
          // that no longer exists.
          socket.disconnect()
          break
        case 'undo':
          // A per-viewer snapshot follows (undo can re-hide information);
          // just surface who rewound and wait for it.
          seq.value = typeof msg.seq === 'number' ? msg.seq : seq.value
          clearTrickLinger()
          undoBy.value = msg.by || ''
          if (undoTimer) clearTimeout(undoTimer)
          undoTimer = setTimeout(() => { undoBy.value = '' }, 4000)
          break
        default:
          break
      }
      break
    case 'error':
      if (msg.code === 'unknown_session') {
        // Reconnected into a session the service no longer has (closed, or
        // the service restarted). Same UX as an explicit close.
        sessionClosed.value = true
        socket.disconnect()
        break
      }
      // Said elsewhere: another window took over (TableLobbyView), and the
      // 📸 screen picture's own errors (usePeek).
      if (['superseded', 'stale_peek', 'too_large', 'bad_peek'].includes(msg.code)) break
      if (msg.code === 'not_here' && /peek|picture|screen/i.test(msg.msg || '')) break
      // An error while our claim is in flight is the answer to it (errors go
      // to the sender only): the claim panel shows it, not the toast.
      if (pendingClaim) {
        settleClaim(new Error(msg.msg || msg.code || 'The claim was not accepted.'))
        break
      }
      showError(msg.msg || msg.code || 'Server rejected the request')
      break
    default:
      break
  }
}

// ── Public actions ─────────────────────────────────────────────────────

async function join({ sessionId, userId = null, guestName = null, bot = null, asPlayer = false, seat = null, ticket = null, name = null, role = null }) {
  resetTableState()
  if (!unsubscribe) unsubscribe = socket.onMessage(handleMessage)
  return socket.connect({ sessionId, userId, guestName, bot, asPlayer, seat, ticket, name, role })
}

function leave() {
  // Say so before dropping the socket. Leaving ON PURPOSE and vanishing are different
  // events, and only one of them can be announced: the service holds a seat whose
  // socket simply died (zombie-seat policy — a reconnect rebinds it, a bot covers
  // meanwhile), which is right for a dropped connection but leaves the host looking at
  // a seat that still bears your name (2026-07-30: "david never saw that i had
  // disconnected"). `leave` vacates the seat and drops you from the roster at once.
  //
  // Deliberately NOT sent on tab-close/refresh: those are indistinguishable from each
  // other, and a refresh must keep your seat. Clicking Leave is the signal.
  socket.send({ t: 'leave' })
  socket.disconnect()
  if (unsubscribe) { unsubscribe(); unsubscribe = null }
  resetTableState()
}

function sendBid(call) {
  if (!isYourBid.value) return { ok: false, reason: 'not your turn to bid' }
  const ok = socket.send({ t: 'bid', call: toServerCall(call) })
  return { ok, reason: ok ? '' : 'not connected' }
}

function sendCard(seat, suit, rank) {
  if (seat !== clickableSeat.value) {
    return { ok: false, reason: 'not your turn' }
  }
  // Client-side hint only — the server re-validates.
  const legal = legalCards.value.some(c => c.suit === suit && c.rank === rank)
  if (!legal) {
    showError('You must follow suit if you can.')
    return { ok: false, reason: 'illegal play' }
  }
  const ok = socket.send({ t: 'play', card: `${suit}${rank}` })
  return { ok, reason: ok ? '' : 'not connected' }
}

// Claim `tricks` of the remaining tricks for claimSeat's side. Check it first
// (solverClient.validateClaimAt on claimPosition) and pass the stamp it was
// checked at; the server refuses a claim whose stamp no longer matches the
// table (claim_stale). Resolves when the server applies it, rejects with the
// server's reason.
function sendClaim(tricks, stamp = plays.value.length) {
  if (!claimSeat.value) return Promise.reject(new Error('Only a seated player can claim.'))
  if (pendingClaim) return Promise.reject(new Error('A claim is already being checked.'))
  const ok = socket.send({ t: 'claim', seat: claimSeat.value, tricks, plays_seen: stamp })
  if (!ok) return Promise.reject(new Error('Not connected.'))
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => settleClaim(new Error('The table did not answer the claim. Try again.')), CLAIM_TIMEOUT_MS)
    pendingClaim = { resolve, reject, timer }
  })
}

// Deal-source controls (demo room; the server rejects on session tables).
// payload: { source: 'random' | 'replay' } or
//          { source: 'pbn', pbn: '<single-board PBN>', rotate?: 0..3 }
function sendDeal(payload) {
  return socket.send({ t: 'deal', ...payload })
}

// Unlimited any-actor undo (Shark-style): rewind the last action.
// One undo at a time: further clicks before the first lands (a slow or
// background window) would each rewind another human action, and a few quick
// clicks undid a whole hand (Rick, 2026-12-23). Cleared when the table moves on,
// or after a few seconds if the service turned it down.
let undoAt = null
let undoGuard = null
function sendUndo() {
  if (seq.value === 0) return { ok: false, reason: 'nothing to undo' }
  if (undoAt === seq.value) return { ok: false, reason: 'undoing…' }
  undoAt = seq.value
  if (undoGuard) clearTimeout(undoGuard)
  undoGuard = setTimeout(() => { undoAt = null }, 3000)
  // No to_seq → the server rewinds to just before the LAST HUMAN action, so the
  // table lands on a human's turn instead of a bot's (a single-ply undo is
  // useless at a bot table — the bot instantly replays it).
  const ok = socket.send({ t: 'undo' })
  return { ok, reason: ok ? '' : 'not connected' }
}

// Host-only: move the table to the next board. Since ready-up was retired
// (roadmap 2026-07-30 §1.1) this is the SINGLE advance path — the server has
// no per-seat gate left to wait on. The name is historical; the server routes
// force_advance through host control.
function sendForceAdvance() {
  if (!isHost.value) return { ok: false, reason: 'not host' }
  const ok = socket.send({ t: 'force_advance' })
  return { ok, reason: ok ? '' : 'not connected' }
}

// Host-only, seat-addressed seat management (the server never exposes subs):
//   move   → { from, seat }        move the occupant of `from` into `seat`
//   vacate → { from, seat: null }  the occupant of `from` becomes a waiter
//   place  → { token, seat }       put that token's connection into `seat`
//            (Sit = pass your own token; seat a waiter = their token)
//   vacate → { from, seat: null }  the occupant is benched; the seat becomes
//            EMPTY (open, game pauses on its turn) unless `bot: true` (Seat a
//            bot → the seat is a bot again).
function sendAssignSeat({ seat = null, from = null, token = null, bot = false }) {
  if (!isHost.value) return { ok: false, reason: 'not host' }
  const msg = { t: 'assign_seat', seat }
  if (from) msg.from = from
  if (token) msg.token = token
  if (bot) msg.bot = true
  const ok = socket.send(msg)
  return { ok, reason: ok ? '' : 'not connected' }
}

// Host-only: remove a person from the table entirely (by their connection
// token), distinct from vacate/Remove which only benches them.
function sendKick(token) {
  if (!isHost.value) return { ok: false, reason: 'not host' }
  const ok = socket.send({ t: 'kick', token })
  return { ok, reason: ok ? '' : 'not connected' }
}

// Host-only: PassBot — set which sides' bots always pass in the auction.
// `sides` is an array like ['EW'] (empty clears it).
function sendPassSides(sides) {
  if (!isHost.value) return { ok: false, reason: 'not host' }
  const ok = socket.send({ t: 'set_pass_sides', sides })
  return { ok, reason: ok ? '' : 'not connected' }
}

// Host-only: pause/resume all bots (Shark "Stop play"). While paused, undo
// steps back one action at a time so the host can override a bot.
function sendPauseBots(on) {
  if (!isHost.value) return { ok: false, reason: 'not host' }
  const ok = socket.send({ t: 'pause_bots', on })
  return { ok, reason: ok ? '' : 'not connected' }
}

// Board-scoped state: everything a fresh board (or a reseat to another
// table) invalidates. Identity/session refs survive.
function resetBoardState() {
  seq.value = 0
  script.value = null
  board.value = null
  phase.value = null
  auction.value = []
  auctionNotes.value = []
  contract.value = null
  nextToAct.value = null
  hands.value = { N: null, E: null, S: null, W: null }
  handCounts.value = { N: 0, E: 0, S: 0, W: 0 }
  currentTrick.leader = null
  currentTrick.plays = []
  clearTrickLinger()
  tricksTaken.value = { NS: 0, EW: 0 }
  originalDeal.value = null
  plays.value = []
  claim.value = null
  settleClaim(new Error('The board changed.'))
  boardComplete.value = null
  dummyResyncRequested = false
}

function resetTableState() {
  resetBoardState()
  sessionId.value = null
  tableId.value = null
  yourName.value = ''
  role.value = ''
  yourSeats.value = []
  myToken.value = null
  roster.value = []
  seeAll.value = false
  isHost.value = false
  botMode.value = ''
  seats.value = {}
  boardsOpen.value = null
  sessionClosed.value = false
  errorMessage.value = ''
  undoBy.value = ''
}

// ── Fixture driver (Phase 0.2) ─────────────────────────────────────────
// Capture/replay the CLIENT state without a socket, so the server path can be
// rendered from a frozen snapshot and pixel-diffed — the referee Phase 3 needs
// (Invariant 6 is otherwise unfulfillable for the server path). captureFixture()
// reads the current raw refs; loadFixture() restores them wholesale and the
// computeds derive as usual. This is already-parsed client state (what the
// render actually reads), not wire frames.

function captureFixture() {
  return JSON.parse(JSON.stringify({
    sessionId: sessionId.value,
    tableId: tableId.value,
    yourName: yourName.value,
    role: role.value,
    yourSeats: yourSeats.value,
    myToken: myToken.value,
    roster: roster.value,
    seeAll: seeAll.value,
    botMode: botMode.value,
    boardMode: boardMode.value,
    setLabel: setLabel.value,
    seq: seq.value,
    board: board.value,
    phase: phase.value,
    auction: auction.value,
    auctionNotes: auctionNotes.value,
    contract: contract.value,
    nextToAct: nextToAct.value,
    hands: hands.value,
    handCounts: handCounts.value,
    currentTrick: { leader: currentTrick.leader, plays: currentTrick.plays },
    lastFinishedTrick: lastFinishedTrick.value,
    tricksTaken: tricksTaken.value,
    originalDeal: originalDeal.value,
    plays: plays.value,
    claim: claim.value,
    seats: seats.value,
    boardsOpen: boardsOpen.value,
    boardComplete: boardComplete.value,
    sessionClosed: sessionClosed.value,
  }))
}

function loadFixture(snap) {
  if (!snap || typeof snap !== 'object') return
  resetTableState() // clean slate (clears board/trick state + any linger timer)
  sessionId.value = snap.sessionId ?? null
  tableId.value = snap.tableId ?? null
  yourName.value = snap.yourName ?? ''
  role.value = snap.role ?? ''
  yourSeats.value = snap.yourSeats ?? (snap.yourSeat ? [snap.yourSeat] : [])
  myToken.value = snap.myToken ?? null
  roster.value = snap.roster ?? []
  seeAll.value = !!snap.seeAll
  botMode.value = snap.botMode ?? ''
  boardMode.value = snap.boardMode ?? 'bid-and-play'
  setLabel.value = snap.setLabel ?? null
  seq.value = snap.seq ?? 0
  board.value = snap.board ?? null
  phase.value = snap.phase ?? null
  auction.value = [...(snap.auction ?? [])]
  auctionNotes.value = alignNotes(snap.auctionNotes, auction.value.length)
  contract.value = snap.contract ?? null
  nextToAct.value = snap.nextToAct ?? null
  hands.value = snap.hands ?? { N: null, E: null, S: null, W: null }
  handCounts.value = snap.handCounts ?? { N: 0, E: 0, S: 0, W: 0 }
  currentTrick.leader = snap.currentTrick?.leader ?? null
  currentTrick.plays = [...(snap.currentTrick?.plays ?? [])]
  lastFinishedTrick.value = snap.lastFinishedTrick ?? null
  tricksTaken.value = snap.tricksTaken ?? { NS: 0, EW: 0 }
  originalDeal.value = snap.originalDeal ?? null
  plays.value = [...(snap.plays ?? [])]
  claim.value = snap.claim ?? null
  seats.value = snap.seats ?? {}
  boardsOpen.value = snap.boardsOpen ?? null
  boardComplete.value = snap.boardComplete ?? null
  sessionClosed.value = !!snap.sessionClosed
}

// Dev-only capture hook: run window.__captureTableFixture() in the console
// during a live session to dump the current table state as a fixture (also
// copied to the clipboard). It doubles as a socket-state debugging tool. Gated
// on import.meta.env.DEV, so it never ships to production.
if (import.meta.env?.DEV && typeof window !== 'undefined') {
  window.__captureTableFixture = () => {
    const snap = captureFixture()
    const json = JSON.stringify(snap, null, 2)
    try { navigator.clipboard?.writeText(json) } catch { /* no clipboard */ }
    console.log('[table] fixture captured (copied to clipboard):\n' + json)
    return snap
  }
}

// ── Exported reactive surface ──────────────────────────────────────────

export function useRemoteTable() {
  return {
    // connection (proxied from the socket layer)
    connectionStatus: socket.status,
    connectionError: socket.lastError,
    // identity
    sessionId,
    tableId,
    yourName,
    role,
    yourSeat,
    yourSeats,
    myToken,
    roster,
    seeAll,
    isHost,
    botMode,
    boardMode,
    script,
    // table state
    seq,
    board,
    boardNumber,
    dealer,
    vulnerable,
    phase,
    auction,
    auctionNotes,
    contract,
    declarer,
    dummySeat,
    nextToAct,
    hands,
    handCounts,
    currentTrick,
    lastFinishedTrick,
    tricksTaken,
    originalDeal,
    plays,
    claim,
    seats,
    passSides,
    botsPaused,
    // session rounds
    boardsOpen,
    dealLoaded,
    setLabel,
    boardComplete,
    sessionClosed,
    // derived
    hasHumanSeat,
    hiddenSeats,
    clickableSeat,
    activeSeat,
    legalCards,
    isYourBid,
    lastSuitBid,
    canDouble,
    canRedouble,
    remainingTricks,
    claimSeat,
    claimPosition,
    // feedback
    errorMessage,
    undoBy,
    // actions
    join,
    leave,
    sendBid,
    sendCard,
    sendUndo,
    sendForceAdvance,
    sendAssignSeat,
    sendKick,
    sendPassSides,
    sendPauseBots,
    sendDeal,
    sendClaim,
    // Fixture driver (Phase 0.2): render the server path from a frozen snapshot.
    loadFixture,
    captureFixture,
    // exposed for unit tests (message folding without a live socket)
    _handleMessage: handleMessage,
    _resetTableState: resetTableState,
  }
}

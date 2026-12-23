// The featured table: the table the teacher puts in front of the whole class
// (the console's Featured switch). Students at the other tables watch it
// instead of their own; the table service relays its frames wrapped as
// `{t:'featured', table, frame}` (bridge-table-service docs/stage-protocol.md).
//
// A small pure fold of those frames, read-only (nobody here bids or plays), and
// the scene the components draw from it: servedScene with the hands the teacher
// chose face up.

import { isComplete, finalContract, replay } from '@bridge-craftwork/bridge-components/core'
import { servedScene } from './servedScene.js'
import { meaningsFromNotes } from './rbbClient.js'

const SEATS = ['N', 'E', 'S', 'W']
const SUIT_KEY = { S: 'spades', H: 'hearts', D: 'diamonds', C: 'clubs' }
const RANKS = 'AKQJT98765432'
const partner = { N: 'S', S: 'N', E: 'W', W: 'E' }

/** Notes padded or trimmed to the auction's length. */
function alignNotes(notes, n) {
  const out = (notes || []).slice(0, n)
  while (out.length < n) out.push(null)
  return out
}

export function emptyFeatured() {
  return { table: null, seq: 0, board: null, phase: null, auction: [], notes: [], hands: {}, plays: [], seats: {}, tricks: { NS: 0, EW: 0 }, boardMode: 'bid-and-play', complete: null, claim: null, nextToAct: null }
}

/** ["SA","HK",…] → {spades:['A'],…}, high to low. */
function cardsToHand(codes) {
  const hand = { spades: [], hearts: [], diamonds: [], clubs: [] }
  for (const c of codes || []) if (SUIT_KEY[c[0]]) hand[SUIT_KEY[c[0]]].push(c[1])
  for (const k of Object.keys(hand)) hand[k].sort((a, b) => RANKS.indexOf(a) - RANKS.indexOf(b))
  return hand
}

function phaseAfterAuction(auction, dealer, phase) {
  if (phase !== 'bidding' || !isComplete(auction)) return phase
  return finalContract(auction, dealer || 'N') ? 'play' : 'complete'
}

/**
 * Fold one `featured` frame. `{t:'featured', table:null}` ends it; a frame for
 * another table than the one held starts over from that table's snapshot.
 */
export function applyFeaturedFrame(state, msg) {
  if (!msg || msg.t !== 'featured') return state
  if (!msg.table) return emptyFeatured()
  const f = msg.frame
  if (!f) return state
  if (f.t === 'snapshot') {
    const st = f.state || {}
    const hands = {}
    for (const s of SEATS) {
      const h = st.hands?.[s]
      if (h?.visible) hands[s] = cardsToHand(h.cards)
    }
    const auction = [...(st.auction || [])]
    return {
      table: msg.table,
      seq: st.seq || 0,
      board: st.board || null,
      phase: st.phase || null,
      auction,
      notes: alignNotes(st.auction_notes, auction.length),
      hands,
      plays: [...(st.plays || [])],
      seats: f.seats || state.seats || {},
      tricks: { NS: st.tricks?.ns ?? 0, EW: st.tricks?.ew ?? 0 },
      boardMode: f.board_mode || state.boardMode || 'bid-and-play',
      complete: msg.table === state.table && st.phase === 'complete' ? state.complete : null,
      claim: st.claim || null,
      nextToAct: st.next_to_act || null,
    }
  }
  // events: only for the table we hold
  if (f.t !== 'event' || msg.table !== state.table) return state
  const fresh = typeof f.seq !== 'number' || f.seq > state.seq
  const seq = typeof f.seq === 'number' && fresh ? f.seq : state.seq
  switch (f.kind) {
    case 'seat_update':
      return { ...state, seats: f.seats || {} }
    case 'bid_made': {
      if (!fresh) return state
      const auction = [...state.auction, f.call]
      const notes = [...alignNotes(state.notes, auction.length - 1), f.explanation ? { alert: !!f.alert, explanation: f.explanation } : null]
      return { ...state, seq, auction, notes, nextToAct: f.next_to_act || null, phase: phaseAfterAuction(auction, state.board?.dealer, state.phase) }
    }
    case 'card_played': {
      if (!fresh) return state
      const plays = [...state.plays, f.card]
      const tricks = f.tricks ? { NS: f.tricks.ns, EW: f.tricks.ew } : state.tricks
      return { ...state, seq, plays, tricks, nextToAct: f.next_to_act || null, phase: plays.length >= 52 ? 'complete' : state.phase }
    }
    case 'claim':
      return { ...state, seq, claim: f.claim || null, tricks: f.tricks ? { NS: f.tricks.ns, EW: f.tricks.ew } : state.tricks, nextToAct: null, phase: 'complete' }
    case 'board_complete':
      return {
        ...state,
        phase: 'complete',
        complete: {
          boardNo: f.board_no,
          passedOut: !!f.passed_out,
          bidOnly: !!f.bid_only,
          contract: f.contract ? { text: f.contract.text, declarer: f.contract.declarer, made: f.contract.made } : null,
        },
      }
    case 'board_advanced':
      // a snapshot of the new board follows
      return { ...emptyFeatured(), table: state.table, seats: state.seats, seq: state.seq, board: { number: f.board_no, dealer: null, vulnerable: 'None' } }
    default:
      return state
  }
}

/**
 * The scene for a student watching the featured table.
 * @param state   the fold above
 * @param show    the hands the teacher shows the class (['N','S'] …)
 * @param title   'Table 2'
 */
export function featuredScene(state, show = [], title = 'Featured table') {
  const dealer = state.board?.dealer || 'N'
  const contract = isComplete(state.auction) ? finalContract(state.auction, dealer) : null
  const visible = new Set(show)
  // dummy is face up for everyone once the opening lead is made
  if (contract && state.plays.length > 0) visible.add(partner[contract.declarer])
  // the finished board: every hand, as at any table's review
  if (state.phase === 'complete') SEATS.forEach((s) => visible.add(s))
  const bySeat = contract ? replay(contract, state.plays).bySeat : { N: [], E: [], S: [], W: [] }
  const t = {
    auction: state.auction,
    dealer,
    phase: state.phase,
    plays: state.plays,
    yourSeats: [],
    yourSeat: 'S',
    hiddenSeats: SEATS.filter((s) => !visible.has(s) || !state.hands[s]),
    dealLoaded: !!state.board?.number && Object.keys(state.hands).length > 0,
    hands: state.hands,
    handCounts: Object.fromEntries(SEATS.map((s) => [s, Math.max(0, 13 - (bySeat[s] || []).length)])),
    seats: state.seats,
    meanings: meaningsFromNotes(state.auction, state.notes),
    boardNumber: state.board?.number,
    vulnerable: state.board?.vulnerable,
    boardMode: state.boardMode,
    nextToAct: state.nextToAct,
    boardComplete: state.complete,
    tricksTaken: state.tricks,
    claimRecord: state.claim,
    connection: 'connected',
  }
  const scene = servedScene(t)
  // a watcher: compass labels, South at the bottom, nobody is "you"
  scene.viewer = null
  scene.orientation = 'compass'
  const hidden = SEATS.filter((s) => !visible.has(s))
  scene.chrome = {
    left: [{ t: 'title', text: `⭐ ${title}`, sub: 'Featured by your teacher' }],
    right: [{ t: 'badge', text: hidden.length ? `CLASS SEES ${SEATS.filter((s) => visible.has(s)).join(' ') || 'NO HANDS'}` : 'ALL FOUR HANDS', tone: 'info' }],
  }
  scene.panel = {
    ...scene.panel,
    notices: (scene.panel.notices || []).filter((n) => !/watching this table/.test(n.text)),
    narrative: state.phase === 'complete'
      ? 'The board is over. Your teacher will take the class back to the tables.'
      : `You’re watching ${title}. Your own table waits until your teacher sends the class back.`,
  }
  delete scene.panel.biddingBox
  return scene
}

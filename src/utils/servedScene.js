// A served table (a seat at a multiplayer table: B3, the class page's table)
// as a bridge-components scene — the B3 scenes in bridge-gallery
// (scenes/index.js: b3-*). The table service's state comes in as plain data;
// drawing, sizes and the bidding box all come from the package, so the table
// looks exactly like the gallery.
//
// Written for the guest first. `role: 'host'` is the hook for the host's
// table (B2) — its extra controls go into the chrome and the panel here.

import { replay, finalContract, isComplete, parseCall } from '@bridge-craftwork/bridge-components/core'

const SEATS = ['N', 'E', 'S', 'W']
const SEAT_NAME = { N: 'North', E: 'East', S: 'South', W: 'West' }
const SUIT_KEY = { S: 'spades', H: 'hearts', D: 'diamonds', C: 'clubs' }
const RANKS = 'AKQJT98765432'
const VUL = { None: 'None', NS: 'NS', EW: 'EW', Both: 'All', All: 'All', '': 'None' }

/** A hand ({spades:['A',…],…}) and the cards that seat has played → 'AKQ.JT9.876.5432'. */
function handText(hand, playedCodes) {
  return ['S', 'H', 'D', 'C'].map((s) => {
    // a union: the service may still hold the played cards in the hand (at review it does)
    const ranks = new Set(hand?.[SUIT_KEY[s]] || [])
    for (const c of playedCodes) if (c[0] === s) ranks.add(c.slice(1))
    return [...ranks].sort((a, b) => RANKS.indexOf(a) - RANKS.indexOf(b)).join('')
  }).join('.')
}

/** 'Made +1' / 'Made' / 'Down 2' / 'Bid only' from the service's board_complete. */
export function servedResult(done) {
  if (!done || done.passedOut || !done.contract) return ''
  if (done.bidOnly) return 'Bid only'
  const made = done.contract.made
  if (typeof made !== 'number') return ''
  return made < 0 ? `Down ${-made}` : made === 0 ? 'Made' : `Made +${made}`
}

/** After a rejoin there is no board_complete: the result from the tricks the service reports. */
function resultFromTricks(contract, t) {
  if (!contract || !t.tricksTaken || t.boardMode === 'bid-only') return ''
  const got = ['N', 'S'].includes(contract.declarer) ? t.tricksTaken.NS : t.tricksTaken.EW
  if (!t.tricksTaken.NS && !t.tricksTaken.EW) return ''
  return servedResult({ contract: { made: got - (contract.level + 6) } })
}

/** "You", "your partner", or the player's name: for the panel's sentences. */
function who(seat, t) {
  if (t.yourSeats.includes(seat)) return 'you'
  const occ = t.seats[seat]
  if (occ?.kind === 'human') return (occ.name || SEAT_NAME[seat]) + (occ.away ? '’s bot' : '')
  return `${SEAT_NAME[seat]} (bot)`
}

/**
 * @param {object} t  the table, from useServerEngine (see ServedTable.vue)
 * @param {object} ui {claimChosen, info: {text}|null}
 * @param {{role?: 'guest'|'host'}} opts
 */
export function servedScene(t, ui = {}, { role = 'guest' } = {}) {
  const auction = t.auction || []
  const dealer = t.dealer || 'N'
  const complete = isComplete(auction)
  const contract = complete ? finalContract(auction, dealer) : null
  const phase = t.phase
  const plays = t.plays || []
  const yourSeats = t.yourSeats || []
  const kibitzer = yourSeats.length === 0
  const viewer = t.yourSeat || 'S'

  // ---- the deal: what each visible seat holds now, plus what it has played
  const hidden = new Set(t.hiddenSeats || [])
  const bySeat = contract ? replay(contract, plays).bySeat : { N: [], E: [], S: [], W: [] }
  const handsOut = {}
  const counts = {}
  for (const s of SEATS) {
    const visible = t.dealLoaded && !hidden.has(s) && t.hands?.[s]
    handsOut[s] = visible ? handText(t.hands[s], bySeat[s]) : '...'
    counts[s] = t.dealLoaded ? (t.handCounts?.[s] ?? 13) : 0
  }
  const show = SEATS.filter((s) => t.dealLoaded && !hidden.has(s) && t.hands?.[s])

  // ---- names on the nameplates: players, bots, an open or a held seat
  const names = {}
  for (const s of SEATS) {
    const occ = t.seats?.[s]
    if (!occ || occ.kind === 'bot') names[s] = 'Bot'
    else if (occ.kind === 'empty') names[s] = 'Open seat'
    else if (occ.kind === 'reserved') names[s] = `${occ.name || 'Invited'} (invited)`
    else names[s] = (occ.name || 'Player') + (occ.connected === false || occ.away ? ' (away)' : '')
  }

  // ---- what the calls mean (bots' explanations), and yours against BBA
  const notes = []
  for (const m of t.meanings || []) notes[m.position] = { text: m.tooltip || m.meaning, alert: !!m.isAlert }
  const diverged = {}
  for (const [i, d] of Object.entries(t.divergedBids || {})) if (d?.bba) diverged[i] = d.bba

  // no deal yet: 'waiting' (nobody to act, no auction frame, no clock)
  const stage = !t.dealLoaded ? 'waiting' : phase === 'complete' ? 'review' : phase === 'play' && contract ? 'play' : 'bidding'

  // ---- the panel: notices, whose turn it is, then the bidding box / claim / auction / double dummy
  const notices = []
  if (t.connection && t.connection !== 'connected') notices.push({ text: t.connectionLabel || 'Reconnecting…', tone: 'warn' })
  if (t.errorMessage) notices.push({ text: t.errorMessage, tone: 'error' })
  if (t.undoBy) notices.push({ text: `${t.undoBy} undid the last action.` })
  if (t.pausedLabel) notices.push({ text: t.pausedLabel, tone: 'warn' })
  for (const s of SEATS) {
    const occ = t.seats?.[s]
    if (occ?.kind === 'human' && occ.away && !yourSeats.includes(s)) notices.push({ text: `☕ ${occ.name || SEAT_NAME[s]} has stepped away. A bot is playing for them.` })
  }
  if (ui.info) notices.push({ text: ui.info.text })
  if (stage === 'review') {
    if (t.boardComplete?.passedOut) notices.push({ text: 'Passed out.', tone: 'ok' })
    const k = t.claimRecord
    if (k) {
      const by = k.ruling ? 'Your teacher ruled' : `${t.yourSeats.includes(k.seat) ? 'You' : who(k.seat, t)} claimed`
      notices.push({ text: `${by} at trick ${k.at_trick}.`, tone: 'ok' })
    } else if (t.claimNote) notices.push({ text: t.claimNote, tone: 'ok' })
  }
  if (kibitzer && t.dealLoaded) notices.push({ text: 'You’re watching this table.' })

  let narrative = ''
  const next = t.nextToAct
  // a bot's turn while the teacher has the bots stopped: say it's paused, not thinking
  // (the file's auction still goes in by itself)
  const botPaused = !!(t.dealLoaded && t.botsPaused && t.botThinking && !(stage === 'bidding' && t.boardMode === 'play-only'))
  if (!t.dealLoaded) narrative = 'Waiting for the first deal…'
  else if (stage === 'bidding' && t.boardMode === 'play-only') narrative = 'This board is already bid: the play starts in a moment.'
  else if (botPaused) narrative = `The bots are paused. ${who(next, t)} will ${stage === 'bidding' ? 'call' : 'play'} when your teacher starts them.`
  else if (stage === 'bidding' && next) narrative = yourSeats.includes(next) ? 'Your call.' : `Waiting for ${who(next, t)} to call…`
  else if (stage === 'play' && next) {
    if (t.clickableSeat) narrative = t.clickableSeat === next && yourSeats.includes(next) ? 'Your turn to play.' : `Your turn to play from ${SEAT_NAME[t.clickableSeat]}${t.clickableSeat === t.dummySeat ? ' (dummy)' : ''}.`
    else narrative = `Waiting for ${who(next, t)} to play…`
  } else if (stage === 'review') narrative = 'All four hands, the auction and the result. The next deal comes when your teacher or host moves on.'

  const panel = { notices, narrative }
  if (stage === 'bidding' && t.dealLoaded && !kibitzer && t.boardMode !== 'play-only') panel.biddingBox = true
  if (stage === 'play' && t.claim?.open) {
    const r = t.claim.rejection
    const limit = t.claim.limit
    panel.claim = {
      max: t.remainingTricks || 0,
      chosen: ui.claimChosen,
      checking: !!t.claim.checking,
      error: r ? [`A claim of ${r.additional} wasn’t accepted. ${r.message || ''}`.trim(), limit ? `You can guarantee ${limit.undecided ? 'at least ' : ''}${limit.claimable} more trick${limit.claimable === 1 ? '' : 's'}.` : ''].filter(Boolean).join(' ') : '',
    }
  }
  if (stage === 'review' && t.doubleDummy) {
    panel.dd = t.doubleDummy
    if (t.ddPar) panel.ddPar = t.ddPar
  }

  return {
    board: t.boardNumber || 1,
    // no deal yet: no dealer to mark
    dealer: t.dealLoaded ? dealer : null,
    vul: VUL[t.vulnerable] || 'None',
    deal: `N:${SEATS.map((s) => handsOut[s]).join(' ')}`,
    auction: auction.map((c) => parseCall(c).call),
    // at review the components show the hands as dealt, each card numbered by
    // its trick, with the trick-by-trick list beside the double dummy table
    played: contract ? plays : [],
    // a watcher isn't at the table: seats by compass, not You / Partner / LHO
    viewer: kibitzer ? null : viewer,
    orientation: kibitzer ? 'compass' : 'viewer',
    show,
    counts,
    stage,
    result: stage === 'review' ? servedResult(t.boardComplete) || resultFromTricks(contract, t) : undefined,
    names,
    notes,
    diverged,
    thinking: t.dealLoaded && t.botThinking && !botPaused ? next : null,
    paused: botPaused ? next : null,
    // the viewer's turn to play, said on the table where the card goes
    turn: phase === 'play' && t.clickableSeat
      ? { seat: t.clickableSeat, text: !plays.length ? 'Your turn: make the opening lead' : t.clickableSeat === t.dummySeat && !yourSeats.includes(t.clickableSeat) ? 'Play from dummy' : 'Your turn' }
      : null,
    // the teacher's display settings (the relay): the auction hidden during the
    // play, a finished trick taken off the table at once
    hideAuction: !!t.hideAuction,
    lastTrick: !t.hideLastTrick,
    chrome: chrome(t, role, stage),
    panel,
  }
}

/** Which seats the viewer may play for: the seat the service says is theirs to play now. */
export function servedHumanSeats(t) {
  if (t.phase === 'play') return t.clickableSeat ? [t.clickableSeat] : []
  return t.yourSeats || []
}

function chrome(t, role, stage) {
  const left = [
    // in a class, leaving the page leaves the class, not just this table
    { t: 'button', text: t.inClass ? '‹ Leave class' : '‹ Leave table', id: 'leave' },
    { t: 'title', text: t.tableTitle || 'Table', sub: t.setLabel || undefined },
  ]
  if (t.botMode && Object.values(t.seats || {}).some((o) => !o || o.kind === 'bot')) left.push({ t: 'badge', text: `bots: ${t.botMode}`, tone: 'info' })
  const connected = t.connection === 'connected'
  const right = []
  // a class table: ask the teacher for help (the console sets `class` on the relay)
  if (t.canHelp) {
    right.push(t.helpAsked
      ? { t: 'button', text: '✋ Help asked', id: 'help', title: 'Your teacher has been asked. Click to take it back.' }
      : { t: 'button', text: '✋ Help!', id: 'help', style: 'help', title: 'Ask your teacher for help' })
  }
  if (t.canChat) right.push({ t: 'button', text: t.chatUnread ? `💬 Chat (${t.chatUnread})` : '💬 Chat', id: 'chat', style: t.chatUnread ? 'primary' : undefined, title: 'Write to your table' })
  if ((t.yourSeats || []).length) right.push({ t: 'button', text: '☕ Step away', id: 'away', title: 'A bot plays for you until you’re back; your camera, microphone and speakers go off, and your table sees that you’re away' })
  right.push({ t: 'badge', text: connected ? 'CONNECTED' : (t.connectionLabel || 'Connecting…').toUpperCase(), tone: connected ? 'ok' : 'warn' })
  if (stage === 'play' && t.canClaim && !t.claim?.open && (t.yourSeats || []).length) {
    right.push({ t: 'button', text: 'Claim', id: 'claim', title: 'Claim the rest of the tricks' })
  }
  if (t.canUndo) right.push({ t: 'button', text: 'Undo', id: 'undo', title: 'Take back your last call or card' })
  if (role === 'host') {
    // B2 (next): Pause bots, Next deal, Deal source, Invite — the host's controls go here.
  } else if (t.canDeal) {
    right.push({ t: 'button', text: 'Next deal', id: 'next-deal', style: 'primary' })
  }
  right.push({ t: 'button', text: '⚙ Table settings', id: 'settings' })
  if (t.initials) right.push({ t: 'button', text: t.initials, id: 'account', title: 'Your account' })
  return { left, right }
}

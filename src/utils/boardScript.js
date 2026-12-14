// Holding students to the source file's auction and play ("the students must
// bid / play the file's…", set from the console through the display relay as
// `script.must`). The table service sends each board's script in its snapshot
// (`state.script`); this decides whether a call or card is the file's.
// Design: documentation/design/board-script-and-display-relay.md.

/** '1NT' / '1N' / 'P' / 'Pass' / 'D' / 'X' / 'R' / 'XX' → one spelling. */
export function normCall(c) {
  const u = String(c || '').trim().toUpperCase()
  if (u === 'P' || u === 'PASS') return 'P'
  if (u === 'X' || u === 'D' || u === 'DBL') return 'X'
  if (u === 'XX' || u === 'R' || u === 'RDBL') return 'XX'
  return u.replace(/^([1-7])NT$/, '$1N')
}

/** 'S10' / 'ST' → 'ST'. */
export function normCard(c) {
  return String(c || '').toUpperCase().replace('10', 'T')
}

/**
 * The file's call at this point of the auction, or null when the file says
 * nothing here (no script, a made-up auction, the auction already off the
 * file's, or past its end).
 */
export function expectedCall(script, auction) {
  const calls = script?.auction?.calls
  if (!calls || script.auction.synthetic) return null
  const sofar = (auction || []).map(normCall)
  if (sofar.length >= calls.length) return null
  if (!sofar.every((c, i) => c === normCall(calls[i]))) return null
  return calls[sofar.length]
}

/**
 * The file's card for `seat` now, or null when the file says nothing (no
 * play line, the play already off it, or past its end). `bySeat` is each
 * seat's cards played so far, in order.
 */
export function expectedCard(script, seat, bySeat) {
  const line = script?.play
  if (!line) return null
  for (const s of ['N', 'E', 'S', 'W']) {
    const played = (bySeat?.[s] || []).map(normCard)
    const want = (line[s] || []).map(normCard)
    // off the file once any seat has played a card it doesn't script
    if (played.some((c, i) => c !== want[i])) return null
  }
  const n = (bySeat?.[seat] || []).length
  return line[seat]?.[n] ?? null
}

/** '2H' → '2♥', 'Pass' → 'Pass', 'SK' → '♠K'. */
export function sayCall(c) {
  const n = normCall(c)
  if (n === 'P') return 'Pass'
  if (n === 'X') return 'Double'
  if (n === 'XX') return 'Redouble'
  return n.replace(/^([1-7])([CDHSN])$/, (m, l, s) => l + { C: '♣', D: '♦', H: '♥', S: '♠', N: 'NT' }[s])
}
export function sayCard(c) {
  const n = normCard(c)
  return { S: '♠', H: '♥', D: '♦', C: '♣' }[n[0]] + n.slice(1).replace('T', '10')
}

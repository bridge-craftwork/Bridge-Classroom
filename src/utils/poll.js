// Class polls over the display relay (utils/display.js): the teacher asks,
// every student answers, and the console tallies. Drawing, the answer widgets
// and the tally come from bridge-components (bridge-gallery src/core/poll.js).
//
//   poll             set by the console to 'all': { id, kind, question, hand?,
//                    deal?, dealer?, auction?, contract?, lead?, board? }
//   poll.ans.<cid>   set by a student to 'teacher': { id, value } — one key per
//                    browser, so a new poll overwrites the old answer
//   poll.results     set by the console to 'all': { id, tally } — the class's
//                    answers without names, when the teacher shows them
//
// Only the latest poll matters; answers to an older one are ignored by id.

import { finalContract, isComplete, parseCall, POLL_QUESTION, tallyPoll } from '@bridge-craftwork/bridge-components/core'

export const POLL_KEY = 'poll'
export const ANSWER_PREFIX = 'poll.ans.'
export const RESULTS_KEY = 'poll.results'
export const POLL_KINDS = ['bid', 'card', 'text', 'plan']
const PARTNER = { N: 'S', S: 'N', E: 'W', W: 'E' }

/** This browser tab's answer key: stable across a reload, distinct per tab. */
export function clientId(store = globalThis.sessionStorage) {
  try {
    let id = store?.getItem('bc.pollClient')
    if (!id) {
      id = Math.random().toString(36).slice(2, 12)
      store?.setItem('bc.pollClient', id)
    }
    return id
  } catch {
    return (clientId.fallback ||= Math.random().toString(36).slice(2, 12))
  }
}

const CARD_RE = /^[SHDC][AKQJT98765432]$/
const clampN = (n, lo, hi) => (Number.isInteger(n) && n >= lo && n <= hi ? n : null)

/** A student's answer as sent, checked and trimmed (it's untrusted); null if it isn't one. */
export function cleanAnswer(kind, v) {
  if (v == null) return null
  if (kind === 'bid') {
    try { return parseCall(v).call } catch { return null }
  }
  if (kind === 'card') {
    const c = String(v).toUpperCase()
    return CARD_RE.test(c) ? c : null
  }
  if (kind === 'text') {
    const t = String(v).trim().slice(0, 200)
    return t || null
  }
  if (kind === 'plan' && typeof v === 'object') {
    const counts = {}
    for (const s of ['S', 'H', 'D', 'C']) counts[s] = clampN(v.counts?.[s], 0, 13)
    const tech = {}
    for (const [k, suits] of Object.entries(v.tech || {})) {
      if (!/^[A-Za-z ]{1,20}$/.test(k) || !Array.isArray(suits)) continue
      const ok = suits.filter((s) => ['S', 'H', 'D', 'C'].includes(s))
      if (ok.length) tech[k] = ok
    }
    const trumps = v.trumps === true || v.trumps === false ? v.trumps : null
    const notes = typeof v.notes === 'string' ? v.notes.trim().slice(0, 200) : ''
    return { goal: clampN(v.goal, 0, 13), counts, tech, trumps, notes }
  }
  return null
}

/**
 * The answers to poll `id` from the relay's answer frames: the latest per
 * student name (a student with two tabs counts once), as [{ name, value }].
 */
export function pollAnswers(frames, poll) {
  if (!poll) return []
  const latest = new Map()
  for (const f of frames || []) {
    if (f.value?.id !== poll.id) continue
    const value = cleanAnswer(poll.kind, f.value.value)
    if (value == null) continue
    const name = f.from?.name || 'Someone'
    const prev = latest.get(name)
    if (!prev || (f.at || 0) >= prev.at) latest.set(name, { name, value, at: f.at || 0 })
  }
  return [...latest.values()].map(({ name, value }) => ({ name, value }))
}

/** Everyone who could answer: the humans at the tables and those in the lobby, not the teacher. */
export function classNames(lobby, teacher = '') {
  const out = new Set()
  for (const t of lobby?.tables || []) {
    for (const occ of Object.values(t.seats || {})) if (occ?.kind === 'human' && occ.name) out.add(occ.name)
  }
  for (const k of lobby?.kibitzers || []) if (k.name) out.add(k.name)
  if (teacher) out.delete(teacher)
  return [...out].sort((a, b) => a.localeCompare(b))
}

/**
 * The board for a declarer's-plan poll, from the tables (every table plays the
 * same board): the first with a finished auction. Its opening lead if one has
 * been played. Null when no table has a contract yet.
 */
export function planBoard(lobby) {
  for (const t of lobby?.tables || []) {
    const auction = t.auction || []
    const deal = String(t.deal || '').trim()
    if (!deal || !isComplete(auction)) continue
    const dealer = t.dealer || 'N'
    const contract = finalContract(auction, dealer)
    if (!contract) continue
    return { board: t.board_no || 1, deal, dealer, vul: t.vulnerable || 'None', auction, contract, lead: (t.plays || [])[0] || null }
  }
  return null
}

/** A new poll. `board` (from planBoard) for the declarer's plan. */
export function makePoll(kind, question, board = null, now = Date.now()) {
  const poll = { id: now, kind, question: String(question || '').trim().slice(0, 200) || POLL_QUESTION[kind] }
  if (kind === 'plan' && board) Object.assign(poll, board)
  return poll
}

/** What the class sees when the teacher shows the answers: the tally without names, kept small. */
export function resultsFor(poll, answers) {
  const t = tallyPoll(poll, answers, { names: false })
  t.rows = t.rows.slice(0, 12).map((r) => ({ ...r, label: String(r.label).slice(0, 60) }))
  t.waiting = []
  return { id: poll.id, tally: t }
}

/**
 * The scene a student sees for a poll. The declarer's plan is the table with
 * dummy and declarer (declarer at the bottom), the lead, and the form beside
 * it; every other kind is the card that floats over the page.
 */
export function studentPollScene(poll) {
  if (poll.kind === 'plan' && poll.deal && poll.contract) {
    const declarer = poll.contract.declarer
    return {
      board: poll.board || 1, dealer: poll.dealer || 'N', vul: poll.vul || 'None', deal: poll.deal,
      auction: poll.auction || [], played: poll.lead ? [poll.lead] : [], stage: 'play',
      // dummy shows before the lead too: the plan is made at trick one
      viewer: declarer, orientation: 'viewer', show: [declarer, PARTNER[declarer]],
      names: {},
      panel: { mode: 'reading', poll },
    }
  }
  return { kind: 'poll', poll }
}

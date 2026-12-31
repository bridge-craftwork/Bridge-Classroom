import { describe, it, expect } from 'vitest'
import { buildPlan } from '@bridge-craftwork/bridge-components/core'
import { servedScene, servedHumanSeats, servedResult } from '../servedScene.js'

const hand = (s, h, d, c) => ({ spades: [...s], hearts: [...h], diamonds: [...d], clubs: [...c] })
// Board 1 from the gallery: N 63.AJ3.K52.KQJ62, E 742.8762.9763.54, S AJ5.KQ4.AQJ.T987, W KQT98.T95.T84.A3
const FULL = {
  N: hand('63', 'AJ3', 'K52', 'KQJ62'), E: hand('742', '8762', '9763', '54'),
  S: hand('AJ5', 'KQ4', 'AQJ', 'T987'), W: hand('KQT98', 'T95', 'T84', 'A3'),
}
const seats = { N: { kind: 'human', name: 'Cal' }, E: { kind: 'bot' }, S: { kind: 'human', name: 'Ana' }, W: { kind: 'bot' } }
const base = {
  dealLoaded: true, boardNumber: 1, dealer: 'S', vulnerable: 'None', phase: 'bidding', boardMode: 'bid-and-play',
  auction: [], plays: [], hands: FULL, handCounts: { N: 13, E: 13, S: 13, W: 13 }, hiddenSeats: ['N', 'E', 'W'],
  yourSeat: 'S', yourSeats: ['S'], seats, nextToAct: 'S', clickableSeat: null, connection: 'connected', tableTitle: 'Table 1',
}

describe('servedScene', () => {
  it('bidding: your hand only, the bidding box, your seat at the bottom', () => {
    const s = servedScene(base)
    expect(s.show).toEqual(['S'])
    expect(s.deal).toBe('N:... ... AJ5.KQ4.AQJ.T987 ...')
    expect(s.panel.biddingBox).toBe(true)
    expect(s.panel.narrative).toBe('Your call.')
    expect(s.names).toEqual({ N: 'Cal', E: 'Bot', S: 'Ana', W: 'Bot' })
    const plan = buildPlan(s, { layout: 'wide', humanSeats: servedHumanSeats(base) })
    expect(plan.panel.blocks.some((b) => b.type === 'biddingbox' && !b.waiting)).toBe(true)
  })
  it('a bot’s explanation and your call against BBA reach the scene; Pass is normalised', () => {
    const s = servedScene({ ...base, auction: ['1C', '1S', 'Pass'], nextToAct: 'W', meanings: [{ position: 1, tooltip: 'Overcall', isAlert: false }], divergedBids: { 0: { user: '1C', bba: '1D' } } })
    expect(s.auction).toEqual(['1C', '1S', 'P'])
    expect(s.notes[1]).toEqual({ text: 'Overcall', alert: false })
    expect(s.diverged).toEqual({ 0: '1D' })
    expect(s.panel.narrative).toBe('Waiting for West (bot) to call…')
  })
  it('a bot’s turn with the bots stopped says paused, not thinking', () => {
    const t = { ...base, auction: ['1C'], nextToAct: 'W', botThinking: true }
    expect(servedScene(t).thinking).toBe('W')
    const s = servedScene({ ...t, botsPaused: true })
    expect(s.thinking).toBe(null)
    expect(s.paused).toBe('W')
    expect(s.panel.narrative).toBe('The bots are paused. West (bot) will call when your teacher starts them.')
    // the file's auction goes in by itself, stopped or not
    expect(servedScene({ ...t, botsPaused: true, boardMode: 'play-only' }).paused).toBe(null)
  })
  it('play: the deal is rebuilt from what is left plus what was played; dummy shows after the lead', () => {
    const played = ['SK', 'S3', 'S7', 'S5']
    const left = { ...FULL, W: hand('QT98', 'T95', 'T84', 'A3'), N: hand('6', 'AJ3', 'K52', 'KQJ62'), E: hand('42', '8762', '9763', '54'), S: hand('AJ', 'KQ4', 'AQJ', 'T987') }
    const t = { ...base, phase: 'play', auction: ['1C', '1S', '3C', 'P', '3NT', 'P', 'P', 'P'], plays: played, hands: left, hiddenSeats: ['E', 'W'], nextToAct: 'W', clickableSeat: null, dummySeat: 'N', seats }
    const s = servedScene(t)
    expect(s.deal).toBe('N:63.AJ3.K52.KQJ62 ... AJ5.KQ4.AQJ.T987 ...')
    expect(s.show).toEqual(['N', 'S'])
    expect(s.stage).toBe('play')
    expect(servedHumanSeats(t)).toEqual([])
    const mine = { ...t, nextToAct: 'N', clickableSeat: 'N' }
    expect(servedScene(mine).panel.narrative).toBe('Your turn to play from North (dummy).')
    expect(servedHumanSeats(mine)).toEqual(['N'])
  })
  it('someone who stepped away: their nameplate, a note for their table mates, and a bot to wait for', () => {
    const away = { ...seats, N: { kind: 'human', name: 'Cal', connected: true, away: true } }
    const s = servedScene({ ...base, seats: away, nextToAct: 'N' })
    expect(s.names.N).toBe('Cal (away)')
    expect(s.panel.notices).toEqual([{ text: '☕ Cal has stepped away. A bot is playing for them.' }])
    expect(s.panel.narrative).toBe('Waiting for Cal’s bot to call…')
    const has = (t) => servedScene(t).chrome.right.some((p) => p.id === 'away')
    expect(has(base)).toBe(true)
    expect(has({ ...base, yourSeat: null, yourSeats: [] })).toBe(false) // watching: no seat to keep
    // your own absence isn't news to you
    expect(servedScene({ ...base, seats: { ...seats, S: { ...seats.S, away: true } } }).panel.notices).toEqual([])
  })
  it('claim: the panel, with a refusal and the most you could guarantee', () => {
    const t = { ...base, phase: 'play', auction: ['1C', '1S', '3C', 'P', '3NT', 'P', 'P', 'P'], hiddenSeats: ['E', 'W'], remainingTricks: 9, canClaim: true,
      claim: { open: true, checking: false, rejection: { additional: 9, message: 'East can still win a club.' }, limit: { claimable: 8, undecided: false } } }
    const s = servedScene(t, { claimChosen: 9 })
    expect(s.panel.claim.max).toBe(9)
    expect(s.panel.claim.error).toMatch(/A claim of 9 wasn’t accepted\. East can still win a club\. You can guarantee 8 more tricks\./)
    expect(s.chrome.right.some((p) => p.id === 'claim')).toBe(false) // the panel is open
    const closed = servedScene({ ...t, claim: { open: false } })
    expect(closed.chrome.right.some((p) => p.id === 'claim')).toBe(true)
  })
  it('claim: the form starts at all the remaining tricks, and a defender may claim too', () => {
    // 1S by West; Ana (South) defends
    const t = { ...base, phase: 'play', auction: ['P', '1S', 'P', 'P', 'P'], hiddenSeats: ['E', 'N'], remainingTricks: 9, canClaim: true, claim: { open: false } }
    const closed = servedScene(t)
    expect(closed.chrome.right.some((p) => p.id === 'claim')).toBe(true)
    const s = servedScene({ ...t, claim: { open: true } }, { claimChosen: null })
    const block = buildPlan(s, { layout: 'wide' }).panel.blocks.find((b) => b.type === 'claim')
    expect(block.chosen).toBe(9)
    expect(block.send).toBe('Claim 9')
    expect(block.options.find((o) => o.on).value).toBe('9')
  })
  it('review: all hands as dealt, the result, double dummy and the claim note', () => {
    const empty = hand('', '', '', '')
    const t = { ...base, phase: 'complete', auction: ['1C', '1S', '3C', 'P', '3NT', 'P', 'P', 'P'], plays: [], hands: FULL, hiddenSeats: [],
      boardComplete: { contract: { made: 1 } }, claimNote: 'S claimed at trick 5.', doubleDummy: '88aabb9aab2433224332' }
    const s = servedScene(t)
    expect(s.stage).toBe('review')
    expect(s.result).toBe('Made +1')
    expect(s.played).toEqual([])
    expect(s.panel.dd).toBe('88aabb9aab2433224332')
    expect(s.panel.ddPar).toBeUndefined()
    const par = { score_ns: 460, contracts: [] }
    expect(servedScene({ ...t, ddPar: par }).panel.ddPar).toBe(par)
    expect(s.panel.notices.map((n) => n.text)).toContain('S claimed at trick 5.')
    expect(servedScene({ ...t, claimRecord: { seat: 'S', at_trick: 7 } }).panel.notices.map((n) => n.text)).toContain('You claimed at trick 7.')
    expect(servedScene({ ...t, claimRecord: { seat: 'E', at_trick: 7, ruling: true } }).panel.notices.map((n) => n.text)).toContain('Your teacher ruled at trick 7.')
    expect(servedScene({ ...t, hands: { N: empty, E: empty, S: empty, W: empty }, plays: [] }).show.length).toBe(4)
    // the service still holds the played cards at review: no card twice
    expect(servedScene({ ...t, plays: ['SK', 'S3', 'S7', 'S5'] }).deal).toBe('N:63.AJ3.K52.KQJ62 742.8762.9763.54 AJ5.KQ4.AQJ.T987 KQT98.T95.T84.A3')
    // the play goes with it: the components number each card by its trick and list the tricks
    expect(servedScene({ ...t, plays: ['SK', 'S3', 'S7', 'S5'] }).played).toEqual(['SK', 'S3', 'S7', 'S5'])
  })
  it('notices: errors, an undo, an open seat, and a call’s meaning someone tapped', () => {
    const s = servedScene({ ...base, errorMessage: 'You must follow suit if you can.', undoBy: 'Ana', pausedLabel: 'West is empty — seat a player or a bot' }, { info: { text: 'East’s X: takeout' } })
    expect(s.panel.notices.map((n) => n.tone || 'info')).toEqual(['error', 'info', 'warn', 'info'])
  })
  it('before the first deal: four nameplates and no cards', () => {
    const s = servedScene({ ...base, dealLoaded: false, hands: { N: null, E: null, S: null, W: null } })
    expect(s.counts).toEqual({ N: 0, E: 0, S: 0, W: 0 })
    const plan = buildPlan(s, { layout: 'wide' })
    expect(plan.items.filter((i) => i.type === 'backs')).toHaveLength(0)
    expect(plan.items.filter((i) => i.type === 'label')).toHaveLength(4)
    // nobody to act, no dealer, no auction frame, even with the bots stopped
    expect(plan.items.filter((i) => i.type === 'label' && (i.active || i.dealer || i.paused)).map((i) => JSON.stringify(i))).toEqual([])
    expect(plan.items.filter((i) => i.type === 'frame')).toHaveLength(0)
    const stopped = servedScene({ ...base, dealLoaded: false, botsPaused: true, botThinking: true, hands: { N: null, E: null, S: null, W: null } })
    expect([stopped.paused, stopped.thinking]).toEqual([null, null])
    expect(stopped.panel.narrative).toBe('Waiting for the first deal…')
  })
  it('after a rejoin, the result comes from the tricks', () => {
    const t = { ...base, phase: 'complete', auction: ['1C', '1S', '3C', 'P', '3NT', 'P', 'P', 'P'], hiddenSeats: [], boardComplete: null, tricksTaken: { NS: 1, EW: 12 } }
    expect(servedScene(t).result).toBe('Down 8')
  })
  it('result text', () => {
    expect(servedResult({ contract: { made: -2 } })).toBe('Down 2')
    expect(servedResult({ contract: { made: 0 } })).toBe('Made')
    expect(servedResult({ bidOnly: true, contract: {} })).toBe('Bid only')
    expect(servedResult({ passedOut: true })).toBe('')
  })
})

describe('the teacher’s relay settings at a served table', () => {
  const play = { ...base, phase: 'play', auction: ['1C', '1S', '3C', 'Pass', '3NT', 'Pass', 'Pass', 'Pass'], plays: ['SK', 'S3', 'S7', 'S5'], nextToAct: 'W', hiddenSeats: ['E', 'W'] }
  const ids = (s) => s.chrome.right.map((x) => x.id).filter(Boolean)
  it('Help! only in a class, Chat with its unread count', () => {
    expect(ids(servedScene({ ...base, canChat: true }))).not.toContain('help')
    const s = servedScene({ ...base, canChat: true, canHelp: true, chatUnread: 2 })
    expect(s.chrome.right.find((x) => x.id === 'help').text).toBe('✋ Help!')
    expect(s.chrome.right.find((x) => x.id === 'chat').text).toBe('💬 Chat (2)')
    expect(servedScene({ ...base, canHelp: true, helpAsked: true }).chrome.right.find((x) => x.id === 'help').text).toBe('✋ Help asked')
  })
  it('the auction and the last trick can be hidden during the play', () => {
    const shown = buildPlan(servedScene(play), { layout: 'wide' })
    expect(shown.items.filter((i) => i.type === 'trick').length).toBe(4)
    expect(shown.panel.blocks.some((b) => b.type === 'auction')).toBe(true)
    const hidden = buildPlan(servedScene({ ...play, hideAuction: true, hideLastTrick: true }), { layout: 'wide' })
    expect(hidden.items.filter((i) => i.type === 'trick').length).toBe(0)
    expect(hidden.panel.blocks.some((b) => b.type === 'auction')).toBe(false)
  })
})

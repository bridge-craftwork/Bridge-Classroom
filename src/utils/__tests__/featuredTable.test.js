import { describe, expect, it } from 'vitest'
import { applyFeaturedFrame, emptyFeatured, featuredScene } from '../featuredTable.js'
import { applyStageFrame, emptyStage } from '../stage.js'
import { consoleScene, toggleFeatureShow } from '../consoleScene.js'
import { recordTableScene, recordedTable } from '../recording.js'

const N = ['SA', 'SK', 'SQ', 'HA', 'HK', 'HQ', 'DA', 'DK', 'DQ', 'CA', 'CK', 'CQ', 'CJ']
const E = ['SJ', 'ST', 'S9', 'HJ', 'HT', 'H9', 'DJ', 'DT', 'D9', 'CT', 'C9', 'C8', 'C7']
const S = ['S8', 'S7', 'S6', 'H8', 'H7', 'H6', 'D8', 'D7', 'D6', 'C6', 'C5', 'C4', 'C3']
const W = ['S5', 'S4', 'S3', 'S2', 'H5', 'H4', 'H3', 'H2', 'D5', 'D4', 'D3', 'D2', 'C2']
const hand = (cards) => ({ visible: true, cards })

function snapshot(over = {}) {
  return {
    t: 'featured', table: 's-t2',
    frame: {
      t: 'snapshot', table_id: 's-t2', board_mode: 'bid-and-play',
      seats: { N: { kind: 'human', name: 'Ana' }, E: { kind: 'bot' }, S: { kind: 'human', name: 'Cal' }, W: { kind: 'bot' } },
      state: { seq: 3, board: { number: 4, dealer: 'N', vulnerable: 'None' }, phase: 'bidding', auction: ['1N'], auction_notes: [{ explanation: '15-17' }], next_to_act: 'E', hands: { N: hand(N), E: hand(E), S: hand(S), W: hand(W) }, plays: [], tricks: { ns: 0, ew: 0 }, ...over },
    },
  }
}
const ev = (e) => ({ t: 'featured', table: 's-t2', frame: { t: 'event', ...e } })

describe('the featured table fold', () => {
  it('takes a snapshot, then bids and cards', () => {
    let s = applyFeaturedFrame(emptyFeatured(), snapshot())
    expect(s.table).toBe('s-t2')
    expect(s.auction).toEqual(['1N'])
    for (const [i, call] of ['Pass', '3N', 'Pass', 'Pass', 'Pass'].entries()) s = applyFeaturedFrame(s, ev({ kind: 'bid_made', seq: 4 + i, call, next_to_act: 'E' }))
    expect(s.phase).toBe('play')
    s = applyFeaturedFrame(s, ev({ kind: 'card_played', seq: 9, seat: 'E', card: 'SJ', next_to_act: 'S' }))
    expect(s.plays).toEqual(['SJ'])
    // a replayed event is dropped
    expect(applyFeaturedFrame(s, ev({ kind: 'card_played', seq: 9, seat: 'E', card: 'SJ' })).plays).toEqual(['SJ'])
  })

  it('ends with table:null and ignores events for another table', () => {
    const s = applyFeaturedFrame(emptyFeatured(), snapshot())
    expect(applyFeaturedFrame(s, { t: 'featured', table: 's-t3', frame: { t: 'event', kind: 'bid_made', seq: 4, call: 'Pass' } })).toBe(s)
    expect(applyFeaturedFrame(s, { t: 'featured', table: null }).table).toBeNull()
  })
})

describe('the featured scene', () => {
  it('shows the hands the teacher chose, dummy after the lead, read-only', () => {
    let s = applyFeaturedFrame(emptyFeatured(), snapshot({ auction: ['1N', 'Pass', '3N', 'Pass', 'Pass', 'Pass'], phase: 'play', next_to_act: 'E' }))
    let scene = featuredScene(s, ['S'], 'Table 2')
    expect(scene.show).toEqual(['S'])
    expect(scene.panel.biddingBox).toBeUndefined()
    expect(scene.chrome.left[0].text).toBe('⭐ Table 2')
    expect(scene.chrome.right.some((x) => x.id)).toBe(false) // no buttons
    s = applyFeaturedFrame(s, ev({ kind: 'card_played', seq: 4, seat: 'E', card: 'SJ', next_to_act: 'S' }))
    scene = featuredScene(s, ['S'], 'Table 2')
    expect(scene.show).toEqual(['S']) // declarer N's dummy is S, already shown
    scene = featuredScene(s, ['E'], 'Table 2')
    expect(scene.show.sort()).toEqual(['E', 'S'])
    expect(scene.counts.E).toBe(12)
  })

  it('shows every hand once the board is over', () => {
    const s = applyFeaturedFrame(emptyFeatured(), snapshot({ phase: 'complete', auction: ['Pass', 'Pass', 'Pass', 'Pass'] }))
    expect(featuredScene(s, ['N']).show).toEqual(['N', 'E', 'S', 'W'])
  })
})

describe('the stage carries the featured table', () => {
  it('reads it from the snapshot and the focus event', () => {
    let st = applyStageFrame(emptyStage(), { t: 'stage', focus: 'feature', feature: { table: 's-t2', show: ['S', 'N'] } })
    expect(st.focus).toBe('feature')
    expect(st.feature).toEqual({ table: 's-t2', show: ['N', 'S'] })
    st = applyStageFrame(st, { t: 'stage_ev', kind: 'feature', feature: { table: 's-t2', show: ['E'] } })
    expect(st.feature.show).toEqual(['E'])
    st = applyStageFrame(st, { t: 'stage_ev', kind: 'focus', focus: 'tables', feature: null })
    expect(st.feature).toBeNull()
    // feature without a table is ignored
    expect(applyStageFrame(emptyStage(), { t: 'stage_ev', kind: 'focus', focus: 'feature' }).focus).toBe('tables')
  })
})

describe('the console', () => {
  const lobby = { tables: [{ table_id: 's-t1', seats: {} }, { table_id: 's-t2', seats: {} }], kibitzers: [] }
  it('offers Featured, the tables to feature and the hands grid', () => {
    let sc = consoleScene(lobby, { mode: 'tables' })
    expect(sc.chrome.right[0].items).toContain('Featured')
    const tablesTab = sc.panel.tabs.find((t) => t.id === 'tables')
    expect(tablesTab.groups.find((g) => g.act === 'feature').options.map((o) => o.label)).toEqual(['Table 1', 'Table 2'])
    expect(tablesTab.groups.some((g) => g.act === 'feature-show')).toBe(false)

    sc = consoleScene(lobby, { mode: 'feature', feature: { table: 's-t2', show: ['N', 'S'] } })
    expect(sc.chrome.right[0].active).toBe('Featured')
    expect(sc.chrome.right.filter((x) => String(x.id).startsWith('feature-show:')).map((x) => x.style === 'primary')).toEqual([true, false, true, false])
    const g = sc.panel.tabs.find((t) => t.id === 'tables').groups.find((x) => x.act === 'feature-show')
    expect(g.options.filter((o) => o.on).map((o) => o.value)).toEqual(['N', 'S'])
    // the teacher still sees the tables
    expect(sc.chrome.right.some((x) => x.act === 'desklayout')).toBe(true)
  })

  it('toggles a hand in NESW order', () => {
    expect(toggleFeatureShow(['N', 'S'], 'E')).toEqual(['N', 'E', 'S'])
    expect(toggleFeatureShow(['N', 'S'], 'N')).toEqual(['S'])
  })
})

describe('the recording', () => {
  const deal = 'N:AKQ.AKQ.AKQ.AKQJ JT9.JT9.JT9.T987 876.876.876.6543 5432.5432.5432.2'
  const lobby = { tables: [{ table_id: 's-t1', deal, seats: {} }, { table_id: 's-t2', deal, seats: {} }] }
  it('records the featured table with the hands the class sees', () => {
    expect(recordedTable(lobby).table_id).toBe('s-t1')
    const t = recordedTable(lobby, 's-t2')
    expect(t.table_id).toBe('s-t2')
    expect(recordTableScene(t, { shown: ['N', 'E'] }).show).toEqual(['N', 'E'])
  })
})

import { describe, expect, it } from 'vitest'
import { applyStageFrame, emptyStage, strokePath, thinPoints } from '../stage.js'

const doc = { hash: 'a'.repeat(64), kind: 'pdf', name: 'Lesson', pages: 4 }
const stroke = (id) => ({ id, tool: 'pen', color: '#d32f2f', width: 0.004, points: [[0.1, 0.1], [0.2, 0.2]] })

describe('stage frames', () => {
  it('a snapshot replaces everything', () => {
    const s = applyStageFrame(emptyStage(), { t: 'stage', doc, page: 2, strokes: { 2: [stroke('a')] }, presenter: true })
    expect(s).toMatchObject({ doc, page: 2, presenter: true })
    expect(s.strokes['2']).toHaveLength(1)
  })
  it('changes apply one at a time, without mutating the old state', () => {
    const s0 = applyStageFrame(emptyStage(), { t: 'stage', doc, page: 1, strokes: {} })
    const s1 = applyStageFrame(s0, { t: 'stage_ev', kind: 'stroke', page: 1, stroke: stroke('a') })
    const s2 = applyStageFrame(s1, { t: 'stage_ev', kind: 'stroke', page: 1, stroke: stroke('b') })
    expect(s0.strokes['1']).toBeUndefined()
    expect(s2.strokes['1'].map((x) => x.id)).toEqual(['a', 'b'])
    const s3 = applyStageFrame(s2, { t: 'stage_ev', kind: 'erase', page: 1, ids: ['a'] })
    expect(s3.strokes['1'].map((x) => x.id)).toEqual(['b'])
    const s4 = applyStageFrame(s3, { t: 'stage_ev', kind: 'clear', page: 1 })
    expect(s4.strokes['1']).toBeUndefined()
    expect(applyStageFrame(s4, { t: 'stage_ev', kind: 'page', page: 3 }).page).toBe(3)
    expect(applyStageFrame(s4, { t: 'stage_ev', kind: 'presenter', connected: false }).presenter).toBe(false)
  })
  it('the presenter welcome carries the stage', () => {
    expect(applyStageFrame(emptyStage(), { t: 'stage_welcome', stage: { doc, page: 4, strokes: {} } }).page).toBe(4)
  })
})

describe('ink', () => {
  it('scales page-relative points into the box and smooths them', () => {
    const d = strokePath([[0, 0], [0.5, 0.5], [1, 0]], 1000, 1300)
    expect(d.startsWith('M0.0 0.0 Q500.0 650.0')).toBe(true)
    expect(d.endsWith('L1000.0 0.0')).toBe(true)
  })
  it('a single point still draws a dot', () => expect(strokePath([[0.5, 0.5]], 100, 100)).toContain('l0.01 0'))
  it('thins near-duplicate points but keeps the ends', () => {
    const pts = [[0, 0], [0.0001, 0], [0.0002, 0], [0.01, 0], [0.0101, 0]]
    const out = thinPoints(pts)
    expect(out[0]).toEqual([0, 0])
    expect(out[out.length - 1]).toEqual([0.0101, 0])
    expect(out.length).toBeLessThan(pts.length)
  })
})

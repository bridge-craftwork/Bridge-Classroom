import { describe, expect, it } from 'vitest'
import { MAX_ZOOM, applyStageFrame, clampView, emptyStage, pinchView, strokePath, thinPoints, zoomAbout, regionOf, hasPressure, smoothCentre, smoothRadii, strokeOutline } from '../stage.js'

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
  it('follows the console\'s Present | Tables switch', () => {
    expect(emptyStage().focus).toBe('tables')
    let s = applyStageFrame(emptyStage(), { t: 'stage', doc, page: 1, strokes: {}, focus: 'tables' })
    expect(s.focus).toBe('tables') // a page left up from earlier doesn't take the class over
    s = applyStageFrame(s, { t: 'stage_ev', kind: 'focus', focus: 'present' })
    expect(s.focus).toBe('present')
    expect(applyStageFrame(s, { t: 'stage_ev', kind: 'focus', focus: 'zoom' }).focus).toBe('present')
    expect(applyStageFrame(s, { t: 'stage_ev', kind: 'focus', focus: 'screen' }).focus).toBe('screen')
    // a service without the switch: the stage whenever something is on it
    expect(applyStageFrame(emptyStage(), { t: 'stage', doc, page: 1, strokes: {} }).focus).toBe('present')
  })
})

describe('the class video', () => {
  it('carries the join details in the snapshot and as a change', () => {
    expect(emptyStage().video).toBeNull()
    const v = { session: 'sess', token: 'a.b.c' }
    expect(applyStageFrame(emptyStage(), { t: 'stage', doc: null, page: 0, strokes: {}, video: v, focus: 'screen' })).toMatchObject({ video: v, focus: 'screen' })
    let s = applyStageFrame(emptyStage(), { t: 'stage_ev', kind: 'video', video: v })
    expect(s.video).toEqual(v)
    s = applyStageFrame(s, { t: 'stage_ev', kind: 'video', video: null })
    expect(s.video).toBeNull()
    expect(applyStageFrame(emptyStage(), { t: 'stage_ev', kind: 'video', video: { session: 1 } }).video).toBeNull()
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

describe('zoom', () => {
  it('a view frame sets the zoom; a page turn shows the whole page again', () => {
    const doc = { hash: 'a'.repeat(64), kind: 'pdf', name: 'L', pages: 3 }
    let s = applyStageFrame(emptyStage(), { t: 'stage', doc, page: 1, strokes: {}, view: { z: 2, cx: 0.4, cy: 0.3 } })
    expect(s.view).toEqual({ z: 2, cx: 0.4, cy: 0.3 })
    s = applyStageFrame(s, { t: 'stage_ev', kind: 'view', view: { z: 3, cx: 0.5, cy: 0.5 } })
    expect(s.view.z).toBe(3)
    s = applyStageFrame(s, { t: 'stage_ev', kind: 'page', page: 2 })
    expect(s.view).toBeNull()
  })
  it('keeps the page filling the view and caps the zoom', () => {
    expect(clampView(1, 0.2, 0.2)).toBeNull()
    expect(clampView(2, 0, 1)).toEqual({ z: 2, cx: 0.25, cy: 0.75 })
    expect(clampView(50, 0.5, 0.5).z).toBe(MAX_ZOOM)
  })
  it('zooming about a point keeps that point still', () => {
    const v = zoomAbout(null, 2, [0.25, 0.25]) // the page point at (0.25, 0.25) stays put
    expect(v).toEqual({ z: 2, cx: 0.375, cy: 0.375 })
    // and where it now shows: cx + (0.25 - 0.5)/2 = 0.25
    expect(v.cx + (0.25 - 0.5) / v.z).toBeCloseTo(0.25)
  })
  it('a pinch moves the page point under the fingers with them', () => {
    const v0 = { z: 2, cx: 0.5, cy: 0.5 }
    // fingers start at the centre and drift right by 10% of the view: the page follows
    const v = pinchView(v0, 2, [0.5, 0.5], [0.6, 0.5])
    expect(v.cx).toBeCloseTo(0.45)
    expect(v.cy).toBeCloseTo(0.5)
  })
})

describe('regionOf', () => {
  it('reads a zoom-only view as a page-shaped region', () => {
    expect(regionOf({ z: 2, cx: 0.5, cy: 0.5 })).toEqual({ cx: 0.5, cy: 0.5, w: 0.5, h: 0.5 })
  })
  it('keeps a landscape region and holds it on the page', () => {
    expect(regionOf({ z: 1, w: 1, h: 0.5, cx: 0.5, cy: 0.1 })).toEqual({ cx: 0.5, cy: 0.25, w: 1, h: 0.5 })
  })
  it('treats null and the whole page alike', () => {
    expect(regionOf(null)).toEqual({ cx: 0.5, cy: 0.5, w: 1, h: 1 })
    expect(regionOf({ w: 1, h: 1, cx: 0.2, cy: 0.2 })).toEqual({ cx: 0.5, cy: 0.5, w: 1, h: 1 })
  })
})

describe('pressure strokes', () => {
  it('knows a stroke whose points carry widths', () => {
    expect(hasPressure({ tool: 'pen', points: [[0.1, 0.1, 0.004]] })).toBe(true)
    expect(hasPressure({ tool: 'pen', points: [[0.1, 0.1]] })).toBe(false)
    expect(hasPressure({ tool: 'highlighter', points: [[0.1, 0.1, 0.004]] })).toBe(false)
  })
  it('outlines the stroke as its two edges with round ends', () => {
    const d = strokeOutline([[0.1, 0.1, 0.002], [0.2, 0.1, 0.002]], 1000, 1000)
    expect((d.match(/a/g) || []).length).toBe(4) // a disc at each end, two arcs each
    expect(d).toContain('a1.00 1.00') // radius = half of 0.002 × 1000
    expect(d).toMatch(/^M\d/) // the edges first, as one shape
  })
  it('smooths a wobbling width along the stroke', () => {
    const P = Array.from({ length: 41 }, (_, i) => [i, 0, i % 2 ? 3.3 : 2.7])
    const R = smoothRadii(P, 8)
    for (const r of R.slice(5, -5)) expect(Math.abs(r - 3)).toBeLessThan(0.05)
  })
  it('fills a gap between far-apart points along a curve through them', () => {
    const P = smoothCentre([[0, 0, 1], [20, 10, 1], [40, 0, 1]])
    expect(P.length).toBeGreaterThan(10)
    expect(P[0]).toEqual([0, 0, 1])
    expect(P.at(-1)).toEqual([40, 0, 1])
    expect(P.some(([x, y]) => Math.abs(x - 20) < 1e-9 && Math.abs(y - 10) < 1e-9)).toBe(true)
  })
})

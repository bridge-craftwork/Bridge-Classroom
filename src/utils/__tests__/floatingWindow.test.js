import { describe, it, expect } from 'vitest'
import { fitWindow, maxWindowSize, debouncedToggle, MIN_W, MIN_H, BAR_H } from '../floatingWindow.js'

describe('the floating video window', () => {
  it('is at most 40% of a small screen, half of a big one', () => {
    expect(maxWindowSize(1024, 768)).toEqual({ w: 410, h: 307 })
    expect(maxWindowSize(1920, 1080)).toEqual({ w: 960, h: 540 })
    // never below the minimum
    expect(maxWindowSize(320, 240)).toEqual({ w: MIN_W, h: MIN_H })
  })

  it('shrinks a size remembered on a big monitor to fit an iPad', () => {
    const f = fitWindow({ pos: { x: 900, y: 600 }, size: { w: 900, h: 700 } }, 1024, 768)
    expect(f.size).toEqual({ w: 410, h: 307 })
    // and pulls it back on screen
    expect(f.pos).toEqual({ x: 1024 - 410, y: 768 - 307 })
  })

  it('with nothing saved, sits in the bottom-right corner, placed from its size', () => {
    const f = fitWindow(null, 1024, 768)
    expect(f.size).toEqual({ w: 320, h: 300 })
    expect(f.pos).toEqual({ x: 1024 - 320 - 16, y: 768 - 300 - 16 })
  })

  it('ignores junk and keeps a hidden window’s bar on screen', () => {
    const f = fitWindow({ pos: { x: 'a', y: -50 }, size: { w: null, h: 10 } }, 1280, 800, { collapsed: true })
    expect(f.size).toEqual({ w: 320, h: MIN_H })
    expect(f.pos.y).toBe(0)
    const low = fitWindow({ pos: { x: 10, y: 790 }, size: { w: 300, h: 200 } }, 1280, 800, { collapsed: true })
    expect(low.pos.y).toBe(800 - BAR_H)
  })

  it('a second tap right after the first is ignored (iPad double click)', () => {
    let t = 1000
    const once = debouncedToggle(500, () => t)
    let n = 0
    expect(once(() => n++)).toBe(true)
    t += 80
    expect(once(() => n++)).toBe(false)
    t += 600
    expect(once(() => n++)).toBe(true)
    expect(n).toBe(2)
  })
})

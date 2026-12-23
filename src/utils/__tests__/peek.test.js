import { describe, it, expect } from 'vitest'
import { describeBrowser, describeWindow, fitShot, shotScale, shotFileName, MAX_SHOT_CHARS } from '../peek.js'

const IPAD = 'Mozilla/5.0 (iPad; CPU OS 16_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.6 Mobile/15E148 Safari/604.1'
const MAC_CHROME = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const WIN_EDGE = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0'
const MAC_SAFARI = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.1 Safari/605.1.15'

describe('📸 screen pictures', () => {
  it('names the device and browser', () => {
    expect(describeBrowser(IPAD)).toBe('iPad Safari')
    expect(describeBrowser(MAC_CHROME)).toBe('Mac Chrome')
    expect(describeBrowser(WIN_EDGE)).toBe('Windows Edge')
    expect(describeBrowser(MAC_SAFARI)).toBe('Mac Safari')
    expect(describeBrowser('')).toBe('')
  })

  it('describes the window', () => {
    expect(describeWindow({ w: 1024, h: 768, dpr: 2, ua: IPAD })).toBe('1024×768 @2x, iPad Safari')
    expect(describeWindow({ w: 1440, h: 789, dpr: 1, ua: WIN_EDGE })).toBe('1440×789, Windows Edge')
    expect(describeWindow({ w: 1280, h: 720, dpr: 1.25 })).toBe('1280×720 @1.25x')
  })

  it('draws sharp, but never wider than 1600 pixels', () => {
    expect(shotScale(1024, 2)).toBeCloseTo(1600 / 1024)
    expect(shotScale(800, 2)).toBe(2)
    expect(shotScale(2560, 1)).toBeCloseTo(0.625)
  })

  it('lowers the quality, then the size, until the picture fits', () => {
    const tried = []
    const url = fitShot((q, s) => { tried.push([q, s]); return 'x'.repeat(q === 0.4 ? 100 : MAX_SHOT_CHARS + 1) })
    expect(url).toHaveLength(100)
    expect(tried.at(-1)).toEqual([0.4, 0.5])
    expect(fitShot(() => 'x'.repeat(MAX_SHOT_CHARS + 1))).toBeNull()
  })

  it('names a saved picture', () => {
    expect(shotFileName('Ana: Lopez', new Date(2026, 11, 22, 14, 5, 9))).toBe('Ana  Lopez screen 2026-12-22 14.05.09.jpg')
  })
})

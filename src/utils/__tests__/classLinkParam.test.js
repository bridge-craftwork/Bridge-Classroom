import { describe, it, expect } from 'vitest'
import { classRouteFrom } from '../classLinkParam.js'

const page = 'https://bridge-classroom.org/solo-practice-app/#/video-check'

describe('classRouteFrom', () => {
  it('takes the class code', () => {
    expect(classRouteFrom(`${page}?class=rick-NMDD`, 'rick-NMDD')).toBe('#/play/rick-NMDD')
  })
  it('takes a whole class link pasted on the end, unencoded', () => {
    const href = `${page}?game=https://bridge-classroom.com/solo-practice-app/#/play/rick-NMDD`
    expect(classRouteFrom(href, undefined)).toBe('#/play/rick-NMDD')
  })
  it('takes an encoded link, a table invite, a short path or a bare code', () => {
    expect(classRouteFrom(`${page}?game=${encodeURIComponent('https://bridge-classroom.org/solo-practice-app/#/table/K3X9QZ')}`)).toBe('#/table/K3X9QZ')
    expect(classRouteFrom(`${page}?game=play/rick-NMDD`)).toBe('#/play/rick-NMDD')
    expect(classRouteFrom(`${page}?game=rick-NMDD`)).toBe('#/play/rick-NMDD')
  })
  it('prefers game over class, and keeps only the route', () => {
    expect(classRouteFrom(`${page}?class=old&game=https://evil.example/#/play/new1`, 'old')).toBe('#/play/new1')
    expect(classRouteFrom(`${page}?game=<script>`)).toBe('#/play/script')
    expect(classRouteFrom(page, undefined)).toBe('')
  })
})

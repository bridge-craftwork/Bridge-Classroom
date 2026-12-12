import { describe, it, expect } from 'vitest'
import { describeZoomError } from '../classVideo.js'

describe('describeZoomError', () => {
  it('reads the SDK’s plain-object failures instead of [object Object]', () => {
    expect(describeZoomError({ type: 'INVALID_OPERATION', reason: 'Session is full', errorCode: 3005 })).toBe('Zoom said: “Session is full” (Zoom error 3005).')
  })
  it('points a refused key and secret at Change', () => {
    expect(describeZoomError({ type: 'INVALID_PARAMETERS', reason: 'Invalid signature', errorCode: 5013 })).toMatch(/^Zoom didn’t accept your Video SDK key and secret/)
  })
  it('keeps an Error’s message and survives nothing useful', () => {
    expect(describeZoomError(new Error('nope'))).toBe('nope')
    expect(describeZoomError(null)).toBe('The class video failed.')
    expect(describeZoomError({ errorCode: 7 })).toBe('The class video failed: {"errorCode":7}')
  })
})

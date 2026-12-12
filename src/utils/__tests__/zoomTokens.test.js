import { describe, it, expect, vi, afterEach } from 'vitest'
vi.mock('../apiFetch.js', () => ({ apiFetch: vi.fn(), API_URL: '/api' }))
import { classSession, earlyRoom } from '../zoomTokens.js'

describe('the class video session', () => {
  it('is named for the class code, so the early room and the class are one session', () => {
    expect(classSession('rick-NMDD', 'abc-uuid')).toBe('class-rick-NMDD')
    expect(classSession('', 'abc-uuid')).toBe('abc-uuid')
  })
})

describe('earlyRoom', () => {
  afterEach(() => vi.unstubAllGlobals())
  it('passes the open room through, and is closed when the service fails', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ open: true, session: 'class-x', token: 't' }) })))
    expect(await earlyRoom('x')).toEqual({ open: true, session: 'class-x', token: 't' })
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline') }))
    expect(await earlyRoom('x')).toEqual({ open: false })
  })
})

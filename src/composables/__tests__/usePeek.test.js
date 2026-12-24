import { describe, it, expect, vi, beforeEach } from 'vitest'

// 📸 over the table socket: the student answers with a picture of their window;
// the console asks by sub (lobby) or roster token (seated) and shows the answer.

const sent = []
const handlers = new Set()
let connected = true
vi.mock('../useTableSocket.js', () => ({
  useTableSocket: () => ({
    send: (m) => { if (!connected) return false; sent.push(m); return true },
    onMessage: (fn) => { handlers.add(fn); return () => handlers.delete(fn) },
  }),
}))
const deliver = async (m) => { for (const h of [...handlers]) await h(m) }

const { answerPeeks, usePeek, seatToken } = await import('../usePeek.js')

describe('usePeek', () => {
  beforeEach(() => { sent.length = 0; connected = true; vi.useRealTimers() })

  it('the student answers a request with a picture of the window', async () => {
    const capture = vi.fn(async () => ({ image: 'data:image/jpeg;base64,AAA', w: 1024, h: 768, dpr: 2, ua: 'iPad' }))
    const stop = answerPeeks(capture)
    await deliver({ t: 'peek', id: 'p1' })
    expect(sent).toEqual([{ t: 'peek_shot', id: 'p1', image: 'data:image/jpeg;base64,AAA', w: 1024, h: 768, dpr: 2, ua: 'iPad' }])
    // other frames are nothing to it
    await deliver({ t: 'snapshot' })
    expect(sent).toHaveLength(1)
    stop()
    await deliver({ t: 'peek', id: 'p2' })
    expect(sent).toHaveLength(1)
  })

  it('the console asks a seated student by token and shows the answer', async () => {
    const { peekView, peek, again, close } = usePeek()
    peek({ token: 'tok-ana' }, 'Ana')
    expect(sent.at(-1)).toEqual({ t: 'peek', token: 'tok-ana' })
    expect(peekView).toMatchObject({ open: true, waiting: true, name: 'Ana' })
    await deliver({ t: 'peek_sent', id: 'p9', sub: 'u-ana', token: 'tok-ana' })
    // someone else's (an older request) is ignored
    await deliver({ t: 'peek_shot', id: 'p8', sub: 'u-ana', image: 'data:old' })
    expect(peekView.shot).toBeNull()
    await deliver({ t: 'peek_shot', id: 'p9', sub: 'u-ana', name: 'Ana', token: 'tok-ana', image: 'data:new', w: 800, h: 600, dpr: 1, ua: 'x' })
    expect(peekView.waiting).toBe(false)
    expect(peekView.shot).toMatchObject({ image: 'data:new', w: 800, h: 600 })
    // take another: the same student again
    again()
    expect(sent.at(-1)).toEqual({ t: 'peek', token: 'tok-ana' })
    close()
    expect(peekView.open).toBe(false)
  })

  it('a seated student by table and seat', () => {
    const { peek, close } = usePeek()
    peek({ table: 's1-t2', seat: 'E' }, 'Ana')
    expect(sent.at(-1)).toEqual({ t: 'peek', table: 's1-t2', seat: 'E' })
    close()
  })

  it('a picture that never finishes is given up on, and the next request is answered', async () => {
    vi.useFakeTimers()
    let calls = 0
    const stop = answerPeeks(() => (++calls === 1 ? new Promise(() => {}) : Promise.resolve({ image: 'data:image/jpeg;base64,B', w: 1, h: 1, dpr: 1, ua: 'CrOS' })))
    const first = deliver({ t: 'peek', id: 'p1' })
    await vi.advanceTimersByTimeAsync(20_000)
    await first
    expect(sent.at(-1)).toMatchObject({ t: 'peek_shot', id: 'p1', image: null, error: expect.stringMatching(/over 20 seconds/) })
    await deliver({ t: 'peek', id: 'p2' })
    expect(sent.at(-1)).toMatchObject({ t: 'peek_shot', id: 'p2', image: 'data:image/jpeg;base64,B' })
    stop()
  })

  it('a lobby student by sub; the service’s refusal and the timeout are shown', async () => {
    vi.useFakeTimers()
    const { peekView, peek, close } = usePeek()
    peek({ sub: 'g7' }, 'Ned')
    expect(sent.at(-1)).toEqual({ t: 'peek', sub: 'g7' })
    await deliver({ t: 'error', code: 'rate_limited', msg: 'slow down' })
    expect(peekView.error).toMatch(/too quick/)
    peek({ sub: 'g7' }, 'Ned')
    vi.advanceTimersByTime(30_000)
    expect(peekView.waiting).toBe(false)
    expect(peekView.error).toMatch(/No picture from Ned after 30 seconds/)
    close()
  })

  it('says so when it can’t ask', () => {
    const { peekView, peek, close } = usePeek()
    peek({ token: null }, 'Ana')
    expect(peekView.error).toMatch(/Couldn’t find Ana’s connection/)
    connected = false
    peek({ sub: 'g1' }, 'Ana')
    expect(peekView.error).toMatch(/Not connected/)
    close()
  })

  it('finds a seated student’s token in the roster', () => {
    const roster = [
      { token: 'a', name: 'Ana', connected: false, seats: ['S'] },
      { token: 'b', name: 'Ana', connected: true, seats: ['S'] },
      { token: 'c', name: 'Ned', connected: true, seats: ['N'] },
    ]
    expect(seatToken(roster, 'Ana', 'S')).toBe('b')
    expect(seatToken(roster, 'Ned', 'E')).toBe('c')
    expect(seatToken(roster, 'Zed', 'S')).toBeNull()
  })
})

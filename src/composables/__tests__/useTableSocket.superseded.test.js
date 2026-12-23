import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

// The class opened in another tab or device: the service tells the old
// connection `superseded` and closes it. That window must not reconnect by
// itself (two tabs would knock each other off forever), and "Use this window"
// reconnects it on purpose.

const sockets = []
class FakeWS {
  static OPEN = 1
  constructor(url) { this.url = url; this.readyState = 0; this.sent = []; sockets.push(this) }
  send(m) { this.sent.push(JSON.parse(m)) }
  close() { this.readyState = 3 }
  open() { this.readyState = 1; this.onopen?.() }
  receive(m) { this.onmessage?.({ data: JSON.stringify(m) }) }
  drop() { this.readyState = 3; this.onclose?.() }
}

describe('useTableSocket: superseded', () => {
  let socket
  beforeEach(async () => {
    vi.useFakeTimers()
    vi.stubGlobal('WebSocket', FakeWS)
    sockets.length = 0
    vi.resetModules()
    const { useTableSocket } = await import('../useTableSocket.js')
    socket = useTableSocket()
  })
  afterEach(() => {
    socket.disconnect()
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('an ordinary drop reconnects', async () => {
    await socket.connect({ sessionId: 's', guestName: 'Ana', ticket: 'T' })
    sockets[0].open()
    sockets[0].drop()
    expect(socket.status.value).toBe('reconnecting')
    await vi.advanceTimersByTimeAsync(5000)
    expect(sockets).toHaveLength(2)
  })

  it('superseded stays closed until “Use this window”', async () => {
    const frames = []
    socket.onMessage((m) => frames.push(m))
    await socket.connect({ sessionId: 's', guestName: 'Ana', ticket: 'T' })
    sockets[0].open()
    sockets[0].receive({ t: 'error', code: 'superseded', msg: 'You joined from another window.' })
    sockets[0].drop()
    expect(socket.status.value).toBe('superseded')
    expect(frames.at(-1).code).toBe('superseded')
    await vi.advanceTimersByTimeAsync(60_000)
    expect(sockets).toHaveLength(1)
    // on purpose: a new connection, with the same ticket
    socket.reclaim()
    await vi.advanceTimersByTimeAsync(0)
    expect(sockets).toHaveLength(2)
    sockets[1].open()
    expect(sockets[1].sent[0]).toMatchObject({ t: 'hello', ticket: 'T' })
    expect(socket.status.value).toBe('connected')
    // and an ordinary drop after that reconnects again
    sockets[1].drop()
    await vi.advanceTimersByTimeAsync(5000)
    expect(sockets).toHaveLength(3)
  })

  it('keeps a screen picture out of the frame log', async () => {
    await socket.connect({ sessionId: 's', guestName: 'Ana', ticket: 'T' })
    sockets[0].open()
    socket.send({ t: 'peek_shot', id: 'p1', image: 'data:image/jpeg;base64,' + 'A'.repeat(5000) })
    const last = socket.frameLog.value.at(-1)
    expect(last.msg.image).toBe('<5023 chars>')
    expect(sockets[0].sent.at(-1).image.length).toBe(5023)
  })
})

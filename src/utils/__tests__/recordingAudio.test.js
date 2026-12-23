import { describe, it, expect, vi, afterEach } from 'vitest'
import { mixAudio, ensureRunning, hiddenWarning } from '../recording.js'

// A fake AudioContext that records how nodes are wired.
function fakeCtx(state = 'running') {
  const edges = []
  const node = (name) => ({ name, gain: { value: 1 }, connect(to) { edges.push([name, to.name]); return to } })
  const track = { kind: 'audio', id: 'mixed' }
  return {
    state,
    edges,
    createMediaStreamDestination: () => ({ ...node('out'), stream: { getAudioTracks: () => [track] } }),
    createMediaStreamSource: (s) => node(s.label || 'src'),
    createGain: () => node('gain'),
    resume: vi.fn(async function () { this.state = 'running' }),
    track,
  }
}

describe('the recording’s sound', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('the tab’s sound always goes through the context, into one track', () => {
    vi.stubGlobal('MediaStream', class { constructor(t) { this.label = 'tab'; this.tracks = t } })
    const ctx = fakeCtx()
    const { track, micGain } = mixAudio(ctx, [{ kind: 'audio' }], null)
    expect(track).toBe(ctx.track)
    expect(micGain).toBeNull()
    expect(ctx.edges).toEqual([['tab', 'out']])
  })

  it('with no class video, the microphone joins it behind a gain', () => {
    vi.stubGlobal('MediaStream', class { constructor() { this.label = 'tab' } })
    const ctx = fakeCtx()
    const { micGain } = mixAudio(ctx, [{ kind: 'audio' }], { label: 'mic' })
    expect(micGain.name).toBe('gain')
    expect(ctx.edges).toEqual([['tab', 'out'], ['mic', 'gain'], ['gain', 'out']])
  })

  it('still makes a track with no tab sound at all (silence, on the clock)', () => {
    const ctx = fakeCtx()
    expect(mixAudio(ctx, [], null).track).toBe(ctx.track)
    expect(ctx.edges).toEqual([])
  })

  it('waits for the context to run', async () => {
    const ctx = fakeCtx('suspended')
    expect(await ensureRunning(ctx)).toBe(true)
    expect(ctx.resume).toHaveBeenCalled()
    const stuck = { state: 'suspended', resume: async () => {} }
    expect(await ensureRunning(stuck, 10)).toBe(false)
  })

  it('warns after the window was hidden, not after a blink', () => {
    expect(hiddenWarning(800)).toBe('')
    expect(hiddenWarning(83_000)).toMatch(/hidden for 1:23/)
  })
})

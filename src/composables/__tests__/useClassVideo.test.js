import { describe, it, expect, vi, beforeEach } from 'vitest'

// The class video: the teacher's console gets tokens, joins as host and hands
// the class the participant token over the table socket; ending it takes it back.

const sent = []
vi.mock('../useTableSocket.js', () => ({ useTableSocket: () => ({ send: (m) => { sent.push(m); return true } }) }))
const tokens = vi.fn(async () => ({ host: 'HOST', participant: 'PART', exp: 1 }))
vi.mock('../../utils/zoomTokens.js', () => ({ classTokens: (...a) => tokens(...a) }))
const joins = []
let shareHook = null
const backgrounds = []
const aways = []
vi.mock('../../utils/classVideo.js', () => ({
  preloadClassVideo: async () => {},
  savedBackground: () => null,
  saveBackground: () => {},
  createClassVideo: (hooks) => {
    shareHook = hooks.onShare
    let muted = true
    return {
      join: async (o) => { joins.push(o); hooks.onCamera(true); hooks.onAudio({ joined: false, muted: true }) },
      setMic: async (on) => { muted = !on; hooks.onAudio({ joined: true, muted }) },
      setBackground: async (bg) => { backgrounds.push(bg) },
      leave: async () => {},
      startShare: async () => hooks.onShare({ viewing: false, by: '', sending: true }),
      stopShare: async () => hooks.onShare({ viewing: false, by: '', sending: false }),
      setCamera: async () => {},
      setAway: async (on, was) => { aways.push([on, was]); hooks.onCamera(!on); hooks.onAudio({ joined: !on, muted: true }); return on ? { cam: true, audio: true, mic: true } : was },
    }
  },
}))

const { useClassVideo, needsHearing } = await import('../useClassVideo.js')

describe('useClassVideo', () => {
  beforeEach(() => { sent.length = 0; joins.length = 0 })

  it('the teacher starts it, joins as host and gives the class the participant token', async () => {
    const v = useClassVideo()
    v.register('tiles', document.createElement('div'))
    v.register('share', document.createElement('div'))
    await v.startClassVideo({ userId: 'u1', userName: 'Rick', sessionId: 'sess-9' })
    expect(tokens).toHaveBeenCalledWith('u1', 'sess-9')
    expect(joins[0]).toMatchObject({ role: 'teacher', session: 'sess-9', token: 'HOST', userName: 'Rick' })
    expect(sent).toEqual([{ t: 'stage_video', video: { session: 'sess-9', token: 'PART' } }])
    expect(v.video.phase).toBe('on')
    // a reconnect re-sends the join details
    v.republish()
    expect(sent).toHaveLength(2)
    // sharing
    await v.toggle('share')
    expect(v.video.share.sending).toBe(true)
    await v.toggle('share')
    expect(v.video.share.sending).toBe(false)
    // ending takes it away from the class
    await v.endClassVideo()
    expect(sent.at(-1)).toEqual({ t: 'stage_video', video: null })
    expect(v.video.phase).toBe('off')
    v.republish()
    expect(sent.at(-1)).toEqual({ t: 'stage_video', video: null })
    expect(shareHook).toBeTypeOf('function')
  })

  it('a student joins with the token from the stage', async () => {
    const v = useClassVideo()
    await v.join({ role: 'student', session: 'sess-9', token: 'PART', userName: 'Ana' })
    expect(joins[0]).toMatchObject({ role: 'student', token: 'PART', userName: 'Ana' })
    expect(sent).toEqual([])
    // the microphone: joined muted (or not at all); Unmute joins and unmutes, Mute mutes
    expect(v.video.micOn).toBe(false)
    await v.toggle('mic')
    expect(v.video.micOn).toBe(true)
    await v.toggle('mic')
    expect(v.video.micOn).toBe(false)
    await v.setBackground('blur')
    expect(backgrounds).toEqual(['blur'])
    expect(v.video.background).toBe('blur')
    await v.leave()
    expect(v.video.phase).toBe('off')
  })

  it('the teacher steps away and comes back with what was on', async () => {
    const v = useClassVideo()
    await v.join({ role: 'teacher', session: 's', token: 'HOST', userName: 'Rick' })
    await v.stepAway(true)
    expect(v.video.away).toBe(true)
    expect(v.video.camOn).toBe(false)
    await v.stepAway(true) // already away: nothing
    expect(aways).toHaveLength(1)
    await v.stepAway(false)
    expect(v.video.away).toBe(false)
    expect(aways[1]).toEqual([false, { cam: true, audio: true, mic: true }])
    // leaving clears it
    await v.stepAway(true)
    await v.leave()
    expect(v.video.away).toBe(false)
  })

  it('offers “Click to hear the class” when the sound didn’t start', () => {
    const base = { phase: 'on', away: false, role: 'student', audioBlocked: false, audio: { joined: true } }
    expect(needsHearing(base)).toBe(false)
    expect(needsHearing({ ...base, audioBlocked: true })).toBe(true)
    expect(needsHearing({ ...base, audio: { joined: false } })).toBe(true)
    // not while away, not before joining, not for the recorder
    expect(needsHearing({ ...base, audio: { joined: false }, away: true })).toBe(false)
    expect(needsHearing({ ...base, audio: { joined: false }, phase: 'joining' })).toBe(false)
    expect(needsHearing({ ...base, audio: { joined: false }, role: 'listener' })).toBe(false)
  })
})

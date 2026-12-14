import { describe, it, expect, vi, beforeEach } from 'vitest'

// The class video's tiles against a fake Zoom SDK: everyone gets a tile, camera
// on or off; the microphone badge shows on, muted or no audio; the teacher
// clicks a badge to mute a student or ask them to unmute.

const users = new Map()
const handlers = {}
const calls = []
const stream = {
  attachVideo: vi.fn(async () => document.createElement('video-player')),
  detachVideo: vi.fn(async () => null),
  startAudio: vi.fn(async () => {}),
  startVideo: vi.fn(async () => {}),
  stopVideo: vi.fn(async () => {}),
  stopAudio: vi.fn(async () => {}),
  lockShare: vi.fn(async () => {}),
  getActiveShareUserId: () => 0,
  isCapturingVideo: () => true,
  muteAudio: vi.fn(async (id) => { calls.push(['mute', id]) }),
  unmuteAudio: vi.fn(async (id) => { calls.push(['unmute', id]) }),
  muteAllAudio: vi.fn(async () => { calls.push(['muteAll']) }),
}
const client = {
  init: async () => {},
  join: async () => {},
  on: (ev, fn) => { handlers[ev] = fn },
  getMediaStream: () => stream,
  getAllUser: () => [...users.values()],
  getUser: (id) => users.get(id),
  getCurrentUserInfo: () => users.get(1),
  leave: async () => {},
}
vi.mock('@zoom/videosdk', () => ({
  default: { createClient: () => client, checkSystemRequirements: () => ({ video: true }), destroyClient: () => {}, preloadDependentAssets: () => {} },
  VideoQuality: { Video_360P: 2 },
}))

const { createClassVideo } = await import('../classVideo.js')

const tile = (mount, id) => mount.querySelector(`.cv-tile[data-user-id="${id}"]`)

describe('class video tiles', () => {
  beforeEach(() => {
    users.clear()
    calls.length = 0
    users.set(1, { userId: 1, displayName: 'Rick Wilson', isHost: true, audio: 'computer', muted: false, bVideoOn: true })
    users.set(2, { userId: 2, displayName: 'Ana Lopez', audio: 'computer', muted: false, bVideoOn: false })
    users.set(3, { userId: 3, displayName: 'Ned', audio: '', muted: true, bVideoOn: true })
  })

  it('the teacher sees everyone, with microphones, and can mute or ask to unmute', async () => {
    const mount = document.createElement('div')
    const statuses = []
    const asked = vi.fn()
    const v = createClassVideo({ onStatus: (s) => statuses.push(s), onAskUnmute: asked })
    await v.join({ mount, role: 'teacher', session: 's', token: 't', userName: 'Rick Wilson' })

    // a tile for each, camera or not
    expect(mount.querySelectorAll('.cv-tile')).toHaveLength(3)
    expect(tile(mount, 2).classList.contains('video')).toBe(false)
    expect(tile(mount, 2).querySelector('.cv-avatar').textContent).toBe('AL')
    expect(tile(mount, 3).classList.contains('video')).toBe(true)
    // the name and microphone sit together on the frame
    expect(tile(mount, 1).querySelector('.cv-frame .cv-label .cv-name').textContent).toBe('Rick Wilson (you)')
    expect(tile(mount, 2).querySelector('.cv-mic').dataset.state).toBe('on')
    expect(tile(mount, 3).querySelector('.cv-mic').dataset.state).toBe('none')
    // own badge isn't a button; students' are
    expect(tile(mount, 1).querySelector('.cv-mic').tagName).toBe('SPAN')
    expect(tile(mount, 2).querySelector('.cv-mic').tagName).toBe('BUTTON')
    expect(tile(mount, 3).querySelector('.cv-mic').disabled).toBe(true)

    // click Ana's microphone: muted
    tile(mount, 2).querySelector('.cv-mic').click()
    await Promise.resolve()
    expect(calls).toEqual([['mute', 2]])
    users.get(2).muted = true
    handlers['user-updated']([{ userId: 2, muted: true }])
    expect(tile(mount, 2).querySelector('.cv-mic').dataset.state).toBe('muted')
    // again: asked to unmute
    tile(mount, 2).querySelector('.cv-mic').click()
    await Promise.resolve()
    expect(calls.at(-1)).toEqual(['unmute', 2])
    expect(statuses).toContain('Asked Ana Lopez to unmute.')

    // a camera stops: the tile stays with initials
    await handlers['peer-video-state-change']({ action: 'Stop', userId: 3 })
    expect(tile(mount, 3).classList.contains('video')).toBe(false)
    // someone leaves: their tile goes
    users.delete(3)
    handlers['user-removed']([{ userId: 3 }])
    expect(tile(mount, 3)).toBeNull()

    await v.muteAll()
    expect(calls.at(-1)).toEqual(['muteAll'])
    await v.leave()
  })

  it('a student hears the teacher asking them to unmute', async () => {
    const asked = vi.fn()
    const mount = document.createElement('div')
    const v = createClassVideo({ onAskUnmute: asked })
    await v.join({ mount, role: 'student', session: 's', token: 't', userName: 'Ana' })
    expect(tile(mount, 2).querySelector('.cv-mic').tagName).toBe('SPAN')
    handlers['host-ask-unmute-audio']({ reason: 'Unmute' })
    expect(asked).toHaveBeenCalled()
    await v.leave()
  })
})

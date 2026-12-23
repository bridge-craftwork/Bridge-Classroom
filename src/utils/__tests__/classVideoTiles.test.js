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
  getCameraList: () => [{ deviceId: 'cam1', label: 'FaceTime HD' }, { deviceId: 'cam2', label: 'Logitech' }],
  getMicList: () => [{ deviceId: 'mic1', label: 'MacBook mic' }],
  getSpeakerList: () => [{ deviceId: 'spk1', label: 'MacBook speakers' }, { deviceId: 'spk2', label: 'Headphones' }],
  getActiveCamera: () => 'cam1',
  getActiveMicrophone: () => 'mic1',
  getActiveSpeaker: () => 'spk1',
  switchCamera: vi.fn(async (id) => { calls.push(['camera', id]) }),
  switchMicrophone: vi.fn(async (id) => { calls.push(['mic', id]) }),
  switchSpeaker: vi.fn(async (id) => { calls.push(['speaker', id]) }),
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

const { createClassVideo, tileOrder, pictureColumns, savedDevices } = await import('../classVideo.js')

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

describe('class video layout: pictures on top, name bars below', () => {
  it('orders cameras before name bars, teacher and self first', () => {
    // a student: the teacher, then themselves, then the others
    expect(tileOrder({ role: 'student', video: true, host: true, self: false })).toBe(0)
    expect(tileOrder({ role: 'student', video: true, host: false, self: true })).toBe(1)
    expect(tileOrder({ role: 'student', video: false, host: true, self: false })).toBe(10)
    expect(tileOrder({ role: 'student', video: false, host: false, self: false })).toBe(12)
    // the teacher: themselves first
    expect(tileOrder({ role: 'teacher', video: false, host: true, self: true })).toBe(10)
    expect(tileOrder({ role: 'teacher', video: true, host: false, self: false })).toBe(1)
    // a camera always comes before a name bar (the break sits at 5)
    expect(tileOrder({ role: 'teacher', video: true, self: false })).toBeLessThan(5)
    expect(tileOrder({ role: 'teacher', video: false, self: true })).toBeGreaterThan(5)
  })

  it('picks columns for the pictures', () => {
    expect([0, 1, 2, 4, 5, 9, 10, 30].map(pictureColumns)).toEqual([1, 1, 2, 2, 3, 3, 4, 4])
  })

  it('a camera turning on moves its person up to the pictures', async () => {
    users.clear()
    users.set(1, { userId: 1, displayName: 'Rick', isHost: true, audio: 'computer', muted: false, bVideoOn: false })
    users.set(2, { userId: 2, displayName: 'Ana', audio: 'computer', muted: true, bVideoOn: false })
    users.set(3, { userId: 3, displayName: 'Ned', audio: 'computer', muted: true, bVideoOn: true })
    const mount = document.createElement('div')
    const v = createClassVideo({})
    await v.join({ mount, role: 'student', session: 's', token: 't', userName: 'Ana', camera: false })
    const order = (id) => Number(tile(mount, id).style.order)
    // Ned's camera is on: a picture, above the teacher's name bar
    expect(tile(mount, 3).classList.contains('video')).toBe(true)
    expect(order(3)).toBeLessThan(order(1))
    expect(tile(mount, 1).classList.contains('video')).toBe(false)
    // the teacher's camera comes on: first of all
    users.get(1).bVideoOn = true
    await handlers['peer-video-state-change']({ action: 'Start', userId: 1 })
    expect(order(1)).toBe(0)
    expect(order(1)).toBeLessThan(order(3))
    // a student sees the teacher full width, so the other pictures count for columns
    expect(mount.querySelector('video-player-container').style.getPropertyValue('--cv-cols')).toBe('1')
    // and off again: back to a name bar
    await handlers['peer-video-state-change']({ action: 'Stop', userId: 1 })
    expect(order(1)).toBe(10)
    // who is speaking lights up
    handlers['active-speaker']([{ userId: 2 }])
    expect(tile(mount, 2).classList.contains('speaking')).toBe(true)
    await v.leave()
  })
})

describe('class video devices and sound', () => {
  beforeEach(() => {
    users.clear()
    calls.length = 0
    localStorage.clear()
    users.set(1, { userId: 1, displayName: 'Ana', audio: 'computer', muted: true, bVideoOn: false })
  })

  it('lists the devices and switches them, remembering the choice', async () => {
    const mount = document.createElement('div')
    const v = createClassVideo({})
    await v.join({ mount, role: 'student', session: 's', token: 't', userName: 'Ana' })
    const d = await v.devices()
    expect(d.cameras.map((c) => c.label)).toEqual(['FaceTime HD', 'Logitech'])
    expect(d).toMatchObject({ camera: 'cam1', mic: 'mic1', speaker: 'spk1' })
    await v.setDevice('camera', 'cam2')
    await v.setDevice('speaker', 'spk2')
    expect(calls).toEqual([['camera', 'cam2'], ['speaker', 'spk2']])
    expect(savedDevices()).toEqual({ camera: 'cam2', mic: '', speaker: 'spk2' })
    await v.leave()
  })

  it('reports that the browser held back the sound, and a click starts it', async () => {
    const blocked = vi.fn()
    const mount = document.createElement('div')
    const v = createClassVideo({ onAudioBlocked: blocked })
    await v.join({ mount, role: 'student', session: 's', token: 't', userName: 'Ana' })
    handlers['auto-play-audio-failed']()
    expect(blocked).toHaveBeenCalled()
    stream.startAudio.mockClear()
    await v.hear()
    expect(stream.startAudio).toHaveBeenCalled()
    await v.leave()
  })

  it('joins to hear only when the microphone is refused', async () => {
    users.get(1).audio = ''
    const audio = []
    stream.startAudio.mockImplementation(async (o) => {
      if (!o?.speakerOnly) throw { reason: 'Permission denied' }
      users.get(1).audio = 'computer'
    })
    const mount = document.createElement('div')
    const v = createClassVideo({ onAudio: (a) => audio.push(a) })
    await v.join({ mount, role: 'student', session: 's', token: 't', userName: 'Ana', camera: false })
    expect(stream.startAudio.mock.calls.at(-1)[0]).toMatchObject({ speakerOnly: true })
    expect(audio.at(-1)).toMatchObject({ joined: true, muted: true, speakerOnly: true })
    stream.startAudio.mockImplementation(async () => {})
    await v.leave()
  })
})

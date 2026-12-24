// The class video, on the Zoom Video SDK: a custom session (not a Zoom
// meeting) whose UI is ours. Camera tiles render into the floating window; the
// teacher's shared window renders into the screen area. Loaded on demand (the
// SDK is about 1.2 MB). Prototype: bridge-craftwork/zoom-sdk-trial.

let sdk = null
let preloaded = false
async function loadSdk() {
  if (!sdk) sdk = import('@zoom/videosdk')
  return sdk
}

/**
 * Fetch the SDK and Zoom's media files ahead of time (they are what made
 * starting slow), e.g. when the console opens or the class video is offered.
 */
export async function preloadClassVideo() {
  try {
    const { default: ZoomVideo } = await loadSdk()
    if (!preloaded) { preloaded = true; ZoomVideo.preloadDependentAssets() }
  } catch { /* a join will try again and report it */ }
}

// The camera background, remembered per viewer: null (none), 'blur', or an
// image (a data: URL).
const BG_KEY = 'cv-background'
export function savedBackground() {
  try { return JSON.parse(localStorage.getItem(BG_KEY) || 'null') } catch { return null }
}
/** The camera, microphone and speaker picked on the video check page ({camera, mic, speaker} device ids). */
const DEVICES_KEY = 'cv-devices'
export function savedDevices() {
  try { return JSON.parse(localStorage.getItem(DEVICES_KEY) || 'null') || {} } catch { return {} }
}
export function saveDevices(d) {
  try { localStorage.setItem(DEVICES_KEY, JSON.stringify(d || {})) } catch { /* storage unavailable */ }
}

/** Whether this browser can take part (the SDK's own check), or null if the SDK won't load. */
export async function classVideoSupport() {
  try {
    const { default: ZoomVideo } = await loadSdk()
    return ZoomVideo.checkSystemRequirements()
  } catch {
    return null
  }
}

/**
 * Show this camera with a background (blur or a picture) inside `box`, without
 * joining anything: the video check page's preview. Returns the track (call
 * .stop()), or throws when the browser can't do backgrounds. The SDK only
 * previews a background after a client's init, and draws it into its own
 * video-player element.
 */
let previewClient = null
export async function previewBackground(box, { cameraId, background }) {
  const { default: ZoomVideo } = await loadSdk()
  if (!previewClient) {
    previewClient = ZoomVideo.createClient()
    await previewClient.init('en-US', 'Global', { patchJsMedia: true, enforceVirtualBackground: true })
  }
  box.innerHTML = ''
  const container = document.createElement('video-player-container')
  const player = document.createElement('video-player')
  container.appendChild(player)
  box.appendChild(container)
  const track = ZoomVideo.createLocalVideoTrack(cameraId || undefined)
  const r = await track.start(player, background ? { imageUrl: background, cropped: true } : undefined)
  if (r instanceof Error) throw r
  return track
}

export function saveBackground(bg) {
  try { localStorage.setItem(BG_KEY, JSON.stringify(bg || null)) } catch { /* storage unavailable */ }
}

const isPlayer = (el) => el && el.nodeType === 1

/**
 * Where a person sits in the video window. People with their camera on are
 * pictures at the top; everyone else is a name bar below. Within each, a
 * student sees the teacher first, then themselves; the teacher sees
 * themselves first. (A break between the two groups sits at order 5.)
 */
export function tileOrder({ role, video, host, self }) {
  const rank = role === 'student' ? (host ? 0 : self ? 1 : 2) : self ? 0 : 1
  return (video ? 0 : 10) + rank
}

/** Columns for n pictures: 1 → 1, 2–4 → 2, 5–9 → 3, then 4. */
export function pictureColumns(n) {
  return Math.min(4, Math.max(1, Math.ceil(Math.sqrt(Math.max(1, n)))))
}

/**
 * Words for a failure. The SDK rejects with plain objects ({type, reason,
 * errorCode}), not Errors, so `${e}` reads "[object Object]".
 */
export function describeZoomError(e) {
  if (!e) return 'The class video failed.'
  if (e instanceof Error && !e.reason) return e.message || 'The class video failed.'
  const reason = String(e.reason || e.message || e.type || '').trim()
  const code = e.errorCode ? ` (Zoom error ${e.errorCode})` : ''
  if (/signature|jwt|token|app_?key|sdk_?key|credential/i.test(reason)) {
    return `Zoom didn’t accept your Video SDK key and secret: check them with Change. Zoom said: “${reason}”${code}.`
  }
  if (reason) return `Zoom said: “${reason}”${code}.`
  try { return `The class video failed: ${JSON.stringify(e)}` } catch { return 'The class video failed.' }
}

/**
 * @param hooks.onStatus(text)
 * @param hooks.onParticipants([{id, name, host, video, mic}])  mic: 'on' | 'muted' | 'none'
 * @param hooks.onAskUnmute()      the teacher asked this student to unmute
 * @param hooks.onCamera(on)       the camera turned out not to start
 * @param hooks.onShare({viewing, by, sending})
 * @param hooks.onAudio({joined, muted, speakerOnly})
 * @param hooks.onAudioBlocked()   the browser didn't let the class's sound play (autoplay): a click must start it
 */
export function createClassVideo({ onStatus, onParticipants, onCamera, onShare, onAudio, onAskUnmute, onAudioBlocked, onSpeaking } = {}) {
  let ZoomVideo, VideoQuality
  let client = null
  let stream = null
  let container = null // camera tiles
  let mountEl = null
  let shareMount = null
  let shareContainer = null // someone else's share
  let shownShare = null
  let previewEl = null // our own outgoing share
  let role = 'student'
  let listener = false // the recorder: sees only the teacher, hears everyone, sends nothing
  let background = savedBackground() // null | 'blur' | data: URL
  let speakerOnly = false // the audio joined without a microphone (it was refused): hearing only

  // The devices picked on the video check page, if they are still plugged in.
  const devices = savedDevices()
  let useDevices = true
  const videoOptions = () => {
    const o = {}
    if (useDevices && devices.camera) o.cameraId = devices.camera
    if (background) o.virtualBackground = { imageUrl: background, cropped: true }
    return Object.keys(o).length ? o : undefined
  }
  const audioOptions = (extra) => {
    const o = { ...extra }
    if (useDevices && devices.mic) o.microphoneId = devices.mic
    if (useDevices && devices.speaker) o.speakerId = devices.speaker
    return o
  }

  /** Whether our computer audio is joined, and muted. */
  function reportAudio() {
    let u = null
    try { u = client?.getCurrentUserInfo() } catch { /* gone */ }
    const joined = u?.audio === 'computer'
    if (!joined) speakerOnly = false
    onAudio?.({ joined, muted: u ? !!u.muted || speakerOnly : true, speakerOnly })
  }

  const me = () => client?.getCurrentUserInfo()?.userId
  const tileFor = (userId) => container?.querySelector(`.cv-tile[data-user-id="${userId}"]`)

  // Everyone in the video has a tile, camera on or off: the picture (or their
  // initials), with their name and a microphone badge on the picture's edge.
  // The teacher clicks a student's badge to mute them or ask them to unmute.
  function ensureTile(userId) {
    if (!container) return null
    if (listener && !client.getUser(userId)?.isHost) return null
    let tile = tileFor(userId)
    if (tile) return tile
    tile = document.createElement('div')
    tile.className = 'cv-tile'
    tile.dataset.userId = String(userId)
    const frame = document.createElement('div')
    frame.className = 'cv-frame'
    const avatar = document.createElement('div')
    avatar.className = 'cv-avatar'
    const label = document.createElement('div')
    label.className = 'cv-label'
    const mic = document.createElement(role === 'teacher' && userId !== me() ? 'button' : 'span')
    mic.className = 'cv-mic'
    if (mic.tagName === 'BUTTON') {
      mic.type = 'button'
      mic.addEventListener('click', (e) => { e.stopPropagation(); micClick(userId) })
    }
    const name = document.createElement('span')
    name.className = 'cv-name'
    label.append(mic, name)
    frame.append(avatar, label)
    tile.append(frame)
    container.appendChild(tile)
    updateTile(userId)
    return tile
  }

  const MIC_SVG = '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path fill="currentColor" d="M12 14a3 3 0 0 0 3-3V5a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3zm5-3a5 5 0 0 1-10 0H5a7 7 0 0 0 6 6.92V21h2v-3.08A7 7 0 0 0 19 11h-2z"/></svg>'
  const MUTED_SVG = MIC_SVG.replace('</svg>', '<path d="M4 4l16 16" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg>')

  /** A user's microphone: 'on', 'muted', or 'none' (not in the audio). */
  function micState(u) {
    if (!u || u.audio !== 'computer') return 'none'
    return u.muted ? 'muted' : 'on'
  }

  function updateTile(userId) {
    const tile = tileFor(userId)
    if (!tile) return
    const u = client.getUser(userId)
    const self = userId === me()
    tile.classList.toggle('self', self)
    tile.classList.toggle('host', !!u?.isHost)
    tile.style.order = String(tileOrder({ role, video: tile.classList.contains('video'), host: !!u?.isHost, self }))
    const display = u?.displayName || 'Guest'
    tile.querySelector('.cv-name').textContent = display + (self ? ' (you)' : '')
    tile.querySelector('.cv-avatar').textContent = display.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('')
    const state = micState(u)
    const mic = tile.querySelector('.cv-mic')
    mic.dataset.state = state
    mic.innerHTML = state === 'on' ? MIC_SVG : MUTED_SVG
    const words = state === 'on' ? 'Microphone on' : state === 'muted' ? 'Muted' : 'Not connected to the audio'
    mic.title = mic.tagName === 'BUTTON'
      ? state === 'on' ? `${display}: microphone on. Click to mute them.` : state === 'muted' ? `${display} is muted. Click to ask them to unmute.` : `${display} isn’t connected to the audio.`
      : words
    if (mic.tagName === 'BUTTON') mic.disabled = state === 'none'
  }

  async function micClick(userId) {
    const u = client?.getUser(userId)
    if (!u || !stream) return
    const who = u.displayName || 'them'
    try {
      if (micState(u) === 'on') { await stream.muteAudio(userId); say(`Muted ${who}.`) }
      else if (micState(u) === 'muted') { await stream.unmuteAudio(userId); say(`Asked ${who} to unmute.`) }
    } catch (e) {
      say(describeZoomError(e))
    }
  }

  let sayTimer = null
  function say(text) {
    onStatus?.(text)
    clearTimeout(sayTimer)
    sayTimer = setTimeout(() => onStatus?.(''), 3000)
  }

  async function attach(userId) {
    const tile = ensureTile(userId)
    if (!tile || tile.querySelector('video-player')) return
    const player = await stream.attachVideo(userId, VideoQuality.Video_360P)
    if (!isPlayer(player)) return
    if (!container?.contains(tile) || tile.querySelector("video-player")) { player.remove(); return }
    tile.querySelector('.cv-frame').prepend(player)
    tile.classList.add('video')
    updateTile(userId)
    layoutTiles()
  }

  /** The camera went off: the tile stays, with the initials. */
  async function detach(userId) {
    const out = await stream?.detachVideo(userId).catch(() => null)
    ;(Array.isArray(out) ? out : [out]).forEach((el) => isPlayer(el) && el.remove())
    const tile = tileFor(userId)
    tile?.querySelectorAll('video-player').forEach((el) => el.remove())
    tile?.classList.remove('video')
    if (tile) { updateTile(userId); layoutTiles() }
  }

  /** Columns for the pictures (the teacher's picture is full width for a student). */
  function layoutTiles() {
    if (!container) return
    const pics = [...container.querySelectorAll('.cv-tile.video')]
      .filter((t) => !(role === 'student' && t.classList.contains('host'))).length
    container.style.setProperty('--cv-cols', String(pictureColumns(pics)))
  }

  function syncParticipants() {
    const users = client.getAllUser()
    const ids = new Set(users.map((u) => String(u.userId)))
    container?.querySelectorAll('.cv-tile').forEach((t) => { if (!ids.has(t.dataset.userId)) t.remove() })
    for (const u of users) { if (ensureTile(u.userId)) updateTile(u.userId) }
    layoutTiles()
    onParticipants?.(users.map((u) => ({ id: u.userId, name: u.displayName, host: u.isHost, video: u.bVideoOn, mic: micState(u) })))
  }

  // Who is talking: a green ring, and their name in the window's title bar.
  // Zoom says so only when the talker changes, so a steady noise (a ticking
  // clock) lit the ring for a moment and then nothing (Rick, 2026-12-23): the
  // ring stays until someone else talks or 8 seconds of quiet pass.
  const speaking = new Map()
  let talkers = []
  function reportSpeaking() {
    onSpeaking?.(talkers.map((id) => { try { return client?.getUser(id)?.displayName || '' } catch { return '' } }).filter(Boolean))
  }
  function markSpeakers(list) {
    const now = (list || []).map((s) => s.userId)
    for (const id of talkers) {
      if (now.includes(id)) continue
      clearTimeout(speaking.get(id))
      speaking.delete(id)
      tileFor(id)?.classList.remove('speaking')
    }
    talkers = now
    for (const userId of now) {
      tileFor(userId)?.classList.add('speaking')
      clearTimeout(speaking.get(userId))
      speaking.set(userId, setTimeout(() => {
        tileFor(userId)?.classList.remove('speaking')
        speaking.delete(userId)
        talkers = talkers.filter((t) => t !== userId)
        reportSpeaking()
      }, 8000))
    }
    reportSpeaking()
  }

  function reportShare() {
    let by = ''
    try { by = shownShare != null ? client?.getUser(shownShare)?.displayName || '' : '' } catch { /* gone */ }
    onShare?.({ viewing: shownShare != null, by, sending: !!previewEl })
  }

  async function showShare(userId) {
    if (!shareContainer || shownShare === userId) return
    if (shownShare != null) await hideShare()
    shownShare = userId
    const player = await stream.attachShareView(userId)
    if (isPlayer(player)) shareContainer.appendChild(player)
    else shownShare = null
    reportShare()
  }

  async function hideShare() {
    const id = shownShare
    shownShare = null
    if (id != null) {
      const out = await stream?.detachShareView(id).catch(() => null)
      ;(Array.isArray(out) ? out : [out]).forEach((el) => isPlayer(el) && el.remove())
    }
    if (shareContainer) shareContainer.innerHTML = ''
    reportShare()
  }

  function endOwnShare() {
    previewEl?.remove()
    previewEl = null
    reportShare()
  }

  function listen() {
    client.on('peer-video-state-change', async ({ action, userId }) => {
      if (action === 'Start') await attach(userId)
      else await detach(userId)
      syncParticipants()
    })
    client.on('user-added', syncParticipants)
    client.on('user-updated', () => { syncParticipants(); reportAudio() })
    client.on('current-audio-change', () => { syncParticipants(); reportAudio() })
    client.on('user-removed', (users) => {
      users.forEach((u) => tileFor(u.userId)?.remove())
      syncParticipants()
    })
    client.on('active-speaker', markSpeakers)
    // The browser held back the class's sound until the page is clicked.
    client.on('auto-play-audio-failed', () => onAudioBlocked?.())
    // The teacher asks this student to unmute: they decide.
    client.on('host-ask-unmute-audio', () => onAskUnmute?.())
    client.on('active-share-change', async ({ state, userId }) => {
      if (userId === me()) return
      if (state === 'Active') await showShare(userId)
      else if (userId === shownShare) await hideShare()
    })
    // The browser's own "Stop sharing" bar, or the shared window closing.
    client.on('passively-stop-share', endOwnShare)
    client.on('connection-change', (p) => {
      if (p.state === 'Reconnecting') onStatus?.('Reconnecting…')
      else if (p.state === 'Connected') onStatus?.('Connected')
      else if (p.state === 'Closed') onStatus?.(p.reason === 'ended by host' ? 'The teacher ended the video.' : 'The video has ended.')
      else if (p.state === 'Fail') onStatus?.('The video connection failed.')
    })
  }

  /**
   * Join the computer audio, muted: with the saved devices, then the default
   * ones, then (the microphone refused) to hear only, so a student whose
   * browser blocks the microphone still hears the class.
   */
  async function startHearing() {
    try {
      await stream.startAudio(audioOptions({ mute: true }))
    } catch (e) {
      if (/autoplay|auto play|user gesture|interact/i.test(e?.reason || e?.message || '')) throw e
      try {
        await stream.startAudio({ mute: true })
      } catch {
        await stream.startAudio({ speakerOnly: true, ...(useDevices && devices.speaker ? { speakerId: devices.speaker } : {}) })
        speakerOnly = true
      }
    }
  }

  async function joinSession({ mount, shareMount: sm, role: r, userName, session, token, camera = true, listenOnly = false }) {
    listener = !!listenOnly
    if (listener) camera = false
    ;({ default: ZoomVideo, VideoQuality } = await loadSdk())
    role = r
    mountEl = mount
    shareMount = sm
    if (!ZoomVideo.checkSystemRequirements().video) throw new Error('This browser can’t show the class video.')
    client = ZoomVideo.createClient()
    listen()
    onStatus?.('Joining the class video…')
    // enforceVirtualBackground: works without SharedArrayBuffer, which would
    // need COOP/COEP headers on the whole site.
    await client.init('en-US', 'Global', { patchJsMedia: true, leaveOnPageUnload: true, enforceVirtualBackground: true })
    await client.join(session, token, userName || 'Guest')
    stream = client.getMediaStream()

    container = document.createElement('video-player-container')
    container.className = 'cv-tiles cv-tiles-' + r
    mount.appendChild(container)
    if (shareMount) {
      shareContainer = document.createElement('video-player-container')
      shareContainer.className = 'cv-share-view'
      shareMount.appendChild(shareContainer)
    }
    // Only the teacher shares.
    if (r === 'teacher') await stream.lockShare(true).catch(() => {})
    syncParticipants()
    for (const u of client.getAllUser()) {
      if (u.bVideoOn && u.userId !== me()) await attach(u.userId)
    }
    const active = stream.getActiveShareUserId?.()
    if (active && active !== me()) await showShare(active)

    // Hear the class straight away, with the microphone muted (🎤 unmutes).
    // The browser may refuse audio this late after the click; 🎤 retries it.
    // Audio and camera start together: neither waits on the other.
    // (The recorder starts its audio only while it records: setListening.)
    const audio = (listener ? Promise.resolve() : startHearing())
      .catch((e) => console.warn('[class video] audio', e))
    let started = false
    if (camera) {
      // startVideo has occasionally never settled; don't hold the join on it.
      started = await Promise.race([
        stream.startVideo(videoOptions())
          // a saved camera that has gone: the default one
          .catch((e) => { if (!devices.camera) throw e; useDevices = false; return stream.startVideo(videoOptions()) })
          .then(() => true, (e) => { console.warn('[class video] camera', e); return false }),
        new Promise((resolve) => setTimeout(() => resolve(false), 15000)),
      ])
      if (started) await attach(me())
    }
    await audio
    reportAudio()
    onCamera?.(started)
    syncParticipants()
    onStatus?.('')
  }

  return {
    /**
     * Join the class video.
     * @param opts.mount       element for the camera tiles
     * @param opts.shareMount  element for the shared screen
     * @param opts.role        'teacher' (host token) | 'student'
     * @param opts.camera      start the camera (default true)
     * @param opts.listenOnly  the recorder: only the teacher's picture, no camera or microphone (setListening for sound)
     */
    async join(opts) {
      try {
        await joinSession(opts)
      } catch (e) {
        console.error('[class video] join failed', e)
        throw new Error(describeZoomError(e))
      }
    },
    async setCamera(on) {
      if (!stream) return
      try {
        if (on) { await stream.startVideo(videoOptions()); await attach(me()) }
        else { await stream.stopVideo(); await detach(me()) }
      } catch (e) { throw new Error(describeZoomError(e)) }
    },
    async setMic(on) {
      if (!stream) return
      try {
        // Audio that didn't start at the join (or joined to hear only) starts now, on this click.
        if (on && speakerOnly) { await stream.stopAudio().catch(() => {}); speakerOnly = false; await stream.startAudio(audioOptions()).catch(() => stream.startAudio()) }
        else if (on && client.getCurrentUserInfo()?.audio !== 'computer') await stream.startAudio(audioOptions()).catch(() => stream.startAudio())
        else if (on) await stream.unmuteAudio()
        else await stream.muteAudio()
      } catch (e) {
        throw new Error(/permission|denied|NotAllowed/i.test(e?.reason || e?.message || '')
          ? 'The browser isn’t allowing the microphone: allow it for this site (the icon in the address bar), then try 🎤 again.'
          : describeZoomError(e))
      } finally {
        reportAudio()
      }
    },
    /**
     * Step away (on) or come back (off). Away turns the camera off and leaves
     * the audio altogether, so neither the microphone nor the speakers are in
     * use (another app, such as a Zoom meeting, can have them). Coming back
     * restores the camera and microphone as they were. Returns what was on.
     */
    async setAway(on, was = null) {
      if (!stream) return null
      try {
        if (on) {
          const u = client.getCurrentUserInfo() || {}
          const before = { cam: !!stream.isCapturingVideo?.(), audio: u.audio === 'computer', mic: u.audio === 'computer' && !u.muted }
          if (before.cam) { await stream.stopVideo().catch(() => {}); await detach(me()) }
          if (before.audio) await stream.stopAudio().catch(() => {})
          onCamera?.(false)
          return before
        }
        const b = was || { cam: true, audio: true, mic: false }
        if (b.audio) await stream.startAudio(audioOptions({ mute: !b.mic })).catch(() => stream.startAudio({ mute: !b.mic }))
        if (b.cam) { await stream.startVideo(videoOptions()); await attach(me()) }
        onCamera?.(b.cam)
        return b
      } catch (e) {
        throw new Error(describeZoomError(e))
      } finally {
        reportAudio()
      }
    },
    /**
     * "Click to hear the class": on a click, start the sound the browser held
     * back, or join the audio (muted) if it never joined.
     */
    async hear() {
      if (!stream) return
      try {
        if (client.getCurrentUserInfo()?.audio !== 'computer') await startHearing()
        else await stream.startAudio().catch(() => {}) // already joined: this click lets the sound play
      } catch (e) {
        throw new Error(describeZoomError(e))
      } finally {
        reportAudio()
      }
    },
    /**
     * The cameras, microphones and speakers, and the ones in use:
     * { cameras, mics, speakers: [{id, label}], camera, mic, speaker }.
     */
    async devices() {
      const list = (f) => { try { return (f() || []).filter((d) => d.deviceId).map((d) => ({ id: d.deviceId, label: d.label || '' })) } catch { return [] } }
      const active = (f) => { try { return f() || '' } catch { return '' } }
      let cameras = list(() => stream?.getCameraList())
      let mics = list(() => stream?.getMicList())
      let speakers = list(() => stream?.getSpeakerList())
      if (!cameras.length || !mics.length) {
        // the browser's own list (the same ids)
        try {
          const all = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.deviceId)
          const of = (kind) => all.filter((d) => d.kind === kind).map((d) => ({ id: d.deviceId, label: d.label || '' }))
          if (!cameras.length) cameras = of('videoinput')
          if (!mics.length) mics = of('audioinput')
          if (!speakers.length && 'setSinkId' in HTMLMediaElement.prototype) speakers = of('audiooutput')
        } catch { /* no device list */ }
      }
      return {
        cameras, mics, speakers,
        camera: active(() => stream?.getActiveCamera()) || devices.camera || '',
        mic: active(() => stream?.getActiveMicrophone()) || devices.mic || '',
        speaker: active(() => stream?.getActiveSpeaker()) || devices.speaker || '',
      }
    },
    /** Use this camera ('camera'), microphone ('mic') or speaker ('speaker') now, and remember it. */
    async setDevice(kind, id) {
      if (!['camera', 'mic', 'speaker'].includes(kind)) return
      devices[kind] = id || ''
      useDevices = true
      saveDevices({ camera: devices.camera || '', mic: devices.mic || '', speaker: devices.speaker || '' })
      if (!stream || !id) return
      const inAudio = client.getCurrentUserInfo()?.audio === 'computer'
      try {
        if (kind === 'camera' && stream.isCapturingVideo?.()) await stream.switchCamera(id)
        else if (kind === 'mic' && inAudio && !speakerOnly) await stream.switchMicrophone(id)
        else if (kind === 'speaker' && inAudio) await stream.switchSpeaker(id)
      } catch (e) {
        throw new Error(describeZoomError(e))
      }
    },
    /** The recorder: hear the class (speakers only, no microphone), or stop. */
    async setListening(on) {
      if (!stream) return
      try {
        if (on) await stream.startAudio({ speakerOnly: true })
        else await stream.stopAudio()
      } catch (e) {
        throw new Error(describeZoomError(e))
      } finally {
        reportAudio()
      }
    },
    /** Teacher: mute everyone (each can unmute themselves). */
    async muteAll() {
      if (!stream) return
      try { await stream.muteAllAudio(); say('Muted everyone.') } catch (e) { throw new Error(describeZoomError(e)) }
    },
    /** null (none), 'blur', or an image's data: URL. Remembered for next time. */
    async setBackground(bg) {
      const had = background
      background = bg || null
      saveBackground(background)
      if (!stream || !stream.isCapturingVideo()) return // used at the next camera start
      if (background && !stream.isSupportVirtualBackground()) throw new Error('This browser can’t replace the camera background.')
      const restart = async () => { await stream.stopVideo(); await detach(me()); await stream.startVideo(videoOptions()); await attach(me()) }
      try {
        // Switching between backgrounds works live; turning one on or off restarts the camera.
        if (had && background) await stream.updateVirtualBackgroundImage(background, true)
        else await restart()
      } catch {
        await restart().catch((e) => { throw new Error(describeZoomError(e)) })
      }
    },
    /** Share a window (the browser asks which; windows are offered first). */
    async startShare() {
      if (!stream) throw new Error('Start the video first.')
      if (previewEl) return
      const el = document.createElement(stream.isStartShareScreenWithVideoElement() ? 'video' : 'canvas')
      el.className = 'cv-share-preview'
      shareMount?.appendChild(el)
      previewEl = el
      try {
        await stream.startShareScreen(el, { displaySurface: 'window', hideShareAudioOption: true })
      } catch (e) {
        endOwnShare()
        const why = e?.reason || e?.message || ''
        if (/denied|cancel|NotAllowed|Permission/i.test(why)) return // the picker was cancelled
        throw new Error(why ? describeZoomError(e) : 'Couldn’t share the window.')
      }
      reportShare()
    },
    async stopShare() {
      if (!previewEl) return
      try { await stream?.stopShareScreen() } catch { /* already stopped */ }
      endOwnShare()
    },
    async leave() {
      try { await client?.leave(role === 'teacher') } catch { /* gone */ }
      try { ZoomVideo?.destroyClient() } catch { /* gone */ }
      clearTimeout(sayTimer)
      speaking.forEach((t) => clearTimeout(t))
      speaking.clear()
      talkers = []
      onSpeaking?.([])
      if (mountEl) mountEl.innerHTML = ''
      if (shareMount) shareMount.innerHTML = ''
      previewEl = null
      shareContainer = null
      shownShare = null
      container = null
      stream = null
      client = null
      onShare?.({ viewing: false, by: '', sending: false })
      onParticipants?.([])
    },
  }
}

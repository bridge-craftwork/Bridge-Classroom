// useClassVideo — the class video (Zoom Video SDK) for the console and the
// students' class page. The teacher starts it: their console gets a host and a
// participant token from the zoom-tokens Worker, joins as host, and posts the
// session name and participant token to the class over the table service
// (`stage_video`). Students see that in the stage state and join with one tap.
//
// Singleton pattern (module-level state) per project convention.

import { reactive } from 'vue'
import { createClassVideo, preloadClassVideo, savedBackground, saveBackground } from '../utils/classVideo.js'
import { classTokens } from '../utils/zoomTokens.js'
import { useTableSocket } from './useTableSocket.js'

const socket = useTableSocket()

const video = reactive({
  phase: 'off', // 'off' | 'joining' | 'on'
  role: null,
  session: null, // the Zoom session joined
  status: '',
  error: '',
  camOn: false,
  micOn: false,
  participants: [],
  share: { viewing: false, by: '', sending: false },
  audio: { joined: false, muted: true, speakerOnly: false },
  audioBlocked: false, // the browser held back the class's sound (autoplay): "Click to hear the class"
  collapsed: false, // the video window is hidden (kept here so a remount doesn't pop it open)
  background: savedBackground(), // null | 'blur' | data: URL
  speaking: [], // who Zoom last heard (names), for the title bar
  away: false, // this person has stepped away (camera, mic and speakers off)
  askUnmute: false, // student: the teacher asked them to unmute
})

// Student: where the shared window is drawn (set by StageOverlay while the
// table is showing; the student's ClassVideo lives on the class page itself, so
// the video carries on from the waiting room into class).
const screen = reactive({ anchor: null, show: false })

// Where the video draws: registered by ClassVideo.vue.
const mounts = { tiles: null, share: null }
let impl = null
// The teacher's participant token, re-sent if the console reconnects.
let classJoin = null

function hooks() {
  return {
    onStatus: (s) => { video.status = s },
    onParticipants: (p) => { video.participants = p },
    onCamera: (on) => { video.camOn = on },
    onShare: (s) => { video.share = s },
    onAudio: (a) => { video.audio = { speakerOnly: false, ...a }; video.micOn = a.joined && !a.muted; if (video.micOn) video.askUnmute = false },
    onAskUnmute: () => { video.askUnmute = true },
    onAudioBlocked: () => { video.audioBlocked = true },
    onSpeaking: (names) => { video.speaking = names },
  }
}

async function setBackground(bg) {
  video.error = ''
  video.background = bg || null
  try { await impl?.setBackground(video.background) } catch (e) { video.error = e?.message || String(e) }
  if (!impl) saveBackground(video.background)
}

async function join({ role, session, token, userName, camera = true, listenOnly = false }) {
  if (video.phase !== 'off') return
  if (!mounts.tiles) throw new Error('The video window isn’t ready.')
  video.phase = 'joining'
  video.role = listenOnly ? 'listener' : role
  video.error = ''
  video.audioBlocked = false
  video.micOn = false
  impl = createClassVideo(hooks())
  try {
    await impl.join({ mount: mounts.tiles, shareMount: mounts.share, role, userName, session, token, camera, listenOnly })
    video.session = session
    video.phase = 'on'
  } catch (e) {
    video.error = e?.message || String(e)
    await impl.leave().catch(() => {})
    impl = null
    video.phase = 'off'
    throw e
  }
}

async function leave() {
  const was = impl
  impl = null
  video.phase = 'off'
  video.session = null
  video.status = ''
  video.away = false
  video.askUnmute = false
  video.audioBlocked = false
  beforeAway = null
  await was?.leave()
}

/** Teacher: start the class video for this class session, and tell the class. */
async function startClassVideo({ userId, userName, sessionId }) {
  const [t] = await Promise.all([classTokens(userId, sessionId), preloadClassVideo()])
  await join({ role: 'teacher', session: sessionId, token: t.host, userName })
  classJoin = { session: sessionId, token: t.participant }
  socket.send({ t: 'stage_video', video: classJoin })
}

/** Teacher: end it for everyone. */
async function endClassVideo() {
  classJoin = null
  socket.send({ t: 'stage_video', video: null })
  await leave()
}

/** Teacher: after the console reconnects, make sure the class still has the join details. */
function republish() {
  if (classJoin && video.phase === 'on') socket.send({ t: 'stage_video', video: classJoin })
}

async function toggle(kind) {
  video.error = ''
  try {
    if (kind === 'cam') { video.camOn = !video.camOn; await impl?.setCamera(video.camOn) }
    else if (kind === 'mic') await impl?.setMic(!video.micOn)
    else if (kind === 'share') { if (video.share.sending) await impl?.stopShare(); else await impl?.startShare() }
  } catch (e) {
    video.error = e?.message || String(e)
  }
}

// What was on before stepping away, restored on coming back.
let beforeAway = null

/** Step away (camera, microphone and speakers off) or come back. A student's goes through useStepAway, which also has a bot play their seat. */
async function stepAway(on) {
  video.error = ''
  if (!impl || !!on === video.away) return
  try {
    if (on) { beforeAway = await impl.setAway(true); video.away = true }
    else { const b = beforeAway; beforeAway = null; video.away = false; await impl.setAway(false, b) }
  } catch (e) {
    video.error = e?.message || String(e)
  }
}

/** The recorder: hear the class while recording. */
async function setListening(on) {
  await impl?.setListening(on)
}

/** "Click to hear the class": start the sound on this click. */
async function hear() {
  video.error = ''
  try {
    await impl?.hear()
    video.audioBlocked = false
  } catch (e) {
    video.error = e?.message || String(e)
  }
}

/**
 * Whether to offer "Click to hear the class": in the video, not stepped away,
 * not the recorder, and the sound never started or the browser held it back.
 */
export function needsHearing(v) {
  return v.phase === 'on' && !v.away && v.role !== 'listener' && (v.audioBlocked || !v.audio?.joined)
}

/** The cameras, microphones and speakers to choose from, and the ones in use. */
async function listDevices() {
  return impl ? impl.devices() : null
}

/** Switch to this camera, microphone or speaker, and remember it. */
async function setDevice(kind, id) {
  video.error = ''
  try { await impl?.setDevice(kind, id) } catch (e) { video.error = e?.message || String(e) }
}

/** Teacher: mute everyone. */
async function muteAll() {
  video.error = ''
  try { await impl?.muteAll() } catch (e) { video.error = e?.message || String(e) }
}

/** Student: answer the teacher's request to unmute. */
async function answerUnmute(yes) {
  video.askUnmute = false
  if (yes && !video.micOn) await toggle('mic')
}

function register(name, el) {
  mounts[name] = el
}

export function useClassVideo() {
  return { video, screen, join, leave, startClassVideo, endClassVideo, republish, toggle, stepAway, muteAll, answerUnmute, setListening, register, setBackground, hear, listDevices, setDevice, preload: preloadClassVideo }
}

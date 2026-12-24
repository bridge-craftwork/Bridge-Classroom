<template>
  <!-- The class recorder (#/tables/record/:sessionId), opened from the console's
       ⏺ in its own window. It shows what a student sees — the teacher's page,
       the shared window, or Table 1 — with the teacher's camera beside it and
       made-up names, and records this window into the teacher's folder.
       See utils/recording.js. -->
  <div class="rv">
    <div ref="mainEl" class="rv-main">
      <StageView
        v-if="shows === 'present'"
        :doc="stage.doc" :page="stage.page" :view="stage.view" smooth
        :strokes="stage.strokes[String(stage.page)] || []"
      />
      <div v-show="shows === 'screen'" ref="shareEl" class="rv-share"></div>
      <template v-if="shows === 'tables'">
        <BridgeScene
          v-if="tableScene" :key="tableKey" :scene="tableScene" :layout="layout"
          :width="size.w" :height="size.h" :human-seats="[]"
        />
        <div v-else class="rv-empty">The tables will show here once a board is dealt.</div>
      </template>
    </div>

    <aside class="rv-side">
      <div class="rv-cam">
        <div ref="tilesEl" class="rv-tiles"></div>
        <div v-if="video.phase !== 'on'" class="rv-cam-empty">{{ teacherName }}</div>
      </div>
      <p class="rv-title">{{ title || 'Bridge class' }}</p>
      <p v-if="shows === 'tables' && table1" class="rv-what">{{ tableName(table1.table_id) }} · Board {{ table1.board_no }}</p>
      <p v-else-if="shows === 'present' && stage.doc" class="rv-what">{{ stage.doc.name }}</p>
    </aside>

    <!-- After the window was hidden while recording: a short note (it is in the recording for those seconds) -->
    <p v-if="hiddenNote" class="rv-hidden" role="alert" @click="hiddenNote = ''">⚠ {{ hiddenNote }}</p>

    <!-- Not in the recording: the setup, before it starts -->
    <div v-if="!recording && !starting" class="rv-setup" role="dialog" aria-label="Record the class">
      <h2>Record the class</h2>
      <p class="rv-note">This window is what’s recorded: what a student sees, your camera, everyone’s voices, and made-up names for the students. Keep it open and showing while it records: Chrome slows a minimized or completely covered window, and the recording goes jerky.</p>
      <label class="rv-field">Name of the recording
        <input v-model="title" placeholder="e.g. Tuesday Bridge Lesson" @change="saveTitle">
      </label>
      <p class="rv-field">Save into:
        <b>{{ folder ? folder.name : 'no folder chosen yet' }}</b>
        <button class="rv-link" @click="chooseFolder">{{ folder ? 'Change' : 'Choose a folder' }}</button>
      </p>
      <p class="rv-hint">Each class goes in its own folder, “<code>{{ sampleFolder }}</code>”, with <code>video.{{ format?.ext || 'mp4' }}</code> inside, the way Zoom saves its recordings.</p>
      <p v-if="!pickable" class="rv-error">This browser can’t save into a folder. Use Chrome or Edge.</p>
      <p v-else-if="!format" class="rv-error">This browser can’t record video.</p>
      <p v-if="!stage.video" class="rv-warn">The class video isn’t on, so the recording uses this computer’s microphone for your voice and won’t have your camera or students’ voices.</p>
      <p v-if="error" class="rv-error">{{ error }}</p>
      <div class="rv-actions">
        <button v-if="folder && permission !== 'granted'" class="rv-big" @click="allowFolder">Allow saving to “{{ folder.name }}”</button>
        <button v-else class="rv-big rv-rec" :disabled="!ready" @click="start">⏺ Start recording</button>
      </div>
      <p class="rv-hint">Chrome then asks what to share: pick <b>this tab</b> (it’s chosen already) and leave “Also share tab audio” on.</p>
      <p v-if="savedTo" class="rv-saved">Saved: {{ savedTo }}</p>
    </div>
  </div>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { BridgeScene } from '@bridge-craftwork/bridge-components/vue'
import '@bridge-craftwork/bridge-components/css'
import StageView from '../components/stage/StageView.vue'
import { useStage } from '../composables/useStage.js'
import { useDisplay } from '../composables/useDisplay.js'
import { useClassVideo } from '../composables/useClassVideo.js'
import { useRemoteTable } from '../composables/useRemoteTable.js'
import { useTeacherConsole } from '../composables/useTeacherConsole.js'
import { useUserStore } from '../composables/useUserStore.js'
import { tableName } from '../utils/consoleScene.js'
import {
  HEARTBEAT_MS, REC_ALL_KEY, REC_CMD_KEY, REC_KEY, canPickFolder, clock, folderName, makeAliaser,
  ensureRunning, hiddenWarning, mixAudio, pickFormat, recordTableScene, recordedTable, saveFolder, savedFolder,
} from '../utils/recording.js'

const route = useRoute()
const userStore = useUserStore()
const currentUser = userStore.currentUser
const table = useRemoteTable()
const console_ = useTeacherConsole()
const { lobby } = console_
const { stage } = useStage()
const relay = useDisplay()
const { video, join: joinVideo, leave: leaveVideo, register, setListening } = useClassVideo()

const sessionId = computed(() => String(route.params.sessionId || ''))
const teacherName = computed(() => {
  const u = currentUser.value
  return u ? `${u.firstName || ''} ${u.lastName || ''}`.trim() || 'Teacher' : 'Teacher'
})

// ── what's shown: what the class is sent to ─────────────────────────────
const shows = computed(() => {
  const f = stage.value.focus
  if (f === 'present' && stage.value.doc) return 'present'
  if (f === 'screen' && stage.value.video) return 'screen'
  return 'tables'
})

// Made-up names, the same student keeping the same one from class to class.
const ALIAS_KEY = 'bc.recAliasMap'
const aliasMap = (() => { try { return JSON.parse(localStorage.getItem(ALIAS_KEY)) || {} } catch { return {} } })()
let aliaser = makeAliaser(aliasMap, [])
watch(teacherName, (n) => { aliaser = makeAliaser(aliaser.map, [n, currentUser.value?.firstName || '']) }, { immediate: true })
function alias(name) {
  const before = Object.keys(aliaser.map).length
  const out = aliaser(name)
  if (Object.keys(aliaser.map).length !== before) {
    try { localStorage.setItem(ALIAS_KEY, JSON.stringify(aliaser.map)) } catch { /* private mode */ }
  }
  return out
}
const feature = computed(() => (stage.value.focus === 'feature' ? stage.value.feature : null))
const table1 = computed(() => recordedTable(lobby.value, feature.value?.table))
const tableScene = computed(() => recordTableScene(table1.value, { alias, shown: feature.value && feature.value.table === table1.value?.table_id ? feature.value.show : null }))
const tableKey = computed(() => `${table1.value?.table_id}-${table1.value?.board_no}`)

// ── sizes ───────────────────────────────────────────────────────────────
const mainEl = ref(null)
const shareEl = ref(null)
const tilesEl = ref(null)
const size = ref({ w: 1200, h: 700 })
const layout = computed(() => {
  const r = size.value.w / Math.max(1, size.value.h)
  return r >= 1.62 ? 'wide' : r >= 1.1 ? 'standard' : 'tall'
})
let ro = null

// ── the class video: the teacher's picture and everyone's voices ─────────
async function joinClassVideo() {
  const v = stage.value.video
  if (!v || video.phase !== 'off') return
  try {
    await joinVideo({ role: 'student', session: v.session, token: v.token, userName: 'Sound recording', listenOnly: true })
    if (recording.value) await listen(true)
  } catch (e) {
    console.warn('[recorder] class video', e)
  }
}
// The teacher starts (or restarts) the video during the class: follow it. The
// sound comes in only while recording (and is kept off this computer's speakers
// then), so the teacher never hears the class twice.
async function listen(on) {
  try { await setListening(on) } catch (e) { console.warn('[recorder] class audio', e) }
  // In the class video now: the teacher's voice comes through it, not the microphone.
  if (micGain) micGain.gain.value = on ? 0 : 1
}
watch(() => stage.value.video?.session, (s, old) => {
  if (!s) { if (video.phase !== 'off') leaveVideo(); return }
  if (old && s !== old && video.phase !== 'off') leaveVideo().then(joinClassVideo)
  else joinClassVideo()
})

// ── the recording ───────────────────────────────────────────────────────
const TITLE_KEY = 'bc.recTitle'
const title = ref((() => { try { return localStorage.getItem(TITLE_KEY) || '' } catch { return '' } })())
function saveTitle() { try { localStorage.setItem(TITLE_KEY, title.value.trim()) } catch { /* private mode */ } }
const sampleFolder = computed(() => folderName(new Date(), title.value || 'Bridge class'))
const pickable = canPickFolder()
const format = pickFormat()
const folder = ref(null)
const permission = ref('prompt')
const error = ref('')
const savedTo = ref('')
const recording = ref(false)
const starting = ref(false)
const startedAt = ref(0)
const ready = computed(() => pickable && !!format && !!folder.value && permission.value === 'granted' && !!title.value.trim())

async function checkPermission() {
  try { permission.value = folder.value ? await folder.value.queryPermission({ mode: 'readwrite' }) : 'prompt' } catch { permission.value = 'prompt' }
}
async function chooseFolder() {
  error.value = ''
  try {
    const dir = await window.showDirectoryPicker({ id: 'bc-recordings', mode: 'readwrite', startIn: 'documents' })
    folder.value = dir
    await saveFolder(dir)
    await checkPermission()
  } catch (e) {
    if (e?.name !== 'AbortError') error.value = e?.message || String(e)
  }
}
async function allowFolder() {
  error.value = ''
  try { permission.value = await folder.value.requestPermission({ mode: 'readwrite' }) } catch (e) { error.value = e?.message || String(e) }
}

let capture = null
let mic = null
let audioCtx = null
let micGain = null
let recorder = null
let writable = null
let writing = Promise.resolve()
let savedName = ''

async function start() {
  if (!ready.value || recording.value || starting.value) return
  error.value = ''
  savedTo.value = ''
  starting.value = true
  saveTitle()
  try {
    // The sound's clock, made on this click (a context made later may not run).
    audioCtx = new AudioContext()
    // This tab, with its sound (the class video plays here) kept off the speakers.
    capture = await navigator.mediaDevices.getDisplayMedia({
      video: { frameRate: 30, width: { ideal: 1920 }, height: { ideal: 1080 } },
      audio: { suppressLocalAudioPlayback: true, echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      preferCurrentTab: true, selfBrowserSurface: 'include', surfaceSwitching: 'exclude', systemAudio: 'exclude',
    })
    // Not in the class video: this computer's microphone is the teacher's voice.
    if (!stage.value.video) {
      try { mic = await navigator.mediaDevices.getUserMedia({ audio: true }) } catch { mic = null }
    }
    // The class's sound playing before the recording starts.
    if (video.phase === 'on') await listen(true)
    // One sound track through the context, running before the recorder starts
    // (see mixAudio: the raw tab track put the sound seconds off the picture).
    const mixed = mixAudio(audioCtx, capture.getAudioTracks(), mic)
    micGain = mixed.micGain
    if (micGain) micGain.gain.value = video.phase === 'on' ? 0 : 1
    if (!(await ensureRunning(audioCtx))) throw new Error('The browser didn’t start the sound for the recording. Click ⏺ Start recording again.')
    const tracks = [...capture.getVideoTracks(), mixed.track]
    capture.getVideoTracks()[0]?.addEventListener('ended', () => stop())

    const when = new Date()
    savedName = folderName(when, title.value)
    const dir = await folder.value.getDirectoryHandle(savedName, { create: true })
    const file = await dir.getFileHandle(`video.${format.ext}`, { create: true })
    writable = await file.createWritable()
    writing = Promise.resolve()
    recorder = new MediaRecorder(new MediaStream(tracks), { mimeType: format.mimeType, videoBitsPerSecond: 2_500_000, audioBitsPerSecond: 128_000 })
    recorder.ondataavailable = (e) => {
      if (!e.data?.size) return
      writing = writing.then(() => writable.write(e.data)).catch((err) => {
        error.value = `Couldn’t write the recording: ${err?.message || err}`
        stop()
      })
    }
    recorder.onstop = finish
    recorder.start(2000)
    startedAt.value = when.getTime()
    recording.value = true
    relay.set('all', REC_ALL_KEY, { on: true })
    beat()
  } catch (e) {
    cleanup()
    if (e?.name !== 'NotAllowedError' && e?.name !== 'AbortError') error.value = e?.message || String(e)
    else error.value = 'Recording didn’t start: the browser wasn’t allowed to record this tab.'
  } finally {
    starting.value = false
  }
}

function stop() {
  if (recorder && recorder.state !== 'inactive') recorder.stop()
  else if (recording.value) finish()
}

async function finish() {
  try {
    await writing
    await writable?.close()
    savedTo.value = `${folder.value?.name || ''}/${savedName}/video.${format.ext}`
  } catch (e) {
    error.value = `The recording may not have saved: ${e?.message || e}`
  }
  cleanup()
  recording.value = false
  if (video.phase === 'on') listen(false)
  relay.set('all', REC_ALL_KEY, null)
  beat()
}

function cleanup() {
  capture?.getTracks().forEach((t) => t.stop())
  mic?.getTracks().forEach((t) => t.stop())
  audioCtx?.close().catch(() => {})
  capture = mic = audioCtx = micGain = recorder = null
  writable = null
}

// ── telling the console (and taking its Stop) ────────────────────────────
function beat() {
  relay.set('teacher', REC_KEY, {
    state: recording.value ? 'recording' : 'ready',
    startedAt: recording.value ? startedAt.value : null,
    folder: recording.value ? savedName : null,
    at: Date.now(),
  })
}
let beatTimer = null
const cmd = computed(() => relay.setWith('teacher', REC_CMD_KEY).find((f) => f.key === REC_CMD_KEY)?.value || null)
watch(cmd, (c) => { if (c?.stop && recording.value && c.stop > startedAt.value) stop() })
watch(() => !!lobby.value, (up) => { if (up) beat() })
// The class ended: save what there is.
watch(table.sessionClosed, (closed) => { if (closed && recording.value) stop() })

// Hidden (minimized, a background tab, or covered on a Mac): Chrome slows the
// page down and the recording drops to a frame a second or so. Said in the
// title while hidden (the title isn't in the recording), and on coming back.
const hidden = ref(typeof document !== 'undefined' && document.visibilityState === 'hidden')
const hiddenNote = ref('')
let hiddenAt = 0
let hiddenNoteTimer = null
function onVisibility() {
  hidden.value = document.visibilityState === 'hidden'
  if (hidden.value) { hiddenAt = Date.now(); return }
  const note = recording.value && hiddenAt ? hiddenWarning(Date.now() - hiddenAt) : ''
  hiddenAt = 0
  if (!note) return
  hiddenNote.value = note
  clearTimeout(hiddenNoteTimer)
  hiddenNoteTimer = setTimeout(() => { hiddenNote.value = '' }, 10000)
}

// The window's title says it (it isn't in the recording).
const now = ref(Date.now())
let tick = null
watch([recording, now, hidden], () => {
  document.title = recording.value
    ? `${hidden.value ? '⚠ HIDDEN: recording slowed · ' : '● '}Recording ${clock(now.value - startedAt.value)} · Bridge Classroom`
    : 'Class recorder · Bridge Classroom'
}, { immediate: true })

function onBeforeUnload(e) {
  if (!recording.value) return
  e.preventDefault()
  e.returnValue = ''
}
function onPageHide() {
  relay.set('teacher', REC_KEY, null)
  if (recording.value) relay.set('all', REC_ALL_KEY, null)
}

onMounted(async () => {
  userStore.initialize()
  if (currentUser.value && sessionId.value) {
    console_.attach()
    table.join({ sessionId: sessionId.value, userId: currentUser.value.id })
  }
  register('tiles', tilesEl.value)
  register('share', shareEl.value)
  ro = new ResizeObserver(() => {
    const el = mainEl.value
    if (el) size.value = { w: el.clientWidth, h: el.clientHeight }
  })
  ro.observe(mainEl.value)
  folder.value = await savedFolder()
  await checkPermission()
  beatTimer = setInterval(beat, HEARTBEAT_MS)
  tick = setInterval(() => { now.value = Date.now() }, 1000)
  window.addEventListener('beforeunload', onBeforeUnload)
  window.addEventListener('pagehide', onPageHide)
  document.addEventListener('visibilitychange', onVisibility)
})
onBeforeUnmount(() => {
  if (recording.value) stop()
  onPageHide()
  clearInterval(beatTimer)
  clearInterval(tick)
  ro?.disconnect()
  window.removeEventListener('beforeunload', onBeforeUnload)
  window.removeEventListener('pagehide', onPageHide)
  document.removeEventListener('visibilitychange', onVisibility)
  clearTimeout(hiddenNoteTimer)
  if (video.phase !== 'off') leaveVideo()
})
</script>

<style scoped>
.rv { position: fixed; inset: 0; z-index: 3000; display: flex; background: #1f3b2d; color: #fff; font-family: system-ui, sans-serif; }
.rv-main { position: relative; flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; padding: 10px; box-sizing: border-box; }
.rv-main > :deep(.sv-box) { width: 100%; height: 100%; }
.rv-share { position: absolute; inset: 10px; background: #111; border-radius: 6px; overflow: hidden; }
.rv-share :deep(video-player-container) { display: block; position: relative; width: 100%; height: 100%; }
.rv-share :deep(video-player) { display: block; width: 100%; height: 100%; }
.rv-empty { color: #cfe3d6; font-size: 22px; }
.rv-side { flex: 0 0 22%; min-width: 220px; display: flex; flex-direction: column; gap: 8px; padding: 10px 10px 10px 0; box-sizing: border-box; }
.rv-cam { position: relative; width: 100%; aspect-ratio: 16 / 9; border-radius: 8px; overflow: hidden; background: #2b3240; }
.rv-tiles, .rv-tiles :deep(video-player-container) { position: absolute; inset: 0; display: block !important; width: 100%; height: 100%; }
.rv-tiles :deep(.cv-tile), .rv-tiles :deep(.cv-frame) { position: absolute; inset: 0; }
.rv-tiles :deep(.cv-frame video-player) { position: absolute; inset: 0; display: block; width: 100%; height: 100%; }
.rv-tiles :deep(.cv-avatar) { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; font: 700 34px system-ui, sans-serif; color: #e5e7eb; }
.rv-tiles :deep(.cv-tile.video .cv-avatar) { display: none; }
.rv-tiles :deep(.cv-label) { position: absolute; left: 6px; bottom: 6px; display: flex; align-items: center; gap: 4px; padding: 2px 8px 2px 4px; border-radius: 4px; background: rgb(0 0 0 / 0.6); font-size: 13px; }
.rv-tiles :deep(.cv-mic) { display: inline-flex; color: #fff; background: none; border: 0; padding: 0; }
.rv-tiles :deep(.cv-mic[data-state="muted"]) { color: #f87171; }
.rv-cam-empty { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; color: #cbd5e1; font-size: 16px; }
.rv-title { margin: 4px 0 0; font-size: 18px; font-weight: 700; }
.rv-what { margin: 0; font-size: 15px; color: #cfe3d6; }

.rv-hidden { position: fixed; top: 10px; left: 50%; transform: translateX(-50%); z-index: 60; max-width: 640px; margin: 0; padding: 10px 14px; border-radius: 10px; background: #fff4e0; color: #5a3a00; font-size: 15px; box-shadow: 0 6px 20px rgb(0 0 0 / 0.35); cursor: pointer; }
.rv-setup { position: fixed; inset: 0; z-index: 50; overflow: auto; padding: 28px; box-sizing: border-box; background: #f6f7f4; color: #1d2a23; }
.rv-setup h2 { margin: 0 0 8px; font-size: 26px; }
.rv-note, .rv-hint { max-width: 680px; color: #4a5a52; font-size: 15px; line-height: 1.45; }
.rv-field { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; max-width: 680px; font-size: 16px; margin: 14px 0; }
.rv-field input { flex: 1; min-width: 260px; font: inherit; padding: 8px 10px; border: 1px solid #c9d1cb; border-radius: 8px; }
.rv-link { font: inherit; background: none; border: 0; color: #1f6fb2; text-decoration: underline; cursor: pointer; }
.rv-actions { margin: 18px 0 6px; }
.rv-big { font: inherit; font-size: 19px; font-weight: 700; padding: 12px 24px; border-radius: 12px; border: 0; background: #1f7a4f; color: #fff; cursor: pointer; }
.rv-big:disabled { opacity: 0.45; cursor: default; }
.rv-rec { background: #c62828; }
.rv-warn { max-width: 680px; padding: 8px 12px; border-radius: 8px; background: #fff4e0; color: #5a3a00; }
.rv-error { max-width: 680px; padding: 8px 12px; border-radius: 8px; background: #fde8e8; color: #8b1c1c; }
.rv-saved { color: #1f7a4f; font-weight: 700; }
code { font-size: 13px; background: #e9ece8; padding: 1px 5px; border-radius: 4px; }
</style>

<template>
  <!-- The class video: everyone's cameras in a small floating window, and the
       teacher's shared window drawn over `anchor` (the console's desk or the
       student's screen area) while `showScreen`. -->
  <div class="cv">
    <div
      v-show="showScreen"
      class="cv-screen"
      :style="rect"
    >
      <div ref="shareEl" class="cv-screen-media"></div>
      <div v-if="role === 'teacher' && !video.share.sending" class="cv-screen-empty">
        <template v-if="video.phase === 'on'">
          <p>The class sees your shared window here.</p>
          <button class="cv-big" @click="toggle('share')">🖥 Share a window</button>
        </template>
        <p v-else>Start the class video (🎥 in the bar) to share a window.</p>
      </div>
      <div v-else-if="role === 'student' && !video.share.viewing" class="cv-screen-empty">
        <p v-if="video.phase === 'on'">The teacher isn’t sharing a window right now.</p>
        <p v-else>Join the class video to see the teacher’s window.</p>
      </div>
      <p v-if="role === 'teacher' && video.share.sending" class="cv-screen-note">
        Sharing your window with the class
        <button @click="toggle('share')">Stop sharing</button>
      </p>
    </div>

    <FloatingWindow
      v-show="video.phase !== 'off' || offered"
      v-model:collapsed="video.collapsed"
      title="Class video"
      :storage-key="'cv-window-' + role"
    >
      <template #actions>
        <span v-if="video.phase === 'on' && video.speaking?.length" class="cv-speaking" :title="'Zoom hears: ' + video.speaking.join(', ')">🔊 {{ video.speaking.join(', ') }}</span>
        <button v-if="hearing && video.collapsed" class="on" title="The browser didn’t start the class’s sound: click to hear it" @click="hear">🔊 Hear</button>
        <button v-if="role === 'student' && video.phase === 'on'" title="Leave the video" @click="leave">Leave</button>
        <button v-if="role === 'teacher' && video.phase === 'on' && !video.away" title="Mute everyone in the class (they can unmute themselves). To mute one person, or ask them to unmute, click the microphone on their picture." @click="muteAll">Mute all</button>
      </template>
      <div class="cv-stage">
        <div ref="tilesEl" class="cv-mount"></div>
        <div v-if="video.phase !== 'on'" class="cv-join">
          <template v-if="video.phase === 'joining'">
            <p>{{ video.status || 'Joining…' }}</p>
          </template>
          <template v-else-if="role === 'student' && early">
            <p>Class hasn’t started yet. Classmates who are here early can talk on video.</p>
            <button class="cv-big" @click="joinAsStudent">Join the video</button>
          </template>
          <template v-else-if="role === 'student'">
            <p>Your teacher has the class video on.</p>
            <button class="cv-big" @click="joinAsStudent">Join the video</button>
          </template>
        </div>
        <!-- the browser held back the sound (autoplay), or the audio never joined -->
        <div v-if="hearing && !video.askUnmute" class="cv-hear">
          <button class="cv-big" @click="hear">🔊 Click to hear the class</button>
        </div>
        <div v-if="video.askUnmute && video.phase === 'on'" class="cv-ask">
          <p>Your teacher asks you to unmute.</p>
          <div>
            <button class="cv-big" @click="answerUnmute(true)">Unmute</button>
            <button class="cv-plain" @click="answerUnmute(false)">Stay muted</button>
          </div>
        </div>
        <p v-if="video.error || (video.phase === 'on' && video.status)" class="cv-status" :class="{ err: !!video.error }">{{ video.error || video.status }}</p>
        <!-- the camera background -->
        <div v-if="bgOpen" class="cv-bg-menu" @click.stop>
          <button :class="{ on: !video.background }" @click="pickBg(null)">None</button>
          <button :class="{ on: video.background === 'blur' }" @click="pickBg('blur')">Blur</button>
          <button v-if="bgImage" :class="{ on: video.background === bgImage }" @click="pickBg(bgImage)">My picture</button>
          <button @click="bgFile?.click()">Choose a picture…</button>
          <input ref="bgFile" type="file" accept="image/*" hidden @change="onBgFile" />
        </div>
        <!-- camera, microphone and speakers, during the call -->
        <Teleport to="body">
        <div v-if="devOpen" class="cv-dev-menu" :style="devPos" role="dialog" aria-label="Camera, microphone and speakers" @click.stop>
          <p class="cv-dev-title">Camera, microphone and speakers</p>
          <p v-if="!devs" class="cv-dev-note">Looking for your devices…</p>
          <template v-else>
            <label v-if="devs.cameras.length">Camera
              <select :value="devs.camera" @change="pickDevice('camera', $event.target.value)">
                <option v-for="(d, i) in devs.cameras" :key="d.id" :value="d.id">{{ d.label || `Camera ${i + 1}` }}</option>
              </select>
            </label>
            <label v-if="devs.mics.length">Microphone
              <select :value="devs.mic" @change="pickDevice('mic', $event.target.value)">
                <option v-for="(d, i) in devs.mics" :key="d.id" :value="d.id">{{ d.label || `Microphone ${i + 1}` }}</option>
              </select>
            </label>
            <label v-if="devs.speakers.length">Speakers
              <select :value="devs.speaker" @change="pickDevice('speaker', $event.target.value)">
                <option v-for="(d, i) in devs.speakers" :key="d.id" :value="d.id">{{ d.label || `Speakers ${i + 1}` }}</option>
              </select>
            </label>
            <p v-else class="cv-dev-note">This browser plays the class through the computer’s own sound setting.</p>
            <div class="cv-dev-row">
              <button @click="testSpeakers">🔔 Test speakers</button>
              <button @click="devOpen = false">Done</button>
            </div>
          </template>
        </div>
        </Teleport>
      </div>
      <!-- the controls, labelled the way Zoom labels them -->
      <div v-if="video.phase === 'on' && video.away" class="cv-away">
        <p>You’ve stepped away: your camera, microphone and speakers are off{{ role === 'teacher' ? ', and the class sees “Your teacher will be right back”' : '' }}.</p>
        <button class="cv-big" title="Turn your camera and microphone back on" @click="away(false)">I’m back</button>
      </div>
      <div v-else-if="video.phase === 'on'" class="cv-controls">
        <button :class="{ off: !video.micOn }" :title="video.micOn ? 'Mute your microphone' : video.audio.joined ? 'Unmute your microphone' : 'Join the audio with your microphone'" @click="toggle('mic')">
          <span>🎤</span>{{ video.micOn ? 'Mute' : 'Unmute' }}
        </button>
        <button :class="{ off: !video.camOn }" :title="video.camOn ? 'Turn your camera off' : 'Turn your camera on'" @click="toggle('cam')">
          <span>📷</span>{{ video.camOn ? 'Stop video' : 'Start video' }}
        </button>
        <button :class="{ on: bgOpen }" title="Blur or replace what's behind you" @click="bgOpen = !bgOpen; devOpen = false">
          <span>🖼</span>Backdrop
        </button>
        <button v-if="role === 'teacher'" :class="{ on: video.share.sending }" :title="video.share.sending ? 'Stop sharing' : 'Share a window with the class'" @click="toggle('share')">
          <span>🖥</span>{{ video.share.sending ? 'Stop share' : 'Share' }}
        </button>
        <button :class="{ on: devOpen }" title="Choose your camera, microphone and speakers" @click="toggleDevices($event)">
          <span>⚙</span>Settings
        </button>
        <button :title="role === 'teacher' ? 'Turn off your camera, microphone and speakers for a moment (to check another Zoom meeting, say); the class sees “Your teacher will be right back”' : 'Turn off your camera, microphone and speakers for a moment; a bot plays your seat, and your table sees that you’re away'" @click="away(true)">
          <span>☕</span>Step away
        </button>
      </div>
    </FloatingWindow>
  </div>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import FloatingWindow from './FloatingWindow.vue'
import { useClassVideo, needsHearing } from '../../composables/useClassVideo.js'
import { playChime } from '../../utils/chime.js'
import { useStepAway } from '../../composables/useStepAway.js'
import { useDisplay } from '../../composables/useDisplay.js'
import { AWAY_KEY } from '../../utils/display.js'

const props = defineProps({
  role: { type: String, default: 'student' }, // 'teacher' | 'student'
  /** Element the shared window is drawn over. */
  anchor: { type: Object, default: null },
  showScreen: { type: Boolean, default: false },
  /** Student: the class video's join details from the stage ({session, token}), or null. */
  join: { type: Object, default: null },
  /** Student: `join` is the early room (the teacher hasn't started the video yet). */
  early: { type: Boolean, default: false },
  /** Student: the name shown on their camera. */
  name: { type: String, default: '' },
})

const { video, join: joinVideo, leave, toggle, stepAway, muteAll, answerUnmute, register, setBackground, preload, hear, listDevices, setDevice } = useClassVideo()

const hearing = computed(() => needsHearing(video))

// The device settings (⚙): read when opened; a choice is used at once and remembered.
const devOpen = ref(false)
const devs = ref(null)
// Drawn over the page just above the ⚙ (the video window is too small to hold it).
const devPos = ref({})
async function toggleDevices(e) {
  devOpen.value = !devOpen.value
  bgOpen.value = false
  if (!devOpen.value) return
  const r = e?.currentTarget?.getBoundingClientRect?.()
  if (r) {
    const w = Math.min(320, window.innerWidth - 16)
    const left = Math.max(8, Math.min(r.right - w, window.innerWidth - w - 8))
    devPos.value = { left: `${left}px`, width: `${w}px`, bottom: `${Math.max(8, window.innerHeight - r.top + 8)}px` }
  }
  devs.value = null
  devs.value = (await listDevices().catch(() => null)) || { cameras: [], mics: [], speakers: [], camera: '', mic: '', speaker: '' }
}
async function pickDevice(kind, id) {
  if (devs.value) devs.value = { ...devs.value, [kind]: id }
  await setDevice(kind, id)
}
function testSpeakers() {
  playChime(devs.value?.speaker || '')
}

// A student's seat goes to a bot as well.
const away = props.role === 'student' ? useStepAway().stepAway : stepAway

// Teacher: tell the class while they've stepped away (display relay key
// `away`, see utils/display.js). The console is the source of truth, so a
// notice left behind (a reload, the video ended) is cleared.
const relay = props.role === 'teacher' ? useDisplay() : null
if (relay) {
  watch(() => [video.away && video.phase === 'on', relay.forAll(AWAY_KEY)], ([away, shown]) => {
    if (away && !shown) relay.set('all', AWAY_KEY, { on: true })
    else if (!away && shown) relay.set('all', AWAY_KEY, null)
  }, { immediate: true })
}

// The camera background: none, blur, or a picture of your own (downscaled and
// remembered on this device).
const bgOpen = ref(false)
const bgFile = ref(null)
const BG_IMAGE_KEY = 'cv-background-image'
const bgImage = ref((() => { try { return localStorage.getItem(BG_IMAGE_KEY) || '' } catch { return '' } })())
function pickBg(bg) {
  bgOpen.value = false
  setBackground(bg)
}
async function onBgFile(e) {
  const file = e.target.files?.[0]
  e.target.value = ''
  if (!file) return
  const img = await createImageBitmap(file)
  const scale = Math.min(1, 1280 / img.width, 720 / img.height)
  const c = document.createElement('canvas')
  c.width = Math.round(img.width * scale)
  c.height = Math.round(img.height * scale)
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height)
  bgImage.value = c.toDataURL('image/jpeg', 0.85)
  try { localStorage.setItem(BG_IMAGE_KEY, bgImage.value) } catch { /* too big to remember; used this time */ }
  pickBg(bgImage.value)
}
const tilesEl = ref(null)
const shareEl = ref(null)
onMounted(() => {
  register('tiles', tilesEl.value)
  register('share', shareEl.value)
  // Fetch Zoom's files now, so starting or joining doesn't wait on them.
  if (props.role === 'teacher' || props.join) preload()
})

const offered = computed(() => props.role === 'student' && !!props.join)

async function joinAsStudent() {
  try {
    await joinVideo({ role: 'student', session: props.join.session, token: props.join.token, userName: props.name || 'Student' })
  } catch { /* shown in the window */ }
}
// The teacher ended the video, or started a new one: follow.
// The link to the video can blink out for a moment (a reconnect, a stage
// snapshot without it): leave only if it is still gone a little later.
const LEAVE_GRACE_MS = 2000
let leaveTimer = null
watch(() => props.join, (j, old) => {
  if (props.role !== 'student') return
  clearTimeout(leaveTimer)
  if (!j) {
    leaveTimer = setTimeout(() => { if (!props.join && video.phase !== 'off') leave() }, LEAVE_GRACE_MS)
  } else if (old && j.session !== old.session && video.phase !== 'off') {
    leave()
  }
})

// Keep the screen over the anchor as the page lays out, scrolls and resizes.
const rect = ref({})
function measure() {
  const el = props.anchor
  if (!el) return
  const r = el.getBoundingClientRect()
  rect.value = { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` }
}
let ro = null
watch(() => props.anchor, (el) => {
  ro?.disconnect()
  if (!el) return
  ro = new ResizeObserver(measure)
  ro.observe(el)
  measure()
}, { immediate: true })
watch(() => props.showScreen, (on) => { if (on) requestAnimationFrame(measure) })
onMounted(() => {
  window.addEventListener('resize', measure)
  window.addEventListener('scroll', measure, true)
})
onBeforeUnmount(() => {
  ro?.disconnect()
  clearTimeout(leaveTimer)
  window.removeEventListener('resize', measure)
  window.removeEventListener('scroll', measure, true)
  if (video.phase !== 'off' && props.role === 'student') leave()
})
</script>

<style scoped>
.cv-screen { position: fixed; z-index: 30; background: #111; border-radius: 6px; overflow: hidden; }
.cv-screen-media { position: absolute; inset: 0; }
.cv-screen-media :deep(video-player-container.cv-share-view) { display: block; position: relative; width: 100%; height: 100%; }
.cv-screen-media :deep(video-player) { display: block; width: 100%; height: 100%; }
.cv-screen-media :deep(.cv-share-preview) { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain; }
.cv-screen-empty { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 14px; color: #e5e7eb; font-size: 18px; text-align: center; padding: 20px; }
.cv-screen-empty p { margin: 0; }
.cv-screen-note { position: absolute; left: 50%; bottom: 12px; transform: translateX(-50%); margin: 0; display: flex; gap: 10px; align-items: center; padding: 6px 8px 6px 14px; border-radius: 999px; background: rgb(17 24 39 / 0.85); color: #fff; font-size: 14px; }
.cv-screen-note button { font: inherit; border: 0; border-radius: 999px; padding: 4px 12px; background: #b91c1c; color: #fff; cursor: pointer; }
.cv-big { font: inherit; font-size: 17px; font-weight: 700; padding: 10px 20px; border-radius: 10px; border: 0; background: #1f7a4f; color: #fff; cursor: pointer; }

.cv-stage { position: relative; flex: 1 1 auto; min-height: 0; overflow: hidden; }
.cv-mount { position: absolute; inset: 0; container-type: size; }
.cv-away { position: relative; z-index: 7; flex: 0 0 auto; display: flex; align-items: center; gap: 10px; padding: 8px 10px; background: #fff4e0; color: #5a3a00; font-size: 14px; }
.cv-away p { margin: 0; flex: 1; }
.cv-controls { position: relative; z-index: 7; flex: 0 0 auto; display: flex; justify-content: center; gap: 1px; padding: 3px; background: #1f2937; }
.cv-controls button {
  font: 600 11px/1.2 system-ui, sans-serif; color: #e5e7eb; background: none; border: 0; border-radius: 6px;
  padding: 3px 2px; cursor: pointer; display: flex; flex-direction: column; align-items: center; gap: 1px; flex: 1 1 0; min-width: 0; max-width: 72px;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-size: 10px;
}
.cv-controls button span { font-size: 16px; }
.cv-controls button:hover { background: #374151; }
.cv-controls button.off span { filter: grayscale(1); opacity: 0.6; }
.cv-controls button.off { color: #fca5a5; }
.cv-controls button.on { background: #2563eb; color: #fff; }
.cv-bg-menu { position: absolute; left: 50%; bottom: 6px; transform: translateX(-50%); z-index: 6; display: flex; flex-wrap: wrap; justify-content: center; gap: 4px; padding: 6px; border-radius: 8px; background: rgb(17 24 39 / 0.92); }
.cv-bg-menu button { font: 600 12px system-ui, sans-serif; border: 1px solid #4b5563; border-radius: 6px; padding: 4px 10px; background: #374151; color: #f9fafb; cursor: pointer; }
.cv-bg-menu button.on { background: #1f7a4f; border-color: #1f7a4f; }
/* Everyone has a tile. People with their camera on are pictures, grouped at
   the top (16:9, in --cv-cols columns); everyone else is a compact name bar
   below them, with their microphone, lit up while they speak. */
.cv-mount :deep(video-player-container.cv-tiles) {
  display: flex !important; flex-wrap: wrap; align-content: flex-start; gap: 3px;
  position: relative; width: 100%; height: 100%; overflow-y: auto; padding: 3px; box-sizing: border-box;
}
/* the line between the pictures (order 0-9) and the name bars (10+) */
.cv-mount :deep(video-player-container.cv-tiles)::before { content: ''; order: 5; flex: 0 0 100%; height: 0; margin: -1.5px 0; }
.cv-mount :deep(.cv-tile) { position: relative; min-width: 0; }
/* pictures never crowd out the name bars: each row at most a third of the window's height */
.cv-mount :deep(.cv-tile.video) { flex: 0 0 min(calc((100% - (var(--cv-cols, 1) - 1) * 3px) / var(--cv-cols, 1)), calc(27cqh * 16 / 9)); aspect-ratio: 16 / 9; }
.cv-mount :deep(.cv-tile:not(.video)) { flex: 1 1 130px; height: 26px; }
.cv-mount :deep(.cv-frame) {
  position: absolute; inset: 0; background: #2b3240; border-radius: 6px; overflow: hidden;
  box-shadow: inset 0 0 0 2px transparent; transition: box-shadow 0.15s, background-color 0.15s;
}
.cv-mount :deep(.cv-tile.video.speaking .cv-frame) { box-shadow: inset 0 0 0 3px #22c55e; }
.cv-mount :deep(.cv-tile:not(.video).speaking .cv-frame) { background: #15803d; box-shadow: inset 0 0 0 2px #4ade80; }
.cv-mount :deep(.cv-frame video-player) { position: absolute; inset: 0; display: block; width: 100%; height: 100%; }
.cv-mount :deep(.cv-avatar) { display: none; }
.cv-mount :deep(.cv-label) {
  position: absolute; left: 4px; bottom: 4px; z-index: 2; max-width: calc(100% - 8px); display: flex; align-items: center; gap: 3px;
  padding: 1px 6px 1px 2px; border-radius: 4px; background: rgb(0 0 0 / 0.6); color: #fff; font-size: 12px;
}
.cv-mount :deep(.cv-tile:not(.video) .cv-label) { left: 2px; right: 2px; top: 0; bottom: 0; max-width: none; background: none; font-size: 13px; padding: 0 6px 0 2px; }
.cv-mount :deep(.cv-tile.self:not(.video) .cv-name), .cv-mount :deep(.cv-tile.host:not(.video) .cv-name) { font-weight: 700; }
.cv-mount :deep(.cv-name) { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.cv-mount :deep(.cv-mic) { flex: 0 0 auto; display: inline-flex; align-items: center; justify-content: center; width: 20px; height: 20px; padding: 0; border: 0; border-radius: 4px; background: none; color: #fff; }
.cv-mount :deep(.cv-mic[data-state="muted"]) { color: #f87171; }
.cv-mount :deep(.cv-mic[data-state="none"]) { color: #9ca3af; }
.cv-mount :deep(button.cv-mic:not(:disabled)) { cursor: pointer; }
.cv-mount :deep(button.cv-mic:not(:disabled):hover) { background: rgb(255 255 255 / 0.25); }
/* Students: the teacher's picture is full width */
.cv-mount :deep(.cv-tiles-student .cv-tile.video.host) { flex-basis: min(100%, calc(40cqh * 16 / 9)); }
.cv-mount :deep(video-player-container.cv-tiles) { justify-content: center; }
.cv-hear { position: absolute; left: 6px; right: 6px; top: 6px; z-index: 6; display: flex; justify-content: center; }
.cv-hear .cv-big { box-shadow: 0 4px 16px rgb(0 0 0 / 0.45); }
.cv-dev-menu { position: fixed; z-index: 1001; display: flex; flex-direction: column; gap: 8px; padding: 12px; border-radius: 10px; background: #1f2937; color: #f9fafb; font: 600 13px system-ui, sans-serif; max-height: 70vh; overflow-y: auto; box-sizing: border-box; box-shadow: 0 10px 30px rgb(0 0 0 / 0.45); }
.cv-dev-title { margin: 0; font-size: 14px; }
.cv-dev-menu label { display: flex; flex-direction: column; gap: 2px; }
.cv-dev-menu select { font: 14px system-ui, sans-serif; padding: 3px 4px; border-radius: 5px; border: 1px solid #4b5563; background: #374151; color: #f9fafb; max-width: 100%; }
.cv-dev-note { margin: 0; font-weight: 400; color: #d1d5db; }
.cv-dev-row { display: flex; gap: 6px; justify-content: flex-end; }
.cv-dev-row button { font: 600 12px system-ui, sans-serif; border: 1px solid #4b5563; border-radius: 6px; padding: 4px 10px; background: #374151; color: #f9fafb; cursor: pointer; }
.cv-ask { position: absolute; left: 6px; right: 6px; top: 6px; z-index: 6; display: flex; flex-direction: column; align-items: center; gap: 8px; padding: 10px; border-radius: 8px; background: #fff4e0; color: #5a3a00; font-size: 15px; font-weight: 700; box-shadow: 0 4px 16px rgb(0 0 0 / 0.35); }
.cv-ask p { margin: 0; }
.cv-ask div { display: flex; gap: 8px; }
.cv-plain { font: inherit; font-size: 15px; padding: 8px 14px; border-radius: 10px; border: 1px solid #e0c48f; background: #fff; color: #5a3a00; cursor: pointer; }
.cv-join { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 10px; color: #e5e7eb; text-align: center; padding: 10px; font-size: 14px; }
.cv-join p { margin: 0; }
.cv-status { position: absolute; left: 6px; right: 6px; top: 6px; margin: 0; z-index: 5; padding: 3px 8px; border-radius: 6px; background: rgb(0 0 0 / 0.6); color: #e5e7eb; font-size: 12px; }
.cv-status.err { background: rgb(185 28 28 / 0.9); color: #fff; }
.cv-speaking { align-self: center; max-width: 14em; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; padding: 2px 8px; border-radius: 999px; background: #15803d; color: #fff; font-size: 13px; font-weight: 700; }
</style>

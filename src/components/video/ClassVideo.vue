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
      title="Class video"
      :storage-key="'cv-window-' + role"
    >
      <template #actions>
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
        <button :class="{ on: bgOpen }" title="Blur or replace what's behind you" @click="bgOpen = !bgOpen">
          <span>🖼</span>Background
        </button>
        <button v-if="role === 'teacher'" :class="{ on: video.share.sending }" :title="video.share.sending ? 'Stop sharing' : 'Share a window with the class'" @click="toggle('share')">
          <span>🖥</span>{{ video.share.sending ? 'Stop share' : 'Share' }}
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
import { useClassVideo } from '../../composables/useClassVideo.js'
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

const { video, join: joinVideo, leave, toggle, stepAway, muteAll, answerUnmute, register, setBackground, preload } = useClassVideo()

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
watch(() => props.join, (j, old) => {
  if (props.role !== 'student') return
  if (!j || (old && j.session !== old.session && video.phase !== 'off')) leave()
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
.cv-mount { position: absolute; inset: 0; }
.cv-away { position: relative; z-index: 7; flex: 0 0 auto; display: flex; align-items: center; gap: 10px; padding: 8px 10px; background: #fff4e0; color: #5a3a00; font-size: 14px; }
.cv-away p { margin: 0; flex: 1; }
.cv-controls { position: relative; z-index: 7; flex: 0 0 auto; display: flex; justify-content: center; gap: 2px; padding: 4px; background: #1f2937; }
.cv-controls button {
  font: 600 11px/1.2 system-ui, sans-serif; color: #e5e7eb; background: none; border: 0; border-radius: 6px;
  padding: 3px 8px; cursor: pointer; display: flex; flex-direction: column; align-items: center; gap: 1px; min-width: 56px;
}
.cv-controls button span { font-size: 16px; }
.cv-controls button:hover { background: #374151; }
.cv-controls button.off span { filter: grayscale(1); opacity: 0.6; }
.cv-controls button.off { color: #fca5a5; }
.cv-controls button.on { background: #2563eb; color: #fff; }
.cv-bg-menu { position: absolute; left: 50%; bottom: 6px; transform: translateX(-50%); z-index: 6; display: flex; flex-wrap: wrap; justify-content: center; gap: 4px; padding: 6px; border-radius: 8px; background: rgb(17 24 39 / 0.92); }
.cv-bg-menu button { font: 600 12px system-ui, sans-serif; border: 1px solid #4b5563; border-radius: 6px; padding: 4px 10px; background: #374151; color: #f9fafb; cursor: pointer; }
.cv-bg-menu button.on { background: #1f7a4f; border-color: #1f7a4f; }
/* Everyone has a tile, camera on or off. Each tile holds a 16:9 frame as big
   as fits (container units), and the name and microphone sit on the frame. */
.cv-mount :deep(video-player-container.cv-tiles) {
  display: grid !important; position: relative; width: 100%; height: 100%; overflow-y: auto;
  grid-template-columns: repeat(var(--cv-cols, 2), minmax(0, 1fr)); grid-auto-rows: minmax(70px, 1fr); gap: 2px;
}
.cv-mount :deep(.cv-tile) { position: relative; container-type: size; display: grid; place-items: center; min-width: 0; min-height: 0; }
.cv-mount :deep(.cv-frame) {
  position: relative; width: min(100cqw, calc(100cqh * 16 / 9)); aspect-ratio: 16 / 9;
  background: #2b3240; border-radius: 6px; overflow: hidden; box-shadow: 0 0 0 2px transparent; transition: box-shadow 0.15s;
}
.cv-mount :deep(.cv-tile.speaking .cv-frame) { box-shadow: inset 0 0 0 3px #22c55e; }
.cv-mount :deep(.cv-frame video-player) { position: absolute; inset: 0; display: block; width: 100%; height: 100%; }
.cv-mount :deep(.cv-avatar) {
  position: absolute; inset: 0; display: flex; align-items: center; justify-content: center;
  color: #e5e7eb; font: 700 clamp(14px, 22cqh, 40px) system-ui, sans-serif; letter-spacing: 0.04em;
}
.cv-mount :deep(.cv-tile.video .cv-avatar) { display: none; }
.cv-mount :deep(.cv-label) {
  position: absolute; left: 4px; bottom: 4px; z-index: 2; max-width: calc(100% - 8px); display: flex; align-items: center; gap: 3px;
  padding: 1px 6px 1px 2px; border-radius: 4px; background: rgb(0 0 0 / 0.6); color: #fff; font-size: 12px;
}
.cv-mount :deep(.cv-name) { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.cv-mount :deep(.cv-mic) { flex: 0 0 auto; display: inline-flex; align-items: center; justify-content: center; width: 20px; height: 20px; padding: 0; border: 0; border-radius: 4px; background: none; color: #fff; }
.cv-mount :deep(.cv-mic[data-state="muted"]) { color: #f87171; }
.cv-mount :deep(.cv-mic[data-state="none"]) { color: #9ca3af; }
.cv-mount :deep(button.cv-mic:not(:disabled)) { cursor: pointer; }
.cv-mount :deep(button.cv-mic:not(:disabled):hover) { background: rgb(255 255 255 / 0.25); }
/* Students: the teacher fills the window; everyone else (you first) in a strip below */
.cv-mount :deep(video-player-container.cv-tiles-student) { grid-template-columns: repeat(auto-fill, minmax(86px, 1fr)); grid-template-rows: minmax(0, 1fr); grid-auto-rows: 52px; }
.cv-mount :deep(.cv-tiles-student .cv-tile.host) { grid-column: 1 / -1; grid-row: 1; }
.cv-mount :deep(.cv-tiles-student .cv-tile:not(.host) .cv-label) { font-size: 10px; left: 2px; bottom: 2px; }
.cv-mount :deep(.cv-tiles-student .cv-tile:not(.host) .cv-avatar) { display: none; }
.cv-ask { position: absolute; left: 6px; right: 6px; top: 6px; z-index: 6; display: flex; flex-direction: column; align-items: center; gap: 8px; padding: 10px; border-radius: 8px; background: #fff4e0; color: #5a3a00; font-size: 15px; font-weight: 700; box-shadow: 0 4px 16px rgb(0 0 0 / 0.35); }
.cv-ask p { margin: 0; }
.cv-ask div { display: flex; gap: 8px; }
.cv-plain { font: inherit; font-size: 15px; padding: 8px 14px; border-radius: 10px; border: 1px solid #e0c48f; background: #fff; color: #5a3a00; cursor: pointer; }
.cv-join { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 10px; color: #e5e7eb; text-align: center; padding: 10px; font-size: 14px; }
.cv-join p { margin: 0; }
.cv-status { position: absolute; left: 6px; right: 6px; top: 6px; margin: 0; z-index: 5; padding: 3px 8px; border-radius: 6px; background: rgb(0 0 0 / 0.6); color: #e5e7eb; font-size: 12px; }
.cv-status.err { background: rgb(185 28 28 / 0.9); color: #fff; }
</style>

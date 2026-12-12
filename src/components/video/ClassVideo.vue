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
        <template v-if="video.phase === 'on'">
          <button :class="{ off: !video.camOn }" :title="video.camOn ? 'Turn your camera off' : 'Turn your camera on'" @click="toggle('cam')">📷</button>
          <button :class="{ off: !video.micOn }" :title="video.micOn ? 'Mute' : 'Unmute'" @click="toggle('mic')">🎤</button>
          <button v-if="role === 'teacher'" :class="{ on: video.share.sending }" :title="video.share.sending ? 'Stop sharing' : 'Share a window with the class'" @click="toggle('share')">🖥</button>
          <button v-if="role === 'student'" title="Leave the video" @click="leave">✕</button>
        </template>
      </template>
      <div ref="tilesEl" class="cv-mount"></div>
      <div v-if="video.phase !== 'on'" class="cv-join">
        <template v-if="video.phase === 'joining'">
          <p>{{ video.status || 'Joining…' }}</p>
        </template>
        <template v-else-if="role === 'student'">
          <p>Your teacher has the class video on.</p>
          <button class="cv-big" @click="joinAsStudent">Join the video</button>
        </template>
      </div>
      <p v-if="video.error || (video.phase === 'on' && video.status)" class="cv-status" :class="{ err: !!video.error }">{{ video.error || video.status }}</p>
    </FloatingWindow>
  </div>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import FloatingWindow from './FloatingWindow.vue'
import { useClassVideo } from '../../composables/useClassVideo.js'

const props = defineProps({
  role: { type: String, default: 'student' }, // 'teacher' | 'student'
  /** Element the shared window is drawn over. */
  anchor: { type: Object, default: null },
  showScreen: { type: Boolean, default: false },
  /** Student: the class video's join details from the stage ({session, token}), or null. */
  join: { type: Object, default: null },
  /** Student: the name shown on their camera. */
  name: { type: String, default: '' },
})

const { video, join: joinVideo, leave, toggle, register } = useClassVideo()
const tilesEl = ref(null)
const shareEl = ref(null)
onMounted(() => {
  register('tiles', tilesEl.value)
  register('share', shareEl.value)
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

.cv-mount { position: absolute; inset: 0; }
.cv-mount :deep(video-player-container.cv-tiles) {
  display: grid !important; position: relative; width: 100%; height: 100%;
  grid-template-columns: repeat(auto-fit, minmax(140px, 1fr)); grid-auto-rows: 1fr; gap: 2px;
}
.cv-mount :deep(.cv-tile) { position: relative; }
.cv-mount :deep(video-player) { display: block; width: 100%; height: 100%; aspect-ratio: 16 / 9; }
.cv-mount :deep(.cv-name) {
  position: absolute; left: 4px; bottom: 4px; z-index: 2; padding: 1px 6px; border-radius: 4px;
  background: rgb(0 0 0 / 0.55); color: #fff; font-size: 11px; pointer-events: none;
}
/* Students: the teacher fills the window, their own camera is a small inset */
.cv-mount :deep(.cv-tiles-student .cv-tile.host) { grid-column: 1 / -1; grid-row: 1 / -1; }
.cv-mount :deep(.cv-tiles-student .cv-tile.self) {
  position: absolute; right: 6px; bottom: 6px; z-index: 3; width: 32%; aspect-ratio: 16 / 9;
  border-radius: 6px; overflow: hidden; box-shadow: 0 0 0 2px rgb(255 255 255 / 0.8);
}
.cv-mount :deep(.cv-tiles-student .cv-tile.self .cv-name) { display: none; }
.cv-join { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 10px; color: #e5e7eb; text-align: center; padding: 10px; font-size: 14px; }
.cv-join p { margin: 0; }
.cv-status { position: absolute; left: 6px; right: 6px; top: 6px; margin: 0; z-index: 5; padding: 3px 8px; border-radius: 6px; background: rgb(0 0 0 / 0.6); color: #e5e7eb; font-size: 12px; }
.cv-status.err { background: rgb(185 28 28 / 0.9); color: #fff; }
</style>

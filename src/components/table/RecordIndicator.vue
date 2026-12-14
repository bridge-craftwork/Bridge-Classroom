<template>
  <!-- The console's recording light (utils/recording.js). Not recording during a
       class is the thing to notice, so it says so in red until the recorder runs. -->
  <div class="ri" :class="{ rec: status.recording, idle: !status.recording }" role="status">
    <template v-if="status.recording">
      <span class="ri-dot"></span>
      <span>Recording {{ clock(now - status.startedAt) }}</span>
      <button title="Bring the recorder window forward" @click="open">Show</button>
      <button title="Stop recording and save the video" @click="stop">Stop</button>
    </template>
    <template v-else>
      <span class="ri-dot"></span>
      <span>{{ status.live ? 'Not recording yet' : 'Not recording' }}</span>
      <button title="Open the recorder: it records what a student sees, your camera and everyone’s voices, with made-up names" @click="open">⏺ Record</button>
    </template>
    <span v-if="blocked" class="ri-note">The browser blocked the window: allow pop-ups for this site.</span>
  </div>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useDisplay } from '../../composables/useDisplay.js'
import { REC_ALL_KEY, REC_CMD_KEY, REC_KEY, STALE_MS, clock, recorderStatus } from '../../utils/recording.js'

const props = defineProps({
  sessionId: { type: String, required: true },
})

const relay = useDisplay()
const now = ref(Date.now())
let tick = null
onMounted(() => { tick = setInterval(() => { now.value = Date.now() }, 1000) })
onBeforeUnmount(() => clearInterval(tick))

const frameOf = (to, key) => relay.setWith(to, key).find((f) => f.key === key) || null
const status = computed(() => recorderStatus(frameOf('teacher', REC_KEY)?.value, now.value))

// The students' "Recording" notice outlives a recorder window that was closed
// without stopping: the console takes it down once the recorder has gone quiet.
watch([() => frameOf('all', REC_ALL_KEY), status], ([f, s]) => {
  if (f && !s.recording && now.value - (f.at || 0) > STALE_MS) relay.set('all', REC_ALL_KEY, null)
})

const blocked = ref(false)
function open() {
  blocked.value = false
  const url = `${location.origin}${location.pathname}#/tables/record/${encodeURIComponent(props.sessionId)}`
  const w = window.open('', 'bc-recorder', 'popup,width=1280,height=760')
  if (!w) { blocked.value = true; return }
  let there = false
  try { there = w.location.href.includes('/tables/record/') } catch { there = false }
  if (!there) w.location.href = url
  w.focus()
}
function stop() {
  relay.set('teacher', REC_CMD_KEY, { stop: Date.now() })
}
</script>

<style scoped>
.ri { position: fixed; left: 50%; bottom: 12px; transform: translateX(-50%); z-index: 1500; display: inline-flex; align-items: center; gap: 10px; padding: 6px 8px 6px 14px; border-radius: 99px; font-size: 15px; font-weight: 700; box-shadow: 0 6px 22px rgb(0 0 0 / 0.3); white-space: nowrap; }
.ri.idle { background: #c62828; color: #fff; animation: ri-pulse 2s ease-in-out infinite; }
.ri.rec { background: rgb(17 24 39 / 0.9); color: #fff; }
.ri-dot { width: 11px; height: 11px; border-radius: 50%; background: #fff; }
.ri.rec .ri-dot { background: #ef4444; }
.ri button { font: inherit; font-size: 14px; padding: 4px 12px; border-radius: 99px; border: 0; background: #fff; color: #1d2a23; cursor: pointer; }
.ri.idle button { color: #c62828; }
.ri-note { font-weight: 400; font-size: 13px; }
@keyframes ri-pulse { 0%, 100% { box-shadow: 0 6px 22px rgb(198 40 40 / 0.35); } 50% { box-shadow: 0 0 0 6px rgb(198 40 40 / 0.35); } }
@media (prefers-reduced-motion: reduce) { .ri.idle { animation: none; } }
</style>

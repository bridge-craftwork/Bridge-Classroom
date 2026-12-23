<template>
  <!-- The teacher's poll (utils/poll.js), drawn by bridge-components: a card
       over whatever the student is looking at (the teacher's page, the table).
       A declarer's plan docks at the right, or along the bottom of a portrait
       window, and never takes more than ~40% of it: the class must keep
       seeing the hand the teacher is presenting. -->
  <template v-if="poll">
    <button v-if="hidden" class="pc-pill" @click="hidden = false">
      ✋ Your teacher asks: {{ poll.question }} <b>{{ mine.answer != null ? '· answered' : '· answer' }}</b>
    </button>
    <div v-else class="pc-card" :class="'pc-' + dock" role="dialog" aria-label="Your teacher's question" :style="cardStyle">
      <button class="pc-hide" title="Hide the question for now" @click="hidden = true">Hide ▾</button>
      <BridgeScene :scene="scene" :width="fit.w" :height="fit.h" interactive @event="onEvent" />
    </div>
  </template>
</template>

<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { BridgeScene } from '@bridge-craftwork/bridge-components/vue'
import { pollReduce } from '@bridge-craftwork/bridge-components/core'
import '@bridge-craftwork/bridge-components/css'
import { useDisplay } from '../../composables/useDisplay.js'
import { ANSWER_PREFIX, POLL_KEY, RESULTS_KEY, clientId, studentPollScene } from '../../utils/poll.js'

const relay = useDisplay()
const poll = computed(() => {
  const p = relay.forAll(POLL_KEY)
  return p && p.id != null && p.kind ? p : null
})
const results = computed(() => {
  const r = relay.forAll(RESULTS_KEY)
  return r && poll.value && r.id === poll.value.id ? r.tally : null
})

// What this student has done with the current poll; kept for a reload.
const mine = ref({})
const hidden = ref(false)
const storeKey = (id) => `bc.poll.${id}`
function load(id) {
  try { return JSON.parse(sessionStorage.getItem(storeKey(id))) || {} } catch { return {} }
}
function save() {
  try { if (poll.value) sessionStorage.setItem(storeKey(poll.value.id), JSON.stringify(mine.value)) } catch { /* private mode */ }
}
watch(() => poll.value?.id, (id) => {
  mine.value = id != null ? load(id) : {}
  hidden.value = false
}, { immediate: true })

const portrait = ref(window.innerHeight > window.innerWidth)
const state = computed(() => (poll.value ? { ...poll.value, ...mine.value, results: results.value || undefined } : null))
const isPlan = computed(() => poll.value?.kind === 'plan')
const shape = computed(() => (isPlan.value && portrait.value ? 'strip' : 'card'))
const dock = computed(() => (shape.value === 'strip' ? 'bottom' : 'right'))
const scene = computed(() => (state.value ? { ...studentPollScene(state.value), shape: shape.value } : null))

function onEvent(ev) {
  const r = pollReduce(state.value, ev)
  if (!r) return
  mine.value = { answer: r.poll.answer, draft: r.poll.draft, editing: !!r.poll.editing }
  save()
  if (r.send != null) relay.set('teacher', ANSWER_PREFIX + clientId(), { id: poll.value.id, value: r.send })
}

// ── size: the card's natural size (460 wide, or the 860-wide strip), scaled
// down to the room it may take. Other polls keep the old rule (fit the width).
const view = ref({ w: window.innerWidth, h: window.innerHeight })
const fit = computed(() => {
  const { w, h } = view.value
  if (!isPlan.value) return { w: Math.min(460, w - 24), h: h - 60 }
  if (shape.value === 'strip') return { w: Math.min(860, w - 24), h: Math.max(260, Math.round(h * 0.42)) }
  return { w: Math.min(460, Math.max(300, Math.round(w * 0.4))), h: h - 60 }
})
const cardStyle = computed(() => (shape.value === 'strip' ? { left: '50%', right: 'auto', transform: 'translateX(-50%)' } : {}))
function measure() {
  view.value = { w: window.innerWidth, h: window.innerHeight }
  portrait.value = window.innerHeight > window.innerWidth
}
watch(hidden, () => nextTick(measure))
onMounted(() => { measure(); window.addEventListener('resize', measure) })
onBeforeUnmount(() => window.removeEventListener('resize', measure))
</script>

<style scoped>
.pc-card { position: fixed; right: 12px; bottom: 12px; z-index: 1400; border-radius: 16px; box-shadow: 0 12px 44px rgb(0 0 0 / 0.38); }
.pc-hide { position: absolute; top: -34px; right: 0; font: inherit; font-size: 14px; font-weight: 700; padding: 5px 12px; border-radius: 8px; border: 0; background: rgb(0 0 0 / 0.65); color: #fff; cursor: pointer; }
.pc-pill { position: fixed; right: 12px; bottom: 12px; z-index: 1400; max-width: calc(100vw - 24px); font: inherit; font-size: 17px; padding: 10px 16px; border-radius: 99px; border: 0; background: #fff4e0; color: #5a3a00; box-shadow: 0 6px 24px rgb(0 0 0 / 0.3); cursor: pointer; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
</style>

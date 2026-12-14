<template>
  <!-- The teacher's poll (utils/poll.js), drawn by bridge-components: a card
       over whatever the student is looking at (the teacher's page, the table),
       or, for a declarer's plan, the plan's own table over everything. -->
  <template v-if="poll">
    <button v-if="hidden" class="pc-pill" @click="hidden = false">
      ✋ Your teacher asks: {{ poll.question }} <b>{{ mine.answer != null ? '· answered' : '· answer' }}</b>
    </button>
    <div v-else-if="full" class="pc-full" role="dialog" aria-label="Your teacher's poll">
      <div class="pc-bar">
        <span>Your teacher asks for your plan</span>
        <button class="pc-btn" @click="hidden = true">Hide</button>
      </div>
      <div ref="box" class="pc-scene">
        <BridgeScene :scene="scene" :layout="layout" :width="size.w" :height="size.h" :human-seats="[]" interactive @event="onEvent" />
      </div>
    </div>
    <div v-else class="pc-card" role="dialog" aria-label="Your teacher's question" :style="{ width: `${cardW}px` }">
      <button class="pc-hide" title="Hide the question for now" @click="hidden = true">Hide ▾</button>
      <BridgeScene :scene="scene" :width="cardW" interactive @event="onEvent" />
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

const state = computed(() => (poll.value ? { ...poll.value, ...mine.value, results: results.value || undefined } : null))
const scene = computed(() => (state.value ? studentPollScene(state.value) : null))
const full = computed(() => !!scene.value && !scene.value.kind)

function onEvent(ev) {
  const r = pollReduce(state.value, ev)
  if (!r) return
  mine.value = { answer: r.poll.answer, draft: r.poll.draft, editing: !!r.poll.editing }
  save()
  if (r.send != null) relay.set('teacher', ANSWER_PREFIX + clientId(), { id: poll.value.id, value: r.send })
}

// ── sizes: the card fits the window's width; the plan fills the window
const cardW = ref(460)
const box = ref(null)
const size = ref({ w: 1600, h: 900 })
const layout = computed(() => {
  const r = size.value.w / Math.max(1, size.value.h)
  return r >= 1.62 ? 'wide' : r >= 1.1 ? 'standard' : 'tall'
})
function measure() {
  cardW.value = Math.min(460, window.innerWidth - 24)
  if (box.value) size.value = { w: box.value.clientWidth, h: box.value.clientHeight }
}
watch(full, () => nextTick(measure))
watch(hidden, () => nextTick(measure))
onMounted(() => { measure(); window.addEventListener('resize', measure) })
onBeforeUnmount(() => window.removeEventListener('resize', measure))
</script>

<style scoped>
.pc-card { position: fixed; right: 12px; bottom: 12px; z-index: 1400; border-radius: 16px; box-shadow: 0 12px 44px rgb(0 0 0 / 0.38); }
.pc-hide { position: absolute; top: -34px; right: 0; font: inherit; font-size: 14px; font-weight: 700; padding: 5px 12px; border-radius: 8px; border: 0; background: rgb(0 0 0 / 0.65); color: #fff; cursor: pointer; }
.pc-pill { position: fixed; right: 12px; bottom: 12px; z-index: 1400; max-width: calc(100vw - 24px); font: inherit; font-size: 17px; padding: 10px 16px; border-radius: 99px; border: 0; background: #fff4e0; color: #5a3a00; box-shadow: 0 6px 24px rgb(0 0 0 / 0.3); cursor: pointer; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.pc-full { position: fixed; inset: 0; z-index: 1400; display: flex; flex-direction: column; background: #1f3b2d; }
.pc-bar { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 8px 14px; background: #fff4e0; color: #5a3a00; font-size: 17px; font-weight: 700; }
.pc-btn { font: inherit; font-size: 15px; padding: 6px 14px; border-radius: 8px; border: 1px solid #e0c48f; background: #fff; cursor: pointer; }
.pc-scene { flex: 1; min-height: 0; display: flex; justify-content: center; overflow: hidden; }
</style>

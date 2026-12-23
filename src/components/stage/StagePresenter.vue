<template>
  <!-- The browser presenter: open a PDF or a picture, turn pages, draw with a
       mouse, finger or Apple Pencil (Safari on iPad). Everyone in the class
       session sees the page and the ink on their own screen. lesson-stage on
       the iPad will send exactly the same messages. Used full page
       (StagePresenterView) and inside the teacher console's Present mode. -->
  <div class="sp-page" :class="{ embedded }">
    <header class="sp-bar">
      <a v-if="!embedded" class="sp-brand" href="#/"><span class="suit">&spades;</span> Present to the class</a>

      <template v-if="status !== 'live'">
        <form class="sp-join" @submit.prevent="connect">
          <label>Pairing code <input v-model="codeInput" inputmode="numeric" maxlength="6" placeholder="from the console" autocomplete="off" /></label>
          <button class="sp-btn primary" :disabled="codeInput.trim().length !== 6 || status === 'connecting'">{{ status === 'connecting' ? 'Joining…' : 'Join class' }}</button>
        </form>
        <span v-if="error" class="sp-error">{{ error }}</span>
      </template>

      <template v-else>
        <label class="sp-btn primary sp-file">
          Open PDF or picture…
          <input type="file" accept="application/pdf,image/*" @change="openFile" />
        </label>
        <template v-if="doc">
          <button class="sp-btn" :disabled="page <= 1" data-tip="Previous page" aria-label="Previous page" @click="goto(page - 1)">‹</button>
          <span class="sp-pageno">{{ page }} / {{ doc.pages }}</span>
          <button class="sp-btn" :disabled="page >= doc.pages" data-tip="Next page" aria-label="Next page" @click="goto(page + 1)">›</button>
          <span class="sp-sep" />
          <button v-for="t in TOOLS" :key="t.id" class="sp-tool" :class="{ on: tool.id === t.id }" :style="{ '--c': t.color }" :aria-label="t.label" :data-tip="t.label" @click="tool = t">
            <span class="sw" :class="t.tool" />
          </button>
          <button class="sp-tool" :class="{ on: tool.id === 'erase' }" aria-label="Eraser: tap a stroke" data-tip="Eraser: tap a stroke" @click="tool = ERASER">⌫</button>
          <button class="sp-btn" :disabled="!myStrokes.length" @click="undo">Undo</button>
          <button class="sp-btn" :disabled="!pageStrokes.length" @click="clearPage">Clear page</button>
          <span class="sp-sep" />
          <button class="sp-btn" :disabled="!view" aria-label="Zoom out" data-tip="Zoom out (−)" @click="zoomBy(1 / 1.5)">−</button>
          <button class="sp-btn sp-zoom" :disabled="!view" data-tip="Whole page (0)" aria-label="Whole page" @click="setView(null)">{{ Math.round((view?.z || 1) * 100) }}%</button>
          <button class="sp-btn" :disabled="(view?.z || 1) >= MAX_ZOOM" aria-label="Zoom in" data-tip="Zoom in (+). Pinch with two fingers, or ⌘/Ctrl + scroll" @click="zoomBy(1.5)">+</button>
        </template>
        <span class="sp-spacer" />
        <span v-if="sees" class="sp-sees" :class="{ warn: sees.warn }" :title="sees.title">{{ sees.text }}</span>
        <span v-if="error" class="sp-error" role="alert">{{ error }}</span>
        <span v-if="!embedded" class="sp-status"><span class="dot" /> Live to the class</span>
        <button v-if="doc" class="sp-btn danger" @click="endStage">Stop presenting</button>
      </template>
    </header>

    <main class="sp-main">
      <StageView :doc="doc" :page="page" :view="view" :strokes="pageStrokes" :live="drawing ? [drawing] : []" :empty-text="status === 'live' ? 'Open a PDF or a picture to show the class' : 'Enter the pairing code from the teacher console'">
        <template #overlay>
          <div
            class="sp-draw"
            :class="{ erase: tool.id === 'erase' }"
            @pointerdown="down"
            @pointermove="move"
            @pointerup="up"
            @pointercancel="up"
            @wheel.prevent="wheel"
          />
        </template>
      </StageView>
      <p v-if="busy" class="sp-busy">{{ busy }}</p>
    </main>
  </div>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import StageView from './StageView.vue'
import { MAX_ZOOM, STAGE_WS, applyStageFrame, classSees, emptyStage, pinchView, thinPoints, uploadBlob, zoomAbout } from '../../utils/stage.js'
import { loadPdfjs } from '../../utils/pdfjs.js'

const TOOLS = [
  { id: 'red', label: 'Red pen', tool: 'pen', color: '#d32f2f', width: 0.004 },
  { id: 'blue', label: 'Blue pen', tool: 'pen', color: '#1e5bd8', width: 0.004 },
  { id: 'black', label: 'Black pen', tool: 'pen', color: '#1d2420', width: 0.004 },
  { id: 'hl', label: 'Highlighter', tool: 'highlighter', color: '#ffd600', width: 0.02 },
]
const ERASER = { id: 'erase', label: 'Eraser' }

const props = defineProps({
  /** A pairing code to join with at once. */
  code: { type: String, default: '' },
  /** Inside the teacher console: no brand link, fills its box, not the window. */
  embedded: { type: Boolean, default: false },
  /** False while the console shows its tables (kept connected, keys ignored). */
  active: { type: Boolean, default: true },
  /**
   * The console: what the class was sent, as the service echoed it back to the
   * console ({doc, page}) — shown beside what is open here, with a warning
   * when they differ. Null on the stand-alone presenter page.
   */
  echo: { type: Object, default: null },
})
const emit = defineEmits(['status'])
const codeInput = ref(String(props.code || ''))
const status = ref('idle') // idle | connecting | live
watch(status, (s) => emit('status', s))
watch(() => props.code, (c) => {
  if (c && c !== code && status.value !== 'live') { codeInput.value = c; connect() }
})
const error = ref('')
const busy = ref('')
const state = ref(emptyStage())
const tool = ref(TOOLS[0])
const drawing = ref(null)
const mine = ref([]) // ids of strokes drawn here, newest last (for Undo)
let ws = null
let code = ''

const doc = computed(() => state.value.doc)
const page = computed(() => state.value.page || 1)
const pageStrokes = computed(() => state.value.strokes[String(page.value)] || [])
const myStrokes = computed(() => mine.value.filter((m) => m.page === page.value))
const view = computed(() => state.value.view || null)

function send(m) {
  if (ws && ws.readyState === WebSocket.OPEN) { ws.send(JSON.stringify(m)); return true }
  // don't drop it silently: say the class didn't get it
  showError('Not connected to the class: that change didn’t reach them. Join again with the code.')
  return false
}

// An error while live stays up a while, then clears (the next one replaces it).
let errorTimer = null
function showError(text) {
  error.value = text
  clearTimeout(errorTimer)
  if (status.value === 'live') errorTimer = setTimeout(() => { error.value = '' }, 12000)
}

// "Class sees …": the console's echo against what is open here. A difference
// is only a warning once it has lasted (the echo takes a moment to come back).
const sees = computed(() => classSees({ doc: doc.value, page: page.value }, props.echo, { settled: settled.value }))
const settled = ref(true)
let settleTimer = null
watch(() => [doc.value?.hash, page.value, props.echo?.doc?.hash, props.echo?.page], () => {
  settled.value = false
  clearTimeout(settleTimer)
  settleTimer = setTimeout(() => { settled.value = true }, 3000)
})

function connect() {
  code = codeInput.value.trim()
  error.value = ''
  status.value = 'connecting'
  ws = new WebSocket(STAGE_WS)
  ws.onopen = () => ws.send(JSON.stringify({ t: 'hello', stage_code: code }))
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data)
    if (m.t === 'stage_welcome') { status.value = 'live'; state.value = applyStageFrame(state.value, m) }
    else if (m.t === 'ping') send({ t: 'pong' })
    else if (m.t === 'error') {
      if (status.value !== 'live') { error.value = m.msg || m.code; status.value = 'idle' }
      else { console.warn('[stage]', m.code, m.msg); showError(`The class service said no: ${m.msg || m.code}`) }
    } else state.value = applyStageFrame(state.value, m)
  }
  ws.onclose = () => {
    if (status.value === 'live') { status.value = 'idle'; error.value = 'Disconnected — join again with the code.' }
    else if (status.value === 'connecting') { status.value = 'idle'; error.value = error.value || 'Couldn’t reach the class service — try again.' }
  }
}

// Our own frames come back as broadcasts? No — the service doesn't echo to the
// presenter, so apply each change locally as we send it.
function local(m) {
  if (m.t === 'stage_doc') state.value = { ...state.value, doc: m.doc, page: m.page, view: null }
  else if (m.t === 'stage_page') state.value = applyStageFrame(state.value, { t: 'stage_ev', kind: 'page', page: m.page })
  else if (m.t === 'stage_stroke') state.value = applyStageFrame(state.value, { t: 'stage_ev', kind: 'stroke', page: m.page, stroke: m.stroke })
  else if (m.t === 'stage_erase') state.value = applyStageFrame(state.value, { t: 'stage_ev', kind: 'erase', page: m.page, ids: m.ids })
  else if (m.t === 'stage_clear') state.value = applyStageFrame(state.value, { t: 'stage_ev', kind: 'clear', page: m.page })
  else if (m.t === 'stage_view') state.value = applyStageFrame(state.value, { t: 'stage_ev', kind: 'view', view: m.view })
  else if (m.t === 'stage_end') state.value = { ...emptyStage(), presenter: true }
}
const act = (m) => { send(m); local(m) }

async function openFile(e) {
  const file = e.target.files?.[0]
  e.target.value = ''
  if (!file) return
  busy.value = `Sending “${file.name}” to the class…`
  try {
    const hash = await uploadBlob(code, file)
    let pages = 1
    const kind = file.type === 'application/pdf' || /\.pdf$/i.test(file.name) ? 'pdf' : 'image'
    if (kind === 'pdf') {
      const pdfjs = await loadPdfjs()
      const pdf = await pdfjs.getDocument({ data: await file.arrayBuffer() }).promise
      pages = pdf.numPages
    }
    act({ t: 'stage_doc', doc: { hash, kind, name: file.name.replace(/\.[^.]+$/, ''), pages }, page: 1 })
    mine.value = []
  } catch (err) {
    console.warn('[stage] open', err)
    showError(`Couldn’t send “${file.name}”: ${err?.message || err}`)
  } finally {
    busy.value = ''
  }
}

function goto(p) {
  if (!doc.value) return
  act({ t: 'stage_page', page: Math.min(Math.max(1, p), doc.value.pages) })
}

// ── zoom: shown here at once, sent to the class ~20 times a second ─────
let viewTimer = null
let viewSentAt = 0
function setView(v) {
  state.value = { ...state.value, view: v }
  const flush = () => { viewTimer = null; viewSentAt = Date.now(); send({ t: 'stage_view', view: state.value.view }) }
  clearTimeout(viewTimer)
  const wait = 50 - (Date.now() - viewSentAt)
  if (wait <= 0) flush()
  else viewTimer = setTimeout(flush, wait)
}
function zoomBy(f, at = [0.5, 0.5]) {
  if (doc.value) setView(zoomAbout(view.value, (view.value?.z || 1) * f, at))
}
function boxAt(e) {
  // box-relative 0–1 within the visible page (the untransformed frame)
  const r = target?.closest('.sv-page')?.getBoundingClientRect() || e.currentTarget.closest('.sv-page').getBoundingClientRect()
  return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height]
}
function wheel(e) {
  if (!doc.value) return
  if (e.ctrlKey || e.metaKey) {
    // trackpad pinch arrives as ctrl + wheel
    // (a mouse notch is ~100px of delta: capped so one notch is ~1.6×)
    zoomBy(Math.exp(Math.max(-50, Math.min(50, -e.deltaY)) * 0.01), boxAt(e))
  } else if (view.value) {
    const r = e.currentTarget.closest('.sv-page').getBoundingClientRect()
    const z = view.value.z
    setView(pinchView(view.value, z, [0.5, 0.5], [0.5 - e.deltaX / r.width, 0.5 - e.deltaY / r.height]))
  }
}

// ── pointers: draw with a mouse, the Pencil, or a finger. Two fingers pinch
// and pan; once a Pencil has drawn, one finger pans too (the Pencil draws). ──
let target = null
let penSeen = false
const touches = new Map() // pointerId → latest event, for fingers
let gesture = null // { view0, from, d0 }
function rel(e) {
  const r = target.getBoundingClientRect()
  return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height]
}
function fingerState() {
  const pts = [...touches.values()].map(boxAt)
  const mid = [0, 1].map((i) => pts.reduce((s, p) => s + p[i], 0) / pts.length)
  const d = pts.length > 1 ? Math.hypot(pts[0][0] - pts[1][0], pts[0][1] - pts[1][1]) : 0
  return { mid, d }
}
function startGesture() {
  const { mid, d } = fingerState()
  gesture = { view0: view.value, from: mid, d0: d }
}
function down(e) {
  if (!doc.value) return
  target = e.currentTarget
  target.setPointerCapture(e.pointerId)
  if (e.pointerType === 'pen') penSeen = true
  if (e.pointerType === 'touch') {
    touches.set(e.pointerId, e)
    if (touches.size >= 2 || penSeen) {
      drawing.value = null // a second finger turns a stroke into a pinch
      startGesture()
      return
    }
  }
  if (tool.value.id === 'erase') { eraseAt(rel(e)); return }
  const t = tool.value
  // the same thickness on screen at any zoom
  const width = Math.round((t.width / (view.value?.z || 1)) * 100000) / 100000
  drawing.value = { id: `s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, tool: t.tool, color: t.color, width, points: [rel(e)] }
}
function move(e) {
  if (!target) return
  if (e.pointerType === 'touch' && touches.has(e.pointerId)) {
    touches.set(e.pointerId, e)
    if (gesture) {
      const { mid, d } = fingerState()
      const z0 = gesture.view0?.z || 1
      const z = gesture.d0 && d ? z0 * (d / gesture.d0) : z0
      setView(pinchView(gesture.view0, z, gesture.from, mid))
      return
    }
  }
  if (tool.value.id === 'erase') { if (e.buttons) eraseAt(rel(e)); return }
  if (!drawing.value) return
  // coalesced events give the Pencil's full 240 Hz path
  const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [e]
  drawing.value = { ...drawing.value, points: [...drawing.value.points, ...evs.map(rel)] }
}
function up(e) {
  if (e && e.pointerType === 'touch') {
    touches.delete(e.pointerId)
    if (gesture) {
      // lifting one of two fingers: carry on panning with the other
      if (touches.size) startGesture()
      else { gesture = null; target = null }
      return
    }
  }
  target = null
  const s = drawing.value
  drawing.value = null
  if (!s) return
  const stroke = { ...s, points: thinPoints(s.points).map(([x, y]) => [Math.round(x * 1000) / 1000, Math.round(y * 1000) / 1000]) }
  act({ t: 'stage_stroke', page: page.value, stroke })
  mine.value = [...mine.value, { id: stroke.id, page: page.value }]
}
function eraseAt([x, y]) {
  const near = pageStrokes.value.filter((s) => s.points.some(([px, py]) => Math.hypot(px - x, py - y) < Math.max(0.012, s.width)))
  if (near.length) act({ t: 'stage_erase', page: page.value, ids: near.map((s) => s.id) })
}
function undo() {
  const last = myStrokes.value[myStrokes.value.length - 1]
  if (!last) return
  act({ t: 'stage_erase', page: page.value, ids: [last.id] })
  mine.value = mine.value.filter((m) => m.id !== last.id)
}
function clearPage() { act({ t: 'stage_clear', page: page.value }) }
function endStage() { act({ t: 'stage_end' }) }

function onKey(e) {
  if (!props.active || !doc.value || ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) return
  if (e.key === 'ArrowRight' || e.key === 'PageDown' || e.key === ' ') { goto(page.value + 1); e.preventDefault() }
  if (e.key === 'ArrowLeft' || e.key === 'PageUp') { goto(page.value - 1); e.preventDefault() }
  if ((e.metaKey || e.ctrlKey) && e.key === 'z') { undo(); e.preventDefault() }
  if (e.key === '+' || e.key === '=') { zoomBy(1.5); e.preventDefault() }
  if (e.key === '-' || e.key === '_') { zoomBy(1 / 1.5); e.preventDefault() }
  if (e.key === '0') { setView(null); e.preventDefault() }
}
onMounted(() => {
  window.addEventListener('keydown', onKey)
  if (codeInput.value.trim().length === 6) connect()
})
onBeforeUnmount(() => { window.removeEventListener('keydown', onKey); clearTimeout(errorTimer); clearTimeout(settleTimer); ws?.close() })
</script>

<style scoped>
.sp-page { height: 100vh; display: flex; flex-direction: column; background: #2b332e; }
.sp-page.embedded { height: 100%; }
.sp-bar { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding: 10px 16px; background: #fff; border-bottom: 1px solid #dfe3dd; }
.sp-brand { font-weight: 800; color: #2a6b47; text-decoration: none; margin-right: 8px; }
.sp-join { display: flex; align-items: center; gap: 8px; }
/* six digits plus their letter-spacing, inside the padding (8ch clipped the last digit) */
.sp-join input { font: inherit; font-size: 20px; letter-spacing: 0.2em; font-variant-numeric: tabular-nums; box-sizing: content-box; width: calc(6ch + 1.4em); padding: 6px 10px; border: 1px solid #c9d0ca; border-radius: 8px; }
.sp-btn, .sp-tool { font: inherit; font-size: 15px; font-weight: 600; padding: 7px 14px; border-radius: 8px; border: 1px solid #dfe3dd; background: #fff; cursor: pointer; }
.sp-btn.primary { background: #1f7a4f; border-color: #1f7a4f; color: #fff; }
.sp-btn.danger { color: #b3261e; border-color: #f0b4ae; background: #fff6f5; }
.sp-btn:disabled { opacity: 0.45; cursor: default; }
.sp-file input { display: none; }
.sp-zoom { min-width: 6ch; font-variant-numeric: tabular-nums; }
.sp-pageno { font-variant-numeric: tabular-nums; font-weight: 700; min-width: 5ch; text-align: center; }
.sp-sep { width: 1px; height: 26px; background: #dfe3dd; margin: 0 4px; }
.sp-tool { padding: 6px 9px; }
.sp-tool.on { box-shadow: 0 0 0 3px #1f7a4f; }
.sp-tool .sw { display: inline-block; width: 22px; height: 6px; border-radius: 3px; background: var(--c); vertical-align: middle; }
.sp-tool .sw.highlighter { height: 12px; opacity: 0.6; border-radius: 2px; }
.sp-spacer { flex: 1; }
.sp-status { display: inline-flex; align-items: center; gap: 6px; font-weight: 700; color: #b3261e; }
.sp-status .dot { width: 10px; height: 10px; border-radius: 50%; background: #e53935; }
.sp-error { color: #b3261e; font-weight: 600; }
.sp-sees { font-size: 14px; color: #2a6b47; background: #e8f4ec; border-radius: 999px; padding: 4px 12px; white-space: nowrap; max-width: 40ch; overflow: hidden; text-overflow: ellipsis; }
.sp-sees.warn { color: #7a4b00; background: #fff1d6; font-weight: 700; }
.sp-main { flex: 1; min-height: 0; padding: 14px; box-sizing: border-box; position: relative; display: flex; flex-direction: column; }
.sp-draw { position: absolute; inset: 0; touch-action: none; cursor: crosshair; }
.sp-draw.erase { cursor: cell; }
.sp-busy { position: absolute; left: 50%; top: 16px; transform: translateX(-50%); background: #1d2420; color: #fff; padding: 6px 14px; border-radius: 8px; }
</style>

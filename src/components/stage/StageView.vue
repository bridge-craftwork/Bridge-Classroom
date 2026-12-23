<template>
  <!-- One page of what the teacher is presenting, with the ink over it, fitted
       to the space available. Drawn here (pdf.js / an <img> + SVG), not video. -->
  <div ref="box" class="sv-box">
    <div v-if="doc" class="sv-page" :style="pageStyle">
     <div class="sv-content" :class="{ smooth }" :style="contentStyle">
      <canvas v-if="doc.kind === 'pdf'" ref="canvas" class="sv-canvas" />
      <img v-else :src="blobUrl(doc.hash)" class="sv-canvas" alt="" @load="onImage" />
      <svg class="sv-ink" :viewBox="`0 0 ${W} ${H}`" preserveAspectRatio="none">
        <template v-for="s in allStrokes" :key="s.id">
        <path v-if="hasPressure(s)" :d="strokeOutline(s.points, W, H)" :fill="s.color" />
        <path
          v-else
          :d="strokePath(s.points, W, H)"
          :stroke="s.color"
          :stroke-width="s.width * W"
          :stroke-opacity="s.tool === 'highlighter' ? 0.38 : 1"
          :stroke-linecap="s.tool === 'highlighter' ? 'butt' : 'round'"
          stroke-linejoin="round"
          fill="none"
        />
        </template>
      </svg>
      <slot name="overlay" :w="W" :h="H" />
     </div>
    </div>
    <div v-else class="sv-empty">{{ emptyText }}</div>
    <div v-if="error" class="sv-error">{{ error }}</div>
  </div>
</template>

<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { loadPdfjs } from '../../utils/pdfjs.js'
import { blobUrl, hasPressure, regionOf, strokeOutline, strokePath } from '../../utils/stage.js'

const props = defineProps({
  doc: { type: Object, default: null }, // { hash, kind, name, pages }
  page: { type: Number, default: 1 },
  strokes: { type: Array, default: () => [] }, // this page's strokes
  live: { type: Array, default: () => [] }, // strokes being drawn (presenter)
  emptyText: { type: String, default: 'Nothing on screen yet' },
  // The presenter's view: the region { cx, cy, w, h } of the page they can see
  // (page-relative centre and size), or { z, cx, cy } (a page-shaped region
  // 1/z across), or null = whole page.
  view: { type: Object, default: null },
  // Ease between zoom updates (viewers, who get them ~20 a second).
  smooth: { type: Boolean, default: false },
})
const emit = defineEmits(['size'])

// The SVG's user space: 1000 wide, height by the page's aspect.
const W = 1000
const aspect = ref(11 / 8.5) // height / width until the page tells us
const H = computed(() => Math.round(W * aspect.value))

const box = ref(null)
const canvas = ref(null)
const fit = ref({ w: 0, h: 0 })
const error = ref('')
const allStrokes = computed(() => [...props.strokes, ...props.live])

// The region on show, page-relative: the presenter's, or the whole page.
const region = computed(() => regionOf(props.view))
const pageStyle = computed(() => ({ width: `${fit.value.w}px`, height: `${fit.value.h}px` }))

// The frame is shaped like the region (a landscape iPad's view is landscape)
// and the page's content is scaled and moved behind it, so page-relative
// coordinates stay page-relative at any zoom.
const zoom = computed(() => 1 / region.value.w) // displayed page width ÷ frame width
const contentStyle = computed(() => {
  const r = region.value
  const fw = fit.value.w
  // The content is the whole page at the frame's width (so the page keeps
  // its own shape whatever shape the frame is), scaled and moved behind it.
  const size = { width: `${fw}px`, height: `${fw * aspect.value}px` }
  if (r.w >= 1 && r.h >= 1) return size
  const pw = fw * zoom.value // the page's width as displayed
  const ph = pw * aspect.value
  return { ...size, transform: `translate(${-(r.cx - r.w / 2) * pw}px, ${-(r.cy - r.h / 2) * ph}px) scale(${zoom.value})` }
})

function layout() {
  const el = box.value
  if (!el) return
  const r = region.value
  const shape = (aspect.value * r.h) / r.w // the frame's height ÷ width
  const bw = el.clientWidth
  const bh = el.clientHeight || bw * shape
  const w = Math.min(bw, bh / shape)
  fit.value = { w: Math.floor(w), h: Math.floor(w * shape) }
  emit('size', fit.value)
}
watch(() => region.value.h / region.value.w, () => layout())

// ── PDF (pdf.js, loaded on first use) ─────────────────────────────────
async function pdfDoc(hash) {
  if (!SHARED.has(hash)) {
    const loading = loadPdfjs().then((p) => p.getDocument({ url: blobUrl(hash) }).promise)
    // A failed load isn't kept: the next page turn (or resize) tries again.
    loading.catch(() => { if (SHARED.get(hash) === loading) SHARED.delete(hash) })
    SHARED.set(hash, loading)
  }
  return SHARED.get(hash)
}

const renderTask = shallowRef(null)
let renderSeq = 0
async function renderPdf() {
  if (!props.doc || props.doc.kind !== 'pdf') return
  const seq = ++renderSeq
  try {
    const pdf = await pdfDoc(props.doc.hash)
    const pg = await pdf.getPage(Math.min(Math.max(1, props.page), pdf.numPages))
    // A newer render (the page turned again) owns the shape now: a slower,
    // older page must not set its aspect over it (a landscape page drawn into
    // a portrait box came out squeezed).
    if (seq !== renderSeq) return
    const base = pg.getViewport({ scale: 1 })
    aspect.value = base.height / base.width
    await nextTick()
    layout()
    if (seq !== renderSeq || !canvas.value || !fit.value.w) return
    const dpr = window.devicePixelRatio || 1
    // Sharp when zoomed: render at the zoom too, within ~16M pixels (Safari's canvas cap).
    const want = (fit.value.w * dpr * zoom.value) / base.width
    const cap = Math.sqrt(16e6 / (base.width * base.height))
    const vp = pg.getViewport({ scale: Math.min(want, cap) })
    const c = canvas.value
    c.width = Math.floor(vp.width)
    c.height = Math.floor(vp.height)
    renderTask.value?.cancel?.()
    const task = pg.render({ canvasContext: c.getContext('2d'), viewport: vp })
    renderTask.value = task
    await task.promise
    error.value = ''
    retries = 0
  } catch (e) {
    if (e?.name === 'RenderingCancelledException') return
    console.warn('[stage] page', e)
    error.value = 'Couldn’t show this page.'
    // try again a few times (a slow upload, a dropped connection)
    if (retries < 3 && seq === renderSeq) {
      retries++
      clearTimeout(retryTimer)
      retryTimer = setTimeout(() => { if (seq === renderSeq) renderPdf() }, 3000 * retries)
    }
  }
}
let retries = 0
let retryTimer = null

function onImage(e) {
  const img = e.target
  if (img.naturalWidth) aspect.value = img.naturalHeight / img.naturalWidth
  nextTick(layout)
}

let ro = null
onMounted(() => {
  ro = new ResizeObserver(() => { layout(); renderPdf() })
  if (box.value) ro.observe(box.value)
  layout()
  renderPdf()
})
onBeforeUnmount(() => { ro?.disconnect(); renderTask.value?.cancel?.(); clearTimeout(retryTimer) })
watch(() => [props.doc?.hash, props.page], () => { retries = 0; renderPdf() })
// re-render, sharp, for a new zoom or frame (a turned iPad reshapes it) once it settles
let zoomTimer = null
watch([zoom, () => fit.value.w], () => { clearTimeout(zoomTimer); zoomTimer = setTimeout(renderPdf, 180) })
</script>

<script>
// pdf.js documents, shared by every StageView on the page (the console preview and the main view).
const SHARED = new Map()
</script>

<style scoped>
.sv-box { position: relative; width: 100%; height: 100%; flex: 1 1 auto; min-height: 0; display: grid; place-items: center; overflow: hidden; } /* parents: a flex column with a height */
.sv-page { position: relative; background: #fff; box-shadow: 0 2px 12px rgb(0 0 0 / 0.25); overflow: hidden; }
.sv-content { position: absolute; left: 0; top: 0; transform-origin: 0 0; }
.sv-content.smooth { transition: transform 90ms linear; }
.sv-canvas { position: absolute; inset: 0; width: 100%; height: 100%; display: block; }
.sv-ink { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; }
.sv-empty { color: #6b7570; font-size: 18px; }
.sv-error { position: absolute; bottom: 8px; left: 8px; background: #fde2df; color: #a32018; padding: 4px 10px; border-radius: 6px; font-size: 14px; }
</style>

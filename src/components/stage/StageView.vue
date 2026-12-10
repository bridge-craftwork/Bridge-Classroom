<template>
  <!-- One page of what the teacher is presenting, with the ink over it, fitted
       to the space available. Drawn here (pdf.js / an <img> + SVG), not video. -->
  <div ref="box" class="sv-box">
    <div v-if="doc" class="sv-page" :style="pageStyle">
      <canvas v-if="doc.kind === 'pdf'" ref="canvas" class="sv-canvas" />
      <img v-else :src="blobUrl(doc.hash)" class="sv-canvas" alt="" @load="onImage" />
      <svg class="sv-ink" :viewBox="`0 0 ${W} ${H}`" preserveAspectRatio="none">
        <path
          v-for="s in allStrokes"
          :key="s.id"
          :d="strokePath(s.points, W, H)"
          :stroke="s.color"
          :stroke-width="s.width * W"
          :stroke-opacity="s.tool === 'highlighter' ? 0.38 : 1"
          :stroke-linecap="s.tool === 'highlighter' ? 'butt' : 'round'"
          stroke-linejoin="round"
          fill="none"
        />
      </svg>
      <slot name="overlay" :w="W" :h="H" />
    </div>
    <div v-else class="sv-empty">{{ emptyText }}</div>
    <div v-if="error" class="sv-error">{{ error }}</div>
  </div>
</template>

<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { blobUrl, strokePath } from '../../utils/stage.js'

const props = defineProps({
  doc: { type: Object, default: null }, // { hash, kind, name, pages }
  page: { type: Number, default: 1 },
  strokes: { type: Array, default: () => [] }, // this page's strokes
  live: { type: Array, default: () => [] }, // strokes being drawn (presenter)
  emptyText: { type: String, default: 'Nothing on screen yet' },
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

const pageStyle = computed(() => ({ width: `${fit.value.w}px`, height: `${fit.value.h}px` }))

function layout() {
  const el = box.value
  if (!el) return
  const bw = el.clientWidth
  const bh = el.clientHeight || bw * aspect.value
  const w = Math.min(bw, bh / aspect.value)
  fit.value = { w: Math.floor(w), h: Math.floor(w * aspect.value) }
  emit('size', fit.value)
}

// ── PDF (pdf.js, loaded on first use) ─────────────────────────────────
let pdfjs = null
async function lib() {
  if (!pdfjs) {
    pdfjs = await import('pdfjs-dist')
    pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url).toString()
  }
  return pdfjs
}
async function pdfDoc(hash) {
  if (!SHARED.has(hash)) SHARED.set(hash, lib().then((p) => p.getDocument({ url: blobUrl(hash) }).promise))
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
    const base = pg.getViewport({ scale: 1 })
    aspect.value = base.height / base.width
    await nextTick()
    layout()
    if (seq !== renderSeq || !canvas.value || !fit.value.w) return
    const dpr = window.devicePixelRatio || 1
    const vp = pg.getViewport({ scale: (fit.value.w * dpr) / base.width })
    const c = canvas.value
    c.width = Math.floor(vp.width)
    c.height = Math.floor(vp.height)
    renderTask.value?.cancel?.()
    const task = pg.render({ canvasContext: c.getContext('2d'), viewport: vp })
    renderTask.value = task
    await task.promise
    error.value = ''
  } catch (e) {
    if (e?.name !== 'RenderingCancelledException') error.value = 'Couldn’t show this page.'
  }
}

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
onBeforeUnmount(() => { ro?.disconnect(); renderTask.value?.cancel?.() })
watch(() => [props.doc?.hash, props.page], () => renderPdf())
</script>

<script>
// pdf.js documents, shared by every StageView on the page (the console preview and the main view).
const SHARED = new Map()
</script>

<style scoped>
.sv-box { position: relative; width: 100%; height: 100%; flex: 1 1 auto; min-height: 0; display: grid; place-items: center; overflow: hidden; } /* parents: a flex column with a height */
.sv-page { position: relative; background: #fff; box-shadow: 0 2px 12px rgb(0 0 0 / 0.25); }
.sv-canvas { position: absolute; inset: 0; width: 100%; height: 100%; display: block; }
.sv-ink { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; }
.sv-empty { color: #6b7570; font-size: 18px; }
.sv-error { position: absolute; bottom: 8px; left: 8px; background: #fde2df; color: #a32018; padding: 4px 10px; border-radius: 6px; font-size: 14px; }
</style>

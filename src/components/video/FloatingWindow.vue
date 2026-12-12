<!--
  A draggable, resizable picture-in-picture window that floats over the page
  (the class video's cameras). Position and size are remembered per viewer.
  From bridge-craftwork/zoom-sdk-trial.
-->
<template>
  <div
    ref="win"
    class="fw"
    :class="{ 'fw-collapsed': collapsed, 'fw-dragging': dragging }"
    :style="{ left: pos.x + 'px', top: pos.y + 'px', width: size.w + 'px', height: collapsed ? 'auto' : size.h + 'px' }"
  >
    <div class="fw-bar" @pointerdown="startDrag">
      <span class="fw-title">{{ title }}</span>
      <span class="fw-actions">
        <slot name="actions" />
        <button class="fw-icon" :title="collapsed ? 'Show the video window' : 'Hide the video window (the video keeps running)'" @pointerdown.stop @click="collapsed = !collapsed">
          {{ collapsed ? 'Show' : 'Hide' }}
        </button>
      </span>
    </div>
    <div v-show="!collapsed" class="fw-body">
      <slot />
    </div>
  </div>
</template>

<script setup>
import { ref, reactive, onMounted, onBeforeUnmount, watch } from 'vue'

const props = defineProps({
  title: { type: String, default: 'Camera' },
  storageKey: { type: String, default: 'floating-window' }
})
const emit = defineEmits(['dragging'])

const win = ref(null)
const collapsed = ref(false)
const dragging = ref(false)
const pos = reactive({ x: window.innerWidth - 360, y: window.innerHeight - 260 })
const size = reactive({ w: 320, h: 220 })

try {
  const saved = JSON.parse(localStorage.getItem(props.storageKey) || 'null')
  if (saved) { Object.assign(pos, saved.pos); Object.assign(size, saved.size) }
} catch { /* storage unavailable */ }

function clamp() {
  pos.x = Math.min(Math.max(0, pos.x), window.innerWidth - 80)
  pos.y = Math.min(Math.max(0, pos.y), window.innerHeight - 32)
}
function save() {
  try { localStorage.setItem(props.storageKey, JSON.stringify({ pos, size })) } catch { /* storage unavailable */ }
}

let start = null
function startDrag(e) {
  if (e.button !== 0) return
  start = { px: e.clientX, py: e.clientY, x: pos.x, y: pos.y }
  dragging.value = true
  emit('dragging', true)
  e.currentTarget.setPointerCapture(e.pointerId)
  e.currentTarget.addEventListener('pointermove', onDrag)
  e.currentTarget.addEventListener('pointerup', endDrag, { once: true })
}
function onDrag(e) {
  pos.x = start.x + e.clientX - start.px
  pos.y = start.y + e.clientY - start.py
  clamp()
}
function endDrag(e) {
  e.currentTarget.removeEventListener('pointermove', onDrag)
  dragging.value = false
  emit('dragging', false)
  save()
}

// CSS `resize: both` handles the resize grip; observe it to persist the size.
let ro
onMounted(() => {
  clamp()
  ro = new ResizeObserver(() => {
    // Skip while hidden (v-show → 0×0) or collapsed, or we'd persist a bogus size.
    if (collapsed.value || !win.value || !win.value.offsetWidth) return
    size.w = win.value.offsetWidth
    size.h = win.value.offsetHeight
  })
  ro.observe(win.value)
  window.addEventListener('resize', clamp)
})
watch(size, save)
onBeforeUnmount(() => { ro?.disconnect(); window.removeEventListener('resize', clamp) })
</script>

<style scoped>
.fw {
  position: fixed;
  z-index: 1000;
  min-width: 180px;
  min-height: 120px;
  display: flex;
  flex-direction: column;
  background: #111;
  border-radius: 10px;
  box-shadow: 0 8px 28px rgba(0, 0, 0, 0.35);
  overflow: hidden;
  resize: both;
}
.fw-collapsed { resize: none; min-height: 0; }
.fw-bar {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding: 4px 6px 4px 10px;
  background: #1f2937;
  color: #e5e7eb;
  font: 600 12px/1.4 system-ui, sans-serif;
  cursor: grab;
  user-select: none;
  touch-action: none;
}
.fw-dragging .fw-bar { cursor: grabbing; }
.fw-actions { display: flex; gap: 4px; }
.fw-actions :deep(button), .fw-icon {
  background: #374151;
  color: #f9fafb;
  border: 0;
  border-radius: 5px;
  padding: 2px 7px;
  font: inherit;
  cursor: pointer;
}
.fw-actions :deep(button.off) { background: #b91c1c; }
.fw-actions :deep(button.on) { background: #2563eb; }
.fw-body { flex: 1 1 auto; min-height: 0; position: relative; overflow: hidden; display: flex; flex-direction: column; }
</style>

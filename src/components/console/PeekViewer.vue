<template>
  <!-- 📸 A student's screen, as their own browser drew it (usePeek). -->
  <div v-if="peekView.open && !peekView.win" class="pv-backdrop" @click.self="close">
    <div class="pv-card" role="dialog" :aria-label="`${peekView.name}’s screen`">
      <header class="pv-head">
        <h3>📸 {{ peekView.name }}’s screen</h3>
        <span v-if="peekView.shot" class="pv-meta">{{ meta }}</span>
        <span class="pv-spacer" />
        <button v-if="peekView.shot" class="pv-btn" @click="save">Save</button>
        <button class="pv-btn" :disabled="peekView.waiting" @click="again">Take another</button>
        <button class="pv-btn" @click="close">Close</button>
      </header>
      <div class="pv-body">
        <p v-if="peekView.waiting" class="pv-wait">Waiting for {{ peekView.name }}’s picture…</p>
        <p v-else-if="peekView.error" class="pv-error">{{ peekView.error }}</p>
        <img
          v-if="peekView.shot"
          class="pv-img"
          :class="{ stale: peekView.waiting }"
          :src="peekView.shot.image"
          :style="{ aspectRatio: `${peekView.shot.w || 16} / ${peekView.shot.h || 9}` }"
          :alt="`${peekView.name}’s screen`"
        />
      </div>
      <p class="pv-note">Their own window, at their window’s size. Video and some drawings can show blank.</p>
    </div>
  </div>
</template>

<script setup>
import { computed, watch } from 'vue'
import { usePeek } from '../../composables/usePeek.js'
import { describeWindow, shotFileName } from '../../utils/peek.js'
import { renderPeekWindow } from '../../utils/peekWindow.js'

const { peekView, again, close } = usePeek()

const meta = computed(() => {
  const s = peekView.shot
  if (!s) return ''
  const time = new Date(s.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' })
  return [describeWindow(s), time].filter(Boolean).join(' · ')
})

// the picture in its own window (when the browser let the console open one)
watch(() => [peekView.win, peekView.open, peekView.waiting, peekView.error, peekView.shot, peekView.name], () => {
  if (!peekView.open || !peekView.win) return
  renderPeekWindow(peekView.win, {
    view: peekView,
    meta: meta.value,
    fileName: peekView.shot ? shotFileName(peekView.name, new Date(peekView.shot.at)) : '',
    again,
  })
}, { flush: 'post' })

function save() {
  const s = peekView.shot
  if (!s) return
  const a = document.createElement('a')
  a.href = s.image
  a.download = shotFileName(peekView.name, new Date(s.at))
  document.body.appendChild(a)
  a.click()
  a.remove()
}
</script>

<style scoped>
.pv-backdrop { position: fixed; inset: 0; z-index: 4000; background: rgb(0 0 0 / 0.55); display: flex; align-items: center; justify-content: center; padding: 20px; box-sizing: border-box; }
.pv-card { background: #fff; border-radius: 12px; box-shadow: 0 12px 40px rgb(0 0 0 / 0.4); display: flex; flex-direction: column; max-width: 100%; max-height: 100%; min-width: min(420px, 100%); overflow: hidden; font-family: system-ui, sans-serif; color: #1d2a23; }
.pv-head { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding: 10px 14px; border-bottom: 1px solid #e3e7e3; }
.pv-head h3 { margin: 0; font-size: 18px; }
.pv-meta { color: #55625a; font-size: 14px; }
.pv-spacer { flex: 1; }
.pv-btn { font: inherit; font-size: 14px; font-weight: 600; padding: 6px 12px; border-radius: 8px; border: 1px solid #d5dbd6; background: #fff; cursor: pointer; }
.pv-btn:disabled { opacity: 0.5; cursor: default; }
.pv-body { position: relative; flex: 1 1 auto; min-height: 120px; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px; padding: 12px; overflow: auto; background: #eef1ee; }
.pv-img { display: block; max-width: calc(100vw - 80px); max-height: calc(100vh - 190px); width: auto; height: auto; object-fit: contain; border: 1px solid #c9d0ca; background: #fff; }
.pv-img.stale { opacity: 0.4; }
.pv-wait { margin: 0; font-size: 16px; color: #2a6b47; font-weight: 600; }
.pv-error { margin: 0; max-width: 520px; padding: 8px 12px; border-radius: 8px; background: #fde8e8; color: #8b1c1c; }
.pv-note { margin: 0; padding: 6px 14px 10px; font-size: 13px; color: #6b7570; }
</style>

<template>
  <!-- The table the teacher featured, for a student at another table: its
       live play, read-only, with the hands the teacher shows face up. -->
  <div ref="box" class="ft-box" :style="{ height: boxH }">
    <p v-if="!featured.table" class="ft-wait">Waiting for the featured table…</p>
    <BridgeScene v-else :scene="scene" :layout="layout" :width="size.w" :height="size.h" />
  </div>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { BridgeScene } from '@bridge-craftwork/bridge-components/vue'
import '@bridge-craftwork/bridge-components/css'
import { useStage } from '../../composables/useStage.js'
import { featuredScene } from '../../utils/featuredTable.js'
import { tableName } from '../../utils/consoleScene.js'

const { stage, featured } = useStage()
const scene = computed(() => featuredScene(featured.value, stage.value.feature?.show || [], tableName(featured.value.table)))

// the table fills the window below the bar, like the student's own table
const box = ref(null)
const size = ref({ w: 1600, h: 900 })
const boxH = ref('100vh')
const layout = computed(() => {
  const r = size.value.w / Math.max(1, size.value.h)
  return r >= 1.62 ? 'wide' : r >= 1.1 ? 'standard' : 'tall'
})
function measure() {
  const el = box.value
  if (!el || !el.clientWidth) return
  const top = Math.max(0, el.getBoundingClientRect().top + window.scrollY)
  const h = Math.max(360, window.innerHeight - top)
  const w = Math.floor(el.clientWidth)
  if (boxH.value === `${h}px` && size.value.w === w) return
  boxH.value = `${h}px`
  size.value = { w, h }
}
let ro = null
onMounted(() => {
  measure()
  ro = new ResizeObserver(measure)
  ro.observe(box.value)
  ro.observe(document.body) // moved down by something above it, not resized
  window.addEventListener('resize', measure)
})
onBeforeUnmount(() => {
  ro?.disconnect()
  window.removeEventListener('resize', measure)
})
</script>

<style scoped>
.ft-box { position: relative; width: 100%; overflow: hidden; background: #1f3b2d; display: flex; justify-content: center; }
.ft-wait { margin: auto; color: #fff; font-size: 18px; }
</style>

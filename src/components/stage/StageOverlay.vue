<template>
  <!-- A student's class page: the teacher's screen when something is being
       presented, their table otherwise — one page that switches, instead of
       Zoom screen share in one window and the table in another. -->
  <div class="so-wrap">
    <div v-if="live" class="so-bar" role="tablist" aria-label="What to show">
      <button role="tab" :aria-selected="view === 'stage'" :class="{ on: view === 'stage' }" @click="view = 'stage'">
        <span class="so-dot" :class="{ off: !stage.presenter }"></span> Teacher’s screen
      </button>
      <button role="tab" :aria-selected="view === 'table'" :class="{ on: view === 'table' }" @click="view = 'table'">My table</button>
      <span class="so-name">{{ stage.doc?.name }}<template v-if="stage.doc && stage.doc.pages > 1"> · page {{ stage.page }} of {{ stage.doc.pages }}</template></span>
    </div>
    <div v-show="live && view === 'stage'" class="so-stage">
      <StageView :doc="stage.doc" :page="stage.page" :view="stage.view" smooth :strokes="stage.strokes[String(stage.page)] || []" />
    </div>
    <div v-show="!live || view === 'table'" class="so-table">
      <slot />
    </div>
  </div>
</template>

<script setup>
import { computed, ref, watch } from 'vue'
import { useStage } from '../../composables/useStage.js'
import StageView from './StageView.vue'

const { stage } = useStage()
const live = computed(() => !!stage.value.doc)
// The console's Present | Tables switch sends everyone one way or the other;
// a student can still peek at the other (finishing a hand while listening).
const view = ref(stage.value.focus === 'present' ? 'stage' : 'table')
watch(() => stage.value.focus, (f) => { view.value = f === 'present' ? 'stage' : 'table' })
</script>

<style scoped>
.so-wrap { display: flex; flex-direction: column; min-height: 100%; }
.so-bar { display: flex; align-items: center; gap: 6px; padding: 8px 14px; background: #fff; border-bottom: 1px solid #dfe3dd; position: sticky; top: 0; z-index: 20; }
.so-bar button { font: inherit; font-size: 16px; font-weight: 700; padding: 8px 16px; border-radius: 10px; border: 1px solid #dfe3dd; background: #f4f5f2; color: #33403a; cursor: pointer; display: inline-flex; align-items: center; gap: 8px; }
.so-bar button.on { background: #1f7a4f; border-color: #1f7a4f; color: #fff; }
.so-dot { width: 10px; height: 10px; border-radius: 50%; background: #e53935; box-shadow: 0 0 0 2px rgb(255 255 255 / 0.6); }
.so-dot.off { background: #9aa39d; }
.so-name { margin-left: 10px; color: #5d6862; font-size: 15px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.so-stage { height: calc(100vh - 110px); min-height: 320px; padding: 12px; background: #2b332e; box-sizing: border-box; display: flex; flex-direction: column; }
.so-table { flex: 1; }
</style>

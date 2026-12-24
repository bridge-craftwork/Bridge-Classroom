<template>
  <!-- A student's class page: the teacher's lesson page, the teacher's shared
       window, or their own table — one page that switches, instead of Zoom in
       one window and the table in another. The class video itself is on the
       class page (TableLobbyView); this tells it where to draw the shared window. -->
  <div class="so-wrap">
    <div v-if="live" class="so-bar" role="tablist" aria-label="What to show">
      <button v-if="stage.doc || presenting" role="tab" :aria-selected="view === 'stage'" :class="{ on: view === 'stage' }" @click="view = 'stage'">
        <span class="so-dot" :class="{ off: !stage.presenter }"></span> Teacher’s screen
      </button>
      <button v-if="stage.video" role="tab" :aria-selected="view === 'screen'" :class="{ on: view === 'screen' }" @click="view = 'screen'">
        🖥 Shared window
      </button>
      <button v-if="watchFeatured" role="tab" :aria-selected="view === 'featured'" :class="{ on: view === 'featured' }" @click="view = 'featured'">
        ⭐ {{ tableName(stage.feature.table) }}
      </button>
      <button v-if="seated || !presenting" role="tab" :aria-selected="view === 'table'" :class="{ on: view === 'table' }" @click="view = 'table'">My table</button>
      <span v-if="view === 'stage'" class="so-name">{{ stage.doc?.name }}<template v-if="stage.doc && stage.doc.pages > 1"> · page {{ stage.page }} of {{ stage.doc.pages }}</template></span>
    </div>
    <div v-if="stage.doc" v-show="view === 'stage'" class="so-stage">
      <StageView :doc="stage.doc" :page="stage.page" :view="stage.view" smooth :strokes="stage.strokes[String(stage.page)] || []" />
    </div>
    <!-- the teacher is presenting with nothing on the page yet: the lesson, not a table -->
    <div v-else-if="presenting" v-show="view === 'stage'" class="so-stage so-wait">
      <div class="so-wait-card">
        <div class="so-wait-title">Your teacher is presenting</div>
        <p>The lesson will appear here. You’ll go to a table when your teacher sends the class to play.</p>
      </div>
    </div>
    <div v-show="live && view === 'screen'" ref="screenAnchor" class="so-stage so-screen"></div>
    <div v-if="watchFeatured" v-show="view === 'featured'" class="so-featured">
      <FeaturedTable />
    </div>
    <div v-show="!live || view === 'table'" class="so-table">
      <p v-if="amFeatured" class="so-featured-note">⭐ Your table is featured: the class is watching your play. Play as usual.</p>
      <slot />
    </div>
  </div>
</template>

<script setup>
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useStage } from '../../composables/useStage.js'
import { useClassVideo } from '../../composables/useClassVideo.js'
import { useRemoteTable } from '../../composables/useRemoteTable.js'
import { tableName } from '../../utils/consoleScene.js'
import StageView from './StageView.vue'
import FeaturedTable from './FeaturedTable.vue'

const { stage } = useStage()
const { screen } = useClassVideo()
const { tableId, yourSeats } = useRemoteTable()
const screenAnchor = ref(null)
// The teacher featured a table: its players play on (and are told), the rest watch it.
const amFeatured = computed(() => stage.value.focus === 'feature' && !!stage.value.feature && stage.value.feature.table === tableId.value && (yourSeats.value || []).length > 0)
const watchFeatured = computed(() => stage.value.focus === 'feature' && !!stage.value.feature && !amFeatured.value)
// the teacher is presenting (their page or their shared window): the class page shows the lesson
const presenting = computed(() => stage.value.focus === 'present' || stage.value.focus === 'screen')
// seated at a table; a student still waiting for a seat has no table to look at while the teacher presents
const seated = computed(() => (yourSeats.value || []).length > 0)
const live = computed(() => !!stage.value.doc || !!stage.value.video || watchFeatured.value || presenting.value)
// The console's Present | Screen | Tables switch sends everyone one way; a
// student can still peek at the others (finishing a hand while listening).
const VIEW = { present: 'stage', screen: 'screen', tables: 'table', feature: 'featured' }
const where = () => {
  if (stage.value.focus === 'feature' && !watchFeatured.value) return 'table'
  // Screen before the shared window arrives: the waiting card
  if (stage.value.focus === 'screen' && !stage.value.video) return 'stage'
  return VIEW[stage.value.focus] || 'table'
}
const view = ref(where())
// a new switch position, or a different table featured (or this one)
watch([() => stage.value.focus, () => stage.value.feature?.table, amFeatured], () => { view.value = where() })
// A tab whose content has gone away: back to the table.
watch([() => !!stage.value.doc, () => !!stage.value.video], ([doc, vid]) => {
  if ((view.value === 'stage' && !doc && !presenting.value) || (view.value === 'screen' && !vid)) view.value = where()
})
// not seated while the teacher presents: no table tab, so not on it
watch([seated, presenting], ([s, p]) => { if (!s && p && view.value === 'table') view.value = where() })
watch(watchFeatured, (on) => { if (!on && view.value === 'featured') view.value = 'table' })
// Where the class video draws the teacher's shared window.
watch([screenAnchor, () => live.value && view.value === 'screen'], ([el, show]) => {
  screen.anchor = el
  screen.show = show
}, { immediate: true })
onBeforeUnmount(() => { screen.anchor = null; screen.show = false })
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
.so-wait { align-items: center; justify-content: center; }
.so-wait-card { max-width: 520px; padding: 28px 32px; border-radius: 16px; background: #fff; color: #1d2420; text-align: center; box-shadow: 0 8px 30px rgb(0 0 0 / 0.3); }
.so-wait-title { font-size: 24px; font-weight: 800; color: #1f7a4f; margin-bottom: 8px; }
.so-wait-card p { margin: 0; font-size: 18px; line-height: 1.45; }
.so-featured-note { margin: 0; padding: 8px 14px; background: #fff6d6; border-bottom: 1px solid #ecd98f; color: #5a4a10; font-size: 16px; font-weight: 600; }
</style>

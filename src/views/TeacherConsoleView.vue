<template>
  <div class="tc-page" :class="{ 'tc-page-desk': hasSession }">
    <!-- Gate: needs a signed-in (teacher) user -->
    <div v-if="!currentUser" class="tc-card tc-gate">
      <h2>Teacher console</h2>
      <p>You need to be signed in as a teacher. Open the
        <a href="#/">main app</a> and sign in first.</p>
    </div>

    <!-- No open session → Start home state -->
    <div v-else-if="!hasSession" class="tc-card tc-start">
      <h2 class="tc-title">Teacher console</h2>
      <p v-if="resolving" class="tc-muted">Checking for an open class…</p>
      <template v-else>
        <h3>No class in session</h3>
        <p class="tc-muted">
          Start a session, then share the class link. Tables appear as students
          arrive — or add them yourself for testing.
        </p>
        <button class="tc-btn tc-btn-primary tc-start-btn" :disabled="starting" @click="startSession">
          {{ starting ? 'Starting…' : 'Start session' }}
        </button>
        <p v-if="startError" class="tc-error">{{ startError }}</p>
      </template>
    </div>

    <!-- Live session: the C1 console design (bridge-gallery's c1-console scenes):
         one top bar, every table as a tile, the status grid and tabs at the side. -->
    <template v-else>
      <div ref="deskBox" class="tc-desk">
        <p v-if="!lobby" class="tc-muted tc-connecting">Connecting to the session… <span class="tc-conn" :class="'tc-conn-' + connectionStatus">{{ connectionStatus }}</span></p>
        <BridgeScene
          v-else
          :scene="scene"
          :layout="layout"
          :width="deskSize.w"
          :height="deskSize.h"
          @event="onDeskEvent"
        />
        <p v-if="lobby && !scene.tables.length" class="tc-desk-empty">
          No tables yet. They appear as students arrive; for testing, use Tables → + Add a table.
        </p>
        <span v-if="lobby && !connected" class="tc-conn tc-conn-float" :class="'tc-conn-' + connectionStatus">{{ connectionStatus }}</span>

        <!-- Present: the stage takes the tables' place, with the bar and the
             status grid still round it. Presenting from here, or watching what
             the iPad shows when lesson-stage is the presenter. -->
        <div v-if="presenterWanted || (showStage && ipad)" v-show="showStage" class="tc-stage" :class="{ peeking: peek }" :style="stageBox">
          <div v-if="ipad" class="tc-stage-mirror">
            <p class="tc-stage-note">
              <span class="tc-presence on"></span> Presenting from your iPad. This is what the class sees.
            </p>
            <StageView :doc="stage.doc" :page="stage.page" :view="stage.view" smooth :strokes="stage.strokes[String(stage.page)] || []" empty-text="Open a lesson on the iPad" />
          </div>
          <StagePresenter
            v-if="presenterWanted"
            v-show="!ipad"
            embedded
            :code="presentCode"
            :active="showStage && !ipad"
            :echo="{ doc: stage.doc, page: stage.page }"
            @status="(s) => (selfStatus = s)"
          />
          <p v-if="showStage && !ipad && presentError" class="tc-error tc-stage-error">{{ presentError }}</p>
        </div>

        <!-- Screen: where the teacher's shared window shows (ClassVideo draws it here) -->
        <div v-show="showScreen" ref="screenAnchor" class="tc-screen-anchor" :style="stageBox"></div>
      </div>

      <!-- The class video: cameras in a floating window, the shared window over the desk -->
      <ClassVideo role="teacher" :anchor="screenAnchor" :show-screen="showScreen" />
      <!-- the recording light: red until the recorder runs -->
      <RecordIndicator v-if="lobby && sessionId" :session-id="sessionId" />

      <!-- The class video's settings: the teacher's Zoom credentials, start and end -->
      <div v-if="showVideo" class="tc-modal-backdrop" @click.self="showVideo = false">
        <div class="tc-card tc-present">
          <h3>Class video</h3>
          <p class="tc-muted">Cameras and microphones for the whole class, and a window you share, through Zoom. Students join from their class page with one tap; they don’t need Zoom accounts.</p>
          <p v-if="zoom.checking" class="tc-muted">Checking your Zoom account…</p>
          <template v-else-if="zoom.configured && !zoom.editing">
            <p class="tc-video-acct">
              Zoom Video SDK key {{ zoom.hint }}
              <button class="tc-link" @click="zoom.editing = true">Change</button>
              <button class="tc-link" @click="forgetZoom">Remove</button>
            </p>
            <p v-if="stage.video && video.phase === 'off'" class="tc-muted">The video is still on for the class; start it here to rejoin.</p>
            <div class="tc-present-actions">
              <button v-if="video.phase === 'off'" class="tc-btn tc-btn-primary" @click="startVideo">Start the class video</button>
              <button v-else-if="video.phase === 'joining'" class="tc-btn" disabled>Starting…</button>
              <template v-else>
                <button class="tc-btn tc-btn-primary" @click="toggleVideo('share')">{{ video.share.sending ? 'Stop sharing' : '🖥 Share a window' }}</button>
                <button class="tc-btn tc-btn-danger" @click="endVideo">End the video for everyone</button>
              </template>
            </div>
          </template>
          <!-- Not a <form> and no password field: password managers offered to
               save the SDK secret as a site password on every click here. -->
          <div v-else class="tc-video-form" data-1p-ignore data-lpignore="true">
            <p class="tc-muted">
              Your Zoom <strong>Video SDK</strong> key and secret, from Zoom’s developer site
              (Build App → Video SDK). The class video is billed to that Zoom account. The secret
              is kept encrypted and never comes back to a browser.
            </p>
            <label>SDK key <input v-model="zoom.key" name="zoom-sdk-key" autocomplete="off" spellcheck="false" data-1p-ignore data-lpignore="true" data-form-type="other" /></label>
            <label>SDK secret <input v-model="zoom.secret" name="zoom-sdk-secret" class="tc-masked" autocomplete="off" spellcheck="false" data-1p-ignore data-lpignore="true" data-form-type="other" /></label>
            <div class="tc-present-actions">
              <button type="button" class="tc-btn tc-btn-primary" @click="saveZoom" :disabled="!zoom.key.trim() || !zoom.secret.trim() || zoom.saving">{{ zoom.saving ? 'Saving…' : 'Save' }}</button>
              <button v-if="zoom.configured" type="button" class="tc-btn" @click="zoom.editing = false">Cancel</button>
            </div>
          </div>
          <p v-if="zoom.error || video.error" class="tc-error">{{ zoom.error || video.error }}</p>
          <div v-if="checkUrl" class="tc-video-check">
            <strong>Before class:</strong> send students the video check page. They test their camera,
            microphone and sound and save their name; it links to the class.
            <div class="tc-present-actions">
              <button class="tc-btn" @click="copyCheckUrl">{{ checkCopied ? 'Link copied ✓' : '🔗 Copy the video check link' }}</button>
              <a class="tc-btn" :href="checkUrl" target="_blank" rel="noopener">Open it ↗</a>
            </div>
          </div>
        </div>
      </div>

      <!-- The tables' chat: the teacher writes to everyone or to one table -->
      <ChatBox
        v-if="chatOpen"
        v-model:target="chatTarget"
        placement="console"
        title="Class chat"
        empty="Nothing yet. Students write to their own table; you see every table."
        :messages="chatMessages"
        :targets="chatTargets"
        @send="sendChat"
        @close="chatOpen = false"
      />

      <!-- 📸 a student's actual screen -->
      <PeekViewer />

      <!-- Something the design has that isn't built yet -->
      <div v-if="notice" class="tc-notice" @click="notice = ''">{{ notice }}</div>

      <!-- A table's Claim: the director's ruling (Claimable / Makable / All) -->
      <div v-if="claimTable" class="tc-modal-backdrop" @click.self="claimTableId = null">
        <div class="tc-card tc-pop">
          <TeacherClaimMenu
            :t="claimTable"
            :name="tableName(claimTable.table_id)"
            @claim="(c) => doClaimRuling(claimTable.table_id, c)"
            @close="claimTableId = null"
          />
        </div>
      </div>

      <!-- A nameplate: boot a player, or seat someone from the lobby in a bot's seat -->
      <div v-if="menuTable" class="tc-modal-backdrop" @click.self="menu = null">
        <div class="tc-card tc-pop tc-seat-menu">
          <template v-if="isHuman(menuTable, menu.seat)">
            <div class="tc-menu-title">{{ tableName(menuTable.table_id) }} · {{ menu.seat }} — {{ menuTable.seats[menu.seat].name }}</div>
            <button class="tc-btn tc-btn-small tc-btn-primary" @click="peekSeat(menuTable, menu.seat)">📸 See {{ menuTable.seats[menu.seat].name }}’s screen</button>
            <button class="tc-btn tc-btn-small" @click="doBoot(menuTable.table_id, menu.seat)">Boot to the lobby</button>
            <p class="tc-menu-hint">A bot takes the seat, and they wait in the lobby. To move someone, drag their name to another seat.</p>
          </template>
          <template v-else>
            <div class="tc-menu-title">{{ tableName(menuTable.table_id) }} · {{ menu.seat }} (bot)</div>
            <template v-if="kibitzers.length">
              <button
                v-for="k in kibitzers"
                :key="k.sub"
                class="tc-btn tc-btn-small"
                @click="doAssign(menuTable.table_id, menu.seat, k.sub)"
              >
                Seat {{ k.name }}
              </button>
            </template>
            <p v-else class="tc-menu-hint">Nobody in the lobby to seat here; the seat stays a bot.</p>
          </template>
          <button class="tc-btn tc-btn-small" @click="menu = null">Close</button>
        </div>
      </div>

      <!-- Present: pairing code for lesson-stage / the browser presenter, and what's on stage -->
      <div v-if="showPresent" class="tc-modal-backdrop" @click.self="showPresent = false">
        <div class="tc-card tc-present">
          <h3>Present to the class</h3>
          <p class="tc-muted">In lesson-stage on your iPad — or the presenter page in any browser — enter this code. Students see your page and your ink on their class page; no screen share needed.</p>
          <div class="tc-code" aria-label="Pairing code">{{ presentCode ? presentCode.replace(/(\d{3})(\d{3})/, '$1 $2') : '…' }}</div>
          <p v-if="presentError" class="tc-error">{{ presentError }}</p>
          <div class="tc-present-actions">
            <a class="tc-btn tc-btn-primary" :href="presenterUrl" target="_blank" rel="noopener">Open the presenter page ↗</a>
            <button class="tc-btn" @click="newCode">New code</button>
            <button v-if="stage.doc" class="tc-btn tc-btn-danger" @click="endStage">Take it down</button>
          </div>
          <p class="tc-muted">
            <span class="tc-presence" :class="{ on: stage.presenter }"></span>
            {{ stage.presenter ? 'Presenter connected' : 'No presenter connected' }}<template v-if="stage.doc"> · showing “{{ stage.doc.name }}”, page {{ stage.page }}</template>
          </p>
          <div v-if="stage.doc" class="tc-present-preview">
            <StageView :doc="stage.doc" :page="stage.page" :view="stage.view" smooth :strokes="stage.strokes[String(stage.page)] || []" />
          </div>
        </div>
      </div>

      <!-- Deal-source picker modal → materialize → load onto all tables -->
      <div v-if="showPicker" class="tc-modal-backdrop" @click.self="showPicker = false">
        <div class="tc-modal-shell">
          <DealSourcePicker
            class="tc-picker"
            layout="compact"
            mode="materialize"
            :allow="pickerAllow"
            :owner="currentUser.id"
            action-label="Load onto tables"
            @submit="onLoadSource"
            @close="showPicker = false"
          />
          <p v-if="loadError" class="tc-load-error">{{ loadError }}</p>
        </div>
      </div>

      <!-- Watch full size: the table as its players see it, over the same socket -->
      <div v-if="kibitzTableId" class="tc-kibitz-panel">
        <div class="tc-kibitz-bar">
          <span class="tc-table-name" title="The cards at this table, drawn by your browser in the older full-size table, not the students’ own layout">Watching {{ tableName(kibitzTableId) }}’s cards (not the students’ own screens)</span>
          <button
            v-for="p in watchedPeople"
            :key="p.seat"
            class="tc-btn tc-btn-small"
            :title="`A picture of ${p.name}’s actual screen, from their own browser`"
            @click="peekSeat(watchedTable, p.seat)"
          >📸 {{ p.name }}’s screen</button>
          <button class="tc-btn tc-btn-small" @click="stopWatching">‹ Back to all tables</button>
        </div>
        <UnifiedTable server @exit="stopWatching" />
      </div>
    </template>
  </div>
</template>

<script setup>
// TeacherConsoleView (#/tables/console/:sessionId) — the Shark-style class
// console. One teacher WS connection does everything: the server recognizes
// the owner/teacher ticket, streams `lobby` frames (whole-session state,
// folded by useTeacherConsole) and accepts open_boards / assign_seat / boot
// / force_advance / kibitz. Kibitzing streams one table's snapshot+events
// through useRemoteTable, rendered by the same TableView players use
// (teacher has no seat, so it's naturally read-only — undo still works).
import { ref, computed, watch, nextTick, onMounted, onBeforeUnmount } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useStage } from '../composables/useStage.js'
import { useDisplay } from '../composables/useDisplay.js'
import StageView from '../components/stage/StageView.vue'
import StagePresenter from '../components/stage/StagePresenter.vue'
import ClassVideo from '../components/video/ClassVideo.vue'
import RecordIndicator from '../components/table/RecordIndicator.vue'
import { useClassVideo } from '../composables/useClassVideo.js'
import { zoomStatus, saveZoomCredentials, forgetZoomCredentials, classSession } from '../utils/zoomTokens.js'
import UnifiedTable from './BiddingPracticeView.vue'
import { BridgeScene } from '@bridge-craftwork/bridge-components/vue'
import '@bridge-craftwork/bridge-components/css'
import { consoleScene, ddSubject, fillFirst, notesSeating, scriptChange, seatPolicyJson, tableName, toggleFeatureShow } from '../utils/consoleScene.js'
import TeacherClaimMenu from '../components/table/TeacherClaimMenu.vue'
import ChatBox from '../components/table/ChatBox.vue'
import PeekViewer from '../components/console/PeekViewer.vue'
import { usePeek } from '../composables/usePeek.js'
import { chatMessage } from '../utils/display.js'
import { tallyPoll } from '@bridge-craftwork/bridge-components/core'
import { rotateText } from '../utils/rotateText.js'
import { boardNarrative, splitPbnBoards } from '../utils/pbnBoards.js'
import { ANSWER_PREFIX, POLL_KEY, POLL_KINDS, RESULTS_KEY, classNames, makePoll, planBoard, pollAnswers, resultsFor } from '../utils/poll.js'
import DealSourcePicker from '../components/dealSource/DealSourcePicker.vue'
import { useRemoteTable } from '../composables/useRemoteTable.js'
import { SEAT_POLICY_KEY, useTeacherConsole } from '../composables/useTeacherConsole.js'
import { fetchDdForDealString } from '../utils/ddsClient.js'
import { useDealSourceResolver } from '../composables/useDealSourceResolver.js'
import { useUserStore } from '../composables/useUserStore.js'
import { API_URL } from '../utils/apiUrl.js'
import { testStudentName } from '../utils/testStudents.js'
import { buildInviteUrl } from '../utils/inviteUrl.js'

const API_KEY = import.meta.env.VITE_API_KEY || ''

// ── The stage (Present) ──
const { stage, pair, endStage, setFocus, setFeatureShow } = useStage()
// The bar's Present | Screen | Tables switch: where the whole class looks
// (students can still peek at the others). Screen is the teacher's shared
// window, through the class video.
const mode = computed(() => (['present', 'screen'].includes(stage.value.focus) ? stage.value.focus : stage.value.focus === 'feature' && stage.value.feature ? 'feature' : 'tables'))
// The teacher's own peek (the class stays put): at the tables from the stage
// or screen, or at the stage from the tables. A new switch position ends it.
const peek = ref(false)
watch(mode, () => { peek.value = false })
watch(() => !!stage.value.doc, (up) => { if (!up && mode.value === 'tables') peek.value = false })
const shows = computed(() => (!peek.value ? (mode.value === 'feature' ? 'tables' : mode.value) : ['present', 'screen'].includes(mode.value) ? 'tables' : 'present'))
const showStage = computed(() => shows.value === 'present')
const showScreen = computed(() => shows.value === 'screen')
// The console's own presenter: connected once Present is first chosen, then
// kept (hidden behind the tables) so switching back carries straight on.
const presenterWanted = ref(false)
const selfStatus = ref('idle')
// Another presenter (lesson-stage on the iPad) is driving the stage.
const ipad = computed(() => stage.value.presenter && selfStatus.value !== 'live')
function setMode(m) {
  if (m === 'feature') return featureTable(kibitzTableId.value || lobby.value?.tables?.[0]?.table_id)
  setFocus(m)
  // Screen with nothing shared yet: pick the window now (this click lets the
  // browser ask).
  if (m === 'screen' && video.phase === 'on' && !video.share.sending) toggleVideo('share')
}

// Featured: one table in front of the class (the others watch it; its players
// play on). The console stays on the tables, so the bar's N E S W switches stay in reach.
function featureTable(tableId) {
  if (!tableId) return say('No table to feature yet.')
  if (mode.value === 'feature' && stage.value.feature?.table === tableId) return setFocus('tables')
  const show = mode.value === 'feature' ? stage.value.feature.show : undefined
  setFocus('feature', { table: tableId, ...(show ? { show } : {}) })
}

// ── The class video (Zoom) ──
const { video, startClassVideo, endClassVideo, republish, toggle: toggleVideo } = useClassVideo()
const screenAnchor = ref(null)
const showVideo = ref(false)
const zoom = ref({ checking: false, configured: false, hint: '', editing: false, key: '', secret: '', saving: false, error: '' })
async function openVideo() {
  showVideo.value = true
  zoom.value.error = ''
  if (zoom.value.configured) return
  zoom.value.checking = true
  try {
    const st = await zoomStatus(currentUser.value.id)
    Object.assign(zoom.value, { configured: st.configured, hint: st.key_hint || '' })
  } catch (e) {
    zoom.value.error = e.message
  } finally {
    zoom.value.checking = false
  }
}
async function saveZoom() {
  Object.assign(zoom.value, { saving: true, error: '' })
  try {
    const st = await saveZoomCredentials(currentUser.value.id, zoom.value.key.trim(), zoom.value.secret.trim())
    Object.assign(zoom.value, { configured: true, hint: st.key_hint || '', editing: false, key: '', secret: '' })
  } catch (e) {
    zoom.value.error = e.message
  } finally {
    zoom.value.saving = false
  }
}
async function forgetZoom() {
  if (!window.confirm('Remove your Zoom credentials from Bridge Classroom?')) return
  try {
    await forgetZoomCredentials(currentUser.value.id)
    Object.assign(zoom.value, { configured: false, hint: '', editing: false })
  } catch (e) {
    zoom.value.error = e.message
  }
}
async function startVideo() {
  zoom.value.error = ''
  const u = currentUser.value
  try {
    // Named for the class code, so students already in the early room are in it.
    const code = hostCode.value || (await fetchHostCode())
    await startClassVideo({ userId: u.id, userName: `${u.firstName || ''} ${u.lastName || ''}`.trim() || 'Teacher', sessionId: classSession(code, sessionId.value) })
    showVideo.value = false
  } catch (e) {
    if (e.status === 409) Object.assign(zoom.value, { configured: false, editing: false })
    zoom.value.error = e.message
  }
}
async function endVideo() {
  if (!window.confirm('End the class video for everyone?')) return
  await endClassVideo()
}
// Sharing a window sends the class to it.
watch(() => video.share.sending, (on) => { if (on && mode.value !== 'screen') setFocus('screen') })
const showPresent = ref(false)
const presentCode = ref('')
const presentError = ref('')
const presenterUrl = computed(() => `${location.pathname}#/tables/present${presentCode.value ? `?code=${presentCode.value}` : ''}`)
async function newCode() {
  presentError.value = ''
  try { presentCode.value = await pair() } catch (e) { presentError.value = `Couldn’t get a code: ${e.message}` }
}
function openPresent() {
  showPresent.value = true
  if (!presentCode.value) newCode()
}
const route = useRoute()
const router = useRouter()
const userStore = useUserStore()
const table = useRemoteTable()
const console_ = useTeacherConsole()
const { materialize } = useDealSourceResolver()

const { connectionStatus, sessionClosed } = table

// The table whose claim menu is open (one at a time), or null.
const claimTableId = ref(null)
function doClaimRuling(tableId, { seat, tricks, playsSeen }) {
  console_.claimRuling(tableId, seat, tricks, playsSeen)
  claimTableId.value = null
}
const { lobby, deck, settings, kibitzTableId } = console_
// An auction/play choice shows as soon as it's clicked; the lobby confirms it.
// (Rick waited 8 seconds for one to light up, 2026-12-23.) If the service never
// confirms, the lobby's own value comes back after 10 seconds.
const pendingScript = ref(null)
let pendingTimer = null
function markScriptPending(mode, lead) {
  pendingScript.value = { mode, lead }
  if (pendingTimer) clearTimeout(pendingTimer)
  pendingTimer = setTimeout(() => { pendingScript.value = null }, 10000)
}
watch(() => [settings.value.boardMode, settings.value.fileLead], ([m, l]) => {
  const p = pendingScript.value
  if (p && p.mode === m && !!p.lead === !!l) pendingScript.value = null
})
// The display relay: settings for the students' screens (show cards, must match the file).
const relay = useDisplay()
const currentUser = userStore.currentUser

// Help! requests: `help.<table>.<seat>` set to 'teacher' by a student, oldest first.
const helps = computed(() => relay.setWith('teacher', 'help.')
  .map((f) => {
    const rest = String(f.key).slice(5)
    const dot = rest.lastIndexOf('.')
    return { tableId: rest.slice(0, dot), seat: rest.slice(dot + 1), name: f.from?.name || '', at: f.at || 0 }
  })
  .sort((a, b) => a.at - b.at))
function helpDone(tableId, seat) {
  relay.set('teacher', `help.${tableId}.${seat}`, null)
  // tells the student their Help! was seen
  relay.set(`table:${tableId}`, 'help.ack', Date.now())
}

// The class chat: every table's, and the teacher's to everyone or one table.
const chatOpen = ref(false)
const chatTarget = ref('all')
const chatMessages = computed(() => relay.logAll('chat').map((f) => chatMessage(f, { tableName })))
const chatLines = computed(() => chatMessages.value.map((m) => `${m.who}${m.where ? (m.mine ? ` → ${m.where.replace(/^to /, '')}` : ` · ${m.where}`) : ''}: ${m.text}`))
const chatTargets = computed(() => [
  { value: 'all', label: 'Everyone' },
  ...(lobby.value?.tables || []).map((t) => ({ value: `table:${t.table_id}`, label: tableName(t.table_id) })),
])
function sendChat(text) {
  relay.append(chatTarget.value, 'chat', { text })
}
// ── Polls (utils/poll.js): the question to everyone, the answers to the console
const poll = computed(() => {
  const p = relay.forAll(POLL_KEY)
  return p && p.id != null && p.kind ? p : null
})
const pollShown = computed(() => !!poll.value && relay.forAll(RESULTS_KEY)?.id === poll.value.id)
const pollAnswerList = computed(() => pollAnswers(relay.setWith('teacher', ANSWER_PREFIX), poll.value))
const pollTally = computed(() => (poll.value ? tallyPoll(poll.value, pollAnswerList.value, { expected: classNames(lobby.value, currentUser.value?.firstName || '') }) : null))
function startPoll(kind, text) {
  let board = null
  // On the page or screen: a plan for the hand shown there (no board), notrump or a suit contract
  const onPage = { 'plan-nt': 'NT', 'plan-suit': 'suit' }[kind]
  if (onPage) {
    kind = 'plan'
    board = { contract: { strain: onPage } }
  } else if (!POLL_KINDS.includes(kind)) {
    return
  } else if (kind === 'plan') {
    board = planBoard(lobby.value)
    if (!board) return say('A declarer’s plan needs a contract on the tables: finish the auction first, or use the file’s auction (Source tab).')
  }
  relay.set('all', RESULTS_KEY, null)
  relay.set('all', POLL_KEY, makePoll(kind, text, board))
}
function togglePollResults() {
  if (!poll.value) return
  relay.set('all', RESULTS_KEY, pollShown.value ? null : resultsFor(poll.value, pollAnswerList.value))
}
function closePoll() {
  relay.set('all', POLL_KEY, null)
  relay.set('all', RESULTS_KEY, null)
}
// While the class can see the answers, new ones join them (at most every 1.5s: the relay limits how fast we send)
let resultsTimer = null
watch(pollAnswerList, () => {
  if (!pollShown.value || resultsTimer) return
  resultsTimer = setTimeout(() => {
    resultsTimer = null
    if (pollShown.value) relay.set('all', RESULTS_KEY, resultsFor(poll.value, pollAnswerList.value))
  }, 1500)
})

// A switch on the relay for every table: on → true, off → cleared.
function toggleForAll(key) {
  relay.set('all', key, relay.forAll(key) ? null : true)
}

const connected = computed(() => connectionStatus.value === 'connected')

// ── The desk: the C1 console design, drawn by bridge-components ──────────────
// A fixed canvas scaled to the window: Wide (16:9), Standard (3:2) or Tall
// (3:4), whichever matches the window's shape (bridge-gallery README).
const deskBox = ref(null)
const deskSize = ref({ w: 1600, h: 900 })
const layout = computed(() => {
  const r = deskSize.value.w / Math.max(1, deskSize.value.h)
  return r >= 1.62 ? 'wide' : r >= 1.1 ? 'standard' : 'tall'
})
let deskObserver = null
watch(deskBox, (el) => {
  deskObserver?.disconnect()
  if (!el) return
  deskObserver = new ResizeObserver(([e]) => {
    deskSize.value = { w: Math.floor(e.contentRect.width), h: Math.floor(e.contentRect.height) }
  })
  deskObserver.observe(el)
})
const density = ref('4-up')

// Where the scene drew its desk (the tables' area), for the stage to sit over.
const stageBox = ref({})
function measureDesk() {
  const box = deskBox.value
  const desk = box?.querySelector('.bg-desk')
  if (!box || !desk) return
  const b = box.getBoundingClientRect()
  const d = desk.getBoundingClientRect()
  stageBox.value = { left: `${d.left - b.left}px`, top: `${d.top - b.top}px`, width: `${d.width}px`, height: `${d.height}px` }
}

// How long each table's seat to act has been thinking: the clock restarts
// whenever the table moves (a call, a card, a new board).
const now = ref(Date.now())
const moved = new Map() // tableId → { sig, at }
let clock = null
const waitingSecs = computed(() => {
  const out = {}
  for (const t of lobby.value?.tables || []) {
    const sig = `${t.board_index}|${(t.auction || []).length}|${(t.plays || []).length}|${t.next_to_act}`
    const m = moved.get(t.table_id)
    if (!m || m.sig !== sig) moved.set(t.table_id, { sig, at: now.value })
    out[t.table_id] = t.phase === 'complete' || !t.next_to_act ? 0 : Math.floor((now.value - moved.get(t.table_id).at) / 1000)
  }
  return out
})

// In Present with no iPad presenting, present from here (also after a reload
// while the class is on the stage).
watch([showStage, ipad, () => connected.value], async ([present, fromIpad, live]) => {
  if (!present || fromIpad || !live || presenterWanted.value) return
  if (!presentCode.value) await newCode()
  presenterWanted.value = true
}, { immediate: true })

watch([deskSize, layout, showStage, showScreen, presenterWanted, ipad, () => !!lobby.value], () => nextTick(measureDesk), { flush: 'post' })
// A reconnected console: make sure the class still has the video's join details.
watch(connected, (c) => { if (c) republish() })
// Tell the students this is a class (so their Help! button shows), with the teacher's name.
watch(connected, (c) => {
  if (c) relay.set('all', 'class', { teacher: currentUser.value?.firstName || 'Your teacher' })
}, { immediate: true })

// The loaded boards, whole, kept for their narrative (the Notes tab): the
// service has the set but not the notes. Kept in this tab's session storage
// so a reload still has them; matched to the deck by label and count.
const BOARDS_KEY = 'bc.consoleBoards'
const loadedBoards = ref(readBoards())
function readBoards() {
  try { return JSON.parse(sessionStorage.getItem(BOARDS_KEY)) || null } catch { return null }
}
function keepBoards(pbn, label) {
  const boards = splitPbnBoards(pbn).map((b) => b.text)
  loadedBoards.value = { label, boards }
  try { sessionStorage.setItem(BOARDS_KEY, JSON.stringify(loadedBoards.value)) } catch { /* too big or private mode */ }
}
const boardNotes = computed(() => {
  const d = deck.value
  const kept = loadedBoards.value
  if (!d.loaded || !kept || kept.boards.length !== d.total || (d.label && kept.label && d.label !== kept.label)) return []
  return boardNarrative(kept.boards[d.board - 1] || '').map((p) => rotateText(p, notesAt.value.rotation))
})
// The notes name seats, so they turn with the board (hot-seat seating).
const notesAt = computed(() => notesSeating(lobby.value))

// The Double dummy tab: the solver's table and par for the watched table's
// board (else the first table's), fetched once per deal.
const ddCache = new Map() // deal|vul → { ddtricks, par } | null (failed) | 'pending'
const ddTick = ref(0)
const ddForTab = computed(() => {
  ddTick.value // re-read once a fetch lands
  const t = ddSubject(lobby.value, kibitzTableId.value)
  if (!t) return null
  const got = ddCache.get(`${t.deal.trim()}|${t.vulnerable || ''}`)
  return got && got !== 'pending' ? { tableId: t.table_id, ...got } : null
})
watch(() => {
  const t = ddSubject(lobby.value, kibitzTableId.value)
  return t ? `${t.deal.trim()}|${t.vulnerable || ''}` : null
}, async (key) => {
  if (!key || ddCache.has(key)) return
  ddCache.set(key, 'pending')
  const [deal, vul] = key.split('|')
  let got = null
  try { got = await fetchDdForDealString(deal, vul || null) } catch { got = null }
  ddCache.set(key, got)
  ddTick.value++
}, { immediate: true })

const scene = computed(() => consoleScene(lobby.value, {
  deck: deck.value,
  density: density.value,
  watchedId: kibitzTableId.value,
  dd: ddForTab.value,
  waiting: waitingSecs.value,
  mode: mode.value,
  feature: stage.value.feature,
  video: video.phase,
  peek: peek.value,
  hasStage: !!stage.value.doc,
  ipad: ipad.value,
  copied: copied.value,
  teacher: currentUser.value?.firstName || '',
  settings: {
    ...settings.value,
    // the choice just clicked shows at once, before the service's answer
    ...(pendingScript.value ? { boardMode: pendingScript.value.mode, fileLead: pendingScript.value.lead } : {}),
    waitToSeat: waitToSeat.value,
    must: relay.forAll('script.must') || null,
    showAll: relay.forAll('cards.show') === 'all',
    showSource: !!relay.forAll('source.show'),
    hideAuction: !!relay.forAll('auction.hide'),
    hideLastTrick: !!relay.forAll('trick.hideLast'),
    claimOff: !!relay.forAll('claim.off'),
    undoOff: !!relay.forAll('undo.off'),
  },
  help: helps.value,
  poll: poll.value ? { poll: poll.value, tally: pollTally.value, shown: pollShown.value } : null,
  chat: chatLines.value,
  notes: boardNotes.value,
  notesTable: notesAt.value.name,
  chatOpen: chatOpen.value,
}))
const byName = (name) => (lobby.value?.tables || []).find((t) => tableName(t.table_id) === name) || null
const claimTable = computed(() => (lobby.value?.tables || []).find((t) => t.table_id === claimTableId.value && t.phase === 'play') || null)
const menuTable = computed(() => (menu.value && (lobby.value?.tables || []).find((t) => t.table_id === menu.value.tableId)) || null)

// What the design shows that the table service can't do yet.
const notice = ref('')
let noticeTimer = null
function say(text) {
  notice.value = text
  clearTimeout(noticeTimer)
  noticeTimer = setTimeout(() => { notice.value = '' }, 5000)
}
function notYet(what) {
  say(`${what}: not built yet.`)
}

function onDeskEvent(ev) {
  const t = ev.table ? byName(ev.table) : null
  switch (ev.type) {
    case 'action':
      return onAction(ev.id, t)
    // the Poll tab: a question (or none) and the kind of answer
    case 'send':
      if (String(ev.id).startsWith('poll-')) return startPoll(ev.id.slice(5), ev.text)
      return
    case 'deskmode':
      return setMode({ Present: 'present', Screen: 'screen', Featured: 'feature', present: 'present', screen: 'screen', featured: 'feature', feature: 'feature' }[ev.value] || 'tables')
    case 'feature':
      return featureTable(ev.value)
    case 'feature-show':
      return setFeatureShow(toggleFeatureShow(stage.value.feature?.show, ev.value))
    case 'desklayout':
      density.value = ev.value
      return
    // choosing where students sit seats everyone waiting in the lobby now, and
    // from then on students who arrive sit down too (Manual: they wait for you)
    case 'seatpolicy':
      console_.setSeatPolicy(ev.value)
      console_.setWaitToSeat(ev.value === 'manual')
      if (ev.value !== 'manual' && (lobby.value?.kibitzers || []).some((k) => !k.parked)) console_.seatStudents()
      return
    case 'botmode':
      return console_.setBotMode(ev.value)
    // The board script (Source tab): the service runs the file's auction and
    // lead; "must" goes to the students through the display relay.
    case 'script-auction':
    case 'script-play': {
      const ch = scriptChange({ ...settings.value, ...(pendingScript.value ? { boardMode: pendingScript.value.mode, fileLead: pendingScript.value.lead } : {}), must: relay.forAll('script.must') }, ev.type, ev.value)
      markScriptPending(ch.mode, ch.lead)
      console_.setBoardMode(ch.mode, ch.lead)
      relay.set('all', 'script.must', ch.must)
      return
    }
    case 'seat-hot':
      return console_.setSeatHot(ev.value)
    case 'cards-show':
      return relay.set('all', 'cards.show', ev.value === 'all' ? 'all' : null)
    case 'source-show':
      return toggleForAll('source.show')
    case 'play-see':
      return toggleForAll(ev.value === 'auction' ? 'auction.hide' : 'trick.hideLast')
    case 'students-may':
      return toggleForAll(ev.value === 'claim' ? 'claim.off' : 'undo.off')
    case 'claim':
      if (t) claimTableId.value = t.table_id
      return
    case 'seat':
      if (t) menu.value = { tableId: t.table_id, seat: ev.seat }
      return
    // a student dragged to another seat, another table or the lobby, or from the lobby to a seat
    case 'seatmove':
      return moveStudent(ev)
    // the teacher plays for the seat on turn (the service checks it's legal)
    // the bar's board picker: every table jumps to that board
    case 'board':
      if (deck.value.loaded && ev.n >= 1 && ev.n <= deck.value.total && ev.n !== deck.value.board) console_.gotoBoard(ev.n) // the service counts boards from 1
      return
    case 'card':
      if (t && t.phase === 'play' && t.next_to_act && (!ev.seat || ev.seat === t.next_to_act)) console_.playFor(t.table_id, ev.card)
      return
    case 'call':
      if (t && t.phase === 'bidding') console_.bidFor(t.table_id, ev.call)
      return
  }
}

function onAction(id, t) {
  if (String(id).startsWith('peek:')) {
    const sub = String(id).slice(5)
    const k = (lobby.value?.kibitzers || []).find((x) => x.sub === sub)
    return peekScreen({ sub }, k?.name || 'the student')
  }
  if (String(id).startsWith('remove-table:')) {
    const tableId = String(id).slice('remove-table:'.length)
    if (!window.confirm(`Remove ${tableName(tableId)}? Anyone there goes back to the lobby.`)) return
    return console_.removeTable(tableId)
  }
  if (String(id).startsWith('feature-table:')) return featureTable(String(id).slice('feature-table:'.length))
  if (id === 'unfeature') return stage.value.feature?.table && featureTable(stage.value.feature.table)
  if (String(id).startsWith('help-done:')) {
    const [, tableId, seat] = id.split(':')
    return helpDone(tableId, seat)
  }
  if (id === 'chat') { chatOpen.value = !chatOpen.value; return }
  if (String(id).startsWith('feature-show:')) return setFeatureShow(toggleFeatureShow(stage.value.feature?.show, String(id).slice(-1)))
  if (id === 'poll-show') return togglePollResults()
  if (id === 'poll-close') return closePoll()
  if (!connected.value && !['present', 'peek', 'copy-link', 'end'].includes(id)) return notYet('Not connected')
  switch (id) {
    case 'prev': return deck.value.loaded && deck.value.board > 1 && console_.prevBoard()
    case 'next': return deck.value.loaded && deck.value.board < deck.value.total && console_.nextBoard()
    case 'change-source': showPicker.value = true; return
    case 'present': return openPresent()
    case 'video': return openVideo()
    case 'peek': peek.value = !peek.value; return
    case 'copy-link': return copyShareUrl()
    case 'end': return endSession()
    // seating those waiting by the plan on the Tables tab chooses that plan: later arrivals sit down too
    case 'seat-waiting':
      if (settings.value.seatPolicy !== 'manual' && waitToSeat.value) console_.setSeatPolicy(fillFirst(settings.value.seatPolicy))
      if (settings.value.seatPolicy !== 'manual') console_.setWaitToSeat(false)
      return console_.seatStudents()
    case 'wait-to-seat': return toggleWaitToSeat()
    case 'add-table': return console_.addTables(1)
    case 'reseat-all': return console_.reseatAll()
    case 'spawn': return spawnStudents()
    case 'pause-bots': return console_.pauseBots(!settings.value.botsPaused)
    case 'table-bots': return t && console_.tableBots(t.table_id, !!t.bots_stopped)
    case 'watch': return t && watchTable(t.table_id)
    case 'restart': return notYet('Restarting a table’s deal')
    case 'undo': return notYet('Undo for a table')
    case 'take-over': case 'release': case 'sync-here': return notYet('Taking over a table')
  }
}

// The console IS the teacher home: it holds an open session or offers Start.
const sessionId = ref(route.params.sessionId || null)
const starting = ref(false)
const startError = ref('')
const resolving = ref(true) // true until we've checked for an existing session
// A live session (has an id and hasn't been closed) drives the header buttons.
const hasSession = computed(() => !!sessionId.value && !sessionClosed.value)
const menu = ref(null) // { tableId, seat } — the open seat-action menu

// ── Runtime deal source + lockstep board nav (roadmap §Phase 3.1) ──────────
const showPicker = ref(false)
const loadError = ref('')
const pickerAllow = computed(() => ({
  tabs: ['favorites', 'scenarios', 'curated', 'baker', 'clubgames', 'library', 'pbn', 'random', 'history'],
  options: ['fresh'],
}))

// Picker → materialize the whole selection → replace the session's loaded set
// on every table (lockstep). label is auto-generated by the resolver.
async function onLoadSource(selection) {
  loadError.value = ''
  try {
    const { boardsPbn, label } = await materialize(selection)
    console_.loadBoards(boardsPbn, label)
    keepBoards(boardsPbn, label)
    showPicker.value = false
  } catch (e) {
    loadError.value = e?.message || 'Could not load that source.'
  }
}

// ── Class management: waiting room + dynamic tables (roadmap §Phase 3.2) ────
const waitToSeat = computed(() => !!lobby.value?.wait_to_seat)
// the first lobby frame of a session this console just started: wait to seat
watch(lobby, (l) => {
  if (!holdArrivals.value || !l) return
  holdArrivals.value = false
  if (!l.wait_to_seat) console_.setWaitToSeat(true)
})
const kibitzers = computed(() => lobby.value?.kibitzers || [])
function toggleWaitToSeat() {
  console_.setWaitToSeat(!waitToSeat.value)
}

// Testing: open N tabs that each join as a distinct student (?student=<name>),
// so you can populate a class and exercise seating/unseating. Reuses a named
// window per index so re-spawning doesn't pile up tabs. (Allow pop-ups.)
// No `?bot=` — that would flip the sticky room mode and override the teacher's
// "Bots" selector; leave the mode to the selector (default: rules).
const spawnCount = ref(4)
function spawnStudents() {
  if (!shareUrl.value) return
  const n = Math.max(1, Math.min(Number(spawnCount.value) || 1, 32))
  for (let i = 1; i <= n; i++) {
    const name = encodeURIComponent(testStudentName(i))
    window.open(`${shareUrl.value}?student=${name}`, `bc-test-student-${i}`)
  }
}

function isHuman(t, seat) {
  return t.seats?.[seat]?.kind === 'human'
}

function doBoot(tableId, seat) {
  console_.boot(tableId, seat)
  menu.value = null
}

function doAssign(tableId, seat, sub) {
  console_.assignSeat(tableId, seat, sub)
  menu.value = null
}

function moveStudent({ from, to }) {
  const src = from.table ? byName(from.table) : null
  const dst = to.table ? byName(to.table) : null
  menu.value = null
  if (to.lobby) return src && console_.boot(src.table_id, from.seat)
  if (!dst) return
  if (from.lobby) return console_.assignSeat(dst.table_id, to.seat, from.lobby)
  if (src) console_.moveSeat({ tableId: src.table_id, seat: from.seat }, { tableId: dst.table_id, seat: to.seat })
}

// 📸 A seated student's screen: asked for by table and seat (the service
// finds who sits there).
const { peek: peekScreen } = usePeek()
function peekSeat(t, seat) {
  menu.value = null
  const occ = t?.seats?.[seat]
  if (!occ || occ.kind !== 'human') return
  peekScreen({ table: t.table_id, seat }, occ.name)
}
const watchedTable = computed(() => (lobby.value?.tables || []).find((t) => t.table_id === kibitzTableId.value) || null)
const watchedPeople = computed(() => ['N', 'E', 'S', 'W']
  .filter((s) => watchedTable.value?.seats?.[s]?.kind === 'human')
  .map((s) => ({ seat: s, name: watchedTable.value.seats[s].name })))

function watchTable(tableId) {
  console_.kibitz(tableId)
}

// the featured table went away (removed): back to the tables
watch(() => (lobby.value?.tables || []).map((t) => t.table_id).join(), (ids) => {
  if (mode.value === 'feature' && ids && !ids.split(',').includes(stage.value.feature?.table)) setFocus('tables')
})

function stopWatching() {
  console_.stopKibitz()
}

// Evergreen class link (/play/<hostCode>): the teacher's permanent join URL,
// always resolving to their open session — copyable straight from the console.
const shareUrl = ref('')
const copied = ref(false)
// The students' video check page, carrying the class link (#/video-check?class=<code>).
const hostCode = ref('')
const checkUrl = computed(() => (hostCode.value ? buildInviteUrl(`#/video-check?class=${hostCode.value}`) : ''))
const checkCopied = ref(false)
async function copyCheckUrl() {
  try {
    await navigator.clipboard.writeText(checkUrl.value)
    checkCopied.value = true
    setTimeout(() => { checkCopied.value = false }, 2000)
  } catch { /* clipboard unavailable: Open it still works */ }
}
async function fetchHostCode() {
  if (!currentUser.value) return null
  try {
    const res = await fetch(`${API_URL}/users/${currentUser.value.id}/host-code`, {
      method: 'POST',
      headers: { 'x-api-key': API_KEY },
    })
    const data = await res.json()
    if (data.code) {
      hostCode.value = data.code
      shareUrl.value = buildInviteUrl(`#/play/${data.code}`)
      return data.code
    }
  } catch {
    /* best-effort; Copy link just stays disabled */
  }
  return null
}
async function copyShareUrl() {
  if (!shareUrl.value) return
  try {
    await navigator.clipboard.writeText(shareUrl.value)
    copied.value = true
    setTimeout(() => {
      copied.value = false
    }, 2000)
  } catch {
    /* clipboard unavailable */
  }
}

// On landing without a session id, look up the teacher's own open session
// (via their evergreen host code) and enter it; otherwise show Start.
async function resolveMySession() {
  resolving.value = true
  const code = await fetchHostCode()
  try {
    if (code) {
      const res = await fetch(`${API_URL}/play/${code}`)
      const data = await res.json()
      if (data?.session?.id) setSession(data.session.id)
    }
  } catch {
    /* no open session → Start state */
  } finally {
    resolving.value = false
  }
}

// Start a fresh class: an empty (0-table) session — tables fill as students
// arrive (or via Add tables), boards load from the picker.
function savedSeatPolicy() {
  try { return fillFirst(localStorage.getItem(SEAT_POLICY_KEY)) || 'fill_tables' } catch { return 'fill_tables' }
}
// A session this console just started holds arrivals in the lobby until the
// teacher seats them (the API can't pass wait_to_seat yet, so the console
// turns it on the moment it connects).
const holdArrivals = ref(false)
async function startSession() {
  if (starting.value || !currentUser.value) return
  starting.value = true
  startError.value = ''
  try {
    const res = await fetch(`${API_URL}/table-sessions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': API_KEY },
      body: JSON.stringify({
        owner_user_id: currentUser.value.id,
        kind: 'teacher_set',
        boards_pbn: '',
        table_count: 0,
        // last class's seating choice; students wait in the lobby until seated
        seat_policy: seatPolicyJson(savedSeatPolicy()),
      }),
    })
    if (!res.ok) throw new Error((await res.text()) || `Failed (${res.status})`)
    const data = await res.json()
    if (data?.session?.id) { holdArrivals.value = true; setSession(data.session.id) }
    else throw new Error('No session returned.')
  } catch (e) {
    startError.value = e?.message || 'Could not start the session.'
  } finally {
    starting.value = false
  }
}

async function endSession() {
  if (!window.confirm('End this session for everyone?')) return
  try {
    await fetch(
      `${API_URL}/table-sessions/${sessionId.value}?owner_user_id=${encodeURIComponent(currentUser.value.id)}`,
      { method: 'DELETE', headers: { 'x-api-key': API_KEY } }
    )
  } catch {
    /* best-effort; the closed event / clearSession below handles the UI */
  }
  clearSession()
}

// Enter a session (from Start / resolve / route): bind the id and connect. The
// URL stays the stable `/tables/console` home (no session id) so it's
// bookmarkable across sessions — the console resolves the open session itself.
function setSession(id) {
  sessionId.value = id
  joinSession()
}
// Leave the current session → back to the Start home state.
function clearSession() {
  menu.value = null
  if (video.phase !== 'off') endClassVideo()
  console_.detach()
  table.leave()
  sessionId.value = null
  if (route.params.sessionId) router.replace('/tables/console')
}

function joinSession() {
  if (!currentUser.value || !sessionId.value) return
  console_.attach()
  // ?bot=random|rules|slow on the console URL flips every table in the
  // session to that bot backend (testing: 'slow' = human-paced N/S).
  const bot = typeof route.query.bot === 'string' && route.query.bot ? route.query.bot : null
  table.join({ sessionId: sessionId.value, userId: currentUser.value.id, bot })
}

// A pairing code belongs to one session: a new session (or none) gets a fresh
// one when Present next needs it, and the console's presenter reconnects with it.
watch(sessionId, (id, old) => {
  if (id === old) return
  presentCode.value = ''
  presentError.value = ''
  presenterWanted.value = false
  selfStatus.value = 'idle'
})

// Server-ended (or ended elsewhere): fall back to the Start home state.
watch(sessionClosed, (closed) => {
  if (closed) clearSession()
})

// A /play redirect (or navigation) can change the route's session id while the
// component is reused — pick it up.
watch(
  () => route.params.sessionId,
  (id) => {
    if (id && id !== sessionId.value) setSession(id)
  }
)

onMounted(() => {
  clock = setInterval(() => { now.value = Date.now() }, 1000)
  userStore.initialize()
  if (sessionId.value) {
    fetchHostCode()
    joinSession()
    resolving.value = false
  } else {
    resolveMySession()
  }
})

onBeforeUnmount(() => {
  clearInterval(clock)
  clearTimeout(noticeTimer)
  deskObserver?.disconnect()
  table.leave()
  console_.detach()
})
</script>

<style scoped>
.tc-page {
  max-width: 1200px;
  margin: 0 auto;
  padding: 16px;
  font-family: 'Segoe UI', system-ui, sans-serif;
}

.tc-card {
  max-width: 460px;
  margin: 80px auto;
  background: #fff;
  border: 1px solid #ddd;
  border-radius: 10px;
  padding: 28px;
  box-shadow: 0 2px 12px rgba(0, 0, 0, 0.08);
}
.tc-gate { text-align: center; }
.tc-start { text-align: center; max-width: 520px; }
.tc-start h3 { margin: 0 0 8px; font-size: 20px; }
.tc-start-btn { margin-top: 12px; padding: 10px 22px; font-size: 15px; }
.tc-error { color: #c62828; font-size: 14px; margin-top: 10px; }

.tc-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
  margin-bottom: 14px;
}
.tc-present { max-width: 640px; width: 92vw; display: grid; gap: 12px; }
.tc-present h3 { margin: 0; }
.tc-code { font-size: 44px; font-weight: 800; letter-spacing: 0.12em; font-variant-numeric: tabular-nums; text-align: center; padding: 10px; background: #f4f5f2; border-radius: 12px; }
.tc-present-actions { display: flex; flex-wrap: wrap; gap: 8px; }
.tc-present-actions a { text-decoration: none; }
.tc-presence { display: inline-block; width: 10px; height: 10px; border-radius: 50%; background: #9aa39d; margin-right: 6px; vertical-align: 0; }
.tc-presence.on { background: #e53935; }
.tc-video-acct { margin: 0; display: flex; gap: 12px; align-items: baseline; flex-wrap: wrap; }
.tc-link { font: inherit; border: 0; background: none; padding: 0; color: #1f6f8b; cursor: pointer; text-decoration: underline; }
.tc-video-form { display: grid; gap: 10px; }
.tc-video-form label { display: grid; gap: 4px; font-size: 14px; color: #33403a; }
.tc-video-form input { font: inherit; padding: 8px 10px; border: 1px solid #ccd3cc; border-radius: 8px; }
.tc-masked { -webkit-text-security: disc; }
.tc-video-check { border-top: 1px solid #e3e6e1; padding-top: 12px; display: grid; gap: 8px; font-size: 14px; color: #33403a; }
.tc-video-check a { text-decoration: none; }
.tc-screen-anchor { position: absolute; pointer-events: none; }
.tc-present-preview { height: 300px; background: #2b332e; border-radius: 10px; padding: 8px; display: flex; flex-direction: column; }
.tc-header-left, .tc-header-right { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.tc-title { margin: 0; font-size: 22px; }

.tc-tag {
  background: #f0f0f0;
  border-radius: 12px;
  padding: 3px 10px;
  font-size: 13px;
  color: #444;
}
.tc-conn { font-size: 13px; color: #666; }
.tc-conn-connected { color: #1d9e75; }
.tc-conn-reconnecting, .tc-conn-connecting, .tc-conn-minting { color: #e6a700; }
.tc-conn-error, .tc-conn-unavailable { color: #c62828; }

.tc-btn {
  padding: 8px 14px;
  border: 1px solid #ccc;
  border-radius: 6px;
  background: #fff;
  font-size: 14px;
  font-weight: 600;
  cursor: pointer;
}
.tc-btn:hover:not(:disabled) { border-color: #007bff; }
.tc-btn:disabled { opacity: 0.5; cursor: not-allowed; }
.tc-btn-primary { background: #1d9e75; border-color: #1d9e75; color: #fff; }
.tc-btn-primary:hover:not(:disabled) { background: #178a65; border-color: #178a65; }
.tc-btn-danger { color: #c62828; border-color: #e8b4b4; }
.tc-btn-danger:hover { border-color: #c62828; }
.tc-btn-small { padding: 5px 10px; font-size: 13px; }

.tc-muted { color: #888; font-size: 13px; }

/* Deal source + lockstep nav bar */
.tc-deal-bar {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
  margin-bottom: 14px;
  padding: 10px 14px;
  border: 1px solid #dbe6e0;
  border-radius: 10px;
  background: #f5faf7;
}
.tc-deal-status { display: flex; align-items: baseline; gap: 10px; flex-wrap: wrap; min-width: 0; }
.tc-deal-label { font-size: 15px; color: #1b5e20; }
.tc-deal-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.tc-goto { display: inline-flex; align-items: center; gap: 6px; font-size: 13px; color: #555; }
.tc-goto-input {
  width: 56px;
  padding: 5px 6px;
  border: 1px solid #ccc;
  border-radius: 6px;
  font-size: 13px;
}

/* Class management bar: waiting room + dynamic tables */
.tc-class-bar {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
  margin-bottom: 14px;
  padding: 8px 14px;
  border: 1px solid #e2e6ea;
  border-radius: 10px;
  background: #fafbfc;
}
.tc-class-left, .tc-class-right { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.tc-wait { display: inline-flex; align-items: center; gap: 6px; font-size: 13px; color: #444; cursor: pointer; }
.tc-settings-bar {
  display: flex;
  align-items: center;
  gap: 16px;
  flex-wrap: wrap;
  margin-bottom: 14px;
  padding: 8px 14px;
  border: 1px solid #e2e6ea;
  border-radius: 10px;
  background: #fafbfc;
}
.tc-setting { display: inline-flex; align-items: center; gap: 6px; font-size: 13px; color: #555; }
.tc-select-sm { padding: 5px 8px; border: 1px solid #ccc; border-radius: 6px; font-size: 13px; }
.tc-empty-note { margin: 8px 2px; }
.tc-kib-group { font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.04em; color: #99a; margin: 8px 0 2px; }
.tc-kib-parked li { color: #8a6d1a; }

.tc-modal-backdrop {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.45);
  display: flex;
  align-items: flex-start;
  justify-content: center;
  padding: 4vh 16px;
  box-sizing: border-box;
  z-index: 60;
}
.tc-modal-shell { display: flex; flex-direction: column; gap: 8px; }
.tc-load-error {
  color: #c62828;
  font-size: 13px;
  background: #fff;
  border-radius: 8px;
  padding: 6px 10px;
  margin: 0;
}

/* Live monitor grid: density first — fit as many mini-tables as the
   viewport allows (Rick: see everything happening across all tables). */
.tc-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(330px, 1fr));
  gap: 10px;
}
.tc-panel { position: relative; min-width: 0; }
.tc-table {
  background: #fff;
  border: 1px solid #ddd;
  border-radius: 10px;
  padding: 14px;
}
.tc-table-watched :deep(.mt) { border-color: #1d4e89; box-shadow: 0 0 0 1px #1d4e89; }
.tc-table-watched { border-color: #1d9e75; box-shadow: 0 0 0 1px #1d9e75; }
.tc-table-head { display: flex; align-items: center; gap: 8px; margin-bottom: 6px; }
.tc-table-name { font-weight: 700; font-size: 15px; }
.tc-phase {
  font-size: 12px;
  border-radius: 10px;
  padding: 2px 8px;
  text-transform: capitalize;
}
.tc-phase-bidding { background: #fff8e1; color: #8d6e00; }
.tc-phase-play { background: #e3f2fd; color: #1565c0; }
.tc-phase-complete { background: #e8f5e9; color: #1b5e20; }

.tc-table-stats { font-size: 13px; color: #555; margin-bottom: 8px; }
.tc-ready { color: #1d9e75; font-weight: 600; }

.tc-seats { display: flex; gap: 6px; flex-wrap: wrap; }
.tc-seat {
  display: flex;
  align-items: center;
  gap: 5px;
  border: 1px solid #ddd;
  border-radius: 8px;
  background: #f7f7f7;
  padding: 4px 8px;
  font-size: 13px;
  cursor: pointer;
}
.tc-seat:hover { border-color: #007bff; }
.tc-seat-human { background: #eef7f2; }
.tc-seat-open { border-color: #007bff; }
.tc-seat-letter { font-weight: 700; }
.tc-seat-name { color: #444; max-width: 110px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tc-dot { width: 7px; height: 7px; border-radius: 50%; background: #1d9e75; }
.tc-dot-off { background: #bbb; }
.tc-check { color: #1d9e75; font-weight: 700; }

.tc-menu {
  margin-top: 8px;
  border: 1px solid #e0e0e0;
  border-radius: 8px;
  background: #fafafa;
  padding: 10px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  align-items: flex-start;
}
.tc-menu-title { font-size: 13px; font-weight: 700; color: #333; }
.tc-menu-hint { font-size: 12px; color: #888; margin: 2px 0 0; }

.tc-table-actions { display: flex; gap: 8px; margin-top: 10px; }

.tc-kibitzers { background: #fcfcf9; }
.tc-kib-list { margin: 4px 0 0; padding-left: 18px; font-size: 14px; color: #444; }
.tc-kib-list li { margin: 3px 0; }

.tc-kibitz-panel {
  position: fixed;
  inset: 0;
  z-index: 50;
  overflow: auto;
  background: #fdfdfb;
}
.tc-kibitz-bar {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 10px 16px;
  border-bottom: 1px solid #e0e0e0;
}

/* The live desk fills the window; the scene scales its fixed canvas to fit. */
.tc-page-desk { max-width: none; padding: 0; height: 100vh; height: 100dvh; overflow: hidden; background: #1f3a2c; }
.tc-stage { position: absolute; z-index: 5; background: #2b332e; display: flex; flex-direction: column; }
.tc-stage-mirror { flex: 1; min-height: 0; display: flex; flex-direction: column; padding: 12px; box-sizing: border-box; }
.tc-stage-note { margin: 0 0 10px; color: #f2f6f3; font-weight: 600; display: flex; align-items: center; gap: 8px; }
.tc-stage-error { position: absolute; left: 16px; bottom: 12px; background: #fff; padding: 6px 12px; border-radius: 8px; }
.tc-desk { position: relative; width: 100%; height: 100%; display: flex; align-items: center; justify-content: center; }
.tc-connecting { color: #dfe8e2; }
.tc-desk-empty {
  position: absolute; left: 50%; top: 45%; transform: translate(-50%, -50%);
  max-width: 420px; text-align: center; color: #fff; background: rgba(0, 0, 0, 0.35);
  padding: 14px 18px; border-radius: 10px; font-size: 15px; pointer-events: none;
}
.tc-conn-float { position: absolute; left: 12px; bottom: 10px; background: #fff; padding: 3px 10px; border-radius: 12px; }
.tc-notice {
  position: fixed; left: 50%; bottom: 24px; transform: translateX(-50%); z-index: 70;
  background: #333; color: #fff; padding: 10px 16px; border-radius: 8px; font-size: 14px; cursor: pointer;
}
.tc-pop { margin: 10vh auto 0; max-width: 420px; display: grid; gap: 8px; padding: 18px; }
</style>

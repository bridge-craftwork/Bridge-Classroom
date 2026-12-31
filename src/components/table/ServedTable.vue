<template>
  <!-- A seat at a served table (B3: a guest at a friend's or a class table),
       drawn by bridge-components exactly as bridge-gallery's b3-* scenes. The
       table state is useServerEngine's; servedScene.js turns it into a scene. -->
  <div ref="box" class="st-box" :style="{ height: boxH }">
    <div v-if="srv.sessionClosed" class="st-ended">
      <h2>Session ended</h2>
      <p>The host closed this table.</p>
      <button class="st-btn" @click="$emit('exit')">Back</button>
    </div>
    <BridgeScene
      v-else
      :scene="scene"
      :layout="layout"
      :width="size.w"
      :height="size.h"
      :human-seats="humanSeats"
      interactive
      @event="onEvent"
    />

    <TableDiagnostics v-if="srv.showDiagnostics" />

    <ChatBox
      v-if="chatOpen && !srv.sessionClosed"
      title="Table chat"
      :empty="classInfo ? 'Write to your table. Your teacher sees it too.' : 'Write to your table.'"
      :messages="chatMessages"
      @send="sendChat"
      @close="chatOpen = false"
    />

    <div v-if="settingsOpen" class="st-overlay" @click.self="settingsOpen = false">
      <div class="st-modal" role="dialog" aria-label="Table settings">
        <div class="st-modal-head">
          <h3>Table settings</h3>
          <button class="st-x" title="Close" @click="settingsOpen = false">&times;</button>
        </div>
        <template v-if="srv.capabilities.divergence">
          <label class="st-row" title="Compare your calls to BBA's in the auction, once the auction is over.">
            <input type="checkbox" :checked="srv.showBbaCompare" @change="srv.toggleBbaCompare()">
            Show BBA auction comparison
          </label>
          <p v-if="!srv.yourSeat" class="st-note">Takes effect once you’re seated: the comparison is against your own calls.</p>
        </template>
        <BotVersions />
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { BridgeScene } from '@bridge-craftwork/bridge-components/vue'
import { finalContract, isComplete, replay } from '@bridge-craftwork/bridge-components/core'
import '@bridge-craftwork/bridge-components/css'
import { useServerEngine } from '../../composables/engines/serverEngine.js'
import { useRemoteTable } from '../../composables/useRemoteTable.js'
import { servedScene, servedHumanSeats } from '../../utils/servedScene.js'
import { useStepAway } from '../../composables/useStepAway.js'
import { useDisplay } from '../../composables/useDisplay.js'
import { expectedCall, expectedCard, normCall, normCard, sayCall, sayCard } from '../../utils/boardScript.js'
import { chatMessage } from '../../utils/display.js'
import BotVersions from '../BotVersions.vue'
import ChatBox from './ChatBox.vue'
import TableDiagnostics from './TableDiagnostics.vue'

const props = defineProps({
  /** The signed-in player's initials, for the account button (none for a guest). */
  initials: { type: String, default: '' },
})
const emit = defineEmits(['exit', 'account'])

const srv = reactive(useServerEngine())
const { plays } = useRemoteTable()
const { stepAway } = useStepAway()
// The display relay: what the teacher set for this table or seat (src/utils/display.js).
const relay = useDisplay()
const here = computed(() => ({ tableId: srv.tableId, seats: srv.yourSeats || [] }))
const showAll = computed(() => relay.value('cards.show', here.value) === 'all')
const must = computed(() => relay.value('script.must', here.value) || {})
const claimOff = computed(() => !!relay.value('claim.off', here.value))
const undoOff = computed(() => !!relay.value('undo.off', here.value))
// Set by the teacher's console: this is a class, so Help! reaches someone.
const classInfo = computed(() => relay.value('class', here.value) || null)

// ── table chat (the relay's `chat` log: the teacher's to everyone, and this table's)
const chatOpen = ref(false)
const chatSeen = ref(0)
const me = computed(() => ({ name: srv.yourName, seats: srv.yourSeats || [] }))
const chatMessages = computed(() => relay.log('chat', here.value).map((f) => chatMessage(f, { me: me.value })))
const chatUnread = computed(() => chatOpen.value ? 0 : chatMessages.value.filter((m) => !m.mine && m.at > chatSeen.value).length)
watch([chatOpen, () => chatMessages.value.length], () => {
  if (chatOpen.value) chatSeen.value = chatMessages.value.at(-1)?.at || chatSeen.value
})
function sendChat(text) {
  if (srv.tableId) relay.append(`table:${srv.tableId}`, 'chat', { text })
}

// ── Help!: a request to the teacher, until they've seen it (`help.ack`) or it's taken back
const helpAsked = ref(0) // when, in ms; 0 = not asked
const helpKey = computed(() => `help.${srv.tableId}.${srv.yourSeat}`)
const helpAck = computed(() => relay.value('help.ack', here.value) || 0)
watch(helpAck, (at) => {
  if (helpAsked.value && at >= helpAsked.value) {
    helpAsked.value = 0
    ui.info = { text: `${classInfo.value?.teacher || 'Your teacher'} has seen your Help!` }
  }
})
watch(() => srv.tableId, () => { helpAsked.value = 0 })
function toggleHelp() {
  if (!srv.tableId || !srv.yourSeat) return
  if (helpAsked.value) {
    relay.set('teacher', helpKey.value, null)
    helpAsked.value = 0
  } else {
    helpAsked.value = Date.now()
    relay.set('teacher', helpKey.value, { asked: helpAsked.value })
  }
}

// ── what the scene is drawn from ─────────────────────────────────────────
const ui = reactive({ claimChosen: null, info: null })
const settingsOpen = ref(false)
const canUndo = computed(() =>
  srv.seq !== 0 && srv.connectionStatus === 'connected' && (srv.hasHumanSeat || srv.botsPaused))

const table = computed(() => ({
  dealLoaded: srv.dealLoaded,
  boardNumber: srv.boardNumber,
  dealer: srv.dealer,
  vulnerable: srv.vulnerable,
  phase: srv.phase,
  boardMode: srv.boardMode,
  auction: srv.auction,
  plays: plays.value,
  hands: srv.hands,
  handCounts: srv.handCounts,
  // the teacher can show students all four hands
  hiddenSeats: showAll.value ? [] : srv.displayHiddenSeats,
  yourSeat: srv.yourSeat,
  yourSeats: srv.yourSeats,
  seats: srv.seats,
  nextToAct: srv.nextToAct,
  clickableSeat: srv.clickableSeat,
  dummySeat: srv.dummySeat,
  botThinking: srv.botThinking,
  botsPaused: srv.botsPaused,
  meanings: srv.meanings,
  divergedBids: srv.divergedBids,
  boardComplete: srv.boardComplete,
  claimNote: srv.claimNote,
  claimRecord: srv.boardComplete?.claim || srv.claim || null,
  botMode: srv.botMode,
  tricksTaken: srv.tricksTaken,
  doubleDummy: srv.doubleDummy,
  ddPar: srv.ddPar,
  connection: srv.connectionStatus,
  connectionLabel: srv.connectionLabel,
  errorMessage: srv.errorMessage,
  undoBy: srv.undoBy,
  pausedLabel: srv.pausedLabel,
  remainingTricks: srv.remainingTricks,
  // the teacher can turn Claim and Undo off (the relay)
  canClaim: !claimOff.value && srv.canClaim && srv.connectionStatus === 'connected' && srv.remainingTricks > 0,
  claim: srv.claimFlow,
  canUndo: canUndo.value && !undoOff.value,
  hideAuction: !!relay.value('auction.hide', here.value),
  hideLastTrick: !!relay.value('trick.hideLast', here.value),
  canHelp: !!classInfo.value && !!srv.yourSeat,
  inClass: !!classInfo.value,
  helpAsked: !!helpAsked.value,
  canChat: !!srv.tableId,
  chatUnread: chatUnread.value,
  canDeal: srv.canDeal,
  tableTitle: srv.tableTitle,
  // in a class the deal source's name stays hidden unless the teacher shows it (it can give the hands away)
  setLabel: classInfo.value && !relay.value('source.show', here.value) ? null : srv.setLabel,
  initials: props.initials,
}))
const scene = computed(() => servedScene(table.value, ui))
const humanSeats = computed(() => servedHumanSeats(table.value))

// A new call or card clears a call's meaning shown in the panel.
watch(() => [srv.auction.length, plays.value.length, srv.boardNumber], () => { ui.info = null })
// A new claim starts at "all of them".
watch(() => srv.claimFlow.open, (open) => { if (open) ui.claimChosen = null })

// ── clicks ───────────────────────────────────────────────────────────────
function onEvent(ev) {
  if (ev.type === 'call') {
    const call = ev.call === 'P' ? 'Pass' : ev.call
    if (followsTheFile('call', call)) srv.onBid(call)
  } else if (ev.type === 'card') {
    if (followsTheFile('card', ev.card, ev.seat)) srv.onCardClick({ seat: ev.seat, suit: ev.card[0], rank: ev.card.slice(1) })
  }
  else if (ev.type === 'callinfo') showMeaning(Number(ev.value))
  else if (ev.type === 'claimtricks') ui.claimChosen = Number(ev.value)
  else if (ev.type === 'action') onAction(ev.id)
}
function onAction(id) {
  if (id === 'leave') emit('exit')
  else if (id === 'undo' && table.value.canUndo) srv.onUndo()
  else if (id === 'claim' && table.value.canClaim) srv.claimFlow.openForm()
  else if (id === 'help') toggleHelp()
  else if (id === 'away') stepAway(true)
  else if (id === 'chat') chatOpen.value = !chatOpen.value
  else if (id === 'claim-send') {
    if (!srv.claimFlow.checking) srv.claimFlow.confirm(ui.claimChosen ?? srv.remainingTricks)
  } else if (id === 'claim-cancel') srv.claimFlow.cancel()
  else if (id === 'settings') settingsOpen.value = true
  else if (id === 'next-deal') srv.onNextDeal()
  else if (id === 'account') emit('account')
}
// "The students must bid / play the file's…" (the teacher's board script, via
// the relay): a call or card that isn't the file's is refused. The first miss
// says try again; the second says what the lesson does here.
const misses = {}
watch(() => srv.boardNumber, () => { for (const k of Object.keys(misses)) delete misses[k] })
function followsTheFile(kind, what, seat) {
  if (kind === 'call') {
    if (!must.value.auction) return true
    const want = expectedCall(srv.script, srv.auction)
    if (!want || normCall(want) === normCall(what)) return true
    return refuse(`call:${srv.auction.length}`, 'That isn’t the lesson’s call. Try again.', `The lesson’s call here is ${sayCall(want)}.`)
  }
  if (!must.value.play) return true
  const dealer = srv.dealer || 'N'
  const auction = srv.auction || []
  const contract = isComplete(auction) ? finalContract(auction, dealer) : null
  const bySeat = contract ? replay(contract, plays.value).bySeat : {}
  const want = expectedCard(srv.script, seat, bySeat)
  if (!want || normCard(want) === normCard(what)) return true
  return refuse(`card:${plays.value.length}`, 'That isn’t the lesson’s card. Try again.', `The lesson plays ${sayCard(want)} here.`)
}
function refuse(at, first, then) {
  misses[at] = (misses[at] || 0) + 1
  ui.info = { text: misses[at] > 1 ? then : first }
  return false
}

// Tapping a call shows what it means (touch screens have no hover).
const SEAT_NAME = { N: 'North', E: 'East', S: 'South', W: 'West' }
function showMeaning(i) {
  const call = scene.value.auction[i]
  if (!call) return
  const seat = ['N', 'E', 'S', 'W'][(['N', 'E', 'S', 'W'].indexOf(scene.value.dealer) + i) % 4]
  const note = scene.value.notes[i]
  const bba = scene.value.diverged[i]
  const said = call === 'P' ? 'Pass' : call.replace(/([1-7])([CDHS])$/, (m, l, s) => l + { C: '♣', D: '♦', H: '♥', S: '♠' }[s])
  const parts = [note?.text, bba ? `BBA would bid ${bba === 'P' || bba === 'Pass' ? 'Pass' : bba}.` : ''].filter(Boolean)
  ui.info = parts.length ? { text: `${SEAT_NAME[seat]}’s ${said}: ${parts.join(' ')}` } : null
}

// ── size: the table fills the window below whatever sits above it ────────
const box = ref(null)
const size = ref({ w: 1600, h: 900 })
const boxH = ref('100vh')
const layout = computed(() => {
  const r = size.value.w / Math.max(1, size.value.h)
  return r >= 1.62 ? 'wide' : r >= 1.1 ? 'standard' : 'tall'
})
function measure() {
  const el = box.value
  if (!el) return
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
  // something appearing above the table (the class page's bar, "your table is
  // featured") moves it down without resizing it: the page grows, so watch that too
  ro.observe(document.body)
  window.addEventListener('resize', measure)
})
onBeforeUnmount(() => {
  ro?.disconnect()
  window.removeEventListener('resize', measure)
})
</script>

<style scoped>
.st-box { position: relative; width: 100%; overflow: hidden; background: #1f3b2d; display: flex; justify-content: center; }
.st-ended { margin: auto; text-align: center; color: #fff; font-size: 18px; }
.st-btn { font: inherit; padding: 10px 22px; border-radius: 10px; border: 0; background: #1f7a4f; color: #fff; font-weight: 700; cursor: pointer; }
.st-overlay { position: fixed; inset: 0; background: rgb(0 0 0 / 0.5); display: flex; align-items: center; justify-content: center; z-index: 2000; }
.st-modal { background: #fff; border-radius: 10px; width: min(400px, 92vw); max-height: 90dvh; overflow-y: auto; padding: 18px 20px; font-size: 16px; }
.st-modal-head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 10px; }
.st-modal-head h3 { margin: 0; font-size: 20px; }
.st-x { font-size: 26px; line-height: 1; border: 0; background: none; cursor: pointer; color: #555; }
.st-row { display: flex; align-items: center; gap: 10px; padding: 8px 0; cursor: pointer; }
.st-note { margin: 0 0 8px; color: #666; font-size: 14px; }
</style>

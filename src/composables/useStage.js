// useStage — what the teacher is presenting, for everyone in a class session.
// Folds `stage` / `stage_ev` frames from the table socket (the same connection
// the table uses), and lets the console get a pairing code for lesson-stage or
// the browser presenter page. See utils/stage.js and the table service's
// docs/stage-protocol.md.
//
// Singleton pattern (module-level state) per project convention.

import { ref } from 'vue'
import { useTableSocket } from './useTableSocket.js'
import { applyStageFrame, emptyStage, FEATURE_SHOW } from '../utils/stage.js'
import { applyFeaturedFrame, emptyFeatured } from '../utils/featuredTable.js'

const socket = useTableSocket()
const stage = ref(emptyStage())
const code = ref(null)
// The featured table's play, for a student who isn't at it (utils/featuredTable.js).
const featured = ref(emptyFeatured())
let unsubscribe = null
let codeWaiters = []

function handle(msg) {
  if (msg.t === 'stage' || msg.t === 'stage_ev') {
    stage.value = applyStageFrame(stage.value, msg)
    if (stage.value.focus !== 'feature') featured.value = emptyFeatured()
  } else if (msg.t === 'featured') featured.value = applyFeaturedFrame(featured.value, msg)
  else if (msg.t === 'stage_code') {
    code.value = msg.code
    if (typeof msg.presenter === 'boolean') stage.value = { ...stage.value, presenter: msg.presenter }
    codeWaiters.forEach((r) => r(msg.code))
    codeWaiters = []
  } else if (msg.t === 'event' && msg.kind === 'session_closed') {
    stage.value = emptyStage()
    featured.value = emptyFeatured()
    code.value = null
  }
}

function attach() {
  if (!unsubscribe) unsubscribe = socket.onMessage(handle)
}

/** Console: a pairing code for the presenter (a new one replaces the old). */
function pair() {
  attach()
  return new Promise((resolve, reject) => {
    codeWaiters.push(resolve)
    if (!socket.send({ t: 'stage_pair' })) reject(new Error('not connected'))
    setTimeout(() => reject(new Error('no answer from the table service')), 5000)
  })
}

/**
 * Console: send the whole class to the stage ('present'), the shared window
 * ('screen'), their tables ('tables'), or one table everyone watches
 * ('feature', with `table` and the hands they see face up).
 */
function setFocus(focus, { table = null, show = FEATURE_SHOW } = {}) {
  if (focus === 'feature') {
    if (!table) return
    stage.value = { ...stage.value, focus, feature: { table, show } }
    socket.send({ t: 'stage_focus', focus, table, show })
    return
  }
  stage.value = { ...stage.value, focus, feature: null }
  socket.send({ t: 'stage_focus', focus })
}

/** Console: which hands the class sees at the featured table. */
function setFeatureShow(show) {
  if (stage.value.focus !== 'feature' || !stage.value.feature) return
  stage.value = { ...stage.value, feature: { ...stage.value.feature, show } }
  socket.send({ t: 'stage_feature_show', show })
}

/** Console: take the stage down for everyone. */
function endStage() {
  socket.send({ t: 'stage_end' })
}

export function useStage() {
  attach()
  return { stage, code, featured, pair, endStage, setFocus, setFeatureShow }
}

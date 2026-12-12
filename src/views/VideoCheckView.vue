<template>
  <!-- #/video-check?class=<host code> (or ?game=<the class link>): a page students open BEFORE class to
       check their camera, microphone and speakers for the class video, and to
       save their name, so on the day they only open the class link. Nothing
       here joins Zoom: it tests this device on its own. -->
  <div class="vc-page">
    <div class="vc-brand">
      <span class="vc-brand-name">♠ Bridge Classroom</span>
      <span class="vc-brand-sub">Online bridge lessons</span>
    </div>
    <header class="vc-head">
      <p class="vc-kicker">Getting ready for your online lessons</p>
      <h1>Check your camera, microphone and sound</h1>
      <p>Do this on the <strong>same computer or iPad, in the same browser,</strong> you’ll use for class. It takes about two minutes, and nobody else can see or hear you.</p>
    </header>

    <!-- 1. Who you are: a member (their account, its sign-in refreshed) or a guest name -->
    <section class="vc-step" :class="{ done: member || nameSaved }">
      <h2><span class="vc-n">1</span> Who you are</h2>
      <p v-if="checkingMember">Checking…</p>
      <template v-else-if="member">
        <p class="vc-good">✓ You’re signed in to Bridge Classroom as {{ memberName }}.</p>
        <p class="vc-muted">You’ll join class with your account, so your hands are saved to it. Your sign-in on this device has been refreshed.</p>
      </template>
      <template v-else>
        <p>Type the name the class should see. It’s remembered for class day.</p>
        <div class="vc-row">
          <input v-model="name" class="vc-input" placeholder="First and last name" maxlength="60" @keydown.enter="saveName" />
          <button class="vc-btn" :disabled="!name.trim()" @click="saveName">{{ nameSaved ? 'Saved ✓' : 'Save' }}</button>
        </div>
        <p class="vc-muted">
          Have a Bridge Classroom account, or want one (it’s free)?
          <a :href="appLink" target="_blank" rel="noopener">Sign in or sign up</a>
          in a new tab, then come back and <button class="vc-link-btn" @click="reload">check again</button>.
          Without one you join as a guest, which works fine.
        </p>
      </template>
    </section>

    <!-- 2. Browser -->
    <section class="vc-step" :class="{ done: support?.video && support?.audio, bad: support && !(support.video && support.audio) }">
      <h2><span class="vc-n">2</span> Your browser</h2>
      <p v-if="support === undefined">Checking…</p>
      <p v-else-if="support === null" class="vc-bad">Couldn’t load the class video software. Check your internet connection and reload this page.</p>
      <p v-else-if="support.video && support.audio" class="vc-good">✓ This browser can join the class video.</p>
      <p v-else class="vc-bad">This browser can’t join the class video. {{ browserTip }}</p>
    </section>

    <!-- 3. Camera -->
    <section class="vc-step" :class="{ done: camOk, bad: camError }">
      <h2><span class="vc-n">3</span> Camera</h2>
      <p v-if="!camStream">Click the button. If your browser asks to use the camera, click <strong>Allow</strong>.</p>
      <div v-if="camStream || bgTrack || bgBusy" class="vc-preview">
        <video v-show="!bgTrack && !bgBusy" ref="camEl" autoplay playsinline muted></video>
        <div v-show="bgTrack || bgBusy" ref="bgCanvas" class="vc-bg-box"></div>
      </div>
      <div class="vc-row">
        <button v-if="!camStream" class="vc-btn vc-primary" @click="startCamera">Turn on my camera</button>
        <label v-if="cameras.length > 1" class="vc-pick">Camera
          <select v-model="pick.camera" @change="startCamera">
            <option v-for="d in cameras" :key="d.deviceId" :value="d.deviceId">{{ d.label || 'Camera' }}</option>
          </select>
        </label>
      </div>
      <p v-if="camStream && !camOk" class="vc-ask">Can you see yourself? <button class="vc-btn" @click="camOk = true">Yes</button></p>
      <p v-if="camOk" class="vc-good">✓ Camera works.</p>
      <p v-if="camError" class="vc-bad">{{ camError }}</p>
      <div v-if="camOk" class="vc-bg">
        <p><strong>Background</strong> (optional): blur what’s behind you, or put a picture there. You can change it in class too, with <strong>🖼 Background</strong>.</p>
        <div class="vc-row">
          <button class="vc-btn" :class="{ 'vc-on': !bg }" @click="pickBg(null)">None</button>
          <button class="vc-btn" :class="{ 'vc-on': bg === 'blur' }" @click="pickBg('blur')">Blur</button>
          <button v-if="bgImage" class="vc-btn" :class="{ 'vc-on': bg && bg === bgImage }" @click="pickBg(bgImage)">My picture</button>
          <button class="vc-btn" @click="bgFile?.click()">Choose a picture…</button>
          <input ref="bgFile" type="file" accept="image/*" hidden @change="onBgFile" />
        </div>
        <p v-if="bgBusy" class="vc-muted">Putting your background in place…</p>
        <p v-if="bgError" class="vc-bad">{{ bgError }}</p>
      </div>
    </section>

    <!-- 4. Microphone -->
    <section class="vc-step" :class="{ done: micOk, bad: micError }">
      <h2><span class="vc-n">4</span> Microphone</h2>
      <p v-if="!micStream">Click the button, allow the microphone, then say something.</p>
      <div class="vc-row">
        <button v-if="!micStream" class="vc-btn vc-primary" @click="startMic">Test my microphone</button>
        <label v-if="mics.length > 1" class="vc-pick">Microphone
          <select v-model="pick.mic" @change="startMic">
            <option v-for="d in mics" :key="d.deviceId" :value="d.deviceId">{{ d.label || 'Microphone' }}</option>
          </select>
        </label>
      </div>
      <div v-if="micStream" class="vc-meter" aria-label="Microphone level"><div :style="{ width: Math.round(level * 100) + '%' }"></div></div>
      <p v-if="micStream && !micOk" class="vc-muted">Talk and watch the green bar move.</p>
      <p v-if="micOk" class="vc-good">✓ Your microphone hears you.</p>
      <p v-if="micError" class="vc-bad">{{ micError }}</p>
    </section>

    <!-- 5. Speakers -->
    <section class="vc-step" :class="{ done: soundOk }">
      <h2><span class="vc-n">5</span> Speakers or headphones</h2>
      <p>Turn your volume up, then play the test sound.</p>
      <div class="vc-row">
        <button class="vc-btn vc-primary" @click="playSound">▶ Play the test sound</button>
        <label v-if="speakers.length > 1" class="vc-pick">Play through
          <select v-model="pick.speaker">
            <option v-for="d in speakers" :key="d.deviceId" :value="d.deviceId">{{ d.label || 'Speaker' }}</option>
          </select>
        </label>
      </div>
      <p v-if="played && !soundOk" class="vc-ask">Did you hear it?
        <button class="vc-btn" @click="soundOk = true">Yes</button>
        <button class="vc-btn" @click="noSound = true">No</button>
      </p>
      <p v-if="noSound && !soundOk" class="vc-bad">Check the volume, and that the sound isn’t muted. With headphones plugged in, the sound goes to them. {{ speakers.length > 1 ? 'Or pick other speakers above.' : '' }}</p>
      <p v-if="soundOk" class="vc-good">✓ You can hear the class.</p>
    </section>

    <!-- 6. Screen: can they see all of what the teacher shows? -->
    <section class="vc-step" :class="{ done: screenOk }">
      <h2><span class="vc-n">6</span> Your screen</h2>
      <p>In class, the teacher’s screen fills your browser window. Check you can see all of it.</p>
      <p v-for="tip in screenTips" :key="tip" class="vc-tip">💡 {{ tip }}</p>
      <div class="vc-row">
        <button class="vc-btn vc-primary" @click="showScreenTest = true">Show the screen test</button>
      </div>
      <p v-if="screenOk" class="vc-good">✓ You can see the whole screen.</p>
      <p v-else-if="screenBad" class="vc-bad">
        Make your browser window fill your screen (on a Mac, click the green button at its top left; on Windows,
        double-click its title bar), and reset the zoom: hold <strong>{{ isMac ? '⌘' : 'Ctrl' }}</strong> and press
        <strong>0</strong>. Then show the screen test again.
      </p>
    </section>

    <!-- The screen test: shaped like the class page (a bar, then the teacher's screen) -->
    <div v-if="showScreenTest" class="vc-test" role="dialog" aria-label="Screen test">
      <div class="vc-test-bar">Screen test · this is where your class page’s buttons are</div>
      <div class="vc-test-screen">
        <span class="vc-corner tl">1</span><span class="vc-corner tr">2</span>
        <span class="vc-corner bl">3</span><span class="vc-corner br">4</span>
        <div class="vc-test-card">
          <p class="vc-test-hand">♠ A K Q 4 &nbsp; ♥ J 10 9 &nbsp; ♦ 8 6 3 &nbsp; ♣ K 7 5</p>
          <p>Can you see all four green corners, <strong>1 2 3 4</strong>, with nothing covering them?</p>
          <div class="vc-row vc-center">
            <button class="vc-btn vc-primary" @click="answerScreen(true)">Yes, all four</button>
            <button class="vc-btn" @click="answerScreen(false)">No</button>
          </div>
        </div>
      </div>
    </div>

    <!-- 7. Save the class link: instructions for the browser they're using -->
    <section v-if="classLink" class="vc-step" :class="{ done: bookmarked }">
      <h2><span class="vc-n">7</span> Save your class link</h2>
      <p>So you can find class again next week. You’re using <strong>{{ browser.label }}</strong>:</p>
      <ol class="vc-steps">
        <li v-for="(line, i) in bookmarkSteps" :key="i" v-html="line"></li>
      </ol>
      <div class="vc-row">
        <a class="vc-btn vc-primary" :href="classLink" target="_blank" rel="noopener">Open my class page ↗</a>
        <button class="vc-btn" @click="copyClassLink">{{ linkCopied ? 'Copied ✓' : 'Copy the link' }}</button>
        <button class="vc-btn" @click="bookmarked = true">{{ bookmarked ? 'Saved ✓' : 'I saved it' }}</button>
      </div>
      <p class="vc-muted">
        Not working? Copy the link and email it to yourself: on class day, open that email and click it.
        <button class="vc-link-btn" @click="showAllBrowsers = !showAllBrowsers">{{ showAllBrowsers ? 'Hide' : 'Show' }} the steps for other browsers</button>
      </p>
      <div v-if="showAllBrowsers" class="vc-others">
        <div v-for="b in otherBrowsers" :key="b.key">
          <strong>{{ b.label }}</strong>
          <ol class="vc-steps"><li v-for="(line, i) in b.steps" :key="i" v-html="line"></li></ol>
        </div>
      </div>
    </section>

    <!-- Done -->
    <section class="vc-step vc-final" :class="{ done: ready }">
      <h2>{{ ready ? 'You’re ready for class' : 'When every step has a ✓, you’re ready' }}</h2>
      <p v-if="classLink">On class day, open your class link{{ ready ? '' : ' (from the same email)' }}:</p>
      <p v-if="classLink"><a class="vc-link" :href="classLink">{{ classLink }}</a></p>
      <p v-else>On class day, open the class link your teacher sent you.</p>
      <p class="vc-muted">Your class page will offer <strong>Join the video</strong>: click it. You’ll join with your microphone muted; click <strong>Unmute</strong> to talk.</p>
    </section>
  </div>
</template>

<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { classVideoSupport, preloadClassVideo, savedDevices, saveDevices, savedBackground, saveBackground, previewBackground } from '../utils/classVideo.js'
import { useUserStore } from '../composables/useUserStore.js'
import { classRouteFrom } from '../utils/classLinkParam.js'

// The same key the class page reads, so the name is filled in on the day.
const GUEST_NAME_KEY = 'bridgeTableGuestName'

const route = useRoute()
// The class link stays on THIS site (.com or .org): it's the one the student just
// checked, and where step 1 refreshed their sign-in.
const classRoute = computed(() => classRouteFrom(typeof window === 'undefined' ? '' : window.location.href, route.query.class))
const classLink = computed(() => (classRoute.value ? `${window.location.origin}${window.location.pathname}${classRoute.value}` : ''))

// 1. Who you are. A member's sign-in is restored from the device's cookie if
// the browser cleared the page's storage (Safari does after a week away), or
// the cookie is minted if this device never had one: either way, class day
// recognises them.
const userStore = useUserStore()
const checkingMember = ref(true)
const member = computed(() => userStore.currentUser.value)
const memberName = computed(() => `${member.value?.firstName || ''} ${member.value?.lastName || ''}`.trim() || 'your account')
const appLink = computed(() => `${location.pathname}#/`)
const reload = () => location.reload()
async function checkMember() {
  userStore.initialize()
  try {
    if (!userStore.currentUser.value) await userStore.restoreSessionFromCookie()
    else await userStore.backfillSessionCookie()
  } finally {
    checkingMember.value = false
  }
}

const storedName = (() => { try { return localStorage.getItem(GUEST_NAME_KEY) || '' } catch { return '' } })()
const name = ref(storedName)
const nameSaved = ref(!!storedName)
watch(name, () => { nameSaved.value = false })
function saveName() {
  const n = name.value.trim()
  if (!n) return
  try { localStorage.setItem(GUEST_NAME_KEY, n) } catch { /* private window: still fine for today */ }
  name.value = n
  nextTick(() => { nameSaved.value = true })
}

// 2. Browser: the class video software's own check (and its files fetched now,
// so class day starts faster).
const support = ref(undefined)
const browserTip = computed(() => {
  const ua = navigator.userAgent
  if (/iPad|iPhone/.test(ua)) return 'Update your iPad (Settings → General → Software Update) and use Safari.'
  return 'Use an up-to-date Chrome, Edge, Safari or Firefox.'
})

// Devices: the ones picked here are used on class day.
const pick = reactive({ camera: '', mic: '', speaker: '', ...savedDevices() })
const cameras = ref([])
const mics = ref([])
const speakers = ref([])
async function listDevices() {
  try {
    const all = await navigator.mediaDevices.enumerateDevices()
    cameras.value = all.filter((d) => d.kind === 'videoinput' && d.deviceId)
    mics.value = all.filter((d) => d.kind === 'audioinput' && d.deviceId)
    // Choosing speakers needs setSinkId (not in Safari).
    speakers.value = 'setSinkId' in HTMLMediaElement.prototype ? all.filter((d) => d.kind === 'audiooutput' && d.deviceId) : []
    // Show what's in use: the system default until something else is picked.
    const first = (list) => (list.find((d) => d.deviceId === 'default') || list[0])?.deviceId || ''
    if (!speakers.value.some((d) => d.deviceId === pick.speaker)) pick.speaker = first(speakers.value)
    if (!pick.mic && mics.value.length) pick.mic = first(mics.value)
    if (!pick.camera && cameras.value.length) pick.camera = first(cameras.value)
  } catch { /* no device list: the defaults are used */ }
}
watch(pick, () => saveDevices({ camera: pick.camera, mic: pick.mic, speaker: pick.speaker }))

function why(e, thing) {
  if (e?.name === 'NotAllowedError') return `The browser is blocking the ${thing}. Click the camera or lock icon in the address bar, allow the ${thing} for this site, and try again.`
  if (e?.name === 'NotFoundError') return `No ${thing} was found. Plug one in (or check it’s switched on) and try again.`
  if (e?.name === 'NotReadableError') return `Another program is using the ${thing} (Zoom, Teams, FaceTime…). Close it and try again.`
  return `Couldn’t start the ${thing}${e?.message ? `: ${e.message}` : ''}.`
}

// 3. Camera
const camEl = ref(null)
const camStream = ref(null)
const camOk = ref(false)
const camError = ref('')
async function startCamera() {
  camError.value = ''
  camStream.value?.getTracks().forEach((t) => t.stop())
  try {
    const s = await navigator.mediaDevices.getUserMedia({ video: pick.camera ? { deviceId: { exact: pick.camera } } : true })
    camStream.value = s
    pick.camera = s.getVideoTracks()[0]?.getSettings().deviceId || pick.camera
    await listDevices()
    await nextTick()
    if (camEl.value) camEl.value.srcObject = s
  } catch (e) {
    camStream.value = null
    if (pick.camera && e?.name === 'OverconstrainedError') { pick.camera = ''; return startCamera() }
    camError.value = why(e, 'camera')
  }
}

// The camera background, previewed with the class video's own software and
// saved for class (the same storage the class video reads).
const BG_IMAGE_KEY = 'cv-background-image'
const bg = ref(savedBackground())
const bgImage = ref((() => { try { return localStorage.getItem(BG_IMAGE_KEY) || '' } catch { return '' } })())
const bgFile = ref(null)
const bgCanvas = ref(null)
const bgTrack = ref(null)
const bgBusy = ref(false)
const bgError = ref('')
async function pickBg(choice) {
  bgError.value = ''
  bg.value = choice
  saveBackground(choice)
  await bgTrack.value?.stop().catch(() => {})
  bgTrack.value = null
  if (!choice) { if (!camStream.value) startCamera(); return }
  bgBusy.value = true
  // The plain preview lets go of the camera while the background preview has it.
  camStream.value?.getTracks().forEach((t) => t.stop())
  try {
    await nextTick()
    bgTrack.value = await previewBackground(bgCanvas.value, { cameraId: pick.camera, background: choice })
  } catch (e) {
    console.warn('[video check] background', e)
    bgTrack.value = null
    bgError.value = 'This browser can’t put a background behind you. Try Chrome or Edge on a computer; on this device, class works fine without one.'
    bg.value = null
    saveBackground(null)
    startCamera()
  } finally {
    bgBusy.value = false
  }
}
async function onBgFile(e) {
  const file = e.target.files?.[0]
  e.target.value = ''
  if (!file) return
  const img = await createImageBitmap(file)
  const scale = Math.min(1, 1280 / img.width, 720 / img.height)
  const c = document.createElement('canvas')
  c.width = Math.round(img.width * scale)
  c.height = Math.round(img.height * scale)
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height)
  bgImage.value = c.toDataURL('image/jpeg', 0.85)
  try { localStorage.setItem(BG_IMAGE_KEY, bgImage.value) } catch { /* too big to keep; used this time */ }
  pickBg(bgImage.value)
}

// 4. Microphone: a level meter
const micStream = ref(null)
const micOk = ref(false)
const micError = ref('')
const level = ref(0)
let audioCtx = null
let raf = 0
async function startMic() {
  micError.value = ''
  micStream.value?.getTracks().forEach((t) => t.stop())
  cancelAnimationFrame(raf)
  try {
    const s = await navigator.mediaDevices.getUserMedia({ audio: pick.mic ? { deviceId: { exact: pick.mic } } : true })
    micStream.value = s
    pick.mic = s.getAudioTracks()[0]?.getSettings().deviceId || pick.mic
    await listDevices()
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)()
    await audioCtx.resume()
    const analyser = audioCtx.createAnalyser()
    analyser.fftSize = 1024
    audioCtx.createMediaStreamSource(s).connect(analyser)
    const buf = new Float32Array(analyser.fftSize)
    let loud = 0
    const tick = () => {
      analyser.getFloatTimeDomainData(buf)
      let sum = 0
      for (const v of buf) sum += v * v
      const rms = Math.sqrt(sum / buf.length)
      level.value = Math.min(1, rms * 6)
      // A few moments of speech-like level: it hears you.
      if (rms > 0.03) loud++
      if (loud > 15) micOk.value = true
      raf = requestAnimationFrame(tick)
    }
    tick()
  } catch (e) {
    micStream.value = null
    if (pick.mic && e?.name === 'OverconstrainedError') { pick.mic = ''; return startMic() }
    micError.value = why(e, 'microphone')
  }
}

// 5. Speakers: a short two-note chime, made here (no file to download)
const played = ref(false)
const soundOk = ref(false)
const noSound = ref(false)
function chimeWav() {
  const rate = 22050
  const notes = [[659.25, 0.35], [880, 0.55]]
  const total = notes.reduce((k, [, d]) => k + d, 0)
  const n = Math.floor(rate * total)
  const data = new DataView(new ArrayBuffer(44 + n * 2))
  const str = (o, t) => [...t].forEach((c, i) => data.setUint8(o + i, c.charCodeAt(0)))
  str(0, 'RIFF'); data.setUint32(4, 36 + n * 2, true); str(8, 'WAVEfmt ')
  data.setUint32(16, 16, true); data.setUint16(20, 1, true); data.setUint16(22, 1, true)
  data.setUint32(24, rate, true); data.setUint32(28, rate * 2, true); data.setUint16(32, 2, true); data.setUint16(34, 16, true)
  str(36, 'data'); data.setUint32(40, n * 2, true)
  let i = 0
  for (const [f, d] of notes) {
    const len = Math.floor(rate * d)
    for (let j = 0; j < len && i < n; j++, i++) {
      const env = Math.min(1, j / 200) * Math.exp(-3 * j / len)
      data.setInt16(44 + i * 2, Math.sin((2 * Math.PI * f * j) / rate) * env * 0.6 * 32767, true)
    }
  }
  return URL.createObjectURL(new Blob([data], { type: 'audio/wav' }))
}
let chime = null
async function playSound() {
  chime = chime || chimeWav()
  played.value = true
  noSound.value = false
  const a = new Audio(chime)
  // Neither is awaited: on some outputs they settle only when the sound ends.
  const play = () => a.play().catch(() => {})
  if (pick.speaker && a.setSinkId) a.setSinkId(pick.speaker).then(play, play)
  else play()
}

// 6. Screen: the window filling the screen, and not zoomed in.
const isMac = /Mac/.test(navigator.platform || navigator.userAgent)
const showScreenTest = ref(false)
const screenOk = ref(false)
const screenBad = ref(false)
function answerScreen(ok) {
  showScreenTest.value = false
  screenOk.value = ok
  screenBad.value = !ok
}
const viewport = ref({ w: window.innerWidth, h: window.innerHeight })
const onResize = () => { viewport.value = { w: window.innerWidth, h: window.innerHeight } }
const screenTips = computed(() => {
  const tips = []
  const { w, h } = viewport.value
  const touch = /iPad|iPhone/.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Mac/.test(navigator.userAgent))
  if (touch) {
    if ((window.visualViewport?.scale || 1) > 1.05) tips.push('You’re zoomed in: pinch with two fingers (bring them together) until the whole page fits.')
    if (w < h) tips.push('Turn your iPad sideways: the teacher’s screen is wider than it is tall.')
    return tips
  }
  // Much smaller than the screen: the window isn't maximised (or hangs off the edge).
  const sw = window.screen?.availWidth || w
  const sh = window.screen?.availHeight || h
  if (window.outerWidth < sw * 0.85 || window.outerHeight < sh * 0.85) tips.push('Your browser window is smaller than your screen. Make it fill the screen (maximize it) so the teacher’s screen is as big as it can be.')
  const bottom = (window.screenY || 0) + window.outerHeight
  const top = window.screen?.availTop || 0
  if (bottom > top + sh + 40) tips.push('Part of your browser window hangs off the bottom of your screen. Drag it up, or maximize it.')
  if (w < 900 || h < 520) tips.push(`The page is only ${w} × ${h}: you may be zoomed in. Hold ${isMac ? '⌘' : 'Ctrl'} and press 0 to reset the zoom.`)
  return tips
})

// 7. Bookmarks: which browser this is, and how to save a link in it. The
// bookmark is made on the class page itself (opened from here), so it saves
// the class link, not this check page.
const ua = navigator.userAgent
const touchMac = /Mac/.test(ua) && navigator.maxTouchPoints > 1 // iPadOS reports as a Mac
const ios = /iPad|iPhone/.test(ua) || touchMac
const android = /Android/.test(ua)
const mod = isMac && !ios ? '⌘' : 'Ctrl'
const OPEN = 'Click <b>Open my class page</b> below. It opens in a new tab.'
const KEYS = `On that page, press <b>${mod}</b> and <b>D</b> together.`
const BROWSERS = {
  chrome: { label: 'Chrome', steps: [OPEN, KEYS, 'Name it <b>Bridge class</b> and click <b>Done</b>.', `Next week: it’s on the bookmarks bar under the address bar. (Can’t see the bar? Press <b>${mod}</b>, <b>Shift</b> and <b>B</b> together.) Or click <b>⋮</b> at the top right → <b>Bookmarks and lists</b>.`] },
  edge: { label: 'Microsoft Edge', steps: [OPEN, KEYS, 'Name it <b>Bridge class</b>, pick <b>Favorites bar</b> as the folder, and click <b>Done</b>.', `Next week: it’s on the favorites bar under the address bar. (Can’t see the bar? Press <b>${mod}</b>, <b>Shift</b> and <b>B</b> together.)`] },
  firefox: { label: 'Firefox', steps: [OPEN, KEYS, 'Name it <b>Bridge class</b>, pick <b>Bookmarks Toolbar</b> as the folder, and click <b>Save</b>.', 'Next week: it’s on the bookmarks toolbar under the address bar, or click <b>☰</b> at the top right → <b>Bookmarks</b>.'] },
  safari: { label: 'Safari', steps: [OPEN, KEYS, 'Name it <b>Bridge class</b>, choose <b>Favorites</b> for where to add it, and click <b>Add</b>.', 'Next week: it’s on the favorites bar under the address bar. Or use the <b>Bookmarks</b> menu at the top of the screen.'] },
  ipadSafari: { label: 'Safari on iPad or iPhone', steps: ['Tap <b>Open my class page</b> below.', 'On that page, tap the <b>Share</b> button (a square with an arrow pointing up) at the top. On newer iPads, tap <b>⋯</b> first, then <b>Share</b>.', 'Scroll down and tap <b>Add to Home Screen</b>, name it <b>Bridge class</b>, and tap <b>Add</b>.', 'Next week: tap the <b>Bridge class</b> icon on your home screen, like any app.'] },
  ipadChrome: { label: 'Chrome on iPad or iPhone', steps: ['Tap <b>Open my class page</b> below.', 'On that page, tap the <b>Share</b> button (a square with an arrow pointing up) in the address bar.', 'Tap <b>Add to Home Screen</b>, name it <b>Bridge class</b>, and tap <b>Add</b>.', 'Next week: tap the <b>Bridge class</b> icon on your home screen.'] },
  android: { label: 'Chrome on Android', steps: ['Tap <b>Open my class page</b> below.', 'On that page, tap <b>⋮</b> at the top right.', 'Tap <b>Add to Home screen</b>, name it <b>Bridge class</b>, and tap <b>Add</b>.', 'Next week: tap the <b>Bridge class</b> icon on your home screen.'] },
}
const browserKey = ios
  ? (/CriOS|EdgiOS|FxiOS/.test(ua) ? 'ipadChrome' : 'ipadSafari')
  : android ? 'android'
  : /Edg\//.test(ua) ? 'edge'
  : /Firefox\//.test(ua) ? 'firefox'
  : /Chrome\//.test(ua) ? 'chrome'
  : /Safari\//.test(ua) ? 'safari'
  : 'chrome'
const browser = BROWSERS[browserKey]
const bookmarkSteps = browser.steps
const otherBrowsers = Object.entries(BROWSERS).filter(([k]) => k !== browserKey).map(([key, b]) => ({ key, ...b }))
const showAllBrowsers = ref(false)
const bookmarked = ref(false)
const linkCopied = ref(false)
async function copyClassLink() {
  try {
    await navigator.clipboard.writeText(classLink.value)
    linkCopied.value = true
    setTimeout(() => { linkCopied.value = false }, 2000)
  } catch { /* clipboard unavailable: the link is shown at the bottom */ }
}

const ready = computed(() => (!!member.value || nameSaved.value) && screenOk.value && !!support.value?.video && !!support.value?.audio && camOk.value && micOk.value && soundOk.value)

onMounted(async () => {
  document.title = 'Bridge Classroom · Getting ready for online lessons'
  checkMember()
  window.addEventListener('resize', onResize)
  support.value = await classVideoSupport()
  if (support.value) preloadClassVideo()
  listDevices()
})
onBeforeUnmount(() => {
  window.removeEventListener('resize', onResize)
  camStream.value?.getTracks().forEach((t) => t.stop())
  bgTrack.value?.stop().catch(() => {})
  micStream.value?.getTracks().forEach((t) => t.stop())
  cancelAnimationFrame(raf)
  audioCtx?.close().catch(() => {})
  if (chime) URL.revokeObjectURL(chime)
})
</script>

<style scoped>
.vc-page { max-width: 760px; margin: 0 auto; padding: 24px 16px 60px; font-family: 'Segoe UI', system-ui, sans-serif; color: #1f2a24; font-size: 18px; line-height: 1.45; }
.vc-brand { display: flex; align-items: baseline; flex-wrap: wrap; gap: 4px 14px; padding: 0 0 14px; margin-bottom: 18px; border-bottom: 2px solid #1f7a4f; }
.vc-brand-name { font-size: 24px; font-weight: 800; color: #1f7a4f; }
.vc-brand-sub { font-size: 18px; color: #46524b; }
.vc-kicker { margin: 0 0 4px; font-size: 16px; font-weight: 700; letter-spacing: 0.04em; text-transform: uppercase; color: #1f7a4f; }
.vc-head h1 { font-size: 30px; margin: 0 0 8px; }
.vc-head p { margin: 0 0 20px; color: #46524b; }
.vc-step { background: #fff; border: 2px solid #dfe3dd; border-radius: 14px; padding: 18px 20px; margin-bottom: 14px; }
.vc-step.done { border-color: #1f7a4f; }
.vc-step.bad { border-color: #c62828; }
.vc-step h2 { font-size: 22px; margin: 0 0 8px; display: flex; align-items: center; gap: 10px; }
.vc-step p { margin: 6px 0; }
.vc-n { display: inline-grid; place-items: center; width: 32px; height: 32px; border-radius: 50%; background: #1f7a4f; color: #fff; font-size: 17px; }
.vc-row { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; margin: 8px 0; }
.vc-input { font: inherit; padding: 10px 12px; border: 1px solid #b9c2bb; border-radius: 10px; min-width: 260px; flex: 1; }
.vc-btn { font: inherit; font-weight: 600; padding: 9px 18px; border-radius: 10px; border: 1px solid #b9c2bb; background: #f4f5f2; color: #1f2a24; cursor: pointer; }
.vc-btn:disabled { opacity: 0.5; cursor: default; }
.vc-primary { background: #1f7a4f; border-color: #1f7a4f; color: #fff; }
.vc-pick { display: flex; flex-direction: column; font-size: 14px; color: #46524b; gap: 2px; }
.vc-pick select { font: inherit; font-size: 16px; padding: 6px 8px; border-radius: 8px; max-width: 340px; }
.vc-preview { width: 100%; max-width: 420px; aspect-ratio: 4 / 3; background: #111; border-radius: 10px; overflow: hidden; margin: 8px 0; }
.vc-preview video { width: 100%; height: 100%; object-fit: cover; transform: scaleX(-1); display: block; }
.vc-bg-box { width: 100%; height: 100%; }
.vc-bg-box :deep(video-player-container), .vc-bg-box :deep(video-player) { display: block; width: 100%; height: 100%; }
.vc-bg { border-top: 1px solid #e3e6e1; margin-top: 12px; padding-top: 10px; }
.vc-on { background: #1f7a4f; border-color: #1f7a4f; color: #fff; }
.vc-meter { height: 18px; max-width: 420px; background: #e7ebe6; border-radius: 9px; overflow: hidden; margin: 10px 0; }
.vc-meter div { height: 100%; background: #2e9a5f; transition: width 0.06s linear; }
.vc-ask { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.vc-good { color: #1f7a4f; font-weight: 700; }
.vc-bad { color: #c62828; }
.vc-muted { color: #5d6862; font-size: 16px; }
.vc-final h2 { font-size: 24px; }
.vc-link { font-size: 18px; word-break: break-all; }
.vc-tip { background: #fff7e0; border-radius: 8px; padding: 6px 10px; }
.vc-center { justify-content: center; }
/* The screen test fills the browser window like the class page does: a bar,
   then the teacher's screen to the bottom edge. */
.vc-test { position: fixed; inset: 0; z-index: 100; display: flex; flex-direction: column; background: #fff; }
.vc-test-bar { flex: 0 0 auto; padding: 14px 16px; border-bottom: 1px solid #dfe3dd; font-weight: 700; color: #33403a; }
.vc-test-screen { position: relative; flex: 1 1 auto; margin: 12px; background: #2b332e; border-radius: 6px; display: grid; place-items: center; }
.vc-corner { position: absolute; width: 64px; height: 64px; display: grid; place-items: center; background: #2e9a5f; color: #fff; font-size: 34px; font-weight: 800; }
.vc-corner.tl { left: 0; top: 0; border-top-left-radius: 6px; }
.vc-corner.tr { right: 0; top: 0; border-top-right-radius: 6px; }
.vc-corner.bl { left: 0; bottom: 0; border-bottom-left-radius: 6px; }
.vc-corner.br { right: 0; bottom: 0; border-bottom-right-radius: 6px; }
.vc-test-card { background: #fff; border-radius: 14px; padding: 18px 22px; max-width: 520px; margin: 0 80px; text-align: center; }
.vc-test-hand { font-size: 22px; font-weight: 700; }
.vc-steps { margin: 6px 0 10px; padding-left: 24px; }
.vc-steps li { margin: 4px 0; }
.vc-others { display: grid; gap: 10px; margin-top: 8px; padding: 10px 14px; background: #f6f7f4; border-radius: 10px; font-size: 16px; }
a.vc-btn { text-decoration: none; display: inline-block; }
.vc-link-btn { font: inherit; border: 0; background: none; padding: 0; color: #1f6f8b; text-decoration: underline; cursor: pointer; }
@media (max-width: 520px) { .vc-input { min-width: 0; } }
</style>

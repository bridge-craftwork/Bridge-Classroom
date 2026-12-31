import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { ref, computed } from 'vue'

// The console's desk: a live session's lobby frame drawn as the C1 console
// design (bridge-components), and clicks on it turned into teacher messages.

vi.mock('vue-router', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useRoute: () => ({ params: { sessionId: 'sess' }, query: {} }),
}))

const DEAL = 'N:63.AJ3.K52.KQJ62 742.8762.9763.54 AJ5.KQ4.AQJ.T987 KQT98.T95.T84.A3'
const lobby = ref({
  tables: [
    { table_id: 'sess-t1', board_no: 1, board_index: 1, phase: 'bidding', dealer: 'S', vulnerable: 'None', deal: DEAL, auction: ['1C'], plays: [], next_to_act: 'W', tricks: { ns: 0, ew: 0 }, seats: { N: { kind: 'human', name: 'Cal' }, E: { kind: 'bot' }, S: { kind: 'human', name: 'Ana' }, W: { kind: 'bot' } } },
  ],
  kibitzers: [{ sub: 'k1', name: 'Ned', parked: false }],
})
const calls = []
const record = (name) => (...a) => { calls.push([name, ...a]); return true }

vi.mock('../../composables/useTeacherConsole.js', () => ({
  useTeacherConsole: () => ({
    lobby,
    deck: computed(() => ({ loaded: true, label: 'Opening Leads', board: 1, total: 24 })),
    settings: computed(() => ({ seatPolicy: 'first_free', botMode: 'rules', botsPaused: false })),
    kibitzTableId: ref(null),
    attach: () => {}, detach: () => {},
    nextBoard: record('next'), prevBoard: record('prev'), seatStudents: record('seat'),
    setSeatPolicy: record('policy'), setBotMode: record('bots'), addTables: record('add'),
    kibitz: record('kibitz'), stopKibitz: () => {}, setWaitToSeat: record('wait'), pauseBots: record('pause'),
    boot: record('boot'), assignSeat: record('assign'), moveSeat: record('move'), claimRuling: record('claim'), loadBoards: record('load'),
  }),
}))
vi.mock('../../composables/useRemoteTable.js', () => ({
  useRemoteTable: () => ({ connectionStatus: ref('connected'), sessionClosed: ref(false), roster: ref([]), join: () => {}, leave: () => {} }),
}))
vi.mock('../../composables/useUserStore.js', () => ({
  useUserStore: () => ({ currentUser: ref({ id: 'teacher' }), initialize: () => {} }),
}))
const stage = ref({ doc: null, strokes: {}, presenter: false, focus: 'tables' })
vi.mock('../../composables/useStage.js', () => ({
  useStage: () => ({
    stage, pair: async () => '123456', endStage: () => {},
    setFocus: (f) => { calls.push(['focus', f]); stage.value = { ...stage.value, focus: f } },
  }),
}))
const videoState = { phase: 'off', share: { viewing: false, by: '', sending: false }, error: '', status: '', participants: [] }
vi.mock('../../composables/useClassVideo.js', async () => {
  const { reactive } = await import('vue')
  const video = reactive(videoState)
  return {
    needsHearing: () => false,
    useClassVideo: () => ({
      video, startClassVideo: async () => {}, endClassVideo: async () => {}, republish: () => {},
      toggle: (k) => { calls.push(['video', k]); if (k === 'share') video.share = { ...video.share, sending: !video.share.sending } },
      register: () => {}, join: async () => {}, leave: async () => {},
    }),
  }
})
vi.mock('../../composables/useDealSourceResolver.js', () => ({ useDealSourceResolver: () => ({ materialize: async () => ({}) }) }))

beforeEach(() => {
  calls.length = 0
  stage.value = { doc: null, strokes: {}, presenter: false, focus: 'tables' }
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) }))
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
})

async function mountConsole() {
  const View = (await import('../TeacherConsoleView.vue')).default
  const w = mount(View, { global: { stubs: { UnifiedTable: true, DealSourcePicker: true, StageView: true, StagePresenter: true, TeacherClaimMenu: true, ClassVideo: true } } })
  await flushPromises()
  return w
}

describe('teacher console desk', () => {
  it('draws every table as a tile with the status grid', async () => {
    const w = await mountConsole()
    expect(w.find('.bg-tilehead').text()).toContain('Table 1')
    expect(w.find('.statusgrid').text()).toContain('A-W')
    expect(w.find('.bg-chrome').text()).toContain('Opening Leads')
    w.unmount()
  }, 20_000)

  it('turns clicks into teacher messages', async () => {
    const w = await mountConsole()
    await w.find('[data-act="action"][data-id="next"]').trigger('click')
    await w.find('[data-act="action"][data-id="seat-waiting"]').trigger('click')
    // the seat menu: a bot's nameplate offers the lobby's students
    await w.find('.bg-label[data-seat="E"]').trigger('click')
    const seatNed = w.findAll('.tc-seat-menu button').find((b) => b.text() === 'Seat Ned')
    await seatNed.trigger('click')
    // seating those waiting by the plan shown: later arrivals sit down too
    expect(calls).toEqual([['next'], ['wait', false], ['seat'], ['assign', 'sess-t1', 'E', 'k1']])
    calls.length = 0
    // choosing a seating plan seats the lobby now and later arrivals as they come; Manual holds them
    w.findComponent({ name: 'BridgeScene' }).vm.$emit('event', { type: 'seatpolicy', value: 'pairs_ew' })
    w.findComponent({ name: 'BridgeScene' }).vm.$emit('event', { type: 'seatpolicy', value: 'manual' })
    expect(calls.filter((c) => c[0] !== 'seat')).toEqual([['policy', 'pairs_ew'], ['wait', false], ['policy', 'manual'], ['wait', true]])
    w.unmount()
  }, 20_000)

  it('📸 opens the picture in a window of its own', async () => {
    const doc = document.implementation.createHTMLDocument('')
    const pop = { closed: false, document: doc, close() { this.closed = true } }
    const open = vi.spyOn(window, 'open').mockReturnValue(pop)
    const w = await mountConsole()
    await w.find('.bg-label[data-seat="S"]').trigger('click')
    await w.findAll('.tc-seat-menu button').find((b) => b.text().startsWith('📸')).trigger('click')
    await flushPromises()
    expect(open).toHaveBeenCalledWith('', 'bc-peek', expect.stringContaining('popup'))
    expect(w.find('.pv-card').exists()).toBe(false) // nothing over the console
    expect(doc.getElementById('pv-title').textContent).toBe('📸 Ana’s screen')
    expect(doc.getElementById('pv-error').textContent).toMatch(/Not connected to the class/)
    pop.close() // the teacher closes it: the next 📸 opens a new one
    open.mockRestore()
    w.unmount()
  }, 20_000)

  it('📸 shows over the console when the browser blocks the window', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null)
    const w = await mountConsole()
    await w.find('.bg-label[data-seat="S"]').trigger('click')
    const shot = w.findAll('.tc-seat-menu button').find((b) => b.text().startsWith('📸'))
    expect(shot.text()).toBe('📸 See Ana’s screen')
    await shot.trigger('click')
    expect(w.find('.pv-card').exists()).toBe(true)
    expect(w.find('.pv-card h3').text()).toBe('📸 Ana’s screen')
    // asked by table and seat; this test's socket is offline, so it says so
    expect(w.find('.pv-error').text()).toMatch(/Not connected to the class/)
    open.mockRestore()
    w.unmount()
  }, 20_000)

  it('a dragged student moves to a seat or the lobby', async () => {
    const w = await mountConsole()
    const drop = (from, to) => w.findComponent({ name: 'BridgeScene' }).vm.$emit('event', { type: 'seatmove', from, to })
    const ana = { table: 'Table 1', seat: 'S' }
    drop(ana, { table: 'Table 1', seat: 'E' })
    drop(ana, { lobby: true })
    drop({ lobby: 'k1' }, { table: 'Table 1', seat: 'W' })
    drop(ana, { table: 'Table 9', seat: 'E' }) // gone meanwhile
    expect(calls).toEqual([
      ['move', { tableId: 'sess-t1', seat: 'S' }, { tableId: 'sess-t1', seat: 'E' }],
      ['boot', 'sess-t1', 'S'],
      ['assign', 'sess-t1', 'W', 'k1'],
    ])
    w.unmount()
  }, 20_000)

  it('Present | Tables sends the class to the stage, and presents from the console', async () => {
    const w = await mountConsole()
    expect(w.find('.tc-stage').exists()).toBe(false)
    await w.find('[data-act="deskmode"][data-value="present"]').trigger('click')
    await flushPromises()
    expect(calls).toEqual([['focus', 'present']])
    expect(w.find('.tc-stage').isVisible()).toBe(true)
    expect(w.findComponent({ name: 'StagePresenter' }).props()).toMatchObject({ code: '123456', embedded: true, active: true })
    // back to the tables: the presenter stays connected, out of sight
    await w.find('[data-act="deskmode"][data-value="tables"]').trigger('click')
    await flushPromises()
    expect(calls.at(-1)).toEqual(['focus', 'tables'])
    expect(w.find('.tc-stage').attributes('style')).toContain('display: none')
    expect(w.findComponent({ name: 'StagePresenter' }).props('active')).toBe(false)
    w.unmount()
  }, 20_000)

  it('the teacher can peek at the other side without moving the class', async () => {
    stage.value = { ...stage.value, presenter: true, focus: 'present' }
    const w = await mountConsole()
    expect(w.find('.tc-stage').attributes('style') || '').not.toContain('display: none')
    await w.find('[data-act="action"][data-id="peek"]').trigger('click')
    await flushPromises()
    expect(calls).toEqual([]) // nothing sent: the class stays on the stage
    const st = w.find('.tc-stage')
    expect(!st.exists() || st.attributes('style').includes('display: none')).toBe(true)
    expect(w.find('.bg-chrome').text()).toContain('Back to the stage')
    // switching the class ends the peek
    await w.find('[data-act="deskmode"][data-value="tables"]').trigger('click')
    await flushPromises()
    expect(w.find('.bg-chrome').text()).not.toContain('Back to')
    w.unmount()
  }, 20_000)

  it('with the video on, Screen sends the class to the shared window and asks for one', async () => {
    const { useClassVideo } = await import('../../composables/useClassVideo.js')
    const { video } = useClassVideo()
    video.phase = 'on'
    const w = await mountConsole()
    expect(w.find('.bg-chrome').text()).toContain('Video on')
    await w.find('[data-act="deskmode"][data-value="screen"]').trigger('click')
    await flushPromises()
    expect(calls).toEqual([['focus', 'screen'], ['video', 'share']])
    expect(w.find('.tc-screen-anchor').attributes('style') || '').not.toContain('display: none')
    // peeking at the tables from the screen
    await w.find('[data-act="action"][data-id="peek"]').trigger('click')
    await flushPromises()
    expect(w.find('.tc-screen-anchor').attributes('style')).toContain('display: none')
    expect(w.find('.bg-chrome').text()).toContain('Back to the screen')
    video.phase = 'off'
    video.share = { viewing: false, by: '', sending: false }
    w.unmount()
  }, 20_000)

  it('mirrors the iPad when lesson-stage is presenting', async () => {
    stage.value = { ...stage.value, presenter: true, focus: 'present' }
    const w = await mountConsole()
    expect(w.find('.tc-stage-mirror').exists()).toBe(true)
    expect(w.findComponent({ name: 'StagePresenter' }).exists()).toBe(false)
    expect(w.find('.bg-chrome').text()).toContain('📱 iPad ✓')
    w.unmount()
  }, 20_000)
})

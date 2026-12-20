import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { reactive, ref } from 'vue'

// A student steps away: the seat goes to a bot (the service's `away`), the class
// video goes quiet, and the table is covered until they say they're back.

const sent = []
vi.mock('../../../composables/useTableSocket.js', () => ({ useTableSocket: () => ({ send: (m) => { sent.push(m); return true } }) }))
const seats = ref({})
const yourSeats = ref([])
vi.mock('../../../composables/useRemoteTable.js', () => ({ useRemoteTable: () => ({ seats, yourSeats }) }))
const video = reactive({ away: false })
const videoAway = vi.fn(async (on) => { video.away = on })
vi.mock('../../../composables/useClassVideo.js', () => ({ useClassVideo: () => ({ video, stepAway: videoAway }) }))

const { useStepAway } = await import('../../../composables/useStepAway.js')
const StudentAway = (await import('../StudentAway.vue')).default
const sit = (away) => { yourSeats.value = ['S']; seats.value = { S: { kind: 'human', name: 'Ana', away } } }

describe('StudentAway', () => {
  beforeEach(() => { sent.length = 0; video.away = false; sit(false); useStepAway().reset() })

  it('steps away and comes back', async () => {
    const w = mount(StudentAway)
    expect(w.find('.sa').exists()).toBe(false)
    await useStepAway().stepAway(true)
    await flushPromises()
    expect(sent).toEqual([{ t: 'away', on: true }])
    expect(video.away).toBe(true)
    expect(w.text()).toContain('A bot is playing for you')
    sit(true)
    await w.find('.sa-back').trigger('click')
    sit(false)
    await flushPromises()
    expect(sent).toEqual([{ t: 'away', on: true }, { t: 'away', on: false }])
    expect(video.away).toBe(false)
    expect(w.find('.sa').exists()).toBe(false)
    w.unmount()
  })

  it('still away after a reload, from the seat alone', async () => {
    sit(true)
    const w = mount(StudentAway)
    expect(w.find('.sa-back').exists()).toBe(true)
    expect(sent).toEqual([])
    w.unmount()
  })

  it('away in the waiting room: a bot plays as soon as they are seated, and again if reseated', async () => {
    yourSeats.value = []
    await useStepAway().stepAway(true)
    const w = mount(StudentAway)
    expect(sent).toEqual([])
    sit(false)
    await flushPromises()
    sit(true)
    await flushPromises()
    sit(false) // the teacher took them out and seated them again
    await flushPromises()
    expect(sent).toEqual([{ t: 'away', on: true }, { t: 'away', on: true }])
    w.unmount()
  })
})

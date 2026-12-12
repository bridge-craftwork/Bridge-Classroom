import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { ref } from 'vue'

// The students' video check page: a member is recognised (and their sign-in
// refreshed); a guest saves the name the class page will use.

vi.mock('vue-router', () => ({ useRoute: () => ({ query: { class: 'ABC123' } }) }))
vi.mock('../../utils/classVideo.js', () => ({
  classVideoSupport: async () => ({ audio: true, video: true, screen: true }),
  preloadClassVideo: async () => {},
  savedDevices: () => ({}),
  saveDevices: () => {},
  savedBackground: () => null,
  saveBackground: () => {},
  previewBackground: async () => ({ stop: async () => {} }),
}))
const user = ref(null)
const calls = []
vi.mock('../../composables/useUserStore.js', () => ({
  useUserStore: () => ({
    currentUser: user,
    initialize: () => {},
    restoreSessionFromCookie: async () => { calls.push('restore') },
    backfillSessionCookie: async () => { calls.push('backfill') },
  }),
}))

const View = (await import('../VideoCheckView.vue')).default

describe('video check page', () => {
  beforeEach(() => { calls.length = 0; localStorage.clear(); user.value = null })

  it('a guest saves the name the class page uses, and gets the class link', async () => {
    const w = mount(View)
    await flushPromises()
    expect(calls).toEqual(['restore'])
    expect(w.text()).toContain('This browser can join the class video')
    await w.find('.vc-input').setValue('Ana Lee')
    await w.find('.vc-row .vc-btn').trigger('click')
    await flushPromises()
    expect(localStorage.getItem('bridgeTableGuestName')).toBe('Ana Lee')
    expect(w.find('.vc-link').attributes('href')).toMatch(/#\/play\/ABC123$/)
    w.unmount()
  })

  it('a member is recognised, and their sign-in on this device refreshed', async () => {
    user.value = { id: 'u1', firstName: 'Cal', lastName: 'Ray' }
    const w = mount(View)
    await flushPromises()
    expect(calls).toEqual(['backfill'])
    expect(w.text()).toContain('signed in to Bridge Classroom as Cal Ray')
    expect(w.find('.vc-input').exists()).toBe(false)
    w.unmount()
  })
})

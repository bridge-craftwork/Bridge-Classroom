import { describe, it, expect, vi } from 'vitest'
import { ref, nextTick } from 'vue'
import { useHeld } from '../useHeld.js'

describe('useHeld', () => {
  it('follows a value on at once, and off only after it stays off', async () => {
    vi.useFakeTimers()
    const src = ref(null)
    const held = useHeld(src, 3000)
    src.value = { session: 'a' }
    await nextTick()
    expect(held.value).toEqual({ session: 'a' })
    // a blink: off and back within the grace
    src.value = null
    await nextTick()
    vi.advanceTimersByTime(1500)
    src.value = { session: 'a' }
    await nextTick()
    vi.advanceTimersByTime(3000)
    expect(held.value).toEqual({ session: 'a' })
    // really gone
    src.value = null
    await nextTick()
    vi.advanceTimersByTime(2999)
    expect(held.value).toEqual({ session: 'a' })
    vi.advanceTimersByTime(1)
    expect(held.value).toBeNull()
    vi.useRealTimers()
  })
})

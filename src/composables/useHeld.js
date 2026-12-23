// useHeld — a value that turns on at once but turns off only once it has
// stayed off for `ms`: a link that blinks out for a moment (a reconnect, a
// snapshot without it) doesn't tear down what hangs off it.

import { ref, watch, onBeforeUnmount, getCurrentInstance } from 'vue'

/**
 * @param source  a getter or ref
 * @param ms      how long it must stay falsy before the held value follows
 * @returns a ref: the latest truthy value, or null once falsy for `ms`
 */
export function useHeld(source, ms = 3000) {
  const read = typeof source === 'function' ? source : () => source.value
  const held = ref(read() || null)
  let timer = null
  watch(read, (v) => {
    clearTimeout(timer)
    if (v) { held.value = v; return }
    timer = setTimeout(() => { if (!read()) held.value = null }, ms)
  })
  if (getCurrentInstance()) onBeforeUnmount(() => clearTimeout(timer))
  return held
}

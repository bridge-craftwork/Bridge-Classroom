// Alias mode: show made-up names in place of students' real names, on this
// browser only. For trying the class tools with real students and then using
// the screen recording publicly (YouTube demos) without identifying anyone.
//
// - Display-only and local: nothing is sent to the server, other people's
//   screens are unaffected, and turning it off shows the real names again.
// - Stable: a student keeps the same alias across reloads (the map is kept in
//   localStorage), so a recording doesn't change names halfway through.
// - Your own name and bot labels are left alone.
//
// Singleton pattern (module-level state) per project convention.

import { ref } from 'vue'
import { useUserStore } from './useUserStore.js'

const ENABLED_KEY = 'bc.aliasNames'
const MAP_KEY = 'bc.aliasMap'

// Friendly, distinct first names; none are common enough to read as a real student.
export const ALIAS_POOL = [
  'Avery', 'Blake', 'Casey', 'Dana', 'Ellis', 'Finley', 'Gray', 'Harper', 'Indigo', 'Jules',
  'Kendall', 'Lane', 'Morgan', 'Noel', 'Oakley', 'Parker', 'Quinn', 'Reese', 'Sage', 'Tatum',
  'Umber', 'Vale', 'Wren', 'Xen', 'Yarrow', 'Zephyr', 'Arden', 'Briar', 'Cove', 'Dale',
  'Emery', 'Fern', 'Glen', 'Hollis', 'Ivory', 'Jory', 'Kit', 'Linden', 'Marlo', 'Nico',
]

// Bot and placeholder labels are not people.
const NOT_PEOPLE = /^(bot|bba|rusty|ben|rulebot|rulesbot|cardbot|random|pass|open seat|invited|player)(\b|\+)/i

const read = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k)); return v ?? d } catch { return d } }
const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)) } catch { /* private mode */ } }

const enabled = ref(!!read(ENABLED_KEY, false))
let map = read(MAP_KEY, {})

function hash(s) {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) }
  return h >>> 0
}

/** The alias for a real name: from the saved map, else a free pool name chosen by hash. */
export function aliasFor(name, saved = map) {
  const key = name.trim().toLowerCase()
  if (saved[key]) return saved[key]
  const used = new Set(Object.values(saved))
  const start = hash(key) % ALIAS_POOL.length
  for (let i = 0; i < ALIAS_POOL.length; i++) {
    const cand = ALIAS_POOL[(start + i) % ALIAS_POOL.length]
    if (!used.has(cand)) return cand
  }
  return `Student ${Object.keys(saved).length + 1}` // a very large class
}

export function useNameAlias() {
  const { currentUser } = useUserStore()

  function selfNames() {
    const u = currentUser.value
    if (!u) return []
    const first = (u.firstName || '').trim()
    const full = `${first} ${(u.lastName || '').trim()}`.trim()
    const short = u.lastName ? `${first} ${u.lastName.trim()[0]}.` : first
    return [first, full, short].filter(Boolean).map((s) => s.toLowerCase())
  }

  /** What to show for a person's name. Reactive on `enabled`. */
  function show(name) {
    if (!enabled.value || !name || typeof name !== 'string') return name
    if (NOT_PEOPLE.test(name.trim())) return name
    if (selfNames().includes(name.trim().toLowerCase())) return name
    const key = name.trim().toLowerCase()
    if (!map[key]) {
      map = { ...map, [key]: aliasFor(name) }
      write(MAP_KEY, map)
    }
    return map[key]
  }

  function setEnabled(v) {
    enabled.value = !!v
    write(ENABLED_KEY, enabled.value)
  }

  return { aliasEnabled: enabled, setAliasEnabled: setEnabled, showName: show }
}

// Rusty — rusty-bidding-bot's rule-based bidding engine — for the solo
// practice table. A promise API over a module Web Worker (src/workers/
// rbbWorker.js) that runs the WASM package, so no engine call blocks the main
// thread. Sibling of bbaClient.js; the engine's contract is rusty-bidding-bot
// docs/WASM.md (API version 1).
//
// Nothing is loaded until the first request: the worker, and in it the WASM
// (~430 KB gzipped), start on the first Rusty table only. Engines are cached
// per card pair (createEngine handles). When newer rules arrive after the
// engine has started with its own (rbbDispatch.js), the cached info and engines
// are dropped, so the next board is bid with the new rules; a board in progress
// holds its handle and keeps the old ones.
//
// Also here: the adapters between the app's shapes and the engine's —
// hands as `S.H.D.C` strings, card names from PBN `% CC1/CC2` headers, and a
// Rusty auction step as the meaning object AuctionTable already takes.

import { shallowRef } from 'vue'
import { fetchPbsBbsa } from './pbsScenarios.js'

// Build info of the installed package (vite.config.js → scripts/fetch-rbb-wasm.mjs):
// { source, tag, sha256, api, version, rules_id, supports_auction } or null.
export const RBB_WASM_INFO = typeof __RBB_WASM__ !== 'undefined' ? __RBB_WASM__ : null

// The rules Rusty is bidding with, once the engine has loaded: { number,
// source: 'published' | 'built-in', commit } (rbbDispatch.js), else null.
// The rules are fetched with the engine, so nothing is known before then.
export const rustyRules = shallowRef(null)

/** `rules 21`, or the start of a rules id from an engine with no rules number. */
export function rulesLabel(info) {
  if (info?.rules_number != null) return `rules ${info.rules_number}`
  return info?.rules_id ? `rules ${String(info.rules_id).slice(0, 8)}` : ''
}

// The engine's API version this client speaks.
export const RBB_API = 1

// Where the package is served (public/rbb-wasm/ → /rbb-wasm/).
function defaultBase() {
  const base = (typeof import.meta !== 'undefined' && import.meta.env?.BASE_URL) || '/'
  return new URL(base.replace(/\/?$/, '/') + 'rbb-wasm/', globalThis.location?.href || 'http://localhost/').href
}

function defaultWorker() {
  return new Worker(new URL('../workers/rbbWorker.js', import.meta.url), { type: 'module' })
}

const WARM_UP = {
  bots: ['N', 'E', 'S', 'W'], no_rule: 'stop', dealer: 'N', vul: 'None', scoring: 'MP',
  hands: { N: 'AK52.KJ7.Q94.K83', E: 'QJ3.Q95.KJ3.QJ74', S: 'T64.AT832.A2.T62', W: '987.64.T8765.A95' },
}

// An engine response with ok:false → an Error carrying its diagnostics.
export function diagnosticsError(res, what) {
  const diags = res?.diagnostics || []
  const first = diags.find((d) => d.severity === 'error') || diags[0]
  const err = new Error(`${what}: ${first?.message || 'the engine refused the request'}`)
  err.diagnostics = diags
  return err
}

/**
 * createRbbClient({ createWorker, base }) → client
 *   client.call(fn, request)   raw: resolves the engine's parsed response (ok or not)
 *   client.info()              info(), cached, with the rules being bid with
 *                              (rules_number, rules_source); rejects on an API mismatch
 *   client.engineFor(cards)    createEngine handle for {ns, ew} card specs, cached
 *   client.warm(cards)         get that engine ready ahead of need; never rejects
 *   client.auction(request)    auction(); rejects with the diagnostics when !ok
 *   client.meaning(request)    meaning(); rejects with the diagnostics when !ok
 *   client.coverage(request)   coverage(); rejects with the diagnostics when !ok
 *   client.conventions()       the rules as data (modules and the skills each implements)
 *   client.terminate()
 */
export function createRbbClient({ createWorker = defaultWorker, base = null } = {}) {
  let worker = null
  let nextId = 1
  const pending = new Map()
  let infoPromise = null
  const engines = new Map()
  const warmed = new Set()

  function forget() {
    infoPromise = null
    engines.clear()
    warmed.clear()
  }

  function failAll(message) {
    for (const { reject } of pending.values()) reject(new Error(message))
    pending.clear()
  }

  function ensureWorker() {
    if (worker) return worker
    worker = createWorker()
    worker.onmessage = (e) => {
      const { id, result, error, event } = e.data || {}
      if (event === 'rules') {
        forget()
        info().catch(() => {}) // so rustyRules says which rules are in use
        return
      }
      const p = pending.get(id)
      if (!p) return
      pending.delete(id)
      if (error) p.reject(new Error(`Rusty: ${error}`))
      else p.resolve(result)
    }
    worker.onerror = (e) => {
      failAll(`Rusty worker failed: ${e?.message || 'unknown error'}`)
      try { worker.terminate() } catch { /* already gone */ }
      worker = null
      forget()
    }
    worker.postMessage({ base: base || defaultBase() })
    return worker
  }

  function call(fn, request) {
    const w = ensureWorker()
    const id = nextId++
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject })
      w.postMessage({ id, fn, request })
    })
  }

  function info() {
    if (infoPromise) return infoPromise
    const p = call('info').then((r) => {
      if (r.api !== RBB_API) throw new Error(`Rusty: engine API ${r.api}, this app speaks ${RBB_API}`)
      if (infoPromise === p) rustyRules.value = { number: r.rules_number ?? null, source: r.rules_source ?? 'built-in', commit: r.rules_commit ?? null }
      return r
    })
    infoPromise = p
    p.catch(() => { if (infoPromise === p) infoPromise = null })
    return p
  }

  function engineFor(cards) {
    const key = JSON.stringify(cards)
    if (!engines.has(key)) {
      const p = call('createEngine', { cards }).then((r) => {
        if (!r.ok || r.engine == null) throw diagnosticsError(r, 'Rusty could not load the cards')
        return r.engine
      })
      p.catch(() => { if (engines.get(key) === p) engines.delete(key) })
      engines.set(key, p)
    }
    return engines.get(key)
  }

  // An engine reads most of its rules on its first auction (about half a
  // second), so a warm-up bids one throwaway deal.
  async function warm(cards) {
    const key = JSON.stringify(cards)
    if (warmed.has(key)) return
    warmed.add(key)
    try {
      await call('auction', { ...WARM_UP, engine: await engineFor(cards) })
    } catch {
      warmed.delete(key) // whoever needs the engine reports why
    }
  }

  async function checked(fn, request) {
    const r = await call(fn, request)
    if (!r.ok) throw diagnosticsError(r, `Rusty ${fn}`)
    return r
  }

  return {
    call,
    info,
    engineFor,
    warm,
    auction: (request) => checked('auction', request),
    meaning: (request) => checked('meaning', request),
    coverage: (request) => checked('coverage', request),
    conventions: (request = {}) => checked('conventions', request),
    terminate() {
      failAll('Rusty worker terminated')
      if (worker) worker.terminate()
      worker = null
      forget()
    },
  }
}

let shared = null
/** The app's one Rusty client (one worker, one WASM instance), made on first use. */
export function getRbbClient() {
  shared ??= createRbbClient()
  return shared
}

// ── Adapters ────────────────────────────────────────────────────────────

/** The app's hand ({spades:[...], hearts, diamonds, clubs}) as `S.H.D.C`. */
export function handToRbb(hand) {
  const suit = (cards) => (cards || []).map((c) => (c === '10' ? 'T' : c)).join('')
  return [hand.spades, hand.hearts, hand.diamonds, hand.clubs].map(suit).join('.')
}

/** The app's vulnerability ('None' | 'NS' | 'EW' | 'All' | 'Both') for the engine. */
export function vulToRbb(v) {
  return v === 'Both' ? 'All' : (v || 'None')
}

/** A card name from a PBN header value: `…/bbsa/21GF-DEFAULT.bbsa` → `21GF-DEFAULT`. */
export function cardNameFromHeader(value) {
  return String(value ?? '').split(/[\\/]/).pop().replace(/\.bbsa\s*$/i, '').trim() || null
}

/** `% CC1 - …` / `% CC2 - …` of a PBN text as `{ns, ew}` card names (null when absent). */
export function cardsFromPbnHeader(pbnText) {
  const cc = (n) => cardNameFromHeader(new RegExp(`^%\\s*CC${n}\\s*-\\s*(.+)$`, 'm').exec(pbnText ?? '')?.[1])
  return { ns: cc(1), ew: cc(2) }
}

/**
 * The engine's card spec for a card name: the name itself when it is built in
 * (`info().stock_cards`), else the PBS `.bbsa` file's text. Never falls back to
 * another card: a name that cannot be found rejects.
 */
export async function cardSpecFor(name, stockCards, fetchBbsa = fetchPbsBbsa) {
  if ((stockCards || []).includes(name)) return name
  return { bbsa: await fetchBbsa(name), name }
}

// Calls as the app writes them ('1NT', 'Pass', 'X', 'XX').
export function normalizeCall(call) {
  const c = String(call || '').trim().toUpperCase()
  if (c === 'P' || c === 'PASS') return 'Pass'
  if (c === 'X' || c === 'D' || c === 'DBL') return 'X'
  if (c === 'XX' || c === 'R' || c === 'RDBL') return 'XX'
  const m = /^([1-7])(C|D|H|S|N|NT)$/.exec(c)
  if (m) return m[1] + (m[2] === 'N' ? 'NT' : m[2])
  return String(call || '')
}

export const NO_MEANING = 'Rusty has no meaning for this call'

// Suit words as symbols, for display only: Rusty writes words because Brill's
// parser reads them ("5+ spades" → "5+ ♠"). AuctionTable colours the symbols.
const SUIT_WORD = { club: '♣', diamond: '♦', heart: '♥', spade: '♠' }
export function suitWordsToSymbols(text) {
  return String(text || '').replace(/\b(club|diamond|heart|spade)s?\b/gi, (_, w) => SUIT_WORD[w.toLowerCase()])
}

/**
 * One Rusty auction step (docs/WASM.md "A step") as AuctionTable's meaning
 * object. `announcement` (what the table is told: the call's description and
 * what it newly showed; v0.11.2+) → meaning, falling back to `explanation`;
 * `knowledge.summary` (everything the hand has shown) → meaningExtended, kept
 * off the tooltip. Alerts and announcements, `artificial`, `rule` → ruleRef.
 * A step no rule gives a meaning (`rule: null`) reads NO_MEANING, never the
 * engine's "No rule applies" (its reason for passing, not what a call shows).
 */
export function stepToMeaning(step) {
  const text = step.announcement || step.explanation
  const known = !!step.rule && !!text
  const meaning = known ? text : NO_MEANING
  const summary = step.knowledge?.summary || ''
  const alert = step.alert || null
  const out = {
    position: step.index,
    bid: normalizeCall(step.call),
    meaning,
    meaningExtended: summary || null,
    isAlert: alert?.kind === 'alert',
    alertText: alert?.kind === 'alert' ? (alert.text || null) : null,
    announce: alert?.kind === 'announce' ? (alert.text || null) : null,
    artificial: !!step.artificial,
    ruleRef: step.rule || null,
    known,
    fallback: false,
    source: 'rusty',
  }
  // An announcement ("15 to 17", "Transfer") leads, then the call's meaning.
  const line = out.announce ? `${out.announce}${meaning === out.announce ? '' : ' — ' + meaning}` : meaning
  out.tooltip = known ? suitWordsToSymbols(line) : line
  return out
}

/**
 * The meanings to show for an auction: Rusty's reading of every step, except
 * the calls BBA made in Rusty's place (fallbacks), which keep BBA's meaning
 * (decision 6: unflagged in the UI; `fallback: true` stays in the data).
 */
/**
 * AuctionTable meanings from a server table's `auction_notes` (index-aligned
 * with the auction; null for a human's call). The table service's bots are
 * Rusty, so this is the same shape `stepToMeaning` gives the solo table.
 */
export function meaningsFromNotes(auction, notes) {
  const out = []
  ;(notes || []).forEach((n, i) => {
    if (!n || !n.explanation || i >= (auction || []).length) return
    const text = n.explanation.trim()
    out.push({
      position: i,
      bid: normalizeCall(auction[i]),
      meaning: text,
      meaningExtended: null,
      isAlert: !!n.alert,
      alertText: n.alert ? text : null,
      announce: null,
      artificial: false,
      ruleRef: null,
      known: true,
      fallback: false,
      source: 'rusty',
      tooltip: suitWordsToSymbols(text),
    })
  })
  return out
}

export function meaningsFromSteps(steps, fallbackMeanings = {}) {
  return (steps || []).map((s) => {
    const fb = fallbackMeanings[s.index]
    if (fb) return { ...fb, position: s.index, bid: normalizeCall(s.call), fallback: true, source: 'bba' }
    return stepToMeaning(s)
  })
}

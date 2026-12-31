// Deal-source resolver: SourceRef -> board(s). The single source of truth for
// "where does the next board come from", replacing the per-kind switch that
// lived in useDealSource.nextDeal. See documentation/deal-source-implementation.md.
//
// A `selection` (deal-source-spec §2.2) is { items: SourceRef[], options }.
// Two resolvers bridge to every consumer:
//   nextBoard(selection)   -> { pbn, label }        STREAM: draw ONE board
//   materialize(selection) -> { boardsPbn, count }  STATIC: resolve the pool (at most 64 boards, a mix sampled and shuffled)
//
// Set-refs (scenario/library/clubboard/pbn) contribute a fixed ordered board
// list; generators (random/script) yield a fresh board each draw. The pool is
// the ordered concatenation of each set-ref's boards plus one slot per
// generator; sequential (default) walks it with a per-pool cursor, random
// draws WITHOUT replacement via a per-pool shuffle-bag — every board is dealt
// once before any repeat, then the bag reshuffles (avoiding a seam repeat).
// (The old random branch drew with replacement, so small curated pools —
// ~30 boards — repeated within a session via the birthday paradox; see
// bridge-classroom-bug-artifacts#36.)

import { ref } from 'vue'
import {
  fetchLessonBoards,
  fetchScenarioScript,
  prettifyLabel,
} from '../utils/pbsScenarios.js'
import { numberBoard, wholeBoards } from '../utils/pbnBoards.js'
import { clubGameBoards, boardToMinimalPbn } from '../utils/normalizedDeal.js'
import { generateBoardPbn } from '../utils/dealerClient.js'
import { useDealLibrary } from './useDealLibrary.js'
import { useClubGames } from './useClubGames.js'

// ── Singleton state (module scope; shared across all callers) ────────────
const boardCache = ref({}) // cacheKey(ref) -> { pbn, label }[]   (set-refs only)
const scriptCache = ref({}) // pbs file -> raw .dlr text
const cursors = ref({}) // poolSignature -> next sequential index (unbounded; read mod len)
const bags = ref({}) // poolSignature -> { len, order: number[] (remaining, popped from end), last: number|null }

const GENERATOR_KINDS = new Set(['random', 'script'])
export function isGenerator(r) {
  return !!r && GENERATOR_KINDS.has(r.kind)
}

// ── Labels & identity ────────────────────────────────────────────────────

function labelFor(r) {
  if (r.label) return r.label
  switch (r.kind) {
    case 'scenario':
    case 'script':
      return r.file ? prettifyLabel(r.file) : r.kind
    case 'pbn':
      return 'Pasted PBN'
    case 'random':
      return 'Random'
    default:
      return r.kind
  }
}

// Stable id for a ref — drives the cache key and the pool signature so the
// sequential cursor survives across draws of the same selection.
function itemId(r) {
  switch (r.kind) {
    case 'scenario':
      return `sc:${r.repo}:${r.file}:${r.curated ? 'c' : 'p'}`
    case 'library':
      return `lib:${r.entryId}`
    case 'clubboard':
      return `cb:${r.origin}:${r.gameId}:${r.boardNumber}`
    case 'clubgame':
      return `cg:${r.origin}:${r.gameId}`
    case 'pbn':
      return `pbn:${(r.text || '').length}:${(r.text || '').slice(0, 24)}`
    case 'random':
      return 'rand'
    case 'script':
      return `scr:${r.file}`
    default:
      return r.kind
  }
}

// Only set-refs are cached (generators are fresh each draw; pbn is inline/cheap).
function cacheKey(r) {
  switch (r.kind) {
    case 'scenario':
      return `scenario:${r.repo}:${r.file}:${r.curated ? 'c' : 'p'}`
    case 'library':
      return `library:${r.entryId}`
    case 'clubboard':
      return `clubboard:${r.origin}:${r.gameId}:${r.boardNumber}`
    case 'clubgame':
      return `clubgame:${r.origin}:${r.gameId}`
    default:
      return null
  }
}

function poolSignature(items, drawOrder) {
  return `${drawOrder}|${items.map(itemId).join(',')}`
}

// ── Auto-generated set description (roadmap §Phase 3.1) ────────────────────
// A brief human-readable label for a selection, for the teacher console +
// server logs. One source → "<Category> - <name>" (Random/Paste stand alone);
// several → "Mix: a, b[, +N more]".
function categoryOf(r) {
  switch (r.kind) {
    case 'scenario':
      return r.repo === 'baker' ? 'Baker Bridge' : r.curated ? 'Curated' : 'Scenarios'
    case 'script':
      return 'Scenarios'
    case 'clubgame':
    case 'clubboard':
      return 'Club'
    case 'library':
      return 'Library'
    case 'pbn':
      return 'Paste'
    case 'random':
      return 'Random'
    default:
      return 'Deal'
  }
}

export function describeSelection(selection) {
  const items = selection?.items || []
  if (!items.length) return ''
  if (items.length === 1) {
    const r = items[0]
    const cat = categoryOf(r)
    // Random/Paste read fine on their own — no "Random - Random".
    if (r.kind === 'random' || r.kind === 'pbn') return cat
    return `${cat} - ${r.label || r.kind}`
  }
  const names = items.map((r) => r.label || r.kind)
  const shown = names.slice(0, 3).join(', ')
  return `Mix: ${shown}${names.length > 3 ? `, +${names.length - 3} more` : ''}`
}

// ── Set-ref resolution (ref -> ordered { pbn, label }[]) ──────────────────

// Load + parse a club game's normalized boards (shared by clubboard/clubgame).
async function loadClubGameBoards(r) {
  if (r.origin === 'local') {
    throw new Error('Local (browser) club games are not yet wired in the resolver (M2).')
  }
  const game = await useClubGames().fetchGame(r.gameId)
  if (!game || !game.payload) throw new Error('Club game is unavailable.')
  let normalized
  try {
    normalized = JSON.parse(game.payload)
  } catch {
    throw new Error('Club game data is corrupt.')
  }
  return clubGameBoards(normalized)
}

async function resolveSetRef(r) {
  const label = labelFor(r)
  switch (r.kind) {
    // Lesson files and pasted or saved PBN keep each board whole: its auction,
    // opening lead and narrative go to the tables (the console's "file's
    // auction" / "file's lead" and its lesson notes).
    case 'scenario': {
      const boards = await fetchLessonBoards(r.file, { repo: r.repo, curated: !!r.curated })
      return boards.map((pbn) => ({ pbn, label }))
    }
    case 'library': {
      const entry = await useDealLibrary().fetchEntry(r.entryId)
      if (!entry || !entry.payload) throw new Error('Library file is unavailable.')
      if (entry.kind && entry.kind !== 'file') throw new Error('That library entry is not a board file.')
      const boards = wholeBoards(entry.payload)
      if (!boards.length) throw new Error('That library file has no boards.')
      return boards.map((pbn) => ({ pbn, label }))
    }
    case 'clubboard': {
      const boards = await loadClubGameBoards(r)
      const board = boards.find((b) => b.number === r.boardNumber)
      if (!board) throw new Error(`Board ${r.boardNumber} was not found in that club game.`)
      const pbn = boardToMinimalPbn(board)
      if (!pbn) throw new Error(`Board ${r.boardNumber} is unusable.`)
      return [{ pbn, label }]
    }
    case 'clubgame': {
      // The whole event → every playable board, in order.
      const boards = await loadClubGameBoards(r)
      const out = []
      for (const b of boards) {
        const pbn = boardToMinimalPbn(b)
        if (pbn) out.push({ pbn, label: `${label} · Board ${b.number}` })
      }
      if (!out.length) throw new Error('That club game has no usable boards.')
      return out
    }
    case 'pbn': {
      const boards = wholeBoards(r.text)
      if (!boards.length) throw new Error('That PBN has no boards.')
      return boards.map((pbn) => ({ pbn, label }))
    }
    case 'userColl':
      throw new Error('User Collections are not yet wired in the resolver (deal-source-spec §7).')
    default:
      throw new Error(`Unknown source kind: ${r.kind}`)
  }
}

// Resolve one set-ref to its ordered boards, cached.
export async function refBoards(r) {
  const key = cacheKey(r)
  if (key && boardCache.value[key]) return boardCache.value[key]
  const boards = await resolveSetRef(r)
  if (key) boardCache.value = { ...boardCache.value, [key]: boards }
  return boards
}

// ── Generators (fresh board each call) ────────────────────────────────────

const SUITS = ['S', 'H', 'D', 'C']
const RANKS = ['A', 'K', 'Q', 'J', 'T', '9', '8', '7', '6', '5', '4', '3', '2']

// Local client shuffle → one random-deal PBN (dealer N, none vul). The table
// consumer uses server-side {source:'random'} instead; this is for local play.
export function makeRandomDealPbn() {
  const deck = []
  for (const s of SUITS) for (const r of RANKS) deck.push(s + r)
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[deck[i], deck[j]] = [deck[j], deck[i]]
  }
  const order = ['N', 'E', 'S', 'W']
  const hands = { N: [], E: [], S: [], W: [] }
  deck.forEach((c, i) => hands[order[i % 4]].push(c))
  const handStr = (h) =>
    SUITS.map((s) =>
      h
        .filter((c) => c[0] === s)
        .map((c) => c[1])
        .sort((a, b) => RANKS.indexOf(a) - RANKS.indexOf(b))
        .join(''),
    ).join('.')
  const dealStr = `N:${order.map((d) => handStr(hands[d])).join(' ')}`
  return ['[Board "1"]', '[Dealer "N"]', '[Vulnerable "None"]', `[Deal "${dealStr}"]`, ''].join('\n')
}

async function generateOne(r, { seed } = {}) {
  const label = labelFor(r)
  if (r.kind === 'random') {
    return { pbn: makeRandomDealPbn(), label }
  }
  if (r.kind === 'script') {
    if (r.repo && r.repo !== 'pbs') throw new Error('Only PBS dealer scripts are supported.')
    let script = scriptCache.value[r.file]
    if (!script) {
      script = await fetchScenarioScript(r.file)
      scriptCache.value = { ...scriptCache.value, [r.file]: script }
    }
    const { pbn } = await generateBoardPbn(script, { seed })
    return { pbn, label }
  }
  throw new Error(`Not a generator: ${r.kind}`)
}

// ── Resolvers ─────────────────────────────────────────────────────────────

// Build the ordered pool: each set-ref's boards (concrete) then one slot per
// generator (resolved fresh when drawn).
async function buildPool(items) {
  const pool = []
  for (const r of items) {
    if (isGenerator(r)) {
      pool.push({ type: 'gen', ref: r })
    } else {
      for (const b of await refBoards(r)) pool.push({ type: 'board', board: b, ref: r })
    }
  }
  return pool
}

// Fisher-Yates shuffle of [0, len).
function shuffledIndices(len) {
  const a = Array.from({ length: len }, (_, i) => i)
  for (let i = len - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[a[i], a[j]] = [a[j], a[i]]
  }
  return a
}

// Draw one index WITHOUT replacement from a per-signature shuffle-bag: every
// index is dealt once before the bag refills, so a finite pool never repeats a
// board until the whole pool has been seen. On refill we avoid a "seam" repeat
// (the last board of the old bag being the first of the new one). The bag is
// rebuilt if the pool length changed under it (e.g. a source resolved differently).
function drawFromBag(sig, len) {
  let bag = bags.value[sig]
  if (!bag || bag.len !== len) bag = { len, order: [], last: null }
  if (bag.order.length === 0) {
    const order = shuffledIndices(len)
    // We pop from the end, so order[len-1] is the next draw; keep it != last.
    if (len > 1 && bag.last != null && order[len - 1] === bag.last) {
      ;[order[len - 1], order[0]] = [order[0], order[len - 1]]
    }
    bag = { len, order, last: bag.last }
  }
  const idx = bag.order.pop()
  bags.value = { ...bags.value, [sig]: { len, order: bag.order, last: idx } }
  return idx
}

// STREAM: draw one board from the whole pool.
export async function nextBoard(selection) {
  const items = selection?.items || []
  if (!items.length) throw new Error('No deal source selected.')
  const drawOrder = selection?.options?.drawOrder || 'sequential'
  const seed = selection?.options?.seed

  const pool = await buildPool(items)
  if (!pool.length) throw new Error('The selected source produced no boards.')

  let idx
  if (drawOrder === 'random') {
    idx = drawFromBag(poolSignature(items, drawOrder), pool.length)
  } else {
    const sig = poolSignature(items, drawOrder)
    idx = (cursors.value[sig] || 0) % pool.length
    cursors.value = { ...cursors.value, [sig]: idx + 1 }
  }

  // Each draw carries its originating SourceRef so stream consumers can attribute
  // the board to its source (e.g. the local practice table needs the scenario
  // `file` to ask BBA for that convention's expected auction).
  const slot = pool[idx]
  if (slot.type === 'board') return { ...slot.board, ref: slot.ref }
  const gen = await generateOne(slot.ref, { seed })
  return { ...gen, ref: slot.ref }
}

// Renumber a single-board PBN so a concatenated multi-board file is well-formed.
function renumberBoard(pbn, n) {
  return numberBoard(pbn, n)
}

// Board-numbering policy (shared by BOTH the stream path — LocalEngine/solo — and
// the materialize path — served host/teacher tables — so the number behaves the
// same everywhere). TRUE = keep each board's own PBN [Board] number; FALSE = use a
// running 1..N session incrementor.
//
// Rule (Rick, 2026-07-24): a SINGLE fixed board-list source (one PBN file / one
// club session / one scenario) has meaningful, stable board numbers → keep them
// (replaying a club session shows its real board numbers). Anything that makes the
// number bounce or be meaningless — a generator (random/script), or a MIX of
// several sources — uses the incrementor instead.
export function usePbnBoardNumbers(selection) {
  const items = selection?.items || []
  return items.length === 1 && !isGenerator(items[0])
}

// The most boards a loaded set holds: the tables play a class's worth, and
// sending thousands to the table service buys nothing (Rick, 2026-12-30).
export const MAX_LOADED_BOARDS = 64

// How many boards each source gives when together they hold more than `limit`:
// an even share, with what a small source can't use passed on to the others.
export function shares(sizes, limit) {
  const out = sizes.map(() => 0)
  let left = limit
  let open = sizes.map((_, i) => i).filter((i) => sizes[i] > 0)
  while (left > 0 && open.length) {
    const each = Math.max(1, Math.floor(left / open.length))
    for (const i of open) {
      if (left <= 0) break
      const take = Math.min(each, sizes[i] - out[i], left)
      out[i] += take
      left -= take
    }
    open = open.filter((i) => out[i] < sizes[i])
  }
  return out
}

// `n` of `list` at random, kept in their order.
function sampleInOrder(list, n, rand) {
  if (n >= list.length) return list.slice()
  const idx = list.map((_, i) => i)
  for (let i = idx.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1))
    ;[idx[i], idx[j]] = [idx[j], idx[i]]
  }
  return idx.slice(0, n).sort((a, b) => a - b).map((i) => list[i])
}

function shuffled(list, rand) {
  const a = list.slice()
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1))
    ;[a[i], a[j]] = [a[j], a[i]]
  }
  return a
}

// STATIC: resolve the pool NOW into one multi-board PBN of at most `limit`
// boards. One source keeps its order (a sample of it, in order, when it's too
// big). Several sources each give an even share, chosen at random, and the
// boards are shuffled together, so a mix plays as a mix and not 500 of the
// first, then 500 of the second. Generators contribute `options.count` boards
// each (default 1), within their share.
export async function materialize(selection, { limit = MAX_LOADED_BOARDS, rand = Math.random } = {}) {
  const items = selection?.items || []
  if (!items.length) throw new Error('No deal source selected.')
  const count = selection?.options?.count ?? 1
  const seed = selection?.options?.seed

  const sets = await Promise.all(items.map((r) => (isGenerator(r) ? null : refBoards(r))))
  const sizes = items.map((r, i) => (sets[i] ? sets[i].length : count))
  const take = shares(sizes, limit)
  const perSource = []
  for (let k = 0; k < items.length; k++) {
    const r = items[k]
    if (isGenerator(r)) {
      const got = []
      for (let i = 0; i < take[k]; i++) got.push(await generateOne(r, { seed: seed != null ? seed + i : undefined }))
      perSource.push(got)
    } else {
      perSource.push(sampleInOrder(sets[k], take[k], rand))
    }
  }
  const boards = items.length > 1 ? shuffled(perSource.flat(), rand) : perSource.flat()
  if (!boards.length) throw new Error('The selected source produced no boards.')

  // Single fixed source → keep the boards' own PBN numbers (the served table's
  // parse_boards falls back to 1-based sequence for any untagged board). Generated
  // or mixed → renumber 1..N so the session board number increments in play order
  // instead of bouncing between files. Same policy the solo table applies below.
  const boardsPbn = usePbnBoardNumbers(selection)
    ? boards.map((b) => b.pbn).join('\n')
    : boards.map((b, i) => renumberBoard(b.pbn, i + 1)).join('\n')
  return { boardsPbn, count: boards.length, label: describeSelection(selection) }
}

// Reset caches + cursors (owner switch, tests).
export function clearResolverCache() {
  boardCache.value = {}
  scriptCache.value = {}
  cursors.value = {}
  bags.value = {}
}

export function useDealSourceResolver() {
  return {
    refBoards,
    nextBoard,
    materialize,
    describeSelection,
    isGenerator,
    makeRandomDealPbn,
    clearResolverCache,
  }
}

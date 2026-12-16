// Practice-Bidding-Scenarios (PBS) repo access: the scenario button-layout
// menu and per-scenario PBN deals. Extracted from BiddingPracticeView's
// inline logic so the table's deal-source picker can share the same menu
// and files (the view still has its own copy — consolidating it onto this
// module is a welcome cleanup, not yet done).

import { parsePbn } from './pbnParser.js'
import { wholeBoards } from './pbnBoards.js'

// Baker Bridge's lessons: the folder its build writes for this app (the same
// one the Baker Bridge collection reads, useAppConfig.js), with a toc.json in
// the curated set's shape and a <lesson>.pbn per lesson.
export const BAKER = {
  BASE: 'https://raw.githubusercontent.com/bridge-craftwork/Baker-Bridge/main/bridge-classroom',
}

export const PBS = {
  // Canonical repo since the move to the bridge-craftwork org (PBS #166; the old
  // ADavidBailey URLs still redirect).
  RAW_BASE: 'https://raw.githubusercontent.com/bridge-craftwork/Practice-Bidding-Scenarios/main',
  BUTTON_LAYOUT: '/btn/-button-layout-release.txt',
  // One pre-built menu manifest replaces the layout parse + ~300 per-scenario
  // fetches (PBS #167): layout tree + per-scenario buttonText/bbaWorks/chat.
  MANIFEST_DIR: '/manifest',
  PBN_DIR: '/pbn',
  // Scenarios draw from the auction-filtered set: a tighter subset of /pbn where
  // BBA's generated auction matches the scenario's intent. For conventions BBA
  // doesn't know it equals /pbn (no filtering) — see `bba-works` in fetchScenarioMeta.
  BBA_FILTERED_DIR: '/bba-filtered',
  // Curated draws from a distinct, hand-curated set (provisional location).
  COACHING_CURATED_DIR: '/coaching-curated',
  DLR_DIR: '/dlr',
  BTN_DIR: '/btn',
}

export function prettifyLabel(file) {
  return file.replace(/_/g, ' ').replace(/-/g, ' ').trim()
}

// Suit tokens used in .btn chat/names: !C !D !H !S → ♣ ♦ ♥ ♠
export function suitSymbols(s) {
  return (s || '').replace(/!C/g, '♣').replace(/!D/g, '♦').replace(/!H/g, '♥').replace(/!S/g, '♠')
}

function parseCell(cell) {
  if (cell.startsWith('(') && cell.endsWith(')')) {
    cell = cell.slice(1, -1).split(',')[0].trim()
  }
  if (cell === '---' || !cell) return null
  const file = cell.replace(/:[a-zA-Z]+/g, '').replace(/:\d+%/g, '').trim()
  if (!file) return null
  return { file, label: prettifyLabel(file) }
}

function parseRow(line) {
  const cells = []
  let depth = 0
  let buf = ''
  for (const ch of line) {
    if (ch === '(') { depth++; buf += ch }
    else if (ch === ')') { depth--; buf += ch }
    else if (ch === ',' && depth === 0) { cells.push(buf.trim()); buf = '' }
    else { buf += ch }
  }
  if (buf.trim()) cells.push(buf.trim())
  return cells.map(parseCell)
}

// The button-layout text → [{type:'major',label} | {type:'section',label,items:[{file,label}]}]
export function parseButtonLayout(text) {
  const tree = []
  let currentSection = null
  for (const raw of text.split('\n')) {
    const line = raw.replace(/\s+$/, '')
    if (!line || line.startsWith('#')) continue
    if (line.startsWith('[Major]')) {
      tree.push({ type: 'major', label: line.substring('[Major]'.length).trim() })
      currentSection = null
      continue
    }
    if (line.startsWith('[Section]')) {
      currentSection = {
        type: 'section',
        label: line.substring('[Section]'.length).trim(),
        items: [],
      }
      tree.push(currentSection)
      continue
    }
    if (line.startsWith('[Action]')) continue
    if (!currentSection) continue
    for (const cell of parseRow(line)) {
      if (cell) currentSection.items.push(cell)
    }
  }
  return tree
}

export async function fetchScenarioMenu() {
  const resp = await fetch(PBS.RAW_BASE + PBS.BUTTON_LAYOUT)
  if (!resp.ok) throw new Error(`menu fetch failed (${resp.status})`)
  return parseButtonLayout(await resp.text())
}

// PBS chat blocks use literal "\n" tokens (not real newlines), fullwidth commas,
// and !C/!D/!H/!S suit codes. Return a clean multi-line tooltip (title first).
function parseChat(chat) {
  if (!chat) return ''
  const lines = String(chat)
    .replace(/，/g, ',')
    .split(/\\n|\n/)
    .map((l) => suitSymbols(l.trim()))
    .filter(Boolean)
  return lines.map((l) => (l.startsWith('---') ? l.replace(/^-+\s*/, '') : l)).join('\n')
}

// The pre-built menu manifest (PBS #167): the whole Scenarios menu in ONE fetch
// — the ordered layout tree AND per-scenario metadata (name/bba-works/tooltip) —
// replacing fetchScenarioMenu + the ~100 per-.btn fetchScenarioMeta calls.
// tier: 'release' (public) | 'beta' | 'test'. Returns { sections, meta, lessons }
// where `sections` matches the button-layout shape, `meta` is keyed by file, and
// `lessons` is the v2 per-board roster, keyed by PBN basename ({} before v2).
export async function fetchScenarioManifest(tier = 'release') {
  const resp = await fetch(`${PBS.RAW_BASE}${PBS.MANIFEST_DIR}/manifest-${tier}.json`)
  if (!resp.ok) throw new Error(`manifest fetch failed (${resp.status})`)
  const m = await resp.json()
  const scenarios = m.scenarios || {}
  const meta = {}
  for (const [name, sc] of Object.entries(scenarios)) {
    meta[name] = {
      buttonText: suitSymbols(sc.buttonText || prettifyLabel(name)),
      bbaWorks: sc.bbaWorks !== false,
      gibWorks: sc.gibWorks !== false,
      description: parseChat(sc.chat),
    }
  }
  const sections = []
  let cur = null
  for (const node of m.layout || []) {
    if (node.type === 'section') {
      cur = { type: 'section', label: node.title, items: [] }
      sections.push(cur)
    } else if (node.type === 'row' && cur) {
      for (const b of node.buttons || []) {
        const sc = scenarios[b.name]
        if (!sc || sc.missing) continue // referenced by layout but no .pbs — skip
        cur.items.push({ file: b.name, label: meta[b.name].buttonText })
      }
    }
  }
  return { sections, meta, lessons: m.lessons || {} }
}

// The roster → Map of "basename#board" → boardVersionToken (#94).
export function buildBoardTokenLookup(lessons) {
  const tokens = new Map()
  for (const [basename, lesson] of Object.entries(lessons || {})) {
    for (const board of lesson.boards || []) {
      if (board.boardVersionToken) tokens.set(`${basename}#${board.number}`, board.boardVersionToken)
    }
  }
  return tokens
}

// The roster describes the David Bailey coaching lessons (coaching-non-rotated/,
// the same files and numbering this app serves). Baker Bridge can reuse a lesson
// name, so a lookup only applies to deals from this collection.
const ROSTER_COLLECTION_ID = 'pbs-coaching'
let boardTokens = null
let boardTokensPromise = null

// Load the roster once per page (the manifest is ~680 KB) when a coaching deal
// loads. A failure only leaves tokens null, and the next deal tries again.
export function preloadBoardTokens(deal) {
  if (deal?.collectionId !== ROSTER_COLLECTION_ID || boardTokensPromise) return
  boardTokensPromise = fetchScenarioManifest('release')
    .then(({ lessons }) => { boardTokens = buildBoardTokenLookup(lessons) })
    .catch((err) => {
      console.warn('Could not load the board roster:', err)
      boardTokensPromise = null
    })
}

// A deal's token from the roster, or null if there is none or it hasn't loaded.
// Synchronous so recording an observation never waits on the manifest.
export function boardTokenFor(deal) {
  if (!boardTokens || deal?.collectionId !== ROSTER_COLLECTION_ID) return null
  const basename = (deal.subfolder || deal.category || '').split('/').pop()
  return boardTokens.get(`${basename}#${deal.boardNumber || deal.dealNumber}`) || null
}

// Which scenarios practise each skill (the manifest's `scenarios[name].skills`,
// convention-card skill IDs: PBS btn/-scenario-skills.txt), for the convention
// card's Solo practice report: { skills: { skillPath: [{ name, file }] }, version }.
export async function fetchScenarioSkills(tier = 'release') {
  const resp = await fetch(`${PBS.RAW_BASE}${PBS.MANIFEST_DIR}/manifest-${tier}.json`)
  if (!resp.ok) throw new Error(`manifest fetch failed (${resp.status})`)
  const m = await resp.json()
  const skills = {}
  for (const [file, sc] of Object.entries(m.scenarios || {})) {
    if (sc.missing) continue
    for (const id of sc.skills || []) (skills[id] ||= []).push({ name: prettifyLabel(file), file })
  }
  return { skills, version: m.generatedAtCommit?.slice(0, 7) }
}

// The curated menu is its own manifest (coaching-curated/toc.json) — a distinct,
// much smaller hand-picked set with built-in display names + descriptions.
// Normalized to the same section shape as the button layout.
export async function fetchCuratedMenu() {
  return tocMenu(`${PBS.RAW_BASE}${PBS.COACHING_CURATED_DIR}/toc.json`, 'curated')
}

/** Baker Bridge's lessons, from its toc.json (the same shape as the curated one). */
export async function fetchBakerMenu() {
  return tocMenu(`${BAKER.BASE}/toc.json`, 'Baker Bridge')
}

async function tocMenu(url, what) {
  const resp = await fetch(url)
  if (!resp.ok) throw new Error(`${what} menu fetch failed (${resp.status})`)
  const toc = await resp.json()
  return (toc.categories || []).map((cat) => ({
    type: 'section',
    label: cat.name,
    items: (cat.lessons || []).map((l) => ({
      file: l.id,
      label: suitSymbols(l.name || prettifyLabel(l.id)),
      description: suitSymbols(l.description || ''),
    })),
  }))
}

// Deals for a scenario. `curated:true` draws from the distinct coaching-curated
// set; otherwise from bba-filtered (auction-vetted) with plain /pbn as fallback.
// Returns parsePbn() deal objects (dealer, vulnerable, dealString, …).
export async function fetchScenarioDeals(file, { curated = false } = {}) {
  const dirs = curated ? [PBS.COACHING_CURATED_DIR] : [PBS.BBA_FILTERED_DIR, PBS.PBN_DIR]
  for (const dir of dirs) {
    const resp = await fetch(`${PBS.RAW_BASE}${dir}/${file}.pbn`)
    if (!resp.ok) continue
    const deals = parsePbn(await resp.text()).filter((d) => d.dealString)
    if (deals.length > 0) return deals
  }
  throw new Error(curated ? `no curated deals for ${file}` : `no deals for ${file}`)
}

/**
 * A lesson file's boards, each whole (tags, auction, play and narrative):
 * PBS's curated set (`curated`), Baker Bridge (`repo: 'baker'`), or PBS's
 * scenarios (bba-filtered, else /pbn).
 */
export async function fetchLessonBoards(file, { repo = 'pbs', curated = false } = {}) {
  const urls = repo === 'baker'
    ? [`${BAKER.BASE}/${file}.pbn`]
    : (curated ? [PBS.COACHING_CURATED_DIR] : [PBS.BBA_FILTERED_DIR, PBS.PBN_DIR]).map((d) => `${PBS.RAW_BASE}${d}/${file}.pbn`)
  for (const url of urls) {
    const resp = await fetch(url)
    if (!resp.ok) continue
    const boards = wholeBoards(await resp.text())
    if (boards.length) return boards
  }
  throw new Error(`no deals for ${file}`)
}

// Per-scenario metadata from /btn/<file>.btn — the authoritative display name
// (`# button-text:`) and the BBA-support flag (`# bba-works: true|false`).
// Scenarios BBA doesn't fully support play better with a human partner than a
// BBA bot, so the picker flags them. Optimistic default (bbaWorks:true,
// buttonText:null) on any miss/error. Mirrors BiddingPracticeView's fetchBtnMetadata.
export async function fetchScenarioMeta(file) {
  try {
    const resp = await fetch(`${PBS.RAW_BASE}${PBS.BTN_DIR}/${file}.btn`)
    if (!resp.ok) return { bbaWorks: true, buttonText: null, title: null, description: null }
    const text = await resp.text()
    const meta = { bbaWorks: true, buttonText: null, title: null, description: null }
    for (const raw of text.split('\n').slice(0, 40)) {
      if (!raw.startsWith('#')) continue
      const bba = raw.match(/^#\s*bba-works:\s*(\w+)/i)
      if (bba) meta.bbaWorks = bba[1].toLowerCase() === 'true'
      const btn = raw.match(/^#\s*button-text:\s*(.+?)\s*$/i)
      if (btn) meta.buttonText = suitSymbols(btn[1])
    }
    // Tooltip: the /*@chat … @chat*/ block. First `--- Title` line is the title,
    // the rest is the body. Same source as the BBO extension's tooltips.
    const chat = text.match(/\/\*@chat\s*([\s\S]*?)@chat\*\//)
    if (chat) {
      const body = []
      for (const raw of chat[1].trim().split('\n')) {
        const l = suitSymbols(raw.trim())
        if (!l) continue
        if (l.startsWith('---')) meta.title = l.replace(/^-+\s*/, '')
        else body.push(l)
      }
      meta.description = [meta.title, ...body].filter(Boolean).join('\n')
    }
    return meta
  } catch {
    return { bbaWorks: true, buttonText: null, title: null, description: null }
  }
}

// Raw dealer-script text for a scenario (the /dlr twin of the PBN file).
export async function fetchScenarioScript(file) {
  const resp = await fetch(`${PBS.RAW_BASE}${PBS.DLR_DIR}/${file}.dlr`)
  if (!resp.ok) throw new Error(`no dealer script for ${file} (${resp.status})`)
  return resp.text()
}

// Minimal single-board PBN from a parsePbn() deal object — the canonical
// payload the table service's {"t":"deal","source":"pbn"} accepts.
export function dealToMinimalPbn(deal, boardNumber = 1) {
  return [
    `[Board "${deal.boardNumber || boardNumber}"]`,
    `[Dealer "${deal.dealer || 'N'}"]`,
    `[Vulnerable "${deal.vulnerable || 'None'}"]`,
    `[Deal "${deal.dealString}"]`,
    '',
  ].join('\n')
}

export function randomItem(arr) {
  return arr[Math.floor(Math.random() * arr.length)]
}

// A PBS convention card's `.bbsa` text (bbsa/<name>.bbsa) — for the Rusty
// bidder, when a scenario names a card its engine does not have built in.
export async function fetchPbsBbsa(name) {
  if (!/^[A-Za-z0-9_.-]+$/.test(name || '')) throw new Error(`not a card name: ${name}`)
  const resp = await fetch(`${PBS.RAW_BASE}/bbsa/${name}.bbsa`)
  if (!resp.ok) throw new Error(`card ${name}: HTTP ${resp.status}`)
  return resp.text()
}

// The cards a scenario plays, `{ns, ew}` names (its CC1/CC2), from the release
// manifest (conventionCardNS/EW — the same cards the scenario's PBN headers name,
// and the ones BBA resolves the scenario name to). null when the manifest does
// not list the scenario. The manifest is fetched once per page.
let manifestCardsPromise = null
export async function fetchScenarioCards(file) {
  manifestCardsPromise ??= (async () => {
    const resp = await fetch(`${PBS.RAW_BASE}${PBS.MANIFEST_DIR}/manifest-release.json`)
    if (!resp.ok) throw new Error(`manifest fetch failed (${resp.status})`)
    const m = await resp.json()
    const cards = {}
    for (const [name, sc] of Object.entries(m.scenarios || {})) {
      if (sc.conventionCardNS || sc.conventionCardEW) {
        cards[name] = { ns: sc.conventionCardNS || sc.conventionCardEW, ew: sc.conventionCardEW || sc.conventionCardNS }
      }
    }
    return cards
  })()
  manifestCardsPromise.catch(() => { manifestCardsPromise = null })
  return (await manifestCardsPromise)[file] || null
}

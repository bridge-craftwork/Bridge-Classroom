// The teacher console's desk, as a bridge-components scene (the C1 console
// design in bridge-gallery, src/core/console.js): one top bar, every table as
// a tile (4-up or summary), and a side panel with the status grid and tabs.
//
// This file only turns the table service's `lobby` frame into that scene.
// Drawing, tile geometry and the status grid all come from the package, so the
// console looks exactly like the gallery's c1-console scenes.

import { tallyBlock } from '@bridge-craftwork/bridge-components/core'

const SEATS = ['N', 'E', 'S', 'W']
const DEAL_RE = /^[NESW]:\S+\s+\S+\s+\S+\s+\S+$/

/** "abc-t3" → "Table 3". */
export function tableName(tableId) {
  const m = String(tableId || '').match(/-t(\d+)$/)
  return m ? `Table ${m[1]}` : String(tableId)
}

/** Seat → the player's name (☕ while they've stepped away), or "Bot" (drawn as a BOT plate). */
function seatNames(t, alias) {
  const names = {}
  for (const s of SEATS) {
    const occ = t.seats?.[s]
    names[s] = occ && occ.kind === 'human' ? (occ.away ? '☕ ' : '') + (alias ? alias(occ.name) : occ.name) : 'Bot'
  }
  return names
}

/** "Made +1" / "Down 2" / "Made exactly", from the service's result. */
export function resultText(result) {
  const made = result?.contract?.made
  if (typeof made !== 'number') return ''
  return made < 0 ? `Down ${-made}` : made === 0 ? 'Made exactly' : `Made +${made}`
}

/** One lobby table as a console tile; null while it has no deal to draw. */
export function consoleTable(t, { watchedId = null, waitingSec = 0, alias = null, help = null, menu = null } = {}) {
  if (!t) return null
  // board 0 is the service's placeholder before any deals are loaded: the seats, no cards
  if (t.board_no === 0) {
    const empty = { name: tableName(t.table_id), id: t.table_id, board: 0, noDeal: true, deal: null, dealer: 'N', vul: 'None', auction: [], played: [], names: seatNames(t, alias), watched: t.table_id === watchedId, waitingSec: 0 }
    if (typeof t.bots_stopped === 'boolean') { empty.bots = t.bots_stopped ? 'stop' : 'run'; empty.botsLocal = t.bots_local != null }
    if (help) empty.help = help
    if (menu) empty.menu = menu
    return empty
  }
  if (!DEAL_RE.test(String(t.deal || '').trim())) return null
  const out = {
    name: tableName(t.table_id),
    id: t.table_id,
    board: t.board_no,
    dealer: t.dealer || 'N',
    vul: t.vulnerable || 'None',
    deal: t.deal.trim(),
    auction: t.auction || [],
    played: t.plays || [],
    names: seatNames(t, alias),
    watched: t.table_id === watchedId,
    // no clock while a stopped bot is the one to act: it isn't keeping anyone waiting
    waitingSec: t.bots_stopped && t.next_to_act && t.seats?.[t.next_to_act]?.kind !== 'human' ? 0 : waitingSec,
  }
  if (help) out.help = help // the seat that asked for help
  // this table's bots (▶/⏸ on its strip): stopped by its own switch or the master's
  if (typeof t.bots_stopped === 'boolean') {
    out.bots = t.bots_stopped ? 'stop' : 'run'
    out.botsLocal = t.bots_local != null
  }
  if (menu) out.menu = menu
  if (t.phase === 'complete') {
    out.stage = 'review'
    out.result = resultText(t.result)
  }
  return out
}

/**
 * The table whose board the Double dummy tab shows: the one being watched, else
 * the first with a deal. With hot-seat seating the board is turned differently
 * at each table, so the table matters. Null before a deal.
 */
export function ddSubject(lobby, watchedId = null) {
  const dealt = (lobby?.tables || []).filter((t) => t.board_no !== 0 && DEAL_RE.test(String(t.deal || '').trim()))
  return dealt.find((t) => t.table_id === watchedId) || dealt[0] || null
}

/**
 * The Double dummy tab (the teacher's own; students see theirs when the board
 * is over): `dd` is { tableId, ddtricks, par } for ddSubject's table.
 */
export function ddTab(lobby, dd, watchedId = null) {
  const t = ddSubject(lobby, watchedId)
  if (!t || !dd?.ddtricks || dd.tableId !== t.table_id) return null
  const rotated = (lobby.tables || []).some((x) => x.board_no === t.board_no && x.deal && x.deal.trim() !== t.deal.trim())
  const tab = { id: 'dd', label: 'Double dummy', title: `Board ${t.board_no}${rotated ? ` at ${tableName(t.table_id)}` : ''}`, dd: dd.ddtricks }
  if (dd.par) tab.ddPar = dd.par
  // the table's contract, once its auction is over
  if (t.phase === 'play' || t.phase === 'complete') tab.ddContract = { auction: t.auction || [], dealer: t.dealer || 'N' }
  if (rotated) tab.lines = ['The board is turned differently at other tables. Watch a table to see its seats.']
  return tab
}

/**
 * The Poll tab: a line for the question (blank for the usual one) with a button
 * per kind of answer, then the answers so far and the buttons for them.
 * `page`: the class is looking at the teacher's page or screen, so a declarer's
 * plan is about the hand shown there, not the tables' board; the teacher says
 * whether it's notrump (count winners) or a suit contract (count losers).
 */
export function pollTab(open, { page = false } = {}) {
  const poll = open?.poll || null
  const tab = {
    id: 'poll', label: 'Poll', count: poll && open.tally ? open.tally.answered : 0, title: 'Ask the class',
    ask: {
      stack: true, placeholder: 'Your question (or leave it blank)', reset: String(poll?.id ?? ''),
      buttons: [
        { id: 'poll-bid', label: 'Bidding box' },
        { id: 'poll-card', label: 'A card' },
        { id: 'poll-text', label: 'Typed answer' },
        ...(page
          ? [{ id: 'poll-plan-nt', label: 'Plan: notrump' }, { id: 'poll-plan-suit', label: 'Plan: suit contract' }]
          : [{ id: 'poll-plan', label: 'Declarer’s plan' }]),
      ],
    },
  }
  if (!poll || !open.tally) {
    tab.lines = [page
      ? 'Type a question, or leave it blank for the usual one, then choose how the students answer. A plan is for the hand on your page: the students fill in the form beside it.'
      : 'Type a question, or leave it blank for the usual one, then choose how the students answer. A declarer’s plan uses the board on the tables once it has a contract.']
    return tab
  }
  tab.tally = tallyBlock(poll, open.tally)
  tab.buttons = [
    { id: 'poll-show', label: open.shown ? 'Hide the answers from the class' : 'Show the class', style: open.shown ? undefined : 'primary' },
    { id: 'poll-close', label: 'Close the poll' },
  ]
  return tab
}

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`

/**
 * The whole console scene.
 *
 * @param lobby   the latest `lobby` frame
 * @param opts.deck       { loaded, label, board, total }
 * @param opts.density    '4-up' | 'Summary' (the bar's switch)
 * @param opts.watchedId  the table being watched full size
 * @param opts.dd         { tableId, ddtricks, par } for ddSubject's table (the Double dummy tab)
 * @param opts.waiting    tableId → seconds the seat to act has been thinking
 * @param opts.mode       'present' | 'screen' | 'tables' | 'feature' — the class's focus (the bar's switch)
 * @param opts.feature    { table, show } — the featured table and the hands the class sees, while mode is 'feature'
 * @param opts.peek       true while the teacher looks somewhere other than the class
 * @param opts.hasStage   true while a page is up (so Tables can peek at it)
 * @param opts.ipad       true while a presenter other than this console is connected
 * @param opts.video      'off' | 'joining' | 'on' — this console's class video (Screen needs it)
 * @param opts.alias      name → display name (recording-safe aliases), or null
 * @param opts.settings   { seatPolicy, botMode, botsPaused, waitToSeat, boardMode, fileLead, seatHot, must, showAll,
 *                          hideAuction, hideLastTrick, claimOff, undoOff }
 * @param opts.help       [{ tableId, seat, name }] — students who asked for help, oldest first
 * @param opts.poll       { poll, tally, shown } — the poll that's open (utils/poll.js), or null
 * @param opts.chat       ['Table 2 · Ana: …', …] — the latest chat, oldest first
 * @param opts.notes      the current board's narrative, turned with the board, as paragraphs (or none)
 * @param opts.notesTable the table whose seats the notes use, when tables are turned differently
 * @param opts.teacher    the teacher's first name, for the bar's title ("Rick’s class")
 */
export function consoleScene(lobby, opts = {}) {
  const deck = opts.deck || { loaded: false }
  const density = String(opts.density || '').toLowerCase() === 'summary' ? 'Summary' : '4-up'
  const feature = opts.mode === 'feature' && opts.feature?.table ? opts.feature : null
  const mode = ['present', 'screen'].includes(opts.mode) ? opts.mode : feature ? 'feature' : 'tables'
  // the class is off their tables (featuring, the teacher still sees the tables)
  const away = mode === 'present' || mode === 'screen'
  // What the teacher sees: the class's side, or (peeking) the tables from the
  // stage or screen, or the stage from the tables.
  const shows = !opts.peek ? (mode === 'feature' ? 'tables' : mode) : away ? 'tables' : 'present'
  const videoOn = opts.video === 'on'
  const label = { present: 'Present', screen: 'Screen', tables: 'Tables', feature: 'Featured' }
  const where = { present: 'the stage', screen: 'the screen', tables: 'the tables', feature: 'the tables' }
  const helps = opts.help || []
  const many = (lobby?.tables || []).length > 1
  // the ⋯ menu's own entries: feature the table, remove it (when another is left)
  const tileMenu = (t) => [
    feature?.table === t.table_id ? { id: 'unfeature', label: 'Stop featuring this table' } : { id: `feature-table:${t.table_id}`, label: 'Feature this table' },
    ...(many ? [{ id: `remove-table:${t.table_id}`, label: 'Remove this table' }] : []),
  ]
  const tables = (lobby?.tables || [])
    .map((t) => consoleTable(t, { watchedId: opts.watchedId, waitingSec: opts.waiting?.[t.table_id] || 0, alias: opts.alias, help: helps.find((h) => h.tableId === t.table_id)?.seat, menu: tileMenu(t) }))
    .filter(Boolean)
  const kibitzers = lobby?.kibitzers || []
  const waiting = kibitzers.filter((k) => !k.parked)
  const parked = kibitzers.filter((k) => k.parked)
  const name = (n) => (opts.alias ? opts.alias(n) : n)
  const settings = opts.settings || {}

  const chrome = {
    left: [
      { t: 'brand', text: opts.teacher ? `♠ ${opts.teacher}’s class` : '♠ Class' },
      deck.loaded
        ? { t: 'source', text: deck.label || 'Deal set', sub: `Board ${deck.board} of ${deck.total}`, pick: deck.total > 1 }
        : { t: 'source', text: 'No deal loaded', sub: 'Pick a deal source' },
      // no boards to move through until a deal source is loaded
      ...(deck.loaded ? [
        { t: 'button', text: '‹', id: 'prev', title: 'Back every table up one board' },
        { t: 'button', text: 'Next board ›', style: 'primary', id: 'next', title: 'Move every table to the next board' },
      ] : []),
      { t: 'button', text: deck.loaded ? 'Deal source…' : 'Load deals…', id: 'change-source', title: 'Choose the deals for the tables' },
    ],
    right: [
      // where the whole class looks: the stage, the teacher's shared window, or their tables
      { t: 'seg', act: 'deskmode', items: [...(videoOn || mode === 'screen' ? ['Present', 'Screen', 'Tables'] : ['Present', 'Tables']), 'Featured'], active: label[mode] },
      // featuring: which hands the class sees, a click each to show or hide
      ...(feature ? featureShowButtons(feature) : []),
      // the teacher's own peek at the other side, without moving the class
      ...(away || opts.hasStage
        ? [{ t: 'button', id: 'peek', style: opts.peek ? 'primary' : undefined,
            text: opts.peek ? `👁 Back to ${where[mode]}` : `👁 Peek at ${away ? 'tables' : 'the stage'}`,
            title: 'Look at the other side yourself; the class stays where it is' }]
        : []),
      ...(shows !== 'tables' ? [] : [{ t: 'seg', act: 'desklayout', items: ['4-up', 'Summary'], active: density }]),
      // the master Start/Stop for every table's bots (a class starts stopped); pressing it resyncs each table
      { t: 'button', id: 'pause-bots', text: settings.botsPaused ? '▶ Start bots' : '⏸ Stop bots', style: settings.botsPaused ? 'primary' : undefined,
        title: settings.botsPaused ? 'Start the bots at every table' : 'Stop the bots at every table' },
      { t: 'button', id: 'video', text: videoOn ? '🎥 Video on' : opts.video === 'joining' ? '🎥 Starting…' : '🎥 Video', style: videoOn ? 'primary' : undefined, title: 'The class video: cameras, microphones, and sharing a window (Zoom)' },
      { t: 'button', text: opts.ipad ? '📱 iPad ✓' : '📱 iPad…', style: opts.ipad ? 'primary' : undefined, id: 'present', title: 'Present from lesson-stage on your iPad (or a second screen): get a pairing code' },
      { t: 'button', text: opts.copied ? 'Copied ✓' : '🔗 Link', id: 'copy-link', title: 'Copy the class link for students' },
      { t: 'button', text: 'End', style: 'danger', id: 'end', title: 'End the class session' },
    ],
    lines: { wide: 1, standard: 1, tall: 2 }, // compact: one line (Tall wraps onto two)
  }

  // each can be dragged to a seat (bridge-gallery's drag.js)
  const person = (k, state) => ({ text: `${name(k.name)} — ${state}`, lobby: k.sub, name: name(k.name) })
  const lobbyLines = [
    ...waiting.map((k) => person(k, 'waiting')),
    ...parked.map((k) => person(k, 'out of their seat')),
  ]
  const ddPanel = ddTab(lobby, opts.dd, opts.watchedId)
  const tabs = [
    {
      id: 'lobby', label: 'Lobby', count: waiting.length,
      lines: [...(lobbyLines.length ? lobbyLines : ['Nobody in the lobby.']), 'Drag a name to a seat, or a student here to take them out of their seat. To see a seated student’s screen, click their name on the table.'],
      buttons: [
        { id: 'seat-waiting', label: waiting.length ? `Seat waiting students (${waiting.length})` : 'Seat waiting students', style: waiting.length ? 'primary' : undefined },
        { id: 'wait-to-seat', label: settings.waitToSeat ? '☑ Wait to seat' : '☐ Wait to seat' },
        // 📸 a picture of their screen (a seated student's: click their name on the table)
        ...kibitzers.filter((k) => k.sub).map((k) => ({ id: `peek:${k.sub}`, label: `📸 ${name(k.name)}’s screen` })),
      ],
    },
    {
      // Help! requests (oldest first) and the tables' chat
      id: 'messages', label: 'Messages', count: helps.length, title: 'Messages',
      lines: (opts.chat || []).length ? opts.chat.slice(-8) : ['No chat yet.'],
      buttons: [
        ...helps.map((h) => ({ id: `help-done:${h.tableId}:${h.seat}`, label: `✋ ${tableName(h.tableId)}, ${name(h.name || h.seat)}: done`, style: 'primary' })),
        { id: 'chat', label: opts.chatOpen ? '💬 Close the chat' : '💬 Chat…' },
      ],
    },
    pollTab(opts.poll, { page: away }),
    {
      id: 'source', label: 'Source', title: deck.loaded ? deck.label || 'Deal set' : 'No deal loaded',
      lines: deck.loaded
        ? [`Board ${deck.board} of ${deck.total}`, `${plural(tables.filter((t) => t.stage === 'review').length, 'table')} finished`]
        : ['Load a deal source to deal onto every table.'],
      buttons: [{ id: 'change-source', label: deck.loaded ? 'Change…' : 'Load…', style: deck.loaded ? undefined : 'primary' }],
      // The board script: how each board's auction and play run, from the file.
      groups: [
        ...scriptGroups(settings), ...hotSeatGroup(settings),
        // the source's name can give away what kind of hands are coming
        { head: 'Students see', act: 'source-show', options: [{ label: 'The deal source’s name', value: 'name', on: !!settings.showSource }] },
      ],
    },
    // The file's narrative for the board on the tables (the teacher's notes; students don't see it)
    ...(opts.notes?.length ? [{ id: 'notes', label: 'Notes', title: `Board ${deck.board}: the lesson`,
      lines: opts.notesTable ? [`The board is turned differently at other tables. These notes use ${opts.notesTable}’s seats.`, ...opts.notes] : opts.notes }] : []),
    ...(ddPanel ? [ddPanel] : []),
    {
      id: 'tables', label: 'Tables', title: plural((lobby?.tables || []).length, 'table'),
      groups: [
        // Where students sit: who goes in which chair. Separate from the Source
        // tab's hot seat, which turns the boards and never moves anyone.
        ...seatingGroups(settings.seatPolicy, !!settings.waitToSeat),
        {
          head: 'Feature a table', act: 'feature',
          note: 'The other tables watch it instead of their own; its players play on. Click it again to send the class back to their tables.',
          options: (lobby?.tables || []).map((t) => ({ label: tableName(t.table_id), value: t.table_id, on: feature?.table === t.table_id })),
        },
        ...(feature ? [{
          head: `At ${tableName(feature.table)}, the class sees`, act: 'feature-show',
          note: 'Click a hand to show or hide it. Dummy shows once the opening lead is made, and every hand when the board is over.',
          options: FEATURE_SEATS.map(([s, n]) => ({ label: n, value: s, on: feature.show.includes(s) })),
        }] : []),
        {
          head: 'Students see', act: 'cards-show',
          options: [
            { label: 'Their own hand (and dummy)', value: 'own', on: !settings.showAll },
            { label: 'All four hands', value: 'all', on: !!settings.showAll },
          ],
        },
        // each is a switch: click to hide or show again
        {
          head: 'During the play, students see', act: 'play-see', note: 'Hiding the auction makes them remember it.',
          options: [
            { label: 'The auction', value: 'auction', on: !settings.hideAuction },
            { label: 'The last trick', value: 'trick', on: !settings.hideLastTrick },
          ],
        },
        {
          head: 'Students may', act: 'students-may',
          options: [
            { label: 'Claim', value: 'claim', on: !settings.claimOff },
            { label: 'Undo', value: 'undo', on: !settings.undoOff },
          ],
        },
      ],
      buttons: [
        { id: 'reseat-all', label: '⇄ Reseat everyone' },
        { id: 'add-table', label: '+ Add a table' },
        // a table can go when there's another left (its students go to the lobby)
        ...((lobby?.tables || []).length > 1 ? (lobby.tables || []).map((t) => ({ id: `remove-table:${t.table_id}`, label: `✕ Remove ${tableName(t.table_id)}` })) : []),
        { id: 'spawn', label: '🧪 Spawn test students' },
      ],
    },
    {
      id: 'bots', label: 'Bots', title: 'Bots',
      act: 'botmode',
      options: BOT_MODES.map((b) => ({ label: b.label, value: b.key, on: settings.botMode === b.key })),
      lines: ['▶ Start bots / ⏸ Stop bots on the bar runs or stops every table, and puts back any table you started or stopped on its own (its ▶ / ⏸ Bots button). Bidding or playing for a bot stops that table’s bots.'],
      buttons: [{ id: 'pause-bots', label: settings.botsPaused ? '▶ Start bots at every table' : '⏸ Stop bots at every table', style: settings.botsPaused ? 'primary' : undefined }],
    },
  ]

  return {
    kind: 'console',
    // every table plays the same board in lockstep; one off it is flagged
    board: tables[0]?.board,
    orientation: 'compass',
    seating: true, // people can be dragged between seats and the lobby
    density: density === 'Summary' ? 'summary' : '4up',
    compact: true, // smaller controls, one-line bar, choices as chips (Rick, 2026-12-23)
    // the board line on the bar opens a grid to jump to any board
    boardPick: deck.loaded && deck.total > 1 ? { current: deck.board, total: deck.total } : null,
    chrome,
    tables,
    panel: { tabs },
  }
}

const FEATURE_SEATS = [['N', 'North'], ['E', 'East'], ['S', 'South'], ['W', 'West']]

// Where students sit, as small tables: which seats a table's students fill
// (one, a partnership, all four, or manual). Two or four fill a table before
// starting the next: tables are endless, so "one at every table first" is just
// the one-per-table choice (Rick, 2026-12-30). `spread` is kept so a policy
// saved before then still lights the right table.
const SEAT_SHAPES = [
  { seats: ['N'], label: 'One per table: North', spread: 'one_per_north' },
  { seats: ['E'], label: 'One per table: East', spread: 'one_per_east' },
  { seats: ['S'], label: 'One per table: South', spread: 'one_per_south' },
  { seats: ['W'], label: 'One per table: West', spread: 'one_per_west' },
  { seats: ['N', 'S'], label: 'Two per table: North and South', spread: 'two_per_ns', fill: 'pairs_ns' },
  { seats: ['E', 'W'], label: 'Two per table: East and West', spread: 'two_per_ew', fill: 'pairs_ew' },
  { seats: ['N', 'E', 'S', 'W'], label: 'Four per table', spread: 'first_free', fill: 'fill_tables' },
]

/** The seating shape and fill order of a SEAT_POLICIES key. */
export function seatShape(key) {
  if (key === 'manual') return { shape: null, fill: false }
  const s = SEAT_SHAPES.find((x) => x.spread === key || x.fill === key) || SEAT_SHAPES[6]
  return { shape: s, fill: s.fill === key }
}

/** A seating choice as sent: two or four per table fill a table first. */
export const fillFirst = (key) => {
  const s = key && key !== 'manual' ? SEAT_SHAPES.find((x) => x.spread === key || x.fill === key) : null
  return s ? s.fill || s.spread : key
}

/**
 * The Tables tab's seating choices: a row of small tables and Manual.
 * `waiting`: arrivals are held in the lobby (the class hasn't chosen yet).
 */
export function seatingGroups(policy, waiting = false) {
  const { shape } = seatShape(policy || 'fill_tables')
  const note = waiting
    ? 'New students wait in the lobby until you choose. Once you do, those waiting sit down, and so does everyone who arrives after.'
    : shape
      ? 'Students who arrive sit down this way. Reseat everyone to move those already seated.'
      : 'Students who arrive wait in the lobby for you to seat them.'
  return [{
    head: 'Where students sit', act: 'seatpolicy', note,
    options: [
      ...SEAT_SHAPES.map((s) => ({ label: s.label, value: s.fill || s.spread, seats: s.seats, on: !waiting && shape === s })),
      { label: 'Manual', value: 'manual', on: !waiting && !shape },
    ],
  }]
}

/** The bar's N E S W switches while a table is featured: the hands the class sees. */
function featureShowButtons(feature) {
  return FEATURE_SEATS.map(([s, n]) => {
    const on = feature.show.includes(s)
    return { t: 'button', id: `feature-show:${s}`, text: on ? `👁 ${s}` : s, style: on ? 'primary' : undefined,
      title: `${on ? 'Hide' : 'Show'} ${n}’s hand from the class (at ${tableName(feature.table)})` }
  })
}

/** Turn one hand on or off in the featured table's shown set (NESW order). */
export function toggleFeatureShow(show, seat) {
  const set = new Set(show || [])
  if (set.has(seat)) set.delete(seat)
  else set.add(seat)
  return FEATURE_SEATS.map(([s]) => s).filter((s) => set.has(s))
}

/**
 * The Source tab's Auction and Play choices, from what the service and the
 * relay hold: the board mode (play-only = the file's auction; bid-only = no
 * play), the file's lead, and `script.must`.
 */
export function scriptChoice(settings = {}) {
  const must = settings.must || {}
  const auction = settings.boardMode === 'play-only' ? 'file' : must.auction ? 'must' : 'bid'
  const play = settings.boardMode === 'bid-only' ? 'none' : must.play ? 'must' : settings.fileLead ? 'lead' : 'free'
  return { auction, play }
}

function scriptGroups(settings) {
  const { auction, play } = scriptChoice(settings)
  const opt = (label, value, on) => ({ label, value, on: on === value })
  return [
    { head: 'Auction', act: 'script-auction', note: 'BBA bids a board with no auction in the file.',
      options: [
        opt('The students bid it', 'bid', auction),
        opt('Use the file’s auction: go straight to the play', 'file', auction),
        opt('The students must bid the file’s auction', 'must', auction),
      ] },
    { head: 'Play', act: 'script-play', note: 'For third-hand lessons: the file’s opening lead is played for the leader, and the student plays third hand.',
      options: [
        opt('Play it out', 'free', play),
        opt('Play the file’s opening lead, then play it out', 'lead', play),
        opt('The students must play the file’s cards', 'must', play),
        opt('No play: stop at the contract', 'none', play),
      ] },
  ]
}

/** Who gets the lesson's hand (the service turns each board to suit). */
function hotSeatGroup(settings) {
  if (!settings.seatHot) return []
  return [{
    head: 'Turn the boards: the lesson’s hand goes to', act: 'seat-hot',
    note: 'This turns each board so the hand the lesson is about lands in that seat. It doesn’t move anyone: to choose where students sit, see Tables.',
    options: SEAT_HOT.map(([value, label]) => ({ label, value, on: settings.seatHot === value })),
  }]
}
const SEAT_HOT = [
  ['auto', 'Auto: the people at each table, in turn'],
  ['as-dealt', 'As dealt: don’t turn the boards'],
  ['NS', 'N and S, in turn'],
  ['EW', 'E and W, in turn'],
  ['N', 'North'],
  ['E', 'East'],
  ['S', 'South'],
  ['W', 'West'],
]

/**
 * The turn the Notes tab should use: the first table's. `name` (that table's)
 * only when the tables are turned differently.
 */
export function notesSeating(lobby) {
  const tables = lobby?.tables || []
  const t = tables[0]
  const rotation = t?.rotation || 0
  const differ = tables.some((x) => (x.rotation || 0) !== rotation)
  return { rotation, name: differ ? tableName(t.table_id) : null }
}

/**
 * What to send when the teacher picks an Auction or Play choice: the board
 * mode and file lead for the service, and `script.must` for the relay.
 */
export function scriptChange(settings, act, value) {
  const now = scriptChoice(settings)
  const next = { ...now, [act === 'script-auction' ? 'auction' : 'play']: value }
  // the file's auction skips the bidding, so there's a play; no play means bidding
  if (act === 'script-auction' && value === 'file' && next.play === 'none') next.play = 'free'
  if (act === 'script-play' && value === 'none' && next.auction === 'file') next.auction = 'bid'
  const mode = next.auction === 'file' ? 'play-only' : next.play === 'none' ? 'bid-only' : 'bid-and-play'
  const must = { auction: next.auction === 'must', play: next.play === 'must' }
  return { mode, lead: next.play === 'lead', must: must.auction || must.play ? must : null }
}

export const SEAT_POLICIES = [
  { key: 'one_per_north', label: 'One per table: North' },
  { key: 'one_per_east', label: 'One per table: East' },
  { key: 'one_per_south', label: 'One per table: South' },
  { key: 'one_per_west', label: 'One per table: West' },
  { key: 'two_per_ns', label: 'Two per table: North and South (one at every table first)' },
  { key: 'two_per_ew', label: 'Two per table: East and West (one at every table first)' },
  { key: 'pairs_ns', label: 'Partners together: North and South' },
  { key: 'pairs_ew', label: 'Partners together: East and West' },
  { key: 'fill_tables', label: 'Four per table: fill each table' },
  { key: 'first_free', label: 'Spread out over every seat' },
  { key: 'manual', label: 'Manual: I seat everyone' },
]
const SEAT_POLICY_JSON = {
  first_free: { mode: 'auto', pattern: 'first_free' },
  one_per_north: { mode: 'auto', pattern: 'one_per_seat', seats: ['N'] },
  one_per_east: { mode: 'auto', pattern: 'one_per_seat', seats: ['E'] },
  one_per_south: { mode: 'auto', pattern: 'one_per_seat', seats: ['S'] },
  one_per_west: { mode: 'auto', pattern: 'one_per_seat', seats: ['W'] },
  two_per_ns: { mode: 'auto', pattern: 'one_per_seat', seats: ['S', 'N'] },
  two_per_ew: { mode: 'auto', pattern: 'one_per_seat', seats: ['W', 'E'] },
  pairs_ns: { mode: 'auto', pattern: 'pairs', sides: ['NS'] },
  pairs_ew: { mode: 'auto', pattern: 'pairs', sides: ['EW'] },
  fill_tables: { mode: 'auto', pattern: 'pairs', sides: ['NS', 'EW'] },
  manual: { mode: 'manual' },
}
/** A seating key in the JSON form a new session is created with (the API only takes an object). */
export function seatPolicyJson(key) {
  return SEAT_POLICY_JSON[key] || SEAT_POLICY_JSON.first_free
}
export const BOT_MODES = [
  { key: 'rules', label: 'Rulebot (instant)' },
  { key: 'real', label: 'CardBot (slower, stronger)' },
  { key: 'random', label: 'Random (testing)' },
  { key: 'slow', label: 'Rulebot, human-paced' },
]

import { describe, it, expect } from 'vitest'
import { buildPlan } from '@bridge-craftwork/bridge-components/core'
import { consoleScene, consoleTable, tableName, resultText, notesSeating, seatPolicyJson, SEAT_POLICIES, seatingGroups, seatShape, fillFirst, ddSubject, ddTab } from '../consoleScene.js'

const DEAL = 'N:63.AJ3.K52.KQJ62 742.8762.9763.54 AJ5.KQ4.AQJ.T987 KQT98.T95.T84.A3'
const human = (name) => ({ kind: 'human', name, connected: true })
const bot = { kind: 'bot' }

function lobbyTable(n, extra = {}) {
  return {
    table_id: `sess-t${n}`, board_no: 1, board_index: 1, phase: 'bidding', dealer: 'S', vulnerable: 'None',
    deal: DEAL, auction: [], plays: [], next_to_act: 'S', tricks: { ns: 0, ew: 0 },
    seats: { N: human('Cal'), E: bot, S: human('Ana'), W: bot }, ...extra,
  }
}

const lobby = {
  tables: [
    lobbyTable(1, { auction: ['1C', '1S', '3C'], next_to_act: 'E' }),
    lobbyTable(2, { phase: 'play', auction: ['1C', '1S', '3C', 'Pass', '3NT', 'Pass', 'Pass', 'Pass'], plays: ['SK', 'S3', 'S7'], next_to_act: 'S' }),
    lobbyTable(3, { phase: 'complete', auction: ['1C', '1S', '3C', 'Pass', '3NT', 'Pass', 'Pass', 'Pass'], result: { contract: { made: 1 } } }),
    lobbyTable(4, { deal: '' }),
  ],
  kibitzers: [{ sub: 'a', name: 'Ned', parked: false }, { sub: 'b', name: 'Ola', parked: true, table_id: 'sess-t2' }],
}

describe('consoleScene', () => {
  it('names tables from their ids', () => {
    expect(tableName('abc-t3')).toBe('Table 3')
  })

  it('reads results', () => {
    expect(resultText({ contract: { made: -2 } })).toBe('Down 2')
    expect(resultText({ contract: { made: 0 } })).toBe('Made exactly')
    expect(resultText({ contract: { made: 1 } })).toBe('Made +1')
    expect(resultText(null)).toBe('')
  })

  it('turns a lobby table into a tile, bots as Bot', () => {
    const t = consoleTable(lobby.tables[1], { watchedId: 'sess-t2', waitingSec: 40 })
    expect(t).toMatchObject({ name: 'Table 2', dealer: 'S', played: ['SK', 'S3', 'S7'], watched: true, waitingSec: 40 })
    expect(t.names).toEqual({ N: 'Cal', E: 'Bot', S: 'Ana', W: 'Bot' })
    expect(consoleTable(lobby.tables[2]).stage).toBe('review')
    expect(consoleTable(lobby.tables[3])).toBeNull()
  })

  it('marks a student who has stepped away', () => {
    const t = lobbyTable(1)
    t.seats.N.away = true
    expect(consoleTable(t).names).toEqual({ N: '☕ Cal', E: 'Bot', S: 'Ana', W: 'Bot' })
  })

  it('aliases names when asked', () => {
    const t = consoleTable(lobby.tables[0], { alias: (n) => `x${n}` })
    expect(t.names.N).toBe('xCal')
  })

  it('builds a scene the package can lay out, at every layout and density', () => {
    const deck = { loaded: true, label: 'Opening Leads', board: 1, total: 24 }
    for (const density of ['4-up', 'summary']) {
      const scene = consoleScene(lobby, { deck, density })
      expect(scene.tables).toHaveLength(3)
      for (const layout of ['wide', 'standard', 'tall']) {
        const plan = buildPlan(scene, { layout })
        expect(plan.items.filter((i) => i.type === 'tilehead')).toHaveLength(3)
        expect(plan.meta.density).toBe(density === 'summary' ? 'summary' : '4up')
        const status = plan.panel.blocks.find((b) => b.type === 'status')
        expect(status.cells.map((c) => c.code)).toEqual(['A-E', 'T1-S', '+1'])
      }
    }
  })

  it('a Notes tab with the board’s narrative, only when the file has one', () => {
    const deck = { loaded: true, label: 'Third Hand', board: 3, total: 20 }
    const ids = (sc) => sc.panel.tabs.map((t) => t.id)
    expect(ids(consoleScene(lobby, { deck }))).not.toContain('notes')
    const tab = consoleScene(lobby, { deck, notes: ['Play the ♠Q.'] }).panel.tabs.find((t) => t.id === 'notes')
    expect(tab).toMatchObject({ label: 'Notes', title: 'Board 3: the lesson', lines: ['Play the ♠Q.'] })
    expect(buildPlan(consoleScene(lobby, { deck, notes: ['x'] }), { layout: 'wide' }).panel).toBeTruthy()
  })

  it('the hot seat’s choices, once the service can turn boards', () => {
    const heads = (settings) => consoleScene(lobby, { deck: { loaded: true, board: 1, total: 4 }, settings }).panel.tabs.find((t) => t.id === 'source').groups
    expect(heads({}).map((g) => g.act)).toEqual(['script-auction', 'script-play', 'source-show'])
    const hot = heads({ seatHot: 'EW' })[2]
    expect(hot.act).toBe('seat-hot')
    expect(hot.options.filter((o) => o.on).map((o) => o.value)).toEqual(['EW'])
    expect(hot.options.map((o) => o.value)).toEqual(['auto', 'as-dealt', 'NS', 'EW', 'N', 'E', 'S', 'W'])
  })
  it('the notes follow the first table’s turn, named only when the tables differ', () => {
    const at = (...r) => ({ tables: r.map((rotation, i) => ({ table_id: `s-t${i + 1}`, rotation })) })
    expect(notesSeating(null)).toEqual({ rotation: 0, name: null })
    expect(notesSeating(at(3, 3))).toEqual({ rotation: 3, name: null })
    expect(notesSeating(at(3, 1))).toEqual({ rotation: 3, name: 'Table 1' })
  })
  it('puts the lobby in the panel and the switch in the bar', () => {
    const scene = consoleScene(lobby, { density: 'summary' })
    const tab = scene.panel.tabs.find((t) => t.id === 'lobby')
    expect(tab.count).toBe(1)
    expect(tab.lines.slice(0, 2)).toEqual([
      { text: 'Ned — waiting', lobby: 'a', name: 'Ned' },
      { text: 'Ola — out of their seat', lobby: 'b', name: 'Ola' },
    ])
    expect(consoleScene(lobby, { deck: { loaded: false } }).seating).toBe(true)
    const seg = (act, sc = scene) => sc.chrome.right.find((p) => p.t === 'seg' && p.act === act)
    expect(seg('desklayout').active).toBe('Summary')
    expect(seg('deskmode')).toMatchObject({ items: ['Present', 'Tables', 'Featured'], active: 'Tables' })
    // presenting: the switch says so, and 4-up / Summary goes (no tables showing)
    const presenting = consoleScene(lobby, { mode: 'present' })
    expect(seg('deskmode', presenting).active).toBe('Present')
    expect(seg('desklayout', presenting)).toBeUndefined()
    // with the class video on, the switch gains Screen (the teacher's shared window)
    expect(seg('deskmode').items).toEqual(['Present', 'Tables', 'Featured'])
    const screen = consoleScene(lobby, { mode: 'screen', video: 'on' })
    expect(seg('deskmode', screen)).toMatchObject({ items: ['Present', 'Screen', 'Tables', 'Featured'], active: 'Screen' })
    expect(seg('desklayout', screen)).toBeUndefined()
    const peek = consoleScene(lobby, { mode: 'screen', video: 'on', peek: true })
    expect(peek.chrome.right.find((p) => p.id === 'peek').text).toBe('👁 Back to the screen')
    expect(seg('desklayout', peek)).toBeDefined()
    expect(screen.chrome.right.find((p) => p.id === 'video').text).toBe('🎥 Video on')
    expect(scene.chrome.left[1]).toMatchObject({ t: 'source', text: 'No deal loaded' })
  })
  it('a table before any deals: empty seats, no clock; no Next board', () => {
    const t = consoleTable(lobbyTable(5, { board_no: 0, next_to_act: 'N', bots_stopped: true }), { waitingSec: 90 })
    expect(t).toMatchObject({ noDeal: true, deal: null, waitingSec: 0, auction: [], bots: 'stop', names: { N: 'Cal', S: 'Ana' } })
    expect(consoleScene(lobby, { deck: { loaded: false } }).chrome.left.map((c) => c.id).filter(Boolean)).not.toContain('next')
    expect(consoleScene(lobby, { deck: { loaded: true, board: 1, total: 4 } }).chrome.left.map((c) => c.id)).toContain('next')
  })
  it('no clock while a stopped bot is the one to act', () => {
    expect(consoleTable(lobbyTable(6, { next_to_act: 'E', bots_stopped: true }), { waitingSec: 90 }).waitingSec).toBe(0)
    expect(consoleTable(lobbyTable(6, { next_to_act: 'E', bots_stopped: false }), { waitingSec: 90 }).waitingSec).toBe(90)
    expect(consoleTable(lobbyTable(6, { next_to_act: 'S', bots_stopped: true }), { waitingSec: 90 }).waitingSec).toBe(90)
  })
  it('names the class after its teacher', () => {
    expect(consoleScene(null, { teacher: 'Rick' }).chrome.left[0]).toEqual({ t: 'brand', text: '♠ Rick’s class' })
    expect(consoleScene(null).chrome.left[0]).toEqual({ t: 'brand', text: '♠ Class' })
  })
})

describe('the board script', () => {
  it('reads the choices from the board mode, the file lead and the relay', async () => {
    const { scriptChoice } = await import('../consoleScene.js')
    expect(scriptChoice({})).toEqual({ auction: 'bid', play: 'free' })
    expect(scriptChoice({ boardMode: 'play-only', fileLead: true })).toEqual({ auction: 'file', play: 'lead' })
    expect(scriptChoice({ boardMode: 'bid-only' })).toEqual({ auction: 'bid', play: 'none' })
    expect(scriptChoice({ must: { auction: true, play: true } })).toEqual({ auction: 'must', play: 'must' })
  })
  it('turns a choice into the board mode, the lead and the relay’s script.must', async () => {
    const { scriptChange } = await import('../consoleScene.js')
    // the third-hand lesson: the file's auction and lead
    expect(scriptChange({}, 'script-auction', 'file')).toEqual({ mode: 'play-only', lead: false, must: null })
    expect(scriptChange({ boardMode: 'play-only' }, 'script-play', 'lead')).toEqual({ mode: 'play-only', lead: true, must: null })
    // must-match goes to the relay; the mode stays bid-and-play
    expect(scriptChange({}, 'script-auction', 'must')).toEqual({ mode: 'bid-and-play', lead: false, must: { auction: true, play: false } })
    // no play and the file's auction exclude each other
    expect(scriptChange({ boardMode: 'play-only' }, 'script-play', 'none')).toEqual({ mode: 'bid-only', lead: false, must: null })
    expect(scriptChange({ boardMode: 'bid-only' }, 'script-auction', 'file')).toEqual({ mode: 'play-only', lead: false, must: null })
  })
})

describe('the relay switches, Help! and chat', () => {
  it('Help! marks the table and lists a Done button; chat shows in Messages', () => {
    const s = consoleScene(lobby, { help: [{ tableId: 'sess-t2', seat: 'S', name: 'Ana' }], chat: ['Ana · Table 2: hi'] })
    expect(s.tables.find((t) => t.id === 'sess-t2').help).toBe('S')
    expect(s.tables.find((t) => t.id === 'sess-t1').help).toBeUndefined()
    const msgs = s.panel.tabs.find((t) => t.id === 'messages')
    expect(msgs.count).toBe(1)
    expect(msgs.lines).toEqual(['Ana · Table 2: hi'])
    expect(msgs.buttons[0]).toMatchObject({ id: 'help-done:sess-t2:S', label: '✋ Table 2, Ana: done' })
    const plan = buildPlan(s, { layout: 'wide' })
    expect(plan.items.some((i) => i.type === 'tilehead' && i.help)).toBe(true)
  })
  it('the Tables tab shows what students may see and do', () => {
    const tab = (settings) => consoleScene(lobby, { settings }).panel.tabs.find((t) => t.id === 'tables')
    const on = (t, act) => t.groups.find((g) => g.act === act).options.filter((o) => o.on).map((o) => o.value)
    expect(on(tab({}), 'play-see')).toEqual(['auction', 'trick'])
    expect(on(tab({}), 'students-may')).toEqual(['claim', 'undo'])
    expect(on(tab({ hideAuction: true, undoOff: true }), 'play-see')).toEqual(['trick'])
    expect(on(tab({ hideAuction: true, undoOff: true }), 'students-may')).toEqual(['claim'])
  })
  it('the Tables tab says where students sit, apart from turning the boards, and can reseat or remove tables', () => {
    const tab = consoleScene(lobby, { settings: { seatPolicy: 'one_per_north', seatHot: 'EW' } }).panel.tabs.find((t) => t.id === 'tables')
    const seating = tab.groups.find((g) => g.act === 'seatpolicy')
    expect(seating.head).toBe('Where students sit')
    expect(seating.options.filter((o) => o.on).map((o) => o.value)).toEqual(['one_per_north'])
    expect(seating.options.map((o) => o.value)).toEqual(['one_per_north', 'one_per_east', 'one_per_south', 'one_per_west', 'pairs_ns', 'pairs_ew', 'fill_tables', 'manual'])
    expect(seating.options[4].seats).toEqual(['N', 'S'])
    // one per table: no fill order to choose
    expect(tab.groups.filter((g) => g.act === 'seatpolicy')).toHaveLength(1)
    const ids = tab.buttons.map((b) => b.id)
    expect(ids).toContain('reseat-all')
    expect(ids).toContain('remove-table:sess-t3')
    expect(tab.buttons.find((b) => b.id === 'remove-table:sess-t3').label).toBe('✕ Remove Table 3')
    // one table left: nothing to remove
    const one = consoleScene({ ...lobby, tables: [lobby.tables[0]] }, { settings: {} }).panel.tabs.find((t) => t.id === 'tables')
    expect(one.buttons.some((b) => b.id.startsWith('remove-table:'))).toBe(false)
    // the hot seat says it turns the boards and moves nobody
    const hot = consoleScene(lobby, { settings: { seatHot: 'EW' } }).panel.tabs.find((t) => t.id === 'source').groups.find((g) => g.act === 'seat-hot')
    expect(hot.head).toMatch(/Turn the boards/)
    expect(hot.note).toMatch(/doesn’t move anyone/)
  })
  it('every seating choice has a JSON form for a new session', () => {
    for (const p of SEAT_POLICIES) expect(seatPolicyJson(p.key)).toBeTruthy()
    expect(seatPolicyJson('one_per_east')).toEqual({ mode: 'auto', pattern: 'one_per_seat', seats: ['E'] })
    expect(seatPolicyJson('pairs_ew')).toEqual({ mode: 'auto', pattern: 'pairs', sides: ['EW'] })
    expect(seatPolicyJson('nonsense')).toEqual({ mode: 'auto', pattern: 'first_free' })
  })
})

describe('seating as small tables', () => {
  const groups = (p) => seatingGroups(p)
  const lit = (g) => g.options.filter((o) => o.on).map((o) => o.value)
  it('one row, no fill order: two or four per table fill a table first', () => {
    const all = groups('pairs_ns')
    expect(all).toHaveLength(1)
    expect(lit(all[0])).toEqual(['pairs_ns'])
    expect(all[0].options.find((o) => o.seats?.length === 4).value).toBe('fill_tables')
    // a policy saved before still lights its table
    expect(lit(groups('two_per_ew')[0])).toEqual(['pairs_ew'])
    expect(lit(groups('first_free')[0])).toEqual(['fill_tables'])
    expect(lit(groups('manual')[0])).toEqual(['manual'])
    expect(fillFirst('two_per_ns')).toBe('pairs_ns')
    expect(fillFirst('first_free')).toBe('fill_tables')
    expect(fillFirst('one_per_east')).toBe('one_per_east')
    expect(fillFirst('manual')).toBe('manual')
    expect(fillFirst(null)).toBe(null)
  })
  it('while arrivals wait, nothing is lit and the note says so', () => {
    const [row] = seatingGroups('pairs_ew', true)
    expect(lit(row)).toEqual([])
    expect(row.note).toMatch(/wait in the lobby until you choose/)
  })
  it('the console is compact, with a one-line bar', () => {
    const sc = consoleScene({ tables: [] }, {})
    expect(sc.compact).toBe(true)
    expect(sc.chrome.lines.wide).toBe(1)
  })
})


describe('bots: a master switch and one per table', () => {
  const lob = (tables) => ({ tables: tables.map((x, i) => ({ table_id: `s-t${i + 1}`, deal: 'N:AKQJ.T98.765.432 T98.765.432.AKQJ 765.432.AKQJ.T98 432.AKQJ.T98.765', seats: {}, ...x })) })
  it('each table shows its bots and its own setting; the bar has the master', () => {
    const sc = consoleScene(lob([{ bots_stopped: true }, { bots_stopped: false, bots_local: true }]), { settings: { botsPaused: true } })
    expect(sc.tables.map((t) => [t.bots, t.botsLocal])).toEqual([['stop', false], ['run', true]])
    const master = sc.chrome.right.find((p) => p.id === 'pause-bots')
    expect(master.text).toBe('▶ Start bots')
    expect(consoleScene(lob([{}]), { settings: { botsPaused: false } }).chrome.right.find((p) => p.id === 'pause-bots').text).toBe('⏸ Stop bots')
  })
  it('the ⋯ menu features a table, and removes one while another is left', () => {
    const two = consoleScene(lob([{}, {}]), { mode: 'feature', feature: { table: 's-t2', show: ['N', 'S'] } })
    expect(two.tables[0].menu.map((m) => m.id)).toEqual(['feature-table:s-t1', 'remove-table:s-t1'])
    expect(two.tables[1].menu[0]).toEqual({ id: 'unfeature', label: 'Stop featuring this table' })
    expect(consoleScene(lob([{}]), {}).tables[0].menu.map((m) => m.id)).toEqual(['feature-table:s-t1'])
  })
})

describe('the Double dummy tab', () => {
  const DD = { ddtricks: '88aabb9aab2433224332', par: null }
  it('shows the watched table’s board, with its contract once the auction is over', () => {
    expect(ddSubject(lobby, 'sess-t3').table_id).toBe('sess-t3')
    const tab = ddTab(lobby, { tableId: 'sess-t3', ...DD }, 'sess-t3')
    expect(tab).toMatchObject({ id: 'dd', label: 'Double dummy', title: 'Board 1', dd: DD.ddtricks, ddContract: { dealer: 'S' } })
    expect(tab.lines).toBeUndefined()
  })
  it('uses the first dealt table when none is watched; no contract while bidding', () => {
    expect(ddSubject(lobby).table_id).toBe('sess-t1')
    expect(ddTab(lobby, { tableId: 'sess-t1', ...DD }).ddContract).toBeUndefined()
  })
  it('waits for the solver, and for the right table', () => {
    expect(ddTab(lobby, null)).toBeNull()
    expect(ddTab(lobby, { tableId: 'sess-t2', ...DD })).toBeNull()
  })
  it('names the table when the board is turned at others', () => {
    const turned = { tables: [lobbyTable(1), lobbyTable(2, { deal: 'E:' + DEAL.slice(2) })] }
    expect(ddTab(turned, { tableId: 'sess-t1', ...DD }).title).toBe('Board 1 at Table 1')
  })
  it('is one of the console’s tabs', () => {
    const s = consoleScene(lobby, { deck: { loaded: true, board: 1, total: 4 }, dd: { tableId: 'sess-t1', ...DD } })
    expect(s.panel.tabs.map((t) => t.id)).toContain('dd')
    const plan = buildPlan(s, { layout: 'wide', ui: { panelTab: 'dd' } })
    expect(plan.panel.blocks.some((b) => b.type === 'dd')).toBe(true)
  })
})

describe('the deal source’s name', () => {
  const group = (settings) => consoleScene(lobby, { deck: { loaded: true, board: 1, total: 4 }, settings })
    .panel.tabs.find((t) => t.id === 'source').groups.find((g) => g.act === 'source-show')
  it('is hidden from students unless the teacher shows it', () => {
    expect(group({}).options[0]).toMatchObject({ value: 'name', on: false })
    expect(group({ showSource: true }).options[0].on).toBe(true)
  })
})

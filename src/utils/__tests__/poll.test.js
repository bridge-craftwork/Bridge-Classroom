import { describe, expect, it } from 'vitest'
import { classNames, cleanAnswer, clientId, makePoll, planBoard, pollAnswers, resultsFor, studentPollScene } from '../poll.js'
import { pollTab } from '../consoleScene.js'
import { pollBlocks, tallyPoll } from '@bridge-craftwork/bridge-components/core'

const B1 = 'N:63.AJ3.K52.KQJ62 742.8762.9763.54 AJ5.KQ4.AQJ.T987 KQT98.T95.T84.A3'
const frame = (name, value, at, id = 7) => ({ key: `poll.ans.${name}`, to: 'teacher', value: { id, value }, from: { name }, at })

describe('class polls', () => {
  it('checks answers (they come from students)', () => {
    expect(cleanAnswer('bid', '2h')).toBe('2H')
    expect(cleanAnswer('bid', '8NT')).toBeNull()
    expect(cleanAnswer('card', 'sq')).toBe('SQ')
    expect(cleanAnswer('card', 'S1')).toBeNull()
    expect(cleanAnswer('text', '  ')).toBeNull()
    expect(cleanAnswer('text', 'x'.repeat(300))).toHaveLength(200)
    expect(cleanAnswer('plan', { goal: 9, counts: { S: 2, H: 99 }, tech: { Finesse: ['H', 'Z'], '<b>': ['S'] } }))
      .toEqual({ goal: 9, counts: { S: 2, H: null, D: null, C: null }, tech: { Finesse: ['H'] }, trumps: null, notes: '' })
    expect(cleanAnswer('plan', { trumps: false, notes: `  ${'n'.repeat(300)}` })).toMatchObject({ trumps: false, notes: 'n'.repeat(200) })
    expect(cleanAnswer('plan', { trumps: 'yes', notes: 5 })).toMatchObject({ trumps: null, notes: '' })
  })
  it('keeps the latest answer per student to the current poll', () => {
    const poll = { id: 7, kind: 'bid' }
    const got = pollAnswers([frame('Ana', '2H', 1), frame('Ana', '3S', 5), frame('Ben', '2H', 2), frame('Cal', '1NT', 3, 6), frame('Dee', 'nonsense', 4)], poll)
    expect(got).toEqual([{ name: 'Ana', value: '3S' }, { name: 'Ben', value: '2H' }])
  })
  it('lists the class: seated humans and the lobby, not bots or the teacher', () => {
    const lobby = { tables: [{ seats: { N: { kind: 'human', name: 'Cal' }, S: { kind: 'bot' }, E: { kind: 'human', name: 'Rick' } } }], kibitzers: [{ name: 'Ana' }] }
    expect(classNames(lobby, 'Rick')).toEqual(['Ana', 'Cal'])
  })
  it('a declarer’s plan takes the board from a table with a contract, and its lead', () => {
    expect(planBoard({ tables: [{ deal: B1, dealer: 'S', auction: ['1C', '1S'] }] })).toBeNull()
    const b = planBoard({ tables: [{ deal: B1, dealer: 'S', auction: ['1C', '1S', '3C', 'P', '3NT', 'P', 'P', 'P'], plays: ['SK'], board_no: 4 }] })
    expect(b).toMatchObject({ board: 4, contract: { level: 3, strain: 'NT', declarer: 'S' }, lead: 'SK' })
    const scene = studentPollScene(makePoll('plan', '', b, 9))
    // a compact card, never the whole window: the class keeps seeing the teacher's page
    expect(scene).toMatchObject({ kind: 'poll', poll: { kind: 'plan', lead: 'SK', contract: { strain: 'NT' } } })
    expect(scene.poll.question).toBe('Plan the play')
  })
  it('on the teacher’s page, a plan is the floating card for the hand shown there', () => {
    const ids = (t) => t.ask.buttons.map((b) => b.id)
    expect(ids(pollTab(null))).toContain('poll-plan')
    expect(ids(pollTab(null, { page: true }))).toEqual(['poll-bid', 'poll-card', 'poll-text', 'poll-plan-nt', 'poll-plan-suit'])
    const nt = studentPollScene(makePoll('plan', '', { contract: { strain: 'NT' } }, 5))
    expect(nt).toMatchObject({ kind: 'poll', poll: { kind: 'plan', contract: { strain: 'NT' } } })
    const blocks = pollBlocks(nt.poll)
    expect(blocks.find((b) => b.type === 'planform')).toBeTruthy()
    expect(JSON.stringify(blocks)).toContain('Count your sure winners')
    expect(JSON.stringify(pollBlocks(makePoll('plan', '', { contract: { strain: 'suit' } }, 6)))).toContain('Count your losers')
  })
  it('every other poll is the floating card', () => {
    expect(studentPollScene(makePoll('bid', 'What now?', null, 1))).toEqual({ kind: 'poll', poll: { id: 1, kind: 'bid', question: 'What now?' } })
  })
  it('shows the class the answers without names', () => {
    const poll = { id: 7, kind: 'text' }
    const r = resultsFor(poll, [{ name: 'Ana', value: 'Forcing' }])
    expect(r.id).toBe(7)
    expect(r.tally.rows[0]).toMatchObject({ label: 'Forcing', count: 1, names: '' })
  })
  it('the Poll tab: the question line always, the answers once a poll is open', () => {
    expect(pollTab(null)).toMatchObject({ id: 'poll', count: 0, ask: { stack: true } })
    const poll = { id: 3, kind: 'bid', question: 'What would you bid?' }
    const tab = pollTab({ poll, tally: tallyPoll(poll, [{ name: 'Ana', value: '2H' }], { expected: ['Ana', 'Ben'] }), shown: false })
    expect(tab.count).toBe(1)
    expect(tab.tally).toMatchObject({ type: 'tally', sub: '1 of 2 answered', waiting: 'Ben' })
    expect(tab.buttons.map((b) => b.id)).toEqual(['poll-show', 'poll-close'])
    expect(tab.ask.reset).toBe('3')
  })
  it('a client id per tab, kept in session storage', () => {
    const m = new Map()
    const store = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) }
    const a = clientId(store)
    expect(a).toMatch(/^[a-z0-9]+$/)
    expect(clientId(store)).toBe(a)
  })
})

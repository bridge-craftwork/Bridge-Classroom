import { describe, it, expect } from 'vitest'
import { applyDisplayFrame, displayLog, displayLogAll, displaySetWith, displayValue, emptyDisplay, chatMessage } from '../display.js'

const f = (to, key, value, op = 'set', at = 0) => ({ t: 'display', to, key, op, value, at })

describe('display relay state', () => {
  it('a seat’s setting beats its table’s, which beats everyone’s', () => {
    let st = emptyDisplay()
    st = applyDisplayFrame(st, f('all', 'cards.show', 'all'))
    expect(displayValue(st, 'cards.show', { tableId: 't1', seats: ['S'] })).toBe('all')
    st = applyDisplayFrame(st, f('table:t1', 'cards.show', 'none'))
    expect(displayValue(st, 'cards.show', { tableId: 't1', seats: ['S'] })).toBe('none')
    expect(displayValue(st, 'cards.show', { tableId: 't2', seats: ['S'] })).toBe('all')
    st = applyDisplayFrame(st, f('seat:t1:S', 'cards.show', 'all'))
    expect(displayValue(st, 'cards.show', { tableId: 't1', seats: ['S'] })).toBe('all')
    expect(displayValue(st, 'cards.show', { tableId: 't1', seats: ['N'] })).toBe('none')
  })
  it('clear forgets, append keeps a log, and display_state replaces everything', () => {
    let st = applyDisplayFrame(emptyDisplay(), f('all', 'cards.show', 'all'))
    st = applyDisplayFrame(st, f('all', 'cards.show', null, 'clear'))
    expect(displayValue(st, 'cards.show')).toBeUndefined()
    st = applyDisplayFrame(st, f('teacher', 'help', 'one', 'append'))
    st = applyDisplayFrame(st, f('teacher', 'help', 'two', 'append'))
    expect(st.logs['teacher|help'].map((x) => x.value)).toEqual(['one', 'two'])
    st = applyDisplayFrame(st, { t: 'display_state', items: [f('all', 'script.must', { play: true })] })
    expect(st.logs).toEqual({})
    expect(displayValue(st, 'script.must')).toEqual({ play: true })
  })
  it('a table’s chat: everyone’s and its own, oldest first; the console reads all of it', () => {
    let st = emptyDisplay()
    st = applyDisplayFrame(st, f('table:t1', 'chat', 'ana', 'append', 3))
    st = applyDisplayFrame(st, f('all', 'chat', 'teacher', 'append', 2))
    st = applyDisplayFrame(st, f('table:t2', 'chat', 'ben', 'append', 1))
    expect(displayLog(st, 'chat', { tableId: 't1', seats: ['S'] }).map((x) => x.value)).toEqual(['teacher', 'ana'])
    expect(displayLogAll(st, 'chat').map((x) => x.value)).toEqual(['ben', 'teacher', 'ana'])
  })
  it('finds Help! requests by key prefix', () => {
    let st = emptyDisplay()
    st = applyDisplayFrame(st, f('teacher', 'help.t1.S', {}))
    st = applyDisplayFrame(st, f('teacher', 'help.t2.N', {}))
    st = applyDisplayFrame(st, f('all', 'help.x', {}))
    expect(displaySetWith(st, 'teacher', 'help.').map((x) => x.key).sort()).toEqual(['help.t1.S', 'help.t2.N'])
    st = applyDisplayFrame(st, f('teacher', 'help.t1.S', null, 'clear'))
    expect(displaySetWith(st, 'teacher', 'help.').length).toBe(1)
  })
  it('a chat frame as a message: you, the teacher, or another player', () => {
    const ana = { ...f('table:t1', 'chat', { text: 'hi' }, 'append', 5), from: { name: 'Ana', role: 'student', table: 't1', seat: 'S' } }
    const rick = { ...f('all', 'chat', { text: 'Five minutes' }, 'append', 6), from: { name: 'Rick', role: 'teacher' } }
    expect(chatMessage(ana, { me: { name: 'Ana', seats: ['S'] } })).toMatchObject({ who: 'You', mine: true, text: 'hi' })
    expect(chatMessage(ana, { me: { name: 'Cal', seats: ['N'] } })).toMatchObject({ who: 'Ana', mine: false })
    expect(chatMessage(rick, { me: { name: 'Ana', seats: ['S'] } })).toMatchObject({ who: 'Rick (teacher)', teacher: true })
    const name = (id) => `Table ${id.slice(1)}`
    expect(chatMessage(ana, { tableName: name })).toMatchObject({ who: 'Ana', where: 'Table 1' })
    expect(chatMessage(rick, { tableName: name })).toMatchObject({ who: 'You', where: 'to everyone' })
  })
})

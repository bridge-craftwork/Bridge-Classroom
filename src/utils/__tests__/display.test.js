import { describe, it, expect } from 'vitest'
import { applyDisplayFrame, displayValue, emptyDisplay } from '../display.js'

const f = (to, key, value, op = 'set') => ({ t: 'display', to, key, op, value })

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
})

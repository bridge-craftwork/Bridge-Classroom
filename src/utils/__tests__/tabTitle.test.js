import { describe, it, expect } from 'vitest'
import { tabTitle } from '../tabTitle.js'

describe('tabTitle', () => {
  it('names a test student by table and seat', () => {
    expect(tabTitle({ student: 'Snow White', tableId: 'abc-t1', seats: ['E'] })).toBe('1E Snow White')
    expect(tabTitle({ student: 'Doc', tableId: 'abc-t12', seats: ['W'] })).toBe('12W Doc')
    expect(tabTitle({ student: 'Doc', tableId: 'abc-t2', seats: [] })).toBe('Lobby Doc')
  })
  it('names the class for everyone else', () => {
    expect(tabTitle({ teacher: 'Rick', tableId: 'abc-t1', seats: ['S'] })).toBe('Rick’s class')
    expect(tabTitle({})).toBe('Bridge Classroom · Class')
  })
})

import { describe, it, expect } from 'vitest'
import { expectedCall, expectedCard, normCall, sayCall, sayCard } from '../boardScript.js'

const script = {
  auction: { calls: ['1C', '1S', '3C', 'Pass', '3NT', 'Pass', 'Pass', 'Pass'], synthetic: false },
  play: { W: ['SK', 'SQ'], N: ['S3'], E: ['S7'], S: ['S5'] },
}

describe('boardScript', () => {
  it('the file’s next call, while the auction follows the file', () => {
    expect(expectedCall(script, [])).toBe('1C')
    expect(expectedCall(script, ['1C', '1S', '3C', 'P'])).toBe('3NT')
    expect(normCall('3NT')).toBe(normCall('3N'))
    expect(expectedCall(script, ['1D'])).toBeNull() // already off the file
    expect(expectedCall(script, script.auction.calls)).toBeNull()
    expect(expectedCall({ auction: { calls: ['P', '4S'], synthetic: true } }, [])).toBeNull()
    expect(expectedCall(null, [])).toBeNull()
  })
  it('the file’s next card for a seat, while the play follows the file', () => {
    expect(expectedCard(script, 'W', {})).toBe('SK')
    expect(expectedCard(script, 'N', { W: ['SK'] })).toBe('S3')
    expect(expectedCard(script, 'W', { W: ['SK'], N: ['S3'], E: ['S7'], S: ['S5'] })).toBe('SQ')
    expect(expectedCard(script, 'N', { W: ['SK'], N: ['S3'], E: ['S7'], S: ['S5'], })).toBeNull() // past its end
    expect(expectedCard(script, 'E', { W: ['SK'], N: ['S2'] })).toBeNull() // off the file
  })
  it('says calls and cards the way the table shows them', () => {
    expect(sayCall('2H')).toBe('2♥')
    expect(sayCall('3N')).toBe('3NT')
    expect(sayCall('Pass')).toBe('Pass')
    expect(sayCard('ST')).toBe('♠10')
  })
})

import { describe, it, expect } from 'vitest'
import { rotateText } from '../rotateText.js'

describe('a narrative turned with its board', () => {
  it('as bridge-wrangler turns it', () => {
    expect(rotateText('North leads', 2)).toBe('South leads')
    expect(rotateText('East and West', 1)).toBe('South and North')
    expect(rotateText("WEST's lead, west and West. Northern, Westwood", 3)).toBe("SOUTH's lead, south and South. Northern, Westwood")
    expect(rotateText('West leads', 0)).toBe('West leads')
  })
  it('swaps the pairs on a quarter turn, and leaves suits and other words alone', () => {
    expect(rotateText('NS hold 25; E-W and N/S', 1)).toBe('EW hold 25; N-S and E/W')
    expect(rotateText('NS hold 25', 2)).toBe('NS hold 25')
    expect(rotateText('S is spades, the ♠S, news, 3NT', 1)).toBe('S is spades, the ♠S, news, 3NT')
  })
})

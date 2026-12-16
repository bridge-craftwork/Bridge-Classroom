import { describe, expect, it } from 'vitest'
import { boardNarrative, numberBoard, splitPbnBoards, wholeBoards } from '../pbnBoards.js'
import { parsePbnDeals } from '../pbnDeal.js'

const DEAL = 'W:KT72.T6.982.Q943 8653.A72.K64.A87 Q94.J985.QJT5.JT AJ.KQ43.A73.K652'
// Baker Bridge's shape: a header, [Event] per board, narrative with blank lines and directives
const BAKER = `%Creator: CSVtoPBN Version 1.04
%bridge-context: Standard carding
[Event "Baker Bridge - Third Hand Play"]
[Board "1"]
[Dealer "S"]
[Vulnerable "None"]
[Deal "${DEAL}"]
[Declarer "S"]
[Auction "S"]
1NT pass 3NT pass pass pass
[Student "E"]
{[show NE]

[showcards W:S2 N:S3]

Partner led the \\S2, dummy played the \\S3 and it is your play. [choose-card SQ] [NEXT]

[Board "9"] is not a tag in here.}
[Play "W"]
S2

[Event "Baker Bridge - Third Hand Play"]
[Board "2"]
[Dealer "N"]
[Vulnerable "NS"]
[Deal "${DEAL}"]
[Play "W"]
S3
`

describe('whole PBN boards', () => {
  it('splits at [Event] or a second [Board], never inside the narrative', () => {
    const b = splitPbnBoards(BAKER)
    expect(b).toHaveLength(2)
    expect(b[0].tags).toMatchObject({ Board: '1', Student: 'E', Play: 'W' })
    expect(b[0].text).toContain('1NT pass 3NT')
    expect(b[0].text).toContain('[Board "9"] is not a tag')
    expect(b[0].text).toContain('S2\n')
    expect(b[1].tags).toMatchObject({ Board: '2', Dealer: 'N' })
  })
  it('splits files without [Event] at each [Board]; drops boards without a deal', () => {
    const t = `[Board "1"]\n[Deal "${DEAL}"]\n[Board "2"]\n[Deal "N:"]\n[Board "3"]\n[Deal "${DEAL}"]\n`
    expect(splitPbnBoards(t).map((b) => b.tags.Board)).toEqual(['1', '3'])
    expect(splitPbnBoards(`[Deal "${DEAL}"]\n\n[Deal "${DEAL}"]\n`)).toHaveLength(2)
  })
  it('numbers boards the file leaves unnumbered', () => {
    expect(wholeBoards(`[Deal "${DEAL}"]\n`)[0]).toMatch(/^\[Board "1"\]/)
    expect(numberBoard('[Board "4"]\n[Deal "x"]', 7)).toBe('[Board "7"]\n[Deal "x"]')
  })
  it('the narrative for the teacher: no directives, no data blocks, suit symbols', () => {
    const [b] = splitPbnBoards(BAKER)
    expect(boardNarrative(b.text)).toEqual([
      'Partner led the ♠2, dummy played the ♠3 and it is your play.',
      'is not a tag in here.',
    ])
    expect(boardNarrative('{Shape 3334 4144}\n{Curate\nclass: x\n}\n{Lead the \\H8.}')).toEqual(['Lead the ♥8.'])
  })
  it('the solo table still reads whole boards with blank lines in their narrative', () => {
    expect(parsePbnDeals(BAKER).map((d) => d.board)).toEqual(['1', '2'])
  })
})

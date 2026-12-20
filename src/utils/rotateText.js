// A lesson's narrative turned with its board: a port of bridge-wrangler's
// rotate_commentary (src/commands/rotate_deals.rs), so "West leads" follows the
// hand when the table service turns the board (hot-seat seating). One addition:
// the pairs ("NS hold 25 points", "N-S", "E/W") swap on a quarter turn, which
// wrangler leaves alone and PBS's lessons use a lot. Single letters are left
// as they are, as in wrangler: S is also spades.

const DIRECTIONS = ['North', 'East', 'South', 'West']
const RE = /\b(?:(north|east|south|west)|(N)([-–/]?)(S)|(E)([-–/]?)(W))\b/gi

/** `text` with its seats turned `rotation` places clockwise (0-3). */
export function rotateText(text, rotation) {
  const turn = ((rotation % 4) + 4) % 4
  if (!turn) return String(text)
  return String(text).replace(RE, (m, word, n, sepNS, s, e, sepEW) => {
    if (word) {
      const to = DIRECTIONS[(DIRECTIONS.findIndex((d) => d.toLowerCase() === word.toLowerCase()) + turn) % 4]
      if (word === word.toUpperCase()) return to.toUpperCase()
      return word[0] === word[0].toUpperCase() ? to : to.toLowerCase()
    }
    // pairs: capitals only ("ew" and "ns" in lower case aren't seats)
    if (turn % 2 === 0 || m !== m.toUpperCase()) return m
    return n ? `E${sepNS}W` : `N${sepEW}S`
  })
}

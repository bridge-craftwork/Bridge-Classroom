// A PBN file as its boards, each kept whole: every tag, the auction and play
// sections, and the commentary (the lesson's narrative). The deal source passes
// these through to the tables, so the file's auction, opening lead and notes
// reach the table service and the console (design:
// documentation/design/lesson-boards-seating-and-narrative.md).

const TAG_RE = /^\s*\[(\w+)\s+"([^"]*)"\]/

/**
 * Split PBN text into its boards: [{ text, tags }]. A board starts at an
 * [Event] tag, or at a [Board] or [Deal] tag when the current board already
 * has one.
 * Commentary ({…}, which may span lines and hold [directives]) never starts a
 * board. Boards without a complete [Deal] are dropped.
 */
export function splitPbnBoards(text) {
  const boards = []
  let lines = []
  let tags = {}
  let inComment = false
  const flush = () => {
    const deal = String(tags.Deal || '').trim()
    if (/^[NESW]:\S+(\s+\S+){3}$/.test(deal)) boards.push({ text: lines.join('\n').trim() + '\n', tags })
    lines = []
    tags = {}
  }
  for (const line of String(text || '').replace(/\r\n?/g, '\n').split('\n')) {
    if (!inComment) {
      const m = TAG_RE.exec(line)
      if (m && (m[1] === 'Event' || (m[1] in tags && (m[1] === 'Board' || m[1] === 'Deal')))) {
        if ('Deal' in tags || 'Board' in tags) flush()
      }
      if (m && !(m[1] in tags)) tags[m[1]] = m[2]
    }
    lines.push(line)
    // track { … } commentary, which can run over several lines
    for (const ch of line) {
      if (ch === '{') inComment = true
      else if (ch === '}') inComment = false
    }
  }
  flush()
  return boards
}

/** A board's text numbered `n`: its [Board] tag changed, or one added. */
export function numberBoard(text, n) {
  return /\[Board "[^"]*"\]/.test(text)
    ? text.replace(/\[Board "[^"]*"\]/, `[Board "${n}"]`)
    : `[Board "${n}"]\n${text}`
}

/** Every board of a PBN file, whole, numbered from 1 where the file doesn't number them. */
export function wholeBoards(text) {
  return splitPbnBoards(text).map((b, i) => (b.tags.Board ? b.text : numberBoard(b.text, i + 1)))
}

const SUITS = { S: '♠', H: '♥', D: '♦', C: '♣', N: 'NT' }

/**
 * The lesson narrative of a board, for the teacher to read: its commentary as
 * paragraphs, with the lesson directives ([show SE], [NEXT], [BID 2H], …) and
 * the data blocks ({Shape …}, {HCP …}, {Curate …}) left out, and suit escapes
 * (\S \H \D \C \N) as symbols.
 */
export function boardNarrative(text) {
  const parts = []
  const re = /\{([^}]*)\}/g
  let m
  while ((m = re.exec(String(text || ''))) !== null) {
    const body = m[1].trim()
    if (!body || /^(Shape|HCP|Losers|Curate)\b/.test(body)) continue
    parts.push(body)
  }
  const paragraphs = []
  for (const part of parts) {
    for (const para of part.split(/\n\s*\n/)) {
      const clean = para
        .replace(/\[[A-Za-z][^\]]*\]/g, ' ')
        .replace(/\\([SHDCN])/gi, (_, s) => SUITS[s.toUpperCase()])
        .replace(/[ \t]+/g, ' ')
        .replace(/\s*\n\s*/g, ' ')
        .trim()
      if (clean) paragraphs.push(clean)
    }
  }
  return paragraphs
}

// The class page's browser tab name.
//  - a test student (?student=Name): table number and seat, then the name,
//    e.g. "1E Snow White" ("Lobby Snow White" before a seat)
//  - anyone else: the class, e.g. "Rick’s class"

/** @param {{student?: string, tableId?: string|null, seats?: string[], teacher?: string}} o */
export function tabTitle({ student = '', tableId = null, seats = [], teacher = '' } = {}) {
  if (student) {
    const n = String(tableId || '').match(/-t(\d+)$/)?.[1]
    const seat = (seats || []).join('')
    return n && seat ? `${n}${seat} ${student}` : `Lobby ${student}`
  }
  return teacher ? `${teacher}’s class` : 'Bridge Classroom · Class'
}

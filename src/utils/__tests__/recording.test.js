import { describe, it, expect } from 'vitest'
import { ALIAS_POOL, clock, folderName, makeAliaser, pickFormat, recordTableScene, recordedTable, recorderStatus, STALE_MS } from '../recording.js'

const DEAL = 'N:QT9763.AK.Q3.A82 A.Q963.J752.KQJ6 J842.JT4.AK6.975 K5.8752.T984.T43'

describe('recording', () => {
  it('names the folder the way Zoom does, in local time', () => {
    const d = new Date(2026, 11, 16, 9, 5, 7)
    expect(folderName(d, 'LLNL Tuesday Bridge Lesson')).toBe('2026-12-16 09.05.07 LLNL Tuesday Bridge Lesson')
    // the upload job's pattern
    expect(folderName(d, 'LLNL Tuesday Bridge Lesson')).toMatch(/^(\d{4}-\d{2}-\d{2}) \d{2}\.\d{2}\.\d{2} LLNL Tuesday Bridge Lesson$/)
    expect(folderName(d, ' a/b:c ')).toBe('2026-12-16 09.05.07 a b c')
    expect(folderName(d, '')).toBe('2026-12-16 09.05.07')
  })

  it('records MP4 when it can, else WebM, else nothing', () => {
    expect(pickFormat((t) => t.startsWith('video/mp4')).ext).toBe('mp4')
    expect(pickFormat((t) => t === 'video/webm').mimeType).toBe('video/webm')
    expect(pickFormat(() => false)).toBeNull()
  })

  it('trusts the recorder only while it keeps saying so', () => {
    const now = 1_000_000
    expect(recorderStatus(null, now)).toEqual({ live: false, recording: false, startedAt: null })
    expect(recorderStatus({ state: 'recording', startedAt: 5, at: now - 1000 }, now)).toEqual({ live: true, recording: true, startedAt: 5 })
    expect(recorderStatus({ state: 'ready', at: now - 1000 }, now).recording).toBe(false)
    expect(recorderStatus({ state: 'recording', startedAt: 5, at: now - STALE_MS - 1 }, now).recording).toBe(false)
    expect(clock(65_000)).toBe('1:05')
    expect(clock(3_725_000)).toBe('1:02:05')
  })

  it('gives each student a lasting made-up name and leaves the teacher alone', () => {
    const a = makeAliaser({}, ['Rick Wilson'])
    const ana = a('Ana Lopez')
    expect(ALIAS_POOL).toContain(ana)
    expect(a('ana lopez ')).toBe(ana)
    expect(a('Ned')).not.toBe(ana)
    expect(a('Rick Wilson')).toBe('Rick Wilson')
    // carried to the next recording
    expect(makeAliaser(a.map)('Ana Lopez')).toBe(ana)
  })

  it('follows Table 1 as South sees it: own hand, dummy after the lead, made-up names', () => {
    const lobby = { tables: [
      { table_id: 's-t2', deal: DEAL, board_no: 4 },
      { table_id: 's-t1', deal: DEAL, board_no: 3, dealer: 'N', vulnerable: 'NS', auction: ['1S', 'P', '4S', 'P', 'P', 'P'], plays: [],
        seats: { N: { kind: 'human', name: 'Ana Lopez' }, E: { kind: 'bot' }, S: { kind: 'human', name: 'Ned' }, W: null } },
      { table_id: 's-t3', deal: '' },
    ] }
    const t = recordedTable(lobby)
    expect(t.table_id).toBe('s-t1')
    const alias = makeAliaser()
    let sc = recordTableScene(t, { alias })
    expect(sc).toMatchObject({ board: 3, vul: 'NS', viewer: null, orientation: 'compass', panel: false, show: ['S'] })
    expect(sc.names.N).toBe(alias('Ana Lopez'))
    expect(sc.names.N).not.toBe('Ana Lopez')
    expect(sc.names.E).toBe('Bot')
    // the lead: North is declarer, so South is dummy: North's hand shows too
    sc = recordTableScene({ ...t, plays: ['HQ'] }, { alias })
    expect(sc.show).toEqual(['S', 'N'])
    // East declares: dummy West appears after the lead
    sc = recordTableScene({ ...t, dealer: 'E', auction: ['1S', 'P', 'P', 'P'], plays: ['SA'] }, { alias })
    expect(sc.show).toEqual(['S', 'W'])
    expect(recordTableScene({ ...t, phase: 'complete' }).stage).toBe('review')
    expect(recordedTable({ tables: [] })).toBeNull()
  })
})

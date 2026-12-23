import { describe, it, expect, vi, afterEach } from 'vitest'
import { classSees, uploadBlob } from '../stage.js'

const lesson = { hash: 'h1', name: 'Lesson 4', pages: 9 }
const other = { hash: 'h2', name: 'Quiz', pages: 2 }

describe('Class sees …', () => {
  it('says nothing on the stand-alone presenter page (no echo)', () => {
    expect(classSees({ doc: lesson, page: 2 }, null)).toBeNull()
    expect(classSees({ doc: null, page: 1 }, { doc: null, page: 1 })).toBeNull()
  })

  it('names what the class has', () => {
    expect(classSees({ doc: lesson, page: 3 }, { doc: lesson, page: 3 })).toMatchObject({ text: 'Class sees: Lesson 4, page 3', warn: false })
  })

  it('warns when the class has something else, once it has had time to arrive', () => {
    const open = { doc: lesson, page: 4 }
    expect(classSees(open, { doc: lesson, page: 3 }, { settled: false }).warn).toBe(false)
    const w = classSees(open, { doc: lesson, page: 3 })
    expect(w).toMatchObject({ text: '⚠ Class sees: Lesson 4, page 3', warn: true })
    expect(w.title).toContain('Lesson 4, page 4')
    expect(classSees({ doc: other, page: 1 }, { doc: lesson, page: 1 }).warn).toBe(true)
    expect(classSees(open, { doc: null, page: 1 })).toMatchObject({ text: '⚠ Class sees: nothing yet', warn: true })
  })
})

describe('uploadBlob errors', () => {
  afterEach(() => vi.unstubAllGlobals())
  it('says a file is too big, and passes on the service’s reason', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 413, text: async () => '' })))
    await expect(uploadBlob('123456', new Blob(['x']))).rejects.toThrow(/too big/)
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 500, text: async () => 'disk full' })))
    await expect(uploadBlob('123456', new Blob(['x']))).rejects.toThrow('the upload failed (500: disk full)')
  })
})

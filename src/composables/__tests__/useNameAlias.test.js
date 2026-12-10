import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../useUserStore.js', async () => {
  const { ref } = await import('vue')
  return { useUserStore: () => ({ currentUser: ref({ firstName: 'Rick', lastName: 'Wilson' }) }) }
})

describe('useNameAlias', () => {
  beforeEach(() => { localStorage.clear(); vi.resetModules() })

  it('shows real names until turned on', async () => {
    const { useNameAlias } = await import('../useNameAlias.js')
    const { showName } = useNameAlias()
    expect(showName('Ana Lopez')).toBe('Ana Lopez')
  })

  it('aliases students, stably, and never two students to one alias', async () => {
    const { useNameAlias, ALIAS_POOL } = await import('../useNameAlias.js')
    const { showName, setAliasEnabled } = useNameAlias()
    setAliasEnabled(true)
    const a = showName('Ana Lopez')
    expect(ALIAS_POOL).toContain(a)
    expect(showName('ana lopez')).toBe(a)
    const names = ['Ben', 'Cal', 'Dee', 'Eve', 'Fay', 'Gus', 'Hal', 'Ivy', 'Jo', 'Kim'].map(showName)
    expect(new Set([a, ...names]).size).toBe(11)
  })

  it('keeps the same alias after a reload', async () => {
    let m = await import('../useNameAlias.js')
    m.useNameAlias().setAliasEnabled(true)
    const first = m.useNameAlias().showName('Maggie J')
    vi.resetModules()
    m = await import('../useNameAlias.js')
    expect(m.useNameAlias().showName('Maggie J')).toBe(first)
  })

  it('leaves your own name and bot labels alone', async () => {
    const { useNameAlias } = await import('../useNameAlias.js')
    const { showName, setAliasEnabled } = useNameAlias()
    setAliasEnabled(true)
    expect(showName('Rick')).toBe('Rick')
    expect(showName('Rick W.')).toBe('Rick W.')
    expect(showName('BBA+RulesBot')).toBe('BBA+RulesBot')
    expect(showName('Bot')).toBe('Bot')
  })
})

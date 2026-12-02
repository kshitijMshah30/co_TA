import { describe, expect, it } from 'vitest'
import { createUserScopedStorage } from '../userStorage'

function fakeLocalStorage() {
  const m = new Map<string, string>()
  return {
    map: m,
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  }
}

const NAME = 'ai-ta-session-v1'

describe('createUserScopedStorage', () => {
  it('keeps each signed-in email in its own slot', () => {
    const ls = fakeLocalStorage()
    const scope = createUserScopedStorage(() => ls)
    scope.setUser('a@purdue.edu')
    scope.storage.setItem(NAME, 'A')
    scope.setUser('b@purdue.edu')
    expect(scope.storage.getItem(NAME)).toBeNull()
    scope.storage.setItem(NAME, 'B')
    scope.setUser('a@purdue.edu')
    expect(scope.storage.getItem(NAME)).toBe('A')
    expect([...ls.map.keys()].sort()).toEqual([`${NAME}:a@purdue.edu`, `${NAME}:b@purdue.edu`])
  })

  it('ignores reads and writes while signed out, so sign-out never overwrites history', () => {
    const ls = fakeLocalStorage()
    const scope = createUserScopedStorage(() => ls)
    scope.setUser('a@purdue.edu')
    scope.storage.setItem(NAME, 'A')
    scope.setUser(null)
    scope.storage.setItem(NAME, 'blank')
    scope.storage.removeItem(NAME)
    expect(scope.storage.getItem(NAME)).toBeNull()
    expect(ls.map.get(`${NAME}:a@purdue.edu`)).toBe('A')
  })

  it('hands pre-login history to the first account that signs in, once', () => {
    const ls = fakeLocalStorage()
    ls.setItem(NAME, 'old')
    const scope = createUserScopedStorage(() => ls)
    scope.setUser('first@purdue.edu')
    expect(scope.storage.getItem(NAME)).toBe('old')
    expect(ls.map.has(NAME)).toBe(false)
    scope.setUser('second@purdue.edu')
    expect(scope.storage.getItem(NAME)).toBeNull()
  })

  it('treats blocked storage as empty instead of throwing', () => {
    const scope = createUserScopedStorage(() => {
      throw new Error('SecurityError')
    })
    scope.setUser('a@purdue.edu')
    expect(scope.storage.getItem(NAME)).toBeNull()
    expect(() => scope.storage.setItem(NAME, 'x')).not.toThrow()
  })
})

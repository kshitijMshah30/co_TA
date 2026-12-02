import type { StateStorage } from 'zustand/middleware'

type Backing = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

/**
 * localStorage, partitioned by the signed-in email. The store keeps its usual name
 * ("ai-ta-session-v1") and this layer maps it to "ai-ta-session-v1:<email>", so two students
 * sharing a bench computer never see each other's history. With nobody signed in, reads return
 * nothing and writes are dropped, which lets sign-out clear the screen without touching saved data.
 */
export function createUserScopedStorage(backing: () => Backing | undefined) {
  let user: string | null = null

  const safe = <T>(fn: (b: Backing) => T, fallback: T): T => {
    try {
      const b = backing()
      return b ? fn(b) : fallback
    } catch {
      // Private mode or blocked site data: behave as if nothing is stored.
      return fallback
    }
  }

  const storage: StateStorage = {
    getItem: (name) => {
      if (!user) return null
      const key = `${name}:${user}`
      return safe((b) => {
        const own = b.getItem(key)
        if (own !== null) return own
        // History saved before sign-in existed belongs to the first account that signs in here.
        const legacy = b.getItem(name)
        if (legacy === null) return null
        b.setItem(key, legacy)
        b.removeItem(name)
        return legacy
      }, null)
    },
    setItem: (name, value) => {
      if (user) safe((b) => b.setItem(`${name}:${user}`, value), undefined)
    },
    removeItem: (name) => {
      if (user) safe((b) => b.removeItem(`${name}:${user}`), undefined)
    },
  }

  return {
    storage,
    setUser: (email: string | null) => {
      user = email
    },
    getUser: () => user,
  }
}

export const sessionScope = createUserScopedStorage(() => (typeof localStorage === 'undefined' ? undefined : localStorage))

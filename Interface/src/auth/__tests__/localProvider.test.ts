import { describe, expect, it } from 'vitest'
import { createAccountStore } from '../../lib/accounts'
import { createLocalProvider, LOCAL_SESSION_KEY } from '../localProvider'
import { AuthError } from '../types'

function fakeLocalStorage() {
  const m = new Map<string, string>()
  return { map: m, getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) }
}

function setup() {
  const ls = fakeLocalStorage()
  const provider = createLocalProvider({
    accounts: createAccountStore(() => ls, { iterations: 1000 }),
    storage: () => ls,
    courseForClassPassword: async (p) => (p === 'class-pass' ? 'ece20007' : p === 'phys-pass' ? 'phys15200' : null),
  })
  return { ls, provider }
}

const fieldOf = async (p: Promise<unknown>) => {
  const err = await p.then(() => null, (e: unknown) => e)
  expect(err).toBeInstanceOf(AuthError)
  return (err as AuthError).field
}

describe('local provider', () => {
  it('creates an account, stays signed in across a refresh, and signs out', async () => {
    const { provider } = setup()
    expect(await provider.restore()).toBeNull()
    const user = await provider.createAccount({ email: ' Alice@Purdue.edu ', classPassword: 'class-pass', password: 'alice-pass-1' })
    expect(user).toEqual({ id: 'alice@purdue.edu', email: 'alice@purdue.edu', courseIds: ['ece20007'], source: 'local' })
    expect(await provider.restore()).toEqual(user)
    await provider.signOut()
    expect(await provider.restore()).toBeNull()
    expect(await provider.signIn('alice@purdue.edu', 'alice-pass-1')).toEqual(user)
  })

  it('points each mistake at the right field', async () => {
    const { provider } = setup()
    await provider.createAccount({ email: 'alice@purdue.edu', classPassword: 'class-pass', password: 'alice-pass-1' })
    expect(await fieldOf(provider.signIn('nobody@purdue.edu', 'whatever1'))).toBe('email')
    expect(await fieldOf(provider.signIn('alice@purdue.edu', 'wrong-pass'))).toBe('password')
    expect(await fieldOf(provider.signIn('alice@gmail.com', 'alice-pass-1'))).toBe('email')
    expect(await fieldOf(provider.createAccount({ email: 'bob@purdue.edu', classPassword: 'nope', password: 'bob-pass-22' }))).toBe('classPassword')
    expect(await fieldOf(provider.createAccount({ email: 'bob@purdue.edu', classPassword: 'class-pass', password: 'short' }))).toBe('password')
    expect(await fieldOf(provider.createAccount({ email: 'alice@purdue.edu', classPassword: 'class-pass', password: 'another-pass' }))).toBe('email')
  })

  it('does not restore a remembered email that has no account here', async () => {
    const { ls, provider } = setup()
    ls.setItem(LOCAL_SESSION_KEY, JSON.stringify({ email: 'ghost@purdue.edu' }))
    expect(await provider.restore()).toBeNull()
    expect(ls.map.has(LOCAL_SESSION_KEY)).toBe(false)
  })

  it('keeps a student signed in through the upgrade from the old sign-in key', async () => {
    const { ls, provider } = setup()
    await provider.createAccount({ email: 'alice@purdue.edu', classPassword: 'class-pass', password: 'alice-pass-1' })
    ls.removeItem(LOCAL_SESSION_KEY)
    ls.setItem('ai-ta-auth-v1', JSON.stringify({ state: { email: 'alice@purdue.edu', signedInAt: 1 }, version: 0 }))
    expect((await provider.restore())?.email).toBe('alice@purdue.edu')
  })

  it('puts each student in the course their class password opens, and remembers it at sign-in', async () => {
    const { provider } = setup()
    const phys = await provider.createAccount({ email: 'pat@purdue.edu', classPassword: 'phys-pass', password: 'pat-pass-11' })
    expect(phys.courseIds).toEqual(['phys15200'])
    await provider.signOut()
    expect((await provider.signIn('pat@purdue.edu', 'pat-pass-11')).courseIds).toEqual(['phys15200'])
    expect((await provider.restore())?.courseIds).toEqual(['phys15200'])
  })

  it('adds another course to the same account with its class password', async () => {
    const { provider } = setup()
    await provider.createAccount({ email: 'pat@purdue.edu', classPassword: 'phys-pass', password: 'pat-pass-11' })
    await expect(provider.joinCourse('wrong')).rejects.toMatchObject({ field: 'classPassword' })
    const joined = await provider.joinCourse('class-pass')
    expect(joined).toMatchObject({ courseId: 'ece20007', already: false, user: { courseIds: ['phys15200', 'ece20007'] } })
    expect(await provider.joinCourse('class-pass')).toMatchObject({ already: true, user: { courseIds: ['phys15200', 'ece20007'] } })
    await provider.signOut()
    expect((await provider.signIn('pat@purdue.edu', 'pat-pass-11')).courseIds).toEqual(['phys15200', 'ece20007'])
    await provider.signOut()
    await expect(provider.joinCourse('class-pass')).rejects.toThrow(/Sign in again/)
  })

  it('leaves accounts made before courses without a course (the app uses the default one)', async () => {
    const ls = fakeLocalStorage()
    const accounts = createAccountStore(() => ls, { iterations: 1000 })
    await accounts.create('old@purdue.edu', 'old-pass-11')
    const provider = createLocalProvider({ accounts, storage: () => ls, courseForClassPassword: async () => null })
    expect((await provider.signIn('old@purdue.edu', 'old-pass-11')).courseIds).toEqual([])
  })
})

import { describe, expect, it } from 'vitest'
import { ACCOUNTS_KEY, createAccountStore, newPasswordError } from '../accounts'

function fakeLocalStorage() {
  const m = new Map<string, string>()
  return { map: m, getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) }
}

// Low iteration count keeps the tests fast; the app uses DEFAULT_ITERATIONS.
const store = (ls = fakeLocalStorage()) => ({ ls, accounts: createAccountStore(() => ls, { iterations: 1000 }) })

describe('account store', () => {
  it('signs in with the right password only', async () => {
    const { accounts } = store()
    await accounts.create('jdoe@purdue.edu', 'correct horse')
    expect(await accounts.verify('jdoe@purdue.edu', 'correct horse')).toEqual({ ok: true })
    expect(await accounts.verify('jdoe@purdue.edu', 'Correct horse')).toEqual({ ok: false, reason: 'wrong-password' })
    expect(await accounts.verify('jdoe@purdue.edu', '')).toEqual({ ok: false, reason: 'wrong-password' })
  })

  it('reports a missing account separately from a wrong password', async () => {
    const { accounts } = store()
    expect(await accounts.verify('nobody@purdue.edu', 'whatever1')).toEqual({ ok: false, reason: 'no-account' })
  })

  it('keeps students apart: one student’s password does not open another’s account', async () => {
    const { accounts } = store()
    await accounts.create('alice@purdue.edu', 'alice-pass-1')
    await accounts.create('bob@purdue.edu', 'bob-pass-22')
    expect((await accounts.verify('alice@purdue.edu', 'bob-pass-22')).ok).toBe(false)
    expect((await accounts.verify('bob@purdue.edu', 'alice-pass-1')).ok).toBe(false)
    expect(accounts.list()).toEqual(['alice@purdue.edu', 'bob@purdue.edu'])
  })

  it('never stores the password itself, and salts each account differently', async () => {
    const { ls, accounts } = store()
    await accounts.create('alice@purdue.edu', 'same-password')
    await accounts.create('bob@purdue.edu', 'same-password')
    const raw = ls.map.get(ACCOUNTS_KEY)!
    expect(raw).not.toContain('same-password')
    const saved = JSON.parse(raw)
    expect(saved['alice@purdue.edu'].salt).not.toBe(saved['bob@purdue.edu'].salt)
    expect(saved['alice@purdue.edu'].hash).not.toBe(saved['bob@purdue.edu'].hash)
  })

  it('refuses to overwrite an existing account', async () => {
    const { accounts } = store()
    await accounts.create('jdoe@purdue.edu', 'first-password')
    await expect(accounts.create('jdoe@purdue.edu', 'attacker-password')).rejects.toThrow(/already exists/)
    expect((await accounts.verify('jdoe@purdue.edu', 'first-password')).ok).toBe(true)
  })

  it('treats corrupted storage as no accounts instead of crashing', async () => {
    const { ls, accounts } = store()
    ls.setItem(ACCOUNTS_KEY, '{not json')
    expect(accounts.exists('jdoe@purdue.edu')).toBe(false)
    expect(await accounts.verify('jdoe@purdue.edu', 'x')).toEqual({ ok: false, reason: 'no-account' })
  })
})

describe('newPasswordError', () => {
  it.each([
    ['', '', 'Choose a password.'],
    ['short', 'short', 'Use at least 8 characters.'],
    ['long-enough', 'long-enougH', 'The two passwords don’t match.'],
  ])('rejects %j / %j', (p, c, msg) => expect(newPasswordError(p, c)).toBe(msg))

  it('accepts a matching password of 8+ characters', () => {
    expect(newPasswordError('long-enough', 'long-enough')).toBeNull()
  })
})

/**
 * The Purdue provider over real HTTP against the student server in test sign-in mode
 * (--test-sso), which speaks the same endpoints the real Purdue Login will (docs/AUTH.md).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { AddressInfo } from 'node:net'
import { createStudentServer } from '../../../server/student-server.mjs'
import { createPurdueProvider, parseIdentity } from '../purdueProvider'
import { AuthError } from '../types'

let server: ReturnType<typeof createStudentServer>
let base = ''

beforeAll(async () => {
  server = createStudentServer({ dbPath: ':memory:', testSso: true, quiet: true })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})
afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())))

/** A fetch that keeps cookies like a browser tab does. */
function browserLikeFetch() {
  let cookie = ''
  const f = async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const headers = new Headers(init.headers)
    if (cookie) headers.set('Cookie', cookie)
    const res = await fetch(input, { ...init, headers, redirect: 'manual' })
    const set = res.headers.get('set-cookie')
    if (set) cookie = /Max-Age=0/.test(set) ? '' : set.split(';')[0]
    return res
  }
  return f as typeof fetch
}

/** What the student does on the test sign-in page. */
async function submitTestLogin(f: typeof fetch, email: string) {
  return f(`${base}/auth/test-login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ email, return_to: '/' }).toString(),
  })
}

describe('Purdue provider against the test sign-in server', () => {
  it('is signed out, signs in through the server, then signs out', async () => {
    const f = browserLikeFetch()
    const provider = createPurdueProvider({ baseUrl: base, fetchImpl: f, navigate: () => {} })
    expect(await provider.restore()).toBeNull()

    const login = await submitTestLogin(f, 'Alice@Purdue.edu')
    expect(login.status).toBe(303)
    expect(await provider.restore()).toEqual({ id: 'alice@purdue.edu', email: 'alice@purdue.edu', courseIds: [], source: 'purdue' })

    await provider.signOut()
    expect(await provider.restore()).toBeNull()
  })

  it('gives two browsers two different students', async () => {
    const fa = browserLikeFetch()
    const fb = browserLikeFetch()
    await submitTestLogin(fa, 'alice@purdue.edu')
    await submitTestLogin(fb, 'bob@purdue.edu')
    expect((await createPurdueProvider({ baseUrl: base, fetchImpl: fa }).restore())?.id).toBe('alice@purdue.edu')
    expect((await createPurdueProvider({ baseUrl: base, fetchImpl: fb }).restore())?.id).toBe('bob@purdue.edu')
  })

  it('sends the student to /auth/login with a way back', () => {
    let went = ''
    const provider = createPurdueProvider({ baseUrl: base, navigate: (u) => (went = u), currentUrl: () => 'http://localhost:5173/?x=1' })
    provider.beginSignIn()
    expect(went).toBe(`${base}/auth/login?return_to=${encodeURIComponent('http://localhost:5173/?x=1')}`)
  })

  it('refuses to send the student back to a site that is not ours', async () => {
    const res = await fetch(`${base}/auth/test-login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ email: 'alice@purdue.edu', return_to: 'https://evil.example/steal' }).toString(),
      redirect: 'manual',
    })
    expect(res.headers.get('location')).toBe('/')
  })

  it('reports an unreachable or broken server instead of pretending nobody is signed in', async () => {
    const down = createPurdueProvider({ baseUrl: 'http://127.0.0.1:1', fetchImpl: () => Promise.reject(new TypeError('fetch failed')) })
    await expect(down.restore()).rejects.toBeInstanceOf(AuthError)
    const broken = createPurdueProvider({ baseUrl: base, fetchImpl: async () => new Response('oops', { status: 500 }) })
    await expect(broken.restore()).rejects.toThrow(/500/)
  })
})

describe('parseIdentity', () => {
  it('rejects a /auth/me answer without an id or email, so histories never mix', () => {
    expect(() => parseIdentity({ email: 'a@purdue.edu' })).toThrow(AuthError)
    expect(() => parseIdentity({ id: 'x' })).toThrow(AuthError)
    expect(() => parseIdentity(null)).toThrow(AuthError)
  })
})

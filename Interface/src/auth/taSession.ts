/**
 * TEST TA sign-in on the student server (started with `npm run server:test-ta`). A signed-in TA's
 * cookie lets Course setup change courses without typing the TA key. Stand-in until Purdue Login
 * says who is a TA; see docs/COURSES.md.
 *
 *   signIn   POST {base}/auth/ta/login   {email, password} -> {email}
 *   restore  GET  {base}/auth/ta/me      {email} or 401
 *   signOut  POST {base}/auth/ta/logout
 */
import { AuthError } from './types'

export interface TASessionOptions {
  baseUrl?: string
  fetchImpl?: typeof fetch
}

export function createTASession(options: TASessionOptions = {}) {
  const base = (options.baseUrl ?? '').replace(/\/$/, '')
  const doFetch = options.fetchImpl ?? ((...args: Parameters<typeof fetch>) => fetch(...args))

  async function call(method: string, path: string, body?: object): Promise<Response> {
    try {
      return await doFetch(`${base}${path}`, {
        method,
        credentials: 'include',
        headers: { Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      })
    } catch {
      throw new AuthError('Can’t reach the class server. Is it running (npm run server:test-ta)?')
    }
  }

  return {
    async signIn(email: string, password: string): Promise<string> {
      const res = await call('POST', '/auth/ta/login', { email, password })
      const data = (await res.json().catch(() => null)) as { email?: string; error?: string; field?: string } | null
      if (!res.ok || typeof data?.email !== 'string') {
        const field = data?.field === 'email' || data?.field === 'password' ? data.field : 'general'
        throw new AuthError(data?.error ?? `The class server responded ${res.status}.`, field)
      }
      return data.email
    },

    /** The TA still signed in on this browser, or null (also when the server has TA sign-in off). */
    async restore(): Promise<string | null> {
      const res = await call('GET', '/auth/ta/me').catch(() => null)
      if (!res?.ok) return null
      const data = (await res.json().catch(() => null)) as { email?: string } | null
      return typeof data?.email === 'string' ? data.email : null
    },

    async signOut(): Promise<void> {
      await call('POST', '/auth/ta/logout').catch(() => undefined)
    },
  }
}

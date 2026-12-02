/**
 * Accounts on the student server (VITE_AUTH_PROVIDER=server): the same email + password
 * screens as local accounts, but the server checks the password and keeps the account,
 * so the student can sign in from any device. See docs/SERVER.md.
 *
 *   restore      GET  {base}/auth/me                 (shared with purdueProvider)
 *   signIn       POST {base}/auth/password/login     {email, password}
 *   createAccount POST {base}/auth/password/register {email, classPassword, password}
 *   joinCourse   POST {base}/api/enrollments        {classPassword}  (shared with purdueProvider)
 *   signOut      POST {base}/auth/logout             (shared with purdueProvider)
 *
 * The server keeps the session in an HttpOnly cookie; this file never sees a token.
 */
import { emailError } from '../lib/auth'
import { createPurdueProvider, joinCourseOnServer, parseIdentity } from './purdueProvider'
import { AuthError, type PasswordAuthProvider, type StudentIdentity } from './types'

export interface ServerProviderOptions {
  baseUrl?: string
  fetchImpl?: typeof fetch
}

const FIELDS = new Set(['email', 'password', 'classPassword', 'general'])

export function createServerProvider(options: ServerProviderOptions = {}): PasswordAuthProvider {
  const base = (options.baseUrl ?? '').replace(/\/$/, '')
  const doFetch = options.fetchImpl ?? ((...args: Parameters<typeof fetch>) => fetch(...args))
  // /auth/me and /auth/logout are identical for both kinds of sign-in on this server.
  const session = createPurdueProvider({ baseUrl: base, fetchImpl: doFetch, navigate: () => {} })

  async function post(path: string, body: object): Promise<StudentIdentity> {
    let res: Response
    try {
      res = await doFetch(`${base}${path}`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(body),
      })
    } catch {
      throw new AuthError('Can’t reach the class server. Is it running (npm run server)?')
    }
    const data = (await res.json().catch(() => null)) as { error?: string; field?: string } | null
    if (!res.ok) {
      const field = FIELDS.has(data?.field ?? '') ? (data!.field as AuthError['field']) : 'general'
      throw new AuthError(data?.error ?? `The class server responded ${res.status}.`, field)
    }
    return parseIdentity(data, 'server')
  }

  return {
    kind: 'password',
    accountsLiveIn: 'server',

    async restore() {
      const user = await session.restore()
      return user ? { ...user, source: 'server' } : null
    },

    async signIn(email, password) {
      const msg = emailError(email)
      if (msg) throw new AuthError(msg, 'email')
      if (!password) throw new AuthError('Enter your password.', 'password')
      return post('/auth/password/login', { email, password })
    },

    async createAccount({ email, classPassword, password }) {
      const msg = emailError(email)
      if (msg) throw new AuthError(msg, 'email')
      return post('/auth/password/register', { email, classPassword, password })
    },

    joinCourse: (classPassword) => joinCourseOnServer(base, doFetch, classPassword, 'server'),

    signOut: () => session.signOut(),
  }
}

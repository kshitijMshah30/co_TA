/**
 * Purdue Login, done by a server (VITE_AUTH_PROVIDER=purdue).
 *
 * Purdue offers SAML (Shibboleth) and CAS for web apps. Both finish on a server, never in
 * the browser, so the app does not talk to Purdue directly. A small server does the Purdue
 * exchange, keeps the student's session in an HttpOnly cookie, and exposes three endpoints.
 * This file is the whole browser side of that; nothing else in the app changes.
 *
 *   GET  {base}/auth/login?return_to=<url>  -> redirect to Purdue Login, then back to return_to
 *   GET  {base}/auth/me                     -> 200 {"id","email","name"?} or 401 when signed out
 *   POST {base}/auth/logout                 -> 204, or 200 {"redirect": "<Purdue logout url>"}
 *
 * The full contract and how to build the server are in docs/AUTH.md.
 * `npm run server -- --test-sso` serves a test sign-in page so this path works before Purdue access exists.
 */
import { AuthError, type JoinResult, type RedirectAuthProvider, type StudentIdentity } from './types'

export interface PurdueProviderOptions {
  /** Auth server origin; '' means the same origin as the app. */
  baseUrl?: string
  fetchImpl?: typeof fetch
  /** Navigation seam for tests. */
  navigate?: (url: string) => void
  currentUrl?: () => string
}

/** Checks the /auth/me body so a misconfigured server fails loudly instead of mixing histories. */
export function parseIdentity(body: unknown, fallbackSource: StudentIdentity['source'] = 'purdue'): StudentIdentity {
  const o = (body ?? {}) as Record<string, unknown>
  const id = typeof o.id === 'string' ? o.id.trim() : ''
  const email = typeof o.email === 'string' ? o.email.trim().toLowerCase() : ''
  if (!id || !email) throw new AuthError('The sign-in server answered without a student id and email. Tell the team.', 'general')
  const source = o.source === 'purdue' || o.source === 'server' ? o.source : fallbackSource
  // courseIds (several courses); a server from before that sends a single courseId.
  const listed: unknown[] = Array.isArray(o.courseIds) ? o.courseIds : typeof o.courseId === 'string' ? [o.courseId] : []
  const courseIds = [...new Set(listed.filter((c): c is string => typeof c === 'string' && c.trim() !== '').map((c) => c.trim()))]
  return { id, email, ...(typeof o.name === 'string' && o.name.trim() ? { name: o.name.trim() } : {}), courseIds, source }
}

/**
 * "Join another course" on the student server, for any signed-in student (password or Purdue):
 *   POST {base}/api/enrollments  {classPassword} -> 200 {user, courseId, already}
 */
export async function joinCourseOnServer(
  base: string,
  doFetch: typeof fetch,
  classPassword: string,
  source: StudentIdentity['source'],
): Promise<JoinResult> {
  if (!classPassword.trim()) throw new AuthError('Enter the class password for the course.', 'classPassword')
  let res: Response
  try {
    res = await doFetch(`${base}/api/enrollments`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ classPassword }),
    })
  } catch {
    throw new AuthError('Can’t reach the class server. Try again in a moment.')
  }
  const data = (await res.json().catch(() => null)) as { user?: unknown; courseId?: unknown; already?: unknown; error?: string; field?: string } | null
  if (!res.ok) throw new AuthError(data?.error ?? `The class server responded ${res.status}.`, data?.field === 'classPassword' ? 'classPassword' : 'general')
  if (typeof data?.courseId !== 'string') throw new AuthError('The class server answered without a course. Tell the team.')
  return { user: parseIdentity(data.user, source), courseId: data.courseId, already: data.already === true }
}

export function createPurdueProvider(options: PurdueProviderOptions = {}): RedirectAuthProvider {
  const base = (options.baseUrl ?? '').replace(/\/$/, '')
  const doFetch = options.fetchImpl ?? ((...args: Parameters<typeof fetch>) => fetch(...args))
  const navigate = options.navigate ?? ((url: string) => window.location.assign(url))
  const currentUrl = options.currentUrl ?? (() => window.location.href)

  return {
    kind: 'redirect',

    async restore() {
      let res: Response
      try {
        // credentials: 'include' sends the session cookie even if the auth server is on another origin.
        res = await doFetch(`${base}/auth/me`, { credentials: 'include', headers: { Accept: 'application/json' } })
      } catch {
        throw new AuthError(`Can’t reach the sign-in server${base ? ` at ${base}` : ''}. Try again in a moment.`)
      }
      if (res.status === 401 || res.status === 403) return null
      if (!res.ok) throw new AuthError(`The sign-in server responded ${res.status}. Try again in a moment.`)
      return parseIdentity(await res.json().catch(() => null))
    },

    joinCourse: (classPassword) => joinCourseOnServer(base, doFetch, classPassword, 'purdue'),

    beginSignIn() {
      navigate(`${base}/auth/login?return_to=${encodeURIComponent(currentUrl())}`)
    },

    async signOut() {
      const res = await doFetch(`${base}/auth/logout`, { method: 'POST', credentials: 'include' }).catch(() => null)
      // The server may also want to end the Purdue session; it says so with a redirect URL.
      const body = res && res.status === 200 ? ((await res.json().catch(() => null)) as { redirect?: unknown } | null) : null
      if (typeof body?.redirect === 'string') navigate(body.redirect)
    },
  }
}

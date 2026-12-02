/**
 * Per-student accounts for the prototype, kept in the browser (no server, no database yet).
 *
 * Each @purdue.edu email gets its own password. Only a salted PBKDF2-SHA256 hash is stored,
 * never the password itself. The shared class password is still required to *create* an account,
 * so only the class can sign up.
 *
 * What this gives you: two students on the same computer cannot open each other's history
 * through the app without the other student's password.
 * What it does not give you: real security. Anyone with DevTools on that computer can read
 * localStorage, and accounts exist only in this one browser. Real accounts need Purdue SSO
 * and a server (see README "Not yet wired").
 */

type Backing = Pick<Storage, 'getItem' | 'setItem'>

export interface AccountRecord {
  /** base64 random salt, unique per account */
  salt: string
  /** base64 PBKDF2-SHA256 output */
  hash: string
  iterations: number
  createdAt: number
  /** The course whose class password created the account (courses/). Missing on older accounts. */
  courseId?: string
  /** Courses joined after sign-up with "Join another course", in the order they were joined. */
  joined?: string[]
}

export type SignInResult = { ok: true } | { ok: false; reason: 'no-account' | 'wrong-password' }

export const ACCOUNTS_KEY = 'ai-ta-accounts-v1'
/** OWASP 2023 recommendation for PBKDF2-HMAC-SHA256. Stored per record so it can change later. */
export const DEFAULT_ITERATIONS = 600_000
export const MIN_PASSWORD_LENGTH = 8

/** A student-facing error for a new password, or null when it is acceptable. */
export function newPasswordError(password: string, confirm: string): string | null {
  if (!password) return 'Choose a password.'
  if (password.length < MIN_PASSWORD_LENGTH) return `Use at least ${MIN_PASSWORD_LENGTH} characters.`
  if (password !== confirm) return 'The two passwords don’t match.'
  return null
}

const toB64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes))
const fromB64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0))

async function derive(password: string, salt: Uint8Array, iterations: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits'])
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: salt as BufferSource, iterations }, key, 256)
  return new Uint8Array(bits)
}

/** Compare without stopping at the first differing byte. */
function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i]
  return diff === 0
}

export function createAccountStore(backing: () => Backing | undefined, options: { iterations?: number } = {}) {
  const iterations = options.iterations ?? DEFAULT_ITERATIONS

  const readAll = (): Record<string, AccountRecord> => {
    try {
      const raw = backing()?.getItem(ACCOUNTS_KEY)
      const parsed = raw ? (JSON.parse(raw) as unknown) : {}
      return parsed && typeof parsed === 'object' ? (parsed as Record<string, AccountRecord>) : {}
    } catch {
      return {}
    }
  }

  const writeAll = (all: Record<string, AccountRecord>) => {
    const b = backing()
    if (!b) throw new Error('This browser is blocking site storage, so accounts can’t be saved.')
    b.setItem(ACCOUNTS_KEY, JSON.stringify(all))
  }

  return {
    exists(email: string): boolean {
      return Object.hasOwn(readAll(), email)
    },

    /** Emails with an account in this browser (for tests and a future "who uses this computer" list). */
    list(): string[] {
      return Object.keys(readAll()).sort()
    },

    /** The courses the account joined: the sign-up course first. Empty for no account or one made before courses. */
    coursesOf(email: string): string[] {
      const rec = readAll()[email]
      return rec ? [...new Set([...(rec.courseId ? [rec.courseId] : []), ...(rec.joined ?? [])])] : []
    },

    /** Adds a course to an existing account. Returns false if it was already in it. */
    join(email: string, courseId: string): boolean {
      const all = readAll()
      const rec = all[email]
      if (!rec) throw new Error('No account for this email in this browser.')
      if (this.coursesOf(email).includes(courseId)) return false
      all[email] = rec.courseId ? { ...rec, joined: [...(rec.joined ?? []), courseId] } : { ...rec, courseId }
      writeAll(all)
      return true
    },

    /** Creates the account. Throws if the email already has one, so a sign-up can never overwrite someone. */

    async create(email: string, password: string, courseId?: string): Promise<void> {
      if (this.exists(email)) throw new Error('An account with this email already exists. Sign in instead.')
      const salt = crypto.getRandomValues(new Uint8Array(16))
      const hash = await derive(password, salt, iterations)
      // Re-read after the slow hash in case another tab wrote meanwhile.
      const all = readAll()
      if (Object.hasOwn(all, email)) throw new Error('An account with this email already exists. Sign in instead.')
      all[email] = { salt: toB64(salt), hash: toB64(hash), iterations, createdAt: Date.now(), ...(courseId ? { courseId } : {}) }
      writeAll(all)
    },

    async verify(email: string, password: string): Promise<SignInResult> {
      const rec = readAll()[email]
      if (!rec) return { ok: false, reason: 'no-account' }
      const hash = await derive(password, fromB64(rec.salt), rec.iterations)
      return sameBytes(hash, fromB64(rec.hash)) ? { ok: true } : { ok: false, reason: 'wrong-password' }
    },
  }
}

export const accounts = createAccountStore(() => (typeof localStorage === 'undefined' ? undefined : localStorage))

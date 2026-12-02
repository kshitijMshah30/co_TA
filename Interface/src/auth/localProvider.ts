/**
 * Prototype sign-in: accounts live in this browser (see lib/accounts.ts).
 * Sign up needs a class password once; it also picks the student's first course (courses/), which the
 * account remembers. Another course's class password adds that course to the same account
 * (joinCourse). After that each student uses their own password.
 * Replaced by purdueProvider when Purdue Login is available (VITE_AUTH_PROVIDER=purdue).
 */
import { accounts as defaultAccounts, newPasswordError, type createAccountStore } from '../lib/accounts'
import { emailError, normalizeEmail } from '../lib/auth'
import { getCourseRepository } from '../store/useCourseStore'
import { AuthError, type PasswordAuthProvider, type StudentIdentity } from './types'

type Backing = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

/** Remembers who is signed in on this browser so a refresh keeps them signed in. */
export const LOCAL_SESSION_KEY = 'ai-ta-local-session-v1'
/** Where the previous version kept the signed-in email; read once so nobody is logged out by the upgrade. */
const LEGACY_AUTH_KEY = 'ai-ta-auth-v1'

const identityFor = (email: string, courseIds: string[]): StudentIdentity => ({ id: email, email, courseIds, source: 'local' })

export function createLocalProvider(deps: {
  accounts?: ReturnType<typeof createAccountStore>
  storage?: () => Backing | undefined
  /** The course a class password opens, or null. Defaults to the course store. */
  courseForClassPassword?: (p: string) => Promise<string | null>
} = {}): PasswordAuthProvider {
  const accounts = deps.accounts ?? defaultAccounts
  const storage = deps.storage ?? (() => (typeof localStorage === 'undefined' ? undefined : localStorage))
  const courseFor = deps.courseForClassPassword ?? ((p: string) => getCourseRepository().courseForClassPassword(p))

  const remember = (email: string | null) => {
    try {
      const b = storage()
      if (!b) return
      if (email) b.setItem(LOCAL_SESSION_KEY, JSON.stringify({ email }))
      else b.removeItem(LOCAL_SESSION_KEY)
      b.removeItem(LEGACY_AUTH_KEY)
    } catch {
      /* blocked storage: the student just signs in again after a refresh */
    }
  }

  const rememberedEmail = (): string | null => {
    try {
      const b = storage()
      const current = b?.getItem(LOCAL_SESSION_KEY)
      if (current) return (JSON.parse(current) as { email?: string }).email ?? null
      const legacy = b?.getItem(LEGACY_AUTH_KEY)
      if (legacy) return (JSON.parse(legacy) as { state?: { email?: string } }).state?.email ?? null
    } catch {
      /* unreadable: treat as signed out */
    }
    return null
  }

  return {
    kind: 'password',
    accountsLiveIn: 'browser',

    async restore() {
      const email = rememberedEmail()
      // Only someone with an account here counts as signed in (also catches pre-account sign-ins).
      if (!email || !accounts.exists(email)) {
        remember(null)
        return null
      }
      return identityFor(email, accounts.coursesOf(email))
    },

    async signIn(rawEmail, password) {
      const msg = emailError(rawEmail)
      if (msg) throw new AuthError(msg, 'email')
      if (!password) throw new AuthError('Enter your password.', 'password')
      const email = normalizeEmail(rawEmail)
      const result = await accounts.verify(email, password)
      if (!result.ok) {
        throw result.reason === 'no-account'
          ? new AuthError('No account for this email in this browser yet. Create one below.', 'email')
          : new AuthError('That password isn’t right for this email.', 'password')
      }
      remember(email)
      return identityFor(email, accounts.coursesOf(email))
    },

    async createAccount({ email: rawEmail, classPassword, password }) {
      const msg = emailError(rawEmail)
      if (msg) throw new AuthError(msg, 'email')
      const email = normalizeEmail(rawEmail)
      if (accounts.exists(email)) throw new AuthError('This email already has an account. Sign in instead.', 'email')
      if (!classPassword) throw new AuthError('Enter the class password.', 'classPassword')
      const pwMsg = newPasswordError(password, password)
      if (pwMsg) throw new AuthError(pwMsg, 'password')
      const courseId = await courseFor(classPassword)
      if (!courseId) throw new AuthError('That isn’t a class password for any course here. Ask your TA for it.', 'classPassword')
      try {
        await accounts.create(email, password, courseId)
      } catch (err) {
        throw new AuthError((err as Error).message, 'email')
      }
      remember(email)
      return identityFor(email, [courseId])
    },

    async joinCourse(classPassword) {
      const email = rememberedEmail()
      if (!email || !accounts.exists(email)) throw new AuthError('Sign in again, then join the course.')
      if (!classPassword.trim()) throw new AuthError('Enter the class password for the course.', 'classPassword')
      const courseId = await courseFor(classPassword)
      if (!courseId) throw new AuthError('That isn’t a class password for any course here. Ask your TA for it.', 'classPassword')
      const added = accounts.join(email, courseId)
      return { user: identityFor(email, accounts.coursesOf(email)), courseId, already: !added }
    },

    async signOut() {
      remember(null)
    },
  }
}

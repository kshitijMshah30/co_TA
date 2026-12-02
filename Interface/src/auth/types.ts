/**
 * The one contract between the app and "whoever says who the student is".
 *
 * `localProvider` keeps accounts in this browser, `serverProvider` keeps them on the
 * student server (any device), and `purdueProvider` uses Purdue Login (SAML or CAS) done
 * by that same server. Components and stores only use these types, so switching is one
 * `.env` change (VITE_AUTH_PROVIDER), the same way VITE_USE_MOCK switches the AI.
 * See docs/AUTH.md.
 */

/** Who is signed in. Everything the rest of the app may know about the student. */
export interface StudentIdentity {
  /**
   * Stable key for this student's saved history. Must never change for the same person.
   * Local accounts use the normalized email. A Purdue server can return the email too,
   * so history saved before SSO carries over (see docs/AUTH.md "Choosing the id").
   */
  id: string
  /** @purdue.edu address, for display. */
  email: string
  /** Optional display name from Purdue, if the server releases it. */
  name?: string
  /**
   * The courses this student joined, in the order they joined: the class password they signed up
   * with, then each one they added with "Join another course". Empty for a first Purdue sign-in and
   * accounts made before courses existed; the app then uses the default course.
   */
  courseIds: string[]
  /** Who vouched for this identity: this browser, the student server (password), or Purdue Login. */
  source: 'local' | 'server' | 'purdue'
}

/** Sign-in with a form inside the app (email + password). */
export interface PasswordAuthProvider {
  readonly kind: 'password'
  /** Where accounts live: only this browser, or the student server (works on any device). */
  readonly accountsLiveIn: 'browser' | 'server'
  /** Called once on page load: returns the student who is still signed in, or null. */
  restore(): Promise<StudentIdentity | null>
  signIn(email: string, password: string): Promise<StudentIdentity>
  createAccount(input: { email: string; classPassword: string; password: string }): Promise<StudentIdentity>
  joinCourse(classPassword: string): Promise<JoinResult>
  signOut(): Promise<void>
}

/** Sign-in on another site (Purdue Login) that sends the student back to the app. */
export interface RedirectAuthProvider {
  readonly kind: 'redirect'
  /** Called once on page load, including when Purdue sends the student back. */
  restore(): Promise<StudentIdentity | null>
  /** Leaves the app for the Purdue login page. */
  beginSignIn(): void
  joinCourse(classPassword: string): Promise<JoinResult>
  signOut(): Promise<void>
}

/** After "Join another course": the student with their updated courses, and which one the password opened. */
export interface JoinResult {
  user: StudentIdentity
  courseId: string
  /** They were already in it; nothing changed. */
  already: boolean
}

export type AuthProvider = PasswordAuthProvider | RedirectAuthProvider

/** A sign-in problem the login screen can show next to the right field. */
export class AuthError extends Error {
  readonly field: 'email' | 'password' | 'classPassword' | 'general'
  constructor(message: string, field: AuthError['field'] = 'general') {
    super(message)
    this.name = 'AuthError'
    this.field = field
  }
}

/**
 * Student sign-in for the prototype. There is no Purdue directory lookup: the qualifier is an
 * @purdue.edu address plus the shared class password. This is an access gate for a class demo,
 * not account security; real accounts come from Purdue SSO once the project has a backend.
 */

const PURDUE_EMAIL = /^[a-z0-9._%+-]+@purdue\.edu$/

/** SHA-256 of the class password, so the plain text never ships in the bundle. */
const PASSWORD_SHA256 = '74928861a189c620f00868479f811675281c75c89c59ef55ead8cbb9a92d2148'

export function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase()
}

/** A student-facing error for the email field, or null when it qualifies. */
export function emailError(raw: string): string | null {
  const email = normalizeEmail(raw)
  if (!email) return 'Enter your Purdue email.'
  if (!email.includes('@')) return 'Enter your full email, like name@purdue.edu.'
  if (!email.endsWith('@purdue.edu')) return 'Use your @purdue.edu email address.'
  if (!PURDUE_EMAIL.test(email)) return 'That email address doesn’t look right. Check for typos.'
  return null
}

export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

/** Exact, case-sensitive match against the class password (`expectedSha256` is a test seam). */
export async function checkPassword(password: string, expectedSha256 = PASSWORD_SHA256): Promise<boolean> {
  return (await sha256Hex(password)) === expectedSha256
}

/** Exposed so tests can check the shipped value's shape without knowing the password. */
export const CLASS_PASSWORD_SHA256 = PASSWORD_SHA256

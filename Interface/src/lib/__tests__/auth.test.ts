import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { CLASS_PASSWORD_SHA256, checkPassword, emailError, normalizeEmail } from '../auth'

describe('emailError', () => {
  it.each(['jdoe@purdue.edu', 'J.Doe42@Purdue.EDU', '  jdoe+lab@purdue.edu  '])('accepts %s', (e) => {
    expect(emailError(e)).toBeNull()
  })

  it.each([
    ['', 'Enter your Purdue email.'],
    ['jdoe', 'Enter your full email, like name@purdue.edu.'],
    ['jdoe@gmail.com', 'Use your @purdue.edu email address.'],
    ['jdoe@purdue.edu.evil.com', 'Use your @purdue.edu email address.'],
    ['jdoe@ecn.purdue.edu', 'Use your @purdue.edu email address.'],
    ['j doe@purdue.edu', 'That email address doesn’t look right. Check for typos.'],
    ['@purdue.edu', 'That email address doesn’t look right. Check for typos.'],
  ])('rejects %j', (e, msg) => {
    expect(emailError(e)).toBe(msg)
  })

  it('normalizes case and whitespace so one student maps to one history', () => {
    expect(normalizeEmail('  J.Doe@Purdue.EDU ')).toBe('j.doe@purdue.edu')
  })
})

describe('checkPassword', () => {
  // A stand-in password, so the real class password never appears in the repo.
  const TEST_PASSWORD = 'Test_Class_Pass'
  const TEST_SHA256 = createHash('sha256').update(TEST_PASSWORD).digest('hex')

  it('accepts the password exactly', async () => {
    expect(await checkPassword(TEST_PASSWORD, TEST_SHA256)).toBe(true)
  })

  it.each(['test_class_pass', 'Test_Class_Pass ', '', 'Test-Class-Pass'])('rejects %j', async (p) => {
    expect(await checkPassword(p, TEST_SHA256)).toBe(false)
  })

  it('ships a SHA-256 hash, not the password', () => {
    expect(CLASS_PASSWORD_SHA256).toMatch(/^[0-9a-f]{64}$/)
  })
})

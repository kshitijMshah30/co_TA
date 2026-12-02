/**
 * Accounts on every device + chat history in the database, end to end over real HTTP:
 * serverProvider (sign-in) and serverHistory (saving) against server/student-server.mjs
 * with an in-memory database. Each `device()` is a separate cookie jar, like a separate
 * browser or phone.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { AddressInfo } from 'node:net'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { createHash, scryptSync } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createStudentServer } from '../../../server/student-server.mjs'
import { createServerProvider } from '../serverProvider'
import { createPurdueProvider } from '../purdueProvider'
import { serverHistory } from '../../lib/history'
import { AuthError } from '../types'

// A stand-in class password; each test server is told its hash, so the real one never appears here.
const CLASS_PASSWORD = 'test-class-password'
const CLASS_PASSWORD_SHA256 = createHash('sha256').update(CLASS_PASSWORD).digest('hex')

let server: ReturnType<typeof createStudentServer>
let base = ''

beforeAll(async () => {
  server = createStudentServer({ classPasswordSha256: CLASS_PASSWORD_SHA256, dbPath: ':memory:', testSso: true, quiet: true })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})
afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())))

/** One browser/phone: keeps its own session cookie. */
function device() {
  let cookie = ''
  const fetchImpl = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const headers = new Headers(init.headers)
    if (cookie) headers.set('Cookie', cookie)
    const res = await fetch(input, { ...init, headers, redirect: 'manual' })
    const set = res.headers.get('set-cookie')
    if (set) cookie = /Max-Age=0/.test(set) ? '' : set.split(';')[0]
    return res
  }) as typeof fetch
  const auth = createServerProvider({ baseUrl: base, fetchImpl })
  const history = serverHistory({ baseUrl: base, fetchImpl, debounceMs: 5 })
  return { fetchImpl, auth, history }
}

/** What the app's persist middleware stores: {state, version}. */
const appState = (sessionId: string, texts: string[], archive: unknown[] = []) =>
  JSON.stringify({
    state: {
      sessionId,
      sessionStartedAt: 1,
      context: { courseId: 'ece20007', labModuleId: 'lab01-ohms-law', stationId: 'bench-01', labStep: '' },
      messages: texts.map((content, i) => ({ id: `m${i}`, role: 'student', content, intent: 'free', createdAt: i })),
      feedback: { solved: null, answeredAt: null },
      archive,
    },
    version: 0,
  })

const fieldOf = async (p: Promise<unknown>) => {
  const err = await p.then(() => null, (e: unknown) => e)
  expect(err).toBeInstanceOf(AuthError)
  return (err as AuthError).field
}

describe('accounts on the student server', () => {
  it('creates an account on one device and signs in with it on another', async () => {
    const laptop = device()
    const phone = device()
    const created = await laptop.auth.createAccount({ email: 'Alice@Purdue.edu', classPassword: CLASS_PASSWORD, password: 'alice-pass-1' })
    expect(created).toEqual({ id: 'alice@purdue.edu', email: 'alice@purdue.edu', courseIds: ['ece20007'], source: 'server' })
    expect(await laptop.auth.restore()).toEqual(created)

    expect(await phone.auth.restore()).toBeNull()
    expect(await phone.auth.signIn('alice@purdue.edu', 'alice-pass-1')).toEqual(created)
    expect(await phone.auth.restore()).toEqual(created)

    await phone.auth.signOut()
    expect(await phone.auth.restore()).toBeNull()
    expect(await laptop.auth.restore()).toEqual(created) // signing out the phone keeps the laptop signed in
  })

  it('points each mistake at the right field', async () => {
    const d = device()
    await d.auth.createAccount({ email: 'carol@purdue.edu', classPassword: CLASS_PASSWORD, password: 'carol-pass-1' })
    expect(await fieldOf(d.auth.signIn('nobody@purdue.edu', 'whatever1'))).toBe('email')
    expect(await fieldOf(d.auth.signIn('carol@purdue.edu', 'wrong-pass'))).toBe('password')
    expect(await fieldOf(d.auth.createAccount({ email: 'dave@purdue.edu', classPassword: 'nope', password: 'dave-pass-1' }))).toBe('classPassword')
    expect(await fieldOf(d.auth.createAccount({ email: 'dave@purdue.edu', classPassword: CLASS_PASSWORD, password: 'short' }))).toBe('password')
    expect(await fieldOf(d.auth.createAccount({ email: 'carol@purdue.edu', classPassword: CLASS_PASSWORD, password: 'other-pass-1' }))).toBe('email')
    expect(await fieldOf(d.auth.createAccount({ email: 'dave@gmail.com', classPassword: CLASS_PASSWORD, password: 'dave-pass-1' }))).toBe('email')
  })

  it('never stores passwords or session cookies in plain text', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ai-ta-db-'))
    const dbPath = join(dir, 'test.sqlite')
    const disk = createStudentServer({ classPasswordSha256: CLASS_PASSWORD_SHA256, dbPath, quiet: true })
    await new Promise<void>((resolve) => disk.listen(0, '127.0.0.1', resolve))
    const url = `http://127.0.0.1:${(disk.address() as AddressInfo).port}`
    const res = await fetch(`${url}/auth/password/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'erin@purdue.edu', classPassword: CLASS_PASSWORD, password: 'erin-secret-1' }),
    })
    const token = /ai_ta_session=([^;]+)/.exec(res.headers.get('set-cookie') ?? '')?.[1] ?? ''
    expect(token.length).toBeGreaterThan(20)
    await new Promise<void>((resolve) => disk.close(() => resolve()))
    const bytes = readdirSync(dir).map((f) => readFileSync(join(dir, f)).toString('latin1')).join('')
    expect(bytes).toContain('erin@purdue.edu') // the account really is in the file...
    expect(bytes).not.toContain('erin-secret-1') // ...but not the password
    expect(bytes).not.toContain(token) // ...nor the cookie that signs her in
    rmSync(dir, { recursive: true, force: true })
  })

  it('slows down password guessing', async () => {
    const owner = device()
    await owner.auth.createAccount({ email: 'frank@purdue.edu', classPassword: CLASS_PASSWORD, password: 'frank-pass-1' })
    const attacker = device()
    for (let i = 0; i < 8; i++) await attacker.auth.signIn('frank@purdue.edu', `guess-${i}xx`).catch(() => {})
    await expect(attacker.auth.signIn('frank@purdue.edu', 'frank-pass-1')).rejects.toThrow(/Too many/)
  })
})

describe('chat history in the database', () => {
  it('follows the student to another device', async () => {
    const laptop = device()
    const phone = device()
    const u = await laptop.auth.createAccount({ email: 'gina@purdue.edu', classPassword: CLASS_PASSWORD, password: 'gina-pass-1' })
    laptop.history.setUser(u.id)
    expect(await laptop.history.storage.getItem('x')).toBeNull() // new student: nothing saved yet
    laptop.history.storage.setItem('x', appState('s1', ['My DMM reads 0 mA']))
    await laptop.history.flush()

    await phone.auth.signIn('gina@purdue.edu', 'gina-pass-1')
    phone.history.setUser(u.id)
    expect(await phone.history.storage.getItem('x')).toBe(appState('s1', ['My DMM reads 0 mA']))
  })

  it('keeps students apart: Bob can never read or overwrite Alice’s history', async () => {
    const alice = device()
    const bob = device()
    const a = await alice.auth.createAccount({ email: 'hana@purdue.edu', classPassword: CLASS_PASSWORD, password: 'hana-pass-1' })
    const b = await bob.auth.createAccount({ email: 'ivan@purdue.edu', classPassword: CLASS_PASSWORD, password: 'ivan-pass-1' })
    alice.history.setUser(a.id)
    await alice.history.storage.getItem('x')
    alice.history.storage.setItem('x', appState('hana-s1', ['Hana private question']))
    await alice.history.flush()

    bob.history.setUser(b.id)
    expect(await bob.history.storage.getItem('x')).toBeNull()
    // Bob reuses Hana's session id in his own save: it must not touch her chat row.
    bob.history.storage.setItem('x', appState('hana-s1', ['Bob overwrite attempt']))
    await bob.history.flush()
    const hanaChats = server.db.listChatSessions('hana@purdue.edu')
    expect(hanaChats).toHaveLength(1)
    const res = await alice.fetchImpl(`${base}/api/history`)
    expect(((await res.json()) as { state: string }).state).toContain('Hana private question')

    const signedOut = await fetch(`${base}/api/history`)
    expect(signedOut.status).toBe(401)
  })

  it('does not let a stale device overwrite newer history; it reloads instead', async () => {
    const laptop = device()
    const phone = device()
    const u = await laptop.auth.createAccount({ email: 'jo@purdue.edu', classPassword: CLASS_PASSWORD, password: 'jo-pass-12' })
    await phone.auth.signIn('jo@purdue.edu', 'jo-pass-12')
    laptop.history.setUser(u.id)
    phone.history.setUser(u.id)
    await laptop.history.storage.getItem('x')
    await phone.history.storage.getItem('x')

    phone.history.storage.setItem('x', appState('s1', ['asked on the phone']))
    await phone.history.flush()

    let reloads = 0
    laptop.history.onRemoteChange(() => reloads++)
    laptop.history.storage.setItem('x', appState('s1', [])) // the laptop still shows the old, empty chat
    await laptop.history.flush()
    expect(reloads).toBe(1)
    expect(await laptop.history.storage.getItem('x')).toBe(appState('s1', ['asked on the phone']))
  })

  it('keeps one queryable row per chat session, and removes ones the student deleted', async () => {
    const d = device()
    const u = await d.auth.createAccount({ email: 'kim@purdue.edu', classPassword: CLASS_PASSWORD, password: 'kim-pass-12' })
    d.history.setUser(u.id)
    await d.history.storage.getItem('x')
    const archived = { sessionId: 'old', context: { courseId: 'ece20007', labModuleId: 'lab02-kirchhoff-dividers' }, startedAt: 1, endedAt: 2, solved: true, messages: [{ role: 'student', content: 'relay?' }] }
    d.history.storage.setItem('x', appState('now', ['current q'], [archived]))
    await d.history.flush()
    const rows = server.db.listChatSessions('kim@purdue.edu')
    expect(rows.map((r) => [r.session_id, r.solved, r.ended_at === null]).sort()).toEqual([['now', null, true], ['old', 1, false]])

    d.history.storage.setItem('x', appState('now', ['current q'], [])) // student deleted the archived chat
    await d.history.flush()
    expect(server.db.listChatSessions('kim@purdue.edu').map((r) => r.session_id)).toEqual(['now'])
  })

  it('drops writes made before the student’s history has loaded, so an empty screen never wipes it', async () => {
    const d = device()
    const u = await d.auth.createAccount({ email: 'lee@purdue.edu', classPassword: CLASS_PASSWORD, password: 'lee-pass-12' })
    d.history.setUser(u.id)
    await d.history.storage.getItem('x')
    d.history.storage.setItem('x', appState('s1', ['keep me']))
    await d.history.flush()

    const other = device()
    await other.auth.signIn('lee@purdue.edu', 'lee-pass-12')
    other.history.setUser(u.id)
    other.history.storage.setItem('x', appState('s2', [])) // before getItem: ignored
    await other.history.flush()
    expect(await other.history.storage.getItem('x')).toBe(appState('s1', ['keep me']))
  })
})

describe('Purdue Login uses the same student and history', () => {
  it('a student who signs in with Purdue later finds the chats from their password account', async () => {
    const before = device()
    const u = await before.auth.createAccount({ email: 'max@purdue.edu', classPassword: CLASS_PASSWORD, password: 'max-pass-12' })
    before.history.setUser(u.id)
    await before.history.storage.getItem('x')
    before.history.storage.setItem('x', appState('s1', ['asked before Purdue Login existed']))
    await before.history.flush()

    // The test page stands in for Purdue; the real Purdue handler calls the same code.
    const after = device()
    await after.fetchImpl(`${base}/auth/test-login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ email: 'max@purdue.edu', return_to: '/' }).toString(),
    })
    const purdue = createPurdueProvider({ baseUrl: base, fetchImpl: after.fetchImpl, navigate: () => {} })
    const who = await purdue.restore()
    expect(who).toMatchObject({ id: 'max@purdue.edu', source: 'purdue' })
    after.history.setUser(who!.id)
    expect(await after.history.storage.getItem('x')).toContain('asked before Purdue Login existed')
  })

  it('can turn password accounts off once Purdue Login is live', async () => {
    const purdueOnly = createStudentServer({ classPasswordSha256: CLASS_PASSWORD_SHA256, dbPath: ':memory:', passwordAccounts: false, quiet: true })
    await new Promise<void>((resolve) => purdueOnly.listen(0, '127.0.0.1', resolve))
    const url = `http://127.0.0.1:${(purdueOnly.address() as AddressInfo).port}`
    const res = await fetch(`${url}/auth/password/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"email":"a@purdue.edu","password":"x"}' })
    expect(res.status).toBe(403)
    await new Promise<void>((resolve) => purdueOnly.close(() => resolve()))
  })
})

describe('upgrading a database from the first version', () => {
  it('keeps accounts, passwords and chats when the old layout is opened', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ai-ta-v1-'))
    const dbPath = join(dir, 'old.sqlite')
    // The first release's layout: extra columns and a separate password_logins table.
    const salt = Buffer.alloc(16, 7)
    const hash = `scrypt:16384:8:1:${salt.toString('base64')}:${scryptSync('old-pass-123', salt, 64, { N: 16384, r: 8, p: 1 }).toString('base64')}`
    const old = new DatabaseSync(dbPath)
    old.exec(`
      CREATE TABLE students (id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, name TEXT, source TEXT NOT NULL, created_at INTEGER NOT NULL, last_seen_at INTEGER NOT NULL);
      CREATE TABLE password_logins (student_id TEXT PRIMARY KEY, hash TEXT NOT NULL, created_at INTEGER NOT NULL);
      CREATE TABLE auth_sessions (token_hash TEXT PRIMARY KEY, student_id TEXT NOT NULL, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL);
      CREATE TABLE student_history (student_id TEXT PRIMARY KEY, state_json TEXT NOT NULL, version INTEGER NOT NULL, updated_at INTEGER NOT NULL);
      CREATE TABLE chat_sessions (session_id TEXT PRIMARY KEY, student_id TEXT NOT NULL, course_id TEXT, lab_module_id TEXT, started_at INTEGER, ended_at INTEGER, solved INTEGER, turns INTEGER NOT NULL, messages_json TEXT NOT NULL, updated_at INTEGER NOT NULL);
    `)
    old.prepare("INSERT INTO students VALUES ('olga@purdue.edu', 'olga@purdue.edu', NULL, 'password', 1, 1)").run()
    old.prepare('INSERT INTO password_logins VALUES (?, ?, 1)').run('olga@purdue.edu', hash)
    old.prepare('INSERT INTO student_history VALUES (?, ?, 3, 1)').run('olga@purdue.edu', appState('s1', ['saved before the upgrade']))
    old.prepare("INSERT INTO chat_sessions VALUES ('s1', 'olga@purdue.edu', 'ece20007', 'lab01-ohms-law', 1, NULL, NULL, 1, '[]', 1)").run()
    old.close()

    const upgraded = createStudentServer({ classPasswordSha256: CLASS_PASSWORD_SHA256, dbPath, quiet: true })
    await new Promise<void>((resolve) => upgraded.listen(0, '127.0.0.1', resolve))
    const url = `http://127.0.0.1:${(upgraded.address() as AddressInfo).port}`
    const d = device()
    const auth = createServerProvider({ baseUrl: url, fetchImpl: d.fetchImpl })
    const who = await auth.signIn('olga@purdue.edu', 'old-pass-123') // the old password still works
    const history = serverHistory({ baseUrl: url, fetchImpl: d.fetchImpl, debounceMs: 5 })
    history.setUser(who.id)
    expect(await history.storage.getItem('x')).toContain('saved before the upgrade')
    expect(upgraded.db.listChatSessions('olga@purdue.edu').map((r) => r.session_id)).toEqual(['s1'])
    await new Promise<void>((resolve) => upgraded.close(() => resolve()))

    const after = new DatabaseSync(dbPath)
    const tables = after.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all().map((t) => (t as { name: string }).name)
    after.close()
    // sqlite_sequence is SQLite's own counter table for lab_session_events' AUTOINCREMENT id.
    expect(tables).toEqual(['auth_sessions', 'chat_sessions', 'courses', 'enrollments', 'lab_session_events', 'lab_sessions', 'sqlite_sequence', 'student_history', 'students'])
    rmSync(dir, { recursive: true, force: true })
  })

  it('moves each student’s one course (version 3) into their enrollments', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ai-ta-v3-'))
    const dbPath = join(dir, 'v3.sqlite')
    const first = createStudentServer({ classPasswordSha256: CLASS_PASSWORD_SHA256, dbPath, quiet: true })
    await new Promise<void>((resolve) => first.listen(0, '127.0.0.1', resolve))
    const firstUrl = `http://127.0.0.1:${(first.address() as AddressInfo).port}`
    await createServerProvider({ baseUrl: firstUrl, fetchImpl: device().fetchImpl }).createAccount({ email: 'vic@purdue.edu', classPassword: CLASS_PASSWORD, password: 'vic-pass-11' })
    await new Promise<void>((resolve) => first.close(() => resolve()))

    // Turn it back into a version 3 file: no enrollments, the course on the student row.
    const v3 = new DatabaseSync(dbPath)
    v3.exec("DROP TABLE enrollments; UPDATE students SET course_id = 'ece20007' WHERE id = 'vic@purdue.edu'; PRAGMA user_version = 3")
    v3.close()

    const upgraded = createStudentServer({ classPasswordSha256: CLASS_PASSWORD_SHA256, dbPath, quiet: true })
    await new Promise<void>((resolve) => upgraded.listen(0, '127.0.0.1', resolve))
    const url = `http://127.0.0.1:${(upgraded.address() as AddressInfo).port}`
    const who = await createServerProvider({ baseUrl: url, fetchImpl: device().fetchImpl }).signIn('vic@purdue.edu', 'vic-pass-11')
    expect(who.courseIds).toEqual(['ece20007'])
    await new Promise<void>((resolve) => upgraded.close(() => resolve()))
    rmSync(dir, { recursive: true, force: true })
  })
})

describe('sign-up retry limits', () => {
  async function withServer(options: { trustProxy?: boolean }, run: (register: (email: string, classPassword: string, from?: string) => Promise<number>) => Promise<void>) {
    const s = createStudentServer({ classPasswordSha256: CLASS_PASSWORD_SHA256, dbPath: ':memory:', quiet: true, ...options })
    await new Promise<void>((resolve) => s.listen(0, '127.0.0.1', resolve))
    const url = `http://127.0.0.1:${(s.address() as AddressInfo).port}/auth/password/register`
    const register = async (email: string, classPassword: string, from?: string) =>
      (
        await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...(from ? { 'X-Forwarded-For': from } : {}) },
          body: JSON.stringify({ email, classPassword, password: 'long-enough-1' }),
        })
      ).status
    try {
      await run(register)
    } finally {
      await new Promise<void>((resolve) => s.close(() => resolve()))
    }
  }

  it("one student's wrong class passwords don't block anyone else's sign-up", async () => {
    await withServer({}, async (register) => {
      for (let i = 0; i < 8; i++) expect(await register('pat@purdue.edu', 'wrong')).toBe(400)
      expect(await register('pat@purdue.edu', CLASS_PASSWORD)).toBe(429)
      expect(await register('quinn@purdue.edu', CLASS_PASSWORD)).toBe(201)
    })
  })

  it('caps guesses from one address across many emails', async () => {
    await withServer({}, async (register) => {
      for (let i = 0; i < 30; i++) await register(`guess${i}@purdue.edu`, 'wrong')
      expect(await register('ruth@purdue.edu', CLASS_PASSWORD)).toBe(429)
    })
  })

  it('behind a proxy (TRUST_PROXY), limits follow the forwarded address', async () => {
    await withServer({ trustProxy: true }, async (register) => {
      for (let i = 0; i < 30; i++) await register(`guess${i}@purdue.edu`, 'wrong', '10.0.0.1')
      expect(await register('sam@purdue.edu', CLASS_PASSWORD, '10.0.0.1')).toBe(429)
      expect(await register('sam@purdue.edu', CLASS_PASSWORD, '10.0.0.2')).toBe(201)
    })
  })
})

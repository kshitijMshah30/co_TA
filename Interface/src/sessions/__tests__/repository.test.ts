/**
 * Lab sessions in both stores: the browser one with a stand-in localStorage and clock, and the
 * server one end to end over real HTTP against server/student-server.mjs with an in-memory
 * database. Each `device()` is a separate browser with its own sign-in cookie.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { AddressInfo } from 'node:net'
import { createHash } from 'node:crypto'
import { createStudentServer } from '../../../server/student-server.mjs'
import { browserLabSessions, cleanEvent, LAB_SESSIONS_KEY, serverLabSessions } from '../repository'
import { MAX_QUESTION_CHARS, type SessionEventInput } from '../types'

const question = (text: string, extra: Partial<SessionEventInput> = {}): SessionEventInput => ({ kind: 'question', labModuleId: 'lab01-ohms-law', labStep: '', question: text, ...extra })

describe('cleanEvent', () => {
  it('keeps known fields and drops the rest', () => {
    expect(cleanEvent({ ...question('hi'), studentId: 'alice@purdue.edu', responseType: 'nonsense', safetyLevel: 'danger' })).toEqual({
      kind: 'question',
      labModuleId: 'lab01-ohms-law',
      labStep: '',
      question: 'hi',
      safetyLevel: 'danger',
    })
  })
  it('cuts long questions and refuses empty ones or unknown kinds', () => {
    expect(cleanEvent(question('x'.repeat(MAX_QUESTION_CHARS + 50)))?.question).toHaveLength(MAX_QUESTION_CHARS)
    expect(cleanEvent(question('   '))).toBeNull()
    expect(cleanEvent({ kind: 'delete', labModuleId: 'x' })).toBeNull()
    expect(cleanEvent(null)).toBeNull()
  })
})

describe('browser lab sessions', () => {
  const setup = () => {
    const store = new Map<string, string>()
    let t = Date.UTC(2026, 9, 28, 18, 30)
    const backing = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) }
    const clock = { tick: (min: number) => (t += min * 60_000) }
    return { store, clock, repo: browserLabSessions(() => backing, () => t) }
  }

  it('runs a session start to finish and keeps students unnamed', async () => {
    const { repo, store } = setup()
    const s = await repo.start('ece20007', 'lab01-ohms-law', 110)
    expect(await repo.live('ece20007')).toEqual(s)
    expect(await repo.live('phys15200')).toBeNull()
    await repo.record(s.id, 'student_alice', question('DMM reads 0 mA'))
    await repo.record(s.id, 'student_alice', { kind: 'solved', labModuleId: 'lab01-ohms-law', labStep: '' })
    await repo.record(s.id, 'student_bob', question('supply shows CC'))
    const [listed] = await repo.list('ece20007')
    expect(listed).toMatchObject({ questions: 2, participants: 2 })
    const { events } = await repo.events(s.id)
    expect(events.map((e) => e.participant)[0]).toMatch(/^[0-9a-f]{16}$/)
    expect(store.get(LAB_SESSIONS_KEY)).not.toContain('student_alice')
    await repo.end(s.id)
    expect(await repo.live('ece20007')).toBeNull()
  })

  it('allows one live session per course and checks the length', async () => {
    const { repo } = setup()
    await expect(repo.start('ece20007', 'lab01-ohms-law', 2)).rejects.toThrow(/between/)
    await repo.start('ece20007', 'lab01-ohms-law', 60)
    await expect(repo.start('ece20007', 'lab02-dividers', 60)).rejects.toThrow(/already has a live session/)
    await expect(repo.start('phys15200', 'lab-a', 60)).resolves.toBeTruthy()
  })

  it('stops taking questions at the planned end, even if nobody ends it', async () => {
    const { repo, clock } = setup()
    const s = await repo.start('ece20007', 'lab01-ohms-law', 30)
    clock.tick(31)
    await repo.record(s.id, 'student_alice', question('late question'))
    expect((await repo.events(s.id)).events).toHaveLength(0)
    expect(await repo.live('ece20007')).toBeNull()
    // and a new one can start
    await expect(repo.start('ece20007', 'lab01-ohms-law', 30)).resolves.toBeTruthy()
  })

  it('fetches only new events after a cursor, and never returns the salt', async () => {
    const { repo, store } = setup()
    const s = await repo.start('ece20007', 'lab01-ohms-law', 30)
    await repo.record(s.id, 'student_alice', question('one'))
    const first = await repo.events(s.id)
    await repo.record(s.id, 'student_alice', question('two'))
    expect((await repo.events(s.id, first.cursor)).events.map((e) => e.question)).toEqual(['two'])
    expect(Object.keys(first.session)).not.toContain('salt')
    expect(JSON.parse(store.get(LAB_SESSIONS_KEY)!).sessions[0].salt).toBeTruthy()
    await repo.end(s.id)
    expect(JSON.parse(store.get(LAB_SESSIONS_KEY)!).sessions[0].salt).toBe('')
  })

  it('deletes a session with its questions', async () => {
    const { repo, store } = setup()
    const s = await repo.start('ece20007', 'lab01-ohms-law', 30)
    await repo.record(s.id, 'student_alice', question('something private'))
    await repo.remove(s.id)
    expect(await repo.list('ece20007')).toEqual([])
    expect(store.get(LAB_SESSIONS_KEY)).not.toContain('something private')
  })
})

describe('server lab sessions', () => {
  const CLASS_PASSWORD = 'test-class-password'
  const TA_KEY = 'test-ta-key'
  let server: ReturnType<typeof createStudentServer>
  let base = ''

  beforeAll(async () => {
    server = createStudentServer({ classPasswordSha256: createHash('sha256').update(CLASS_PASSWORD).digest('hex'), dbPath: ':memory:', taKey: TA_KEY, quiet: true })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  })
  afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())))

  /** One browser: keeps its own sign-in cookie. */
  function device() {
    let cookie = ''
    const fetchImpl = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const headers = new Headers(init.headers)
      if (cookie) headers.set('Cookie', cookie)
      const res = await fetch(input, { ...init, headers })
      const set = res.headers.get('set-cookie')
      if (set) cookie = set.split(';')[0]
      return res
    }) as typeof fetch
    return { fetchImpl, repo: serverLabSessions({ baseUrl: base, fetchImpl }) }
  }
  async function student(email: string, classPassword = CLASS_PASSWORD) {
    const d = device()
    const res = await d.fetchImpl(`${base}/auth/password/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, classPassword, password: 'long-enough-pw' }) })
    expect(res.status).toBe(201)
    return d
  }
  const ta = (key = TA_KEY) => serverLabSessions({ baseUrl: base, taKey: () => key })

  it('a TA starts a session, students in the course add questions, the TA sees them without names', async () => {
    const alice = await student('alice@purdue.edu')
    const bob = await student('bob@purdue.edu')
    const s = await ta().start('ece20007', 'lab01-ohms-law', 110)
    expect(s).not.toHaveProperty('salt')

    const live = await alice.repo.live('ece20007')
    expect(live?.id).toBe(s.id)
    await alice.repo.record(s.id, 'ignored', question('DMM reads 0 mA', { responseType: 'hint' }))
    await alice.repo.record(s.id, 'ignored', question('still 0 mA'))
    await bob.repo.record(s.id, 'ignored', question('resistor smells hot', { responseType: 'safety_warning', safetyLevel: 'danger', needsTa: true }))

    const [listed] = await ta().list('ece20007')
    expect(listed).toMatchObject({ id: s.id, questions: 3, participants: 2 })
    const { events } = await ta().events(s.id)
    expect(events).toHaveLength(3)
    expect(events[2]).toMatchObject({ question: 'resistor smells hot', responseType: 'safety_warning', safetyLevel: 'danger', needsTa: true })
    // Same student = same id inside this session; never the email.
    expect(events[0].participant).toBe(events[1].participant)
    expect(events[0].participant).not.toBe(events[2].participant)
    expect(JSON.stringify(events)).not.toMatch(/purdue|alice|bob/)

    const ended = await ta().end(s.id)
    expect(ended.endedAt).not.toBeNull()
    expect(await alice.repo.live('ece20007')).toBeNull()
    await expect(alice.repo.record(s.id, 'ignored', question('too late'))).rejects.toThrow(/ended/)
  })

  it('needs the TA key for everything but the student side', async () => {
    await expect(ta('wrong').start('ece20007', 'lab01-ohms-law', 60)).rejects.toMatchObject({ field: 'taKey' })
    await expect(ta('').list('ece20007')).rejects.toMatchObject({ field: 'taKey' })
    const s = await ta().start('ece20007', 'lab01-ohms-law', 60)
    const alice = device()
    await alice.fetchImpl(`${base}/auth/password/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'alice@purdue.edu', password: 'long-enough-pw' }) })
    // A signed-in student still can't read the questions, end it or delete it.
    for (const [method, path] of [
      ['GET', `/api/lab-sessions/${s.id}/events`],
      ['POST', `/api/lab-sessions/${s.id}/end`],
      ['DELETE', `/api/lab-sessions/${s.id}`],
      ['GET', '/api/lab-sessions?courseId=ece20007'],
    ]) {
      const res = await alice.fetchImpl(`${base}${path}`, { method, headers: { 'Content-Type': 'application/json' }, body: method === 'POST' ? '{}' : undefined })
      // No X-TA-Key header: counted as a wrong key.
      expect(res.status, `${method} ${path}`).toBe(401)
    }
    await ta().end(s.id)
  })

  it('keeps students out of other courses’ sessions, and signed-out visitors out of all of them', async () => {
    const taRepo = ta()
    const courseRes = await fetch(`${base}/api/courses/phys15200`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'X-TA-Key': TA_KEY },
      body: JSON.stringify({ profile: { id: 'phys15200', code: 'PHYS 15200', title: '', tools: {}, starterQuestions: [], labs: [], board: null }, classPassword: 'physics-pw' }),
    })
    expect(courseRes.status).toBe(200)
    const s = await taRepo.start('phys15200', 'lab-a', 60)
    const carol = await student('carol@purdue.edu') // ECE only
    expect(await carol.repo.live('phys15200')).toBeNull()
    await expect(carol.repo.record(s.id, 'x', question('let me in'))).rejects.toThrow(/no such lab session/)
    await expect(device().repo.live('phys15200')).rejects.toThrow(/not signed in/)
    expect((await taRepo.events(s.id)).events).toHaveLength(0)
    await taRepo.remove(s.id)
    await expect(taRepo.events(s.id)).rejects.toThrow(/no such lab session/)
  })

  it('refuses a second live session, bad lengths, unknown courses and junk events', async () => {
    const s = await ta().start('ece20007', 'lab01-ohms-law', 60)
    await expect(ta().start('ece20007', 'lab02', 60)).rejects.toThrow(/already has a live session/)
    await expect(ta().start('ece20007', 'lab01', 1)).rejects.toThrow(/between/)
    await expect(ta().start('nope00', 'lab01', 60)).rejects.toThrow(/exists/)
    const dave = await student('dave@purdue.edu')
    for (const body of ['null', '{"kind":"question","labModuleId":"lab01"}', '{"kind":"drop table"}']) {
      const res = await dave.fetchImpl(`${base}/api/lab-sessions/${s.id}/events`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body })
      expect(res.status, body).toBe(400)
    }
    const bad = await dave.fetchImpl(`${base}/api/lab-sessions/..%2Fcourses/events`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
    expect(bad.status).toBe(404)
    await ta().end(s.id)
  })

  it('doesn’t let requests without a key lock the TA out (a whole lab shares one address)', async () => {
    const mallory = await student('mallory@purdue.edu')
    for (let i = 0; i < 12; i++) expect((await mallory.fetchImpl(`${base}/api/lab-sessions?courseId=ece20007`)).status).toBe(401)
    await expect(ta().list('ece20007')).resolves.toBeInstanceOf(Array)
  })

  it('lets a TA with the key check for a live session, and answers bad addresses with 404', async () => {
    const s = await ta().start('ece20007', 'lab01-ohms-law', 30)
    expect(await ta().live('ece20007')).toMatchObject({ id: s.id })
    expect((await fetch(`${base}/api/lab-sessions/%E0%A4%A`, { headers: { 'X-TA-Key': TA_KEY } })).status).toBe(404)
    expect((await fetch(`${base}/api/courses/%E0%A4%A`)).status).toBe(400)
    await ta().end(s.id)
  })

  it('sends only new events after a cursor, and forgets the salt once a session ends', async () => {
    const s = await ta().start('ece20007', 'lab01-ohms-law', 30)
    const fay = await student('fay@purdue.edu')
    await fay.repo.record(s.id, 'x', question('first'))
    const first = await ta().events(s.id)
    expect(first.events.map((e) => e.question)).toEqual(['first'])
    await fay.repo.record(s.id, 'x', question('second'))
    const next = await ta().events(s.id, first.cursor)
    expect(next.events.map((e) => e.question)).toEqual(['second'])
    expect((await ta().events(s.id, next.cursor)).events).toEqual([])
    const db = (server as unknown as { db: { getLabSession(id: string): { salt: string } } }).db
    expect(db.getLabSession(s.id).salt).toMatch(/^[0-9a-f]{32}$/)
    await ta().end(s.id)
    expect(db.getLabSession(s.id).salt).toBe('')
  })

  it('caps how much one student can add to a session', async () => {
    const s = await ta().start('ece20007', 'lab01-ohms-law', 60)
    const erin = await student('erin@purdue.edu')
    const send = () => erin.fetchImpl(`${base}/api/lab-sessions/${s.id}/events`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(question('spam')) })
    for (let i = 0; i < 300; i++) expect((await send()).status).toBe(204)
    expect((await send()).status).toBe(429)
    await ta().end(s.id)
  }, 20_000)
})

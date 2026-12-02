/**
 * Courses on the student server, over real HTTP: a TA sets a course up with the TA key, and the
 * class password a student signs up with decides the course their account (and every device) gets.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { AddressInfo } from 'node:net'
import { createHash } from 'node:crypto'
import { createStudentServer, TEST_TA_ACCOUNT } from '../../../server/student-server.mjs'
import { createTASession } from '../../auth/taSession'
import { createServerProvider } from '../../auth/serverProvider'
import { serverCourses } from '../repository'
import { newCourse } from '../profile'

const ECE_PASSWORD = 'test-class-password'
const TA_KEY = 'test-ta-key'

let server: ReturnType<typeof createStudentServer>
let base = ''

beforeAll(async () => {
  server = createStudentServer({ classPasswordSha256: createHash('sha256').update(ECE_PASSWORD).digest('hex'), dbPath: ':memory:', taKey: TA_KEY, quiet: true })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})
afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())))

/** One browser: its own cookie jar. */
function device() {
  let cookie = ''
  const fetchImpl = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const headers = new Headers(init.headers)
    if (cookie) headers.set('Cookie', cookie)
    const res = await fetch(input, { ...init, headers })
    const set = res.headers.get('set-cookie')
    if (set) cookie = /Max-Age=0/.test(set) ? '' : set.split(';')[0]
    return res
  }) as typeof fetch
  return { fetchImpl, auth: createServerProvider({ baseUrl: base, fetchImpl }) }
}

const repo = (key = TA_KEY) => serverCourses({ baseUrl: base, taKey: () => key })

describe('courses on the student server', () => {
  it('starts with ECE 20007, password set, and never sends the hash', async () => {
    const courses = await repo().list()
    expect(courses.map((c) => c.id)).toEqual(['ece20007'])
    expect(courses[0].classPasswordSet).toBe(true)
    const raw = await (await fetch(`${base}/api/courses`)).text()
    expect(raw).not.toMatch(/[0-9a-f]{64}/)
  })

  it('only lets someone with the TA key change a course', async () => {
    const course = newCourse('PHYS 15200', 'Mechanics Lab', ['ece20007'])
    await expect(repo('wrong-key').save(course)).rejects.toMatchObject({ field: 'taKey' })
    await expect(repo().remove('ece20007')).rejects.toThrow(/can’t be deleted/)
  })

  it('puts a student in the course their class password opens, on every device', async () => {
    const saved = await repo().save({ ...newCourse('PHYS 15200', 'Mechanics Lab', ['ece20007']), tools: { benchPhoto: false, measurements: true, resistor: false, capInductor: false, board: false, memory: false } }, { classPassword: 'pendulum-42' })
    expect(saved.classPasswordSet).toBe(true)

    const laptop = device()
    const pat = await laptop.auth.createAccount({ email: 'pat@purdue.edu', classPassword: 'pendulum-42', password: 'pat-pass-11' })
    expect(pat.courseIds).toEqual(['phys15200'])
    const phone = device()
    expect((await phone.auth.signIn('pat@purdue.edu', 'pat-pass-11')).courseIds).toEqual(['phys15200'])
    expect((await phone.auth.restore())?.courseIds).toEqual(['phys15200'])

    const ece = await device().auth.createAccount({ email: 'eli@purdue.edu', classPassword: ECE_PASSWORD, password: 'eli-pass-11' })
    expect(ece.courseIds).toEqual(['ece20007'])
    await expect(device().auth.createAccount({ email: 'zed@purdue.edu', classPassword: 'not-a-course', password: 'zed-pass-11' })).rejects.toMatchObject({ field: 'classPassword' })

    // What the TA turned off reaches students through the course list.
    expect((await repo().list()).find((c) => c.id === 'phys15200')?.tools.resistor).toBe(false)
  })

  it('lets one account join several courses, on every device', async () => {
    const laptop = device()
    await laptop.auth.createAccount({ email: 'kim@purdue.edu', classPassword: ECE_PASSWORD, password: 'kim-pass-11' })
    await expect(laptop.auth.joinCourse('not-a-course')).rejects.toMatchObject({ field: 'classPassword' })
    const joined = await laptop.auth.joinCourse('pendulum-42')
    expect(joined).toMatchObject({ courseId: 'phys15200', already: false, user: { courseIds: ['ece20007', 'phys15200'] } })
    expect((await laptop.auth.joinCourse('pendulum-42')).already).toBe(true)
    // The other device sees both courses, with no second sign-up.
    expect((await device().auth.signIn('kim@purdue.edu', 'kim-pass-11')).courseIds).toEqual(['ece20007', 'phys15200'])
    // Signed out: nothing to join.
    await expect(device().auth.joinCourse('pendulum-42')).rejects.toThrow(/Sign in first/)
  })

  it('drops a deleted course from students’ lists', async () => {
    await repo().save(newCourse('CHM 11500', '', ['ece20007']), { classPassword: 'titration-7' })
    const b = device()
    await b.auth.createAccount({ email: 'lee@purdue.edu', classPassword: 'titration-7', password: 'lee-pass-11' })
    await b.auth.joinCourse(ECE_PASSWORD)
    await repo().remove('chm11500')
    expect((await b.auth.restore())?.courseIds).toEqual(['ece20007'])
  })

  it('refuses a class password another course already uses', async () => {
    await expect(repo().save(newCourse('CHM 11500', '', ['ece20007']), { classPassword: 'pendulum-42' })).rejects.toMatchObject({ field: 'classPassword' })
  })
})

describe('TEST TA sign-in (npm run server:test-ta)', () => {
  let taServer: ReturnType<typeof createStudentServer>
  let taBase = ''
  beforeAll(async () => {
    // No TA key at all: the TA cookie is the only way to change courses here.
    taServer = createStudentServer({ classPasswordSha256: createHash('sha256').update(ECE_PASSWORD).digest('hex'), dbPath: ':memory:', testTa: true, quiet: true })
    await new Promise<void>((resolve) => taServer.listen(0, '127.0.0.1', resolve))
    taBase = `http://127.0.0.1:${(taServer.address() as AddressInfo).port}`
  })
  afterAll(() => new Promise<void>((resolve) => taServer.close(() => resolve())))

  /** A browser with its own cookies, pointed at the TA server. */
  function taBrowser() {
    let cookie = ''
    const fetchImpl = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const headers = new Headers(init.headers)
      if (cookie) headers.set('Cookie', cookie)
      const res = await fetch(input, { ...init, headers })
      const set = res.headers.get('set-cookie')
      if (set) cookie = /Max-Age=0/.test(set) ? '' : set.split(';')[0]
      return res
    }) as typeof fetch
    return {
      ta: createTASession({ baseUrl: taBase, fetchImpl }),
      courses: serverCourses({ baseUrl: taBase, fetchImpl }),
      auth: createServerProvider({ baseUrl: taBase, fetchImpl }),
    }
  }

  it('signs the test TA in, lets them set up a course, and a student joins it', async () => {
    const b = taBrowser()
    await expect(b.ta.signIn(TEST_TA_ACCOUNT.email, 'wrong-password')).rejects.toMatchObject({ field: 'password' })
    await expect(b.ta.signIn('someone@purdue.edu', TEST_TA_ACCOUNT.password)).rejects.toMatchObject({ field: 'email' })
    expect(await b.ta.restore()).toBeNull()
    await expect(b.courses.save(newCourse('PHYS 15200', '', ['ece20007']))).rejects.toMatchObject({ field: 'taKey' })

    expect(await b.ta.signIn(TEST_TA_ACCOUNT.email, TEST_TA_ACCOUNT.password)).toBe(TEST_TA_ACCOUNT.email)
    expect(await b.ta.restore()).toBe(TEST_TA_ACCOUNT.email)
    await b.courses.save(newCourse('PHYS 15200', 'Mechanics Lab', ['ece20007']), { classPassword: 'pendulum-42' })

    const student = await taBrowser().auth.createAccount({ email: 'pat@purdue.edu', classPassword: 'pendulum-42', password: 'pat-pass-11' })
    expect(student.courseIds).toEqual(['phys15200'])

    await b.ta.signOut()
    expect(await b.ta.restore()).toBeNull()
    await expect(b.courses.save(newCourse('CHM 11500', '', ['ece20007']))).rejects.toMatchObject({ field: 'taKey' })
  })

  it('a student session cannot change courses', async () => {
    const b = taBrowser()
    await b.auth.createAccount({ email: 'sam@purdue.edu', classPassword: ECE_PASSWORD, password: 'sam-pass-11' })
    await expect(b.courses.save(newCourse('CHM 11500', '', ['ece20007']))).rejects.toMatchObject({ field: 'taKey' })
  })

  it('is off unless the server turns it on', async () => {
    const res = await fetch(`${base}/auth/ta/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(TEST_TA_ACCOUNT) })
    expect(res.status).toBe(501)
  })
})

describe('limits on the TA key and AI manual reading', () => {
  let limited: ReturnType<typeof createStudentServer>
  let limitedBase = ''
  let aiCalls = 0
  beforeAll(async () => {
    limited = createStudentServer({
      classPasswordSha256: createHash('sha256').update(ECE_PASSWORD).digest('hex'),
      dbPath: ':memory:',
      taKey: TA_KEY,
      quiet: true,
      labAiPerHour: 2,
      labAiMaxChars: 50,
      extractLab: async () => {
        aiCalls++
        return { label: 'Lab 1', steps: [], objectives: [], equipment: [], keyConcepts: [], starterQuestions: [] }
      },
    })
    await new Promise<void>((resolve) => limited.listen(0, '127.0.0.1', resolve))
    limitedBase = `http://127.0.0.1:${(limited.address() as AddressInfo).port}`
  })
  afterAll(() => new Promise<void>((resolve) => limited.close(() => resolve())))

  const extract = (text: string) =>
    fetch(`${limitedBase}/api/labs/extract`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-TA-Key': TA_KEY }, body: JSON.stringify({ fileName: 'lab.md', text }) })

  it('caps AI reads per hour and refuses manuals over the length limit, without calling the AI', async () => {
    expect((await extract('x'.repeat(51))).status).toBe(413)
    expect(aiCalls).toBe(0)
    expect((await extract('Lab 1 · Ohm’s law')).status).toBe(200)
    expect((await extract('Lab 2 · Kirchhoff')).status).toBe(200)
    const third = await extract('Lab 3 · Thevenin')
    expect(third.status).toBe(429)
    expect(await third.json()).toMatchObject({ field: 'ai' })
    expect(aiCalls).toBe(2)
  })

  it('answers 400, not 500, when a JSON body isn’t an object', async () => {
    for (const body of ['null', '[]', '7']) {
      const res = await fetch(`${limitedBase}/api/labs/extract`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-TA-Key': TA_KEY }, body })
      expect(res.status, body).toBe(400)
    }
  })

  it('locks an address out after 8 wrong TA keys, even if the next key is right', async () => {
    const del = (key: string) => fetch(`${limitedBase}/api/courses/phys15200`, { method: 'DELETE', headers: { 'X-TA-Key': key } })
    for (let i = 0; i < 8; i++) expect((await del(`guess-${i}`)).status).toBe(401)
    const locked = await del(TA_KEY)
    expect(locked.status).toBe(429)
    expect(await locked.json()).toMatchObject({ field: 'taKey' })
  })

  it('refuses to run the test TA on an https server', () => {
    expect(() => createStudentServer({ dbPath: ':memory:', quiet: true, testTa: true, cookieSecure: true })).toThrow(/TEST_TA/)
  })
})

describe('AI pinout reading limits', () => {
  const boards: Array<ReturnType<typeof createStudentServer>> = []
  let boardCalls = 0
  const fakeBoard = async () => {
    boardCalls++
    return { board: { name: 'Board', headers: [] }, problems: [] }
  }
  async function start(opts: Record<string, unknown>) {
    const s = createStudentServer({ dbPath: ':memory:', taKey: TA_KEY, quiet: true, extractBoard: fakeBoard, extractLab: async () => ({ label: 'Lab', steps: [], objectives: [], equipment: [], keyConcepts: [], starterQuestions: [] }), ...opts })
    boards.push(s)
    await new Promise<void>((resolve) => s.listen(0, '127.0.0.1', resolve))
    return `http://127.0.0.1:${(s.address() as AddressInfo).port}`
  }
  afterAll(() => Promise.all(boards.map((s) => new Promise<void>((resolve) => s.close(() => resolve())))))

  const post = (url: string, path: string, body: object, key = TA_KEY) =>
    fetch(`${url}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-TA-Key': key }, body: JSON.stringify(body) })
  const text = { fileName: 'pins.txt', mediaType: 'text/plain', text: 'GPIO2 ADC' }

  it('is off unless the server turns it on, and still checks the TA key first', async () => {
    const url = await start({})
    expect((await post(url, '/api/boards/extract', text, 'wrong')).status).toBe(401)
    const off = await post(url, '/api/boards/extract', text)
    expect(off.status).toBe(501)
    expect(boardCalls).toBe(0)
  })

  it('has its own hourly budget, so pinouts can’t use up lab-manual reading', async () => {
    boardCalls = 0
    const url = await start({ boardAi: true, boardAiPerHour: 1, labAiPerHour: 1 })
    expect((await post(url, '/api/boards/extract', text)).status).toBe(200)
    expect((await post(url, '/api/boards/extract', text)).status).toBe(429)
    expect(boardCalls).toBe(1)
    expect((await post(url, '/api/labs/extract', { fileName: 'lab.md', text: 'Lab 1' })).status).toBe(200)
  })

  it('refuses pictures over 5 MB and PDFs over 100 pages without calling the AI', async () => {
    boardCalls = 0
    const url = await start({ boardAi: true, boardAiPerHour: 10 })
    const bigImage = Buffer.alloc(5 * 1024 * 1024 + 10, 1).toString('base64')
    expect((await post(url, '/api/boards/extract', { fileName: 'pins.png', mediaType: 'image/png', data: bigImage })).status).toBe(413)
    const longPdf = Buffer.from(`%PDF-1.4\n${'<< /Type /Page >>\n'.repeat(101)}<< /Type /Pages >>`).toString('base64')
    expect((await post(url, '/api/boards/extract', { fileName: 'datasheet.pdf', mediaType: 'application/pdf', data: longPdf })).status).toBe(413)
    expect(boardCalls).toBe(0)
    const shortPdf = Buffer.from(`%PDF-1.4\n${'<< /Type /Page >>\n'.repeat(3)}`).toString('base64')
    expect((await post(url, '/api/boards/extract', { fileName: 'pinout.pdf', mediaType: 'application/pdf', data: shortPdf })).status).toBe(200)
  })
})

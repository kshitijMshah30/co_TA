/**
 * Intelligence API v0.1 end to end over real HTTP:
 *   direct  AskV1Client -> stub /v1/ask
 *   relay   AskV1Client -> student server /api/ai-ta/ask (sign-in, checks, service token) -> stub /v1/ask
 * The stub mirrors their api.py: same validation, same emergency pre-check, same fixed replies.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { AddressInfo } from 'node:net'
import { createHash } from 'node:crypto'
import { createServer as createStub } from '../../../server/intelligence-stub.mjs'
import { createStudentServer } from '../../../server/student-server.mjs'
import { AskV1Client, ASK_RELAY_PATH } from '../askV1Client'
import type { StudentQueryPayload } from '../../types/api'

const CLASS_PASSWORD = 'test-class-password'
const listen = async <T extends import('node:http').Server>(s: T) => {
  await new Promise<void>((resolve) => s.listen(0, '127.0.0.1', resolve))
  return `http://127.0.0.1:${(s.address() as AddressInfo).port}`
}

let stub: ReturnType<typeof createStub>
let stubUrl = ''
/** Every request the stub received, as the relay forwarded it. */
const seen: Array<{ path: string; auth: string | undefined; body: string }> = []

beforeAll(async () => {
  process.env.QUIET = '1'
  stub = createStub()
  // Record what reaches "Intelligence" before the stub handles it.
  stub.prependListener('request', (req) => {
    let body = ''
    req.on('data', (c) => (body += c))
    req.on('end', () => seen.push({ path: req.url ?? '', auth: req.headers.authorization, body }))
  })
  stubUrl = await listen(stub)
})
afterAll(() => new Promise<void>((resolve) => stub.close(() => resolve())))

const payload = (query: string, extra: Partial<StudentQueryPayload> = {}): StudentQueryPayload => ({
  studentId: 'student_test',
  sessionId: 'session_v1',
  courseId: 'ece20007',
  labModuleId: 'lab01-ohms-law',
  labStep: 'ohms_law_sweep',
  query,
  history: [],
  ...extra,
})

describe('AskV1Client direct to /v1/ask', () => {
  it('gets a Socratic hint and streams it as one chunk', async () => {
    const client = new AskV1Client({ baseUrl: stubUrl })
    const chunks: string[] = []
    const r = await client.ask(payload('Why does my DMM read 0 mA?'), { onChunk: (t) => chunks.push(t) })
    expect(r.responseType).toBe('hint')
    expect(r.hintContent).toContain('(p. 3)')
    expect(chunks.join('')).toBe(r.hintContent)
    expect(r.responseId).toMatch(/^[0-9a-f-]{36}$/)
    expect(r.sources?.[0].pageStart).toBe(3)
  })

  it('emergency -> safety banner', async () => {
    const r = await new AskV1Client({ baseUrl: stubUrl }).ask(payload('I saw a spark and smoke'), { onChunk: () => {} })
    expect(r).toMatchObject({ responseType: 'safety_warning', safetyLevel: 'danger', needsTa: true })
  })

  it('nothing in the manual -> out of scope -> Ask a TA', async () => {
    const r = await new AskV1Client({ baseUrl: stubUrl }).ask(payload('What is the weather tomorrow?'), { onChunk: () => {} })
    expect(r).toMatchObject({ responseType: 'escalate_to_ta', needsTa: true, outOfScope: true })
  })

  it('answers "General question" and uploaded labs locally, without a request', async () => {
    const before = seen.length
    const client = new AskV1Client({ baseUrl: stubUrl })
    expect((await client.ask(payload('hi', { labModuleId: 'custom-upload-x' }), { onChunk: () => {} })).needsTa).toBe(true)
    expect((await client.ask(payload('look', { analysisRequest: true }), { onChunk: () => {} })).hintContent).toMatch(/can’t look at photos/)
    expect(seen.length).toBe(before)
  })

  it('turns their 503 into the friendly fallback the contract asks for', async () => {
    const client = new AskV1Client({ baseUrl: stubUrl, fetchImpl: (u, i) => fetch(u, { ...i, headers: { ...(i?.headers as Record<string, string>), 'X-Stub-Status': '503' } }) })
    await expect(client.ask(payload('hello'), { onChunk: () => {} })).rejects.toThrow(/co_TA is having trouble/)
  })

  it('explains an unreachable backend', async () => {
    await expect(new AskV1Client({ baseUrl: 'http://127.0.0.1:9' }).ask(payload('hello'), { onChunk: () => {} })).rejects.toThrow(/Could not reach/)
  })

  it('honours Stop', async () => {
    const ctl = new AbortController()
    ctl.abort()
    await expect(new AskV1Client({ baseUrl: stubUrl }).ask(payload('hello'), { onChunk: () => {}, signal: ctl.signal })).rejects.toThrow(/abort/i)
  })
})

describe('relay: student server /api/ai-ta/ask -> Intelligence /v1/ask', () => {
  let server: ReturnType<typeof createStudentServer>
  let base = ''
  let cookie = ''
  const relayClient = (c = cookie) =>
    new AskV1Client({
      baseUrl: base,
      path: ASK_RELAY_PATH,
      withCredentials: true,
      fetchImpl: (u, i) => fetch(u, { ...i, headers: { ...(i?.headers as Record<string, string>), ...(c ? { Cookie: c } : {}) } }),
    })

  beforeAll(async () => {
    server = createStudentServer({
      dbPath: ':memory:',
      quiet: true,
      classPasswordSha256: createHash('sha256').update(CLASS_PASSWORD).digest('hex'),
      intelligenceUrl: stubUrl,
      intelligenceToken: 'svc-token-123',
      askPerMinute: 5,
    })
    base = await listen(server)
    const res = await fetch(`${base}/auth/password/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'alice@purdue.edu', classPassword: CLASS_PASSWORD, password: 'alice-password-1' }),
    })
    expect(res.status).toBe(201)
    cookie = (res.headers.get('set-cookie') ?? '').split(';')[0]
  })
  afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())))

  it('turns away a browser that is not signed in', async () => {
    await expect(relayClient('').ask(payload('hello'), { onChunk: () => {} })).rejects.toThrow(/Sign in again/)
  })

  it('forwards a signed-in question with the service token, and only the contract fields', async () => {
    seen.length = 0
    const r = await relayClient().ask(payload('Why does my DMM read 0 mA?', { history: [{ role: 'student', content: 'hi' }, { role: 'ta', content: 'What are you measuring?' }] }), { onChunk: () => {} })
    expect(r.responseType).toBe('hint')
    const hit = seen.find((s) => s.path === '/v1/ask')
    expect(hit?.auth).toBe('Bearer svc-token-123')
    const body = JSON.parse(hit?.body ?? '{}')
    expect(Object.keys(body).sort()).toEqual(['history', 'lab_id', 'message', 'session_id'])
    expect(body.history).toEqual([{ role: 'user', content: 'hi' }, { role: 'assistant', content: 'What are you measuring?' }])
  })

  it('strips anything extra a browser adds before it leaves the server', async () => {
    seen.length = 0
    const res = await fetch(`${base}/api/ai-ta/ask`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ lab_id: 'lab_1', message: 'hi there', student_id: 'alice', image_url: 'data:x', history: [{ role: 'user', content: 'a', extra: 1 }] }),
    })
    expect(res.status).toBe(200)
    const body = JSON.parse(seen.find((s) => s.path === '/v1/ask')?.body ?? '{}')
    expect(body).toEqual({ lab_id: 'lab_1', message: 'hi there', history: [{ role: 'user', content: 'a' }] })
  })

  it('rejects a bad question itself (422) without calling Intelligence', async () => {
    seen.length = 0
    for (const bad of [{ lab_id: 'custom_rc', message: 'hi' }, { lab_id: 'lab_1', message: '' }, { lab_id: 'lab_1', message: 'hi', history: [{ role: 'ta', content: 'x' }] }]) {
      const res = await fetch(`${base}/api/ai-ta/ask`, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: JSON.stringify(bad) })
      expect(res.status).toBe(422)
    }
    expect(seen.filter((s) => s.path === '/v1/ask')).toHaveLength(0)
  })

  it('hides their 503 detail from students', async () => {
    const s = createStudentServer({ dbPath: ':memory:', quiet: true, intelligenceUrl: stubUrl, taKey: 'k', fetchImpl: (u, i) => fetch(u, { ...i, headers: { ...(i?.headers as Record<string, string>), 'X-Stub-Status': '503' } }) })
    const b = await listen(s)
    const res = await fetch(`${b}/api/ai-ta/ask`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-TA-Key': 'k' }, body: JSON.stringify({ lab_id: 'lab_1', message: 'hi' }) })
    expect(res.status).toBe(503)
    expect(await res.json()).toEqual({ error: 'co_TA is unavailable' })
    await new Promise<void>((r) => s.close(() => r()))
  })

  it('limits how fast one student can ask', async () => {
    const statuses: number[] = []
    for (let i = 0; i < 6; i++) {
      const res = await fetch(`${base}/api/ai-ta/ask`, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: JSON.stringify({ lab_id: 'lab_1', message: `q${i}` }) })
      statuses.push(res.status)
    }
    expect(statuses).toContain(429)
  })

  it('says "not connected" (501) when no INTELLIGENCE_URL is set, and health reports it', async () => {
    const s = createStudentServer({ dbPath: ':memory:', quiet: true, intelligenceUrl: '', taKey: 'k' })
    const b = await listen(s)
    const ask = await fetch(`${b}/api/ai-ta/ask`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-TA-Key': 'k' }, body: JSON.stringify({ lab_id: 'lab_1', message: 'hi' }) })
    expect(ask.status).toBe(501)
    expect((await fetch(`${b}/api/ai-ta/health`)).status).toBe(501)
    await new Promise<void>((r) => s.close(() => r()))
  })

  it('passes their health through', async () => {
    const res = await fetch(`${base}/api/ai-ta/health`)
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ connected: true, api_version: '0.1.0' })
  })
})

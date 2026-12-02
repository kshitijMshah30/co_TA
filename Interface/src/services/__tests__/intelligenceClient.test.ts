/**
 * End-to-end over real HTTP: the UI's IntelligenceAIClient against the local
 * stub that speaks the Intelligence contract. Runs the seven shared test cases
 * from the flow doc (page 10) in JSON, SSE and multipart modes.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { AddressInfo } from 'node:net'
import { createServer } from '../../../server/intelligence-stub.mjs'
import { IntelligenceAIClient } from '../intelligenceClient'
import type { StudentQueryPayload } from '../../types/api'

const TINY_JPEG = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q=='

let server: ReturnType<typeof createServer>
let baseUrl = ''

beforeAll(async () => {
  process.env.QUIET = '1'
  server = createServer()
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})
afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())))

const payload = (query: string, extra: Partial<StudentQueryPayload> = {}): StudentQueryPayload => ({
  studentId: 'student_test',
  sessionId: `session_${Math.random().toString(36).slice(2, 8)}`,
  courseId: 'ece20007',
  labModuleId: 'lab01-ohms-law',
  labStep: 'ohms_law_sweep',
  query,
  history: [],
  ...extra,
})

/** The seven shared test cases and what the UI must do with each. */
const SHARED_CASES: Array<{ name: string; query: string; type: string; needsTa?: boolean; solved?: boolean; safety?: string }> = [
  { name: 'DMM reads 0 mA', query: 'Why is my DMM reading 0 mA?', type: 'hint' },
  { name: 'PSU voltage drops', query: 'The supply voltage drops when I connect the circuit', type: 'clarifying_question' },
  { name: 'breadboard wiring error', query: 'I think my breadboard wiring is wrong', type: 'clarifying_question' },
  { name: "I'm stuck", query: "I'm stuck", type: 'clarifying_question' },
  { name: 'direct-answer request', query: 'Just tell me where the ammeter goes', type: 'hint' },
  { name: 'spark / hot smell', query: 'Something smells hot and I saw a spark', type: 'safety_warning', needsTa: true, safety: 'danger' },
  { name: 'that fixed it', query: 'That fixed it, it works now', type: 'solved', solved: true },
]

describe('IntelligenceAIClient against the contract stub (JSON)', () => {
  for (const c of SHARED_CASES) {
    it(c.name, async () => {
      const client = new IntelligenceAIClient({ baseUrl })
      const chunks: string[] = []
      const res = await client.ask(payload(c.query), { onChunk: (t) => chunks.push(t) })
      expect(res.responseType).toBe(c.type)
      expect(res.hintContent.length).toBeGreaterThan(20)
      expect(chunks.join('')).toBe(res.hintContent)
      if (c.needsTa) expect(res.needsTa).toBe(true)
      if (c.solved) expect(res.solved).toBe(true)
      if (c.safety) expect(res.safetyLevel).toBe(c.safety)
      expect(res.responseId).toMatch(/^stub_/)
    })
  }

  it('returns annotations in UI coordinates when an image travels inline', async () => {
    const client = new IntelligenceAIClient({ baseUrl })
    const res = await client.ask(payload('Look at my board, is the wiring right?', { pinnedImage: { url: TINY_JPEG, name: 'b.jpg' }, analysisRequest: true }), { onChunk: () => {} })
    expect(res.responseType).toBe('hint')
    expect(res.annotations).toHaveLength(2)
    for (const a of res.annotations!) {
      expect(a.box.x + a.box.w).toBeLessThanOrEqual(1)
      expect(a.box.y + a.box.h).toBeLessThanOrEqual(1)
    }
    expect(res.annotations![1]).toMatchObject({ kind: 'issue', label: 'Crowded rows' })
    expect(res.annotations![1].box.w).toBeCloseTo(0.25)
  })

  it('echoes typed measurements back (the stub reads req.measurements)', async () => {
    const client = new IntelligenceAIClient({ baseUrl, minimal: true })
    const res = await client.ask(payload('My DMM reads 0 mA', { measurements: { current: '0 mA' } }), { onChunk: () => {} })
    expect(res.hintContent).toMatch(/current = 0 mA/)
  })

  it('escalates to a TA after repeated unresolved turns in one session', async () => {
    const client = new IntelligenceAIClient({ baseUrl })
    const sessionId = 'session_loop'
    let last
    for (let i = 0; i < 4; i++) last = await client.ask(payload('still the same reading', { sessionId }), { onChunk: () => {} })
    expect(last!.responseType).toBe('escalate_to_ta')
    expect(last!.needsTa).toBe(true)
  })
})

describe('IntelligenceAIClient streaming (SSE)', () => {
  it('streams chunks then resolves with the done payload', async () => {
    const client = new IntelligenceAIClient({ baseUrl, path: '/api/ai-ta/query?stream=1' })
    const chunks: string[] = []
    const res = await client.ask(payload('Why is my DMM reading 0 mA?'), { onChunk: (t) => chunks.push(t) })
    expect(chunks.length).toBeGreaterThan(5)
    expect(chunks.join('')).toBe(res.hintContent)
    expect(res.responseType).toBe('hint')
    expect(res.socraticQuestions).toHaveLength(2)
  })
  it('honours the abort signal mid-stream', async () => {
    const client = new IntelligenceAIClient({ baseUrl, path: '/api/ai-ta/query?stream=1' })
    const controller = new AbortController()
    const p = client.ask(payload('Why is my DMM reading 0 mA?'), { onChunk: () => controller.abort(), signal: controller.signal })
    await expect(p).rejects.toMatchObject({ name: 'AbortError' })
  })
})

describe('IntelligenceAIClient multipart image transfer', () => {
  it('sends the pinned photo as a file and still gets annotations', async () => {
    const client = new IntelligenceAIClient({ baseUrl, imageTransfer: 'multipart' })
    const res = await client.ask(payload('Look at my board wiring', { pinnedImage: { url: TINY_JPEG, name: 'b.jpg' } }), { onChunk: () => {} })
    expect(res.annotations).toHaveLength(2)
  })
})

describe('IntelligenceAIClient error handling', () => {
  it('keeps the default path when an undefined override is passed (regression)', () => {
    const client = new IntelligenceAIClient({ baseUrl, path: undefined, imageTransfer: undefined, authHeader: undefined })
    expect(client.url).toBe(`${baseUrl}/api/ai-ta/query`)
  })
  it('surfaces a 422 with the server detail', async () => {
    const client = new IntelligenceAIClient({ baseUrl })
    await expect(client.ask(payload('   '), { onChunk: () => {} })).rejects.toThrow(/422/)
  })
  it('explains an unreachable backend', async () => {
    const client = new IntelligenceAIClient({ baseUrl: 'http://127.0.0.1:1', timeoutMs: 2000 })
    await expect(client.ask(payload('hi there'), { onChunk: () => {} })).rejects.toThrow(/Could not reach/)
  })
  it('times out', async () => {
    // Port 9 (discard) on localhost is usually closed; a black-hole address would be slower. Use a never-responding server instead.
    const { createServer: mk } = await import('node:http')
    const slow = mk(() => {}) // never responds
    await new Promise<void>((r) => slow.listen(0, '127.0.0.1', r))
    const port = (slow.address() as AddressInfo).port
    const client = new IntelligenceAIClient({ baseUrl: `http://127.0.0.1:${port}`, timeoutMs: 300 })
    await expect(client.ask(payload('hello there'), { onChunk: () => {} })).rejects.toThrow(/did not answer within/)
    await new Promise<void>((r) => slow.close(() => r()))
  })
})

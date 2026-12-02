import { describe, expect, it } from 'vitest'
import { ASK_V1_HISTORY_SENT, askV1Gap, fromAskV1Response, toAskV1History, toAskV1Request, toManualSource, validateAskV1Response } from '../askV1Adapter'
import type { StudentQueryPayload } from '../../types/api'

const payload = (extra: Partial<StudentQueryPayload> = {}): StudentQueryPayload => ({
  studentId: 'student_secret',
  sessionId: 'session_abc',
  courseId: 'ece20007',
  labModuleId: 'lab01-ohms-law',
  labStep: 'ohms_law_sweep',
  query: '  Why does my DMM read 0 mA?  ',
  measurements: { current: '0 mA' },
  history: [],
  pinnedImage: { url: 'data:image/jpeg;base64,AAAA', name: 'jsmith.jpg' },
  priorSessions: [{ sessionId: 's0', labModuleId: 'lab01-ohms-law', endedAt: '2026-11-01', solved: true, summary: 'x' }],
  ...extra,
})

const reply = (flags: Partial<Record<'out_of_scope' | 'assessed_question_in_context' | 'escalate_to_ta' | 'emergency', boolean>> = {}, extra: Record<string, unknown> = {}) => ({
  request_id: '6f0e5c1a-1',
  session_id: 'session_abc',
  reply: 'How many time constants does it take to reach about 99%? (p. 3)',
  sources: [{ chunk_id: 22, page_start: 3, page_end: 3, section: '3', type: 'concept', similarity: 0.48 }],
  flags: { out_of_scope: false, assessed_question_in_context: false, escalate_to_ta: false, emergency: false, ...flags },
  meta: { llm_backend: 'mock', prompt_version: 'tutor-v0.1', latency_ms: 12, api_version: '0.1.0' },
  ...extra,
})

describe('toAskV1Request', () => {
  it('sends only the four v0.1 fields, with the catalog lab id and the trimmed message', () => {
    const req = toAskV1Request(payload())
    expect(req).toEqual({ lab_id: 'lab_1', message: 'Why does my DMM read 0 mA?', session_id: 'session_abc' })
  })

  it('never sends the student id, photo, readings, step, course or prior sessions', () => {
    const wire = JSON.stringify(toAskV1Request(payload({ history: [{ role: 'student', content: 'hi' }] })))
    for (const leak of ['student_secret', 'jsmith', 'base64', '0 mA"', 'ohms_law_sweep', 'ece20007', 'prior']) expect(wire).not.toContain(leak)
  })

  it('maps student/ta to user/assistant and keeps only the newest turns they read', () => {
    const history = Array.from({ length: 15 }, (_, i) => ({ role: i % 2 ? ('ta' as const) : ('student' as const), content: `turn ${i}` }))
    const out = toAskV1History(history)
    expect(out).toHaveLength(ASK_V1_HISTORY_SENT)
    expect(out[0]).toEqual({ role: 'assistant', content: 'turn 9' })
    expect(out.at(-1)).toEqual({ role: 'user', content: 'turn 14' })
  })

  it('drops empty turns and clips a turn to 4000 characters', () => {
    const out = toAskV1History([
      { role: 'ta', content: '   ' },
      { role: 'student', content: 'x'.repeat(5000) },
    ])
    expect(out).toEqual([{ role: 'user', content: 'x'.repeat(4000) }])
  })
})

describe('askV1Gap: questions v0.1 cannot take are answered locally', () => {
  it('lets a normal lab question through', () => {
    expect(askV1Gap(payload())).toBeNull()
  })

  it('asks the student to pick a lab for "General question" (v0.1 needs a lab)', () => {
    const r = askV1Gap(payload({ labModuleId: 'general' }))
    expect(r?.hintContent).toMatch(/pick your lab/i)
    expect(r?.needsTa).toBe(false)
  })

  it('points to a TA for a lab whose id is not lab_<n> (every uploaded lab)', () => {
    const r = askV1Gap(payload({ labModuleId: 'not-in-catalog-custom_rc' }))
    expect(r?.responseType).toBe('escalate_to_ta')
    expect(r?.needsTa).toBe(true)
    expect(r?.outOfScope).toBe(true)
  })

  it('stops a message over 2000 characters before it would get a 422', () => {
    expect(askV1Gap(payload({ query: 'a'.repeat(2001) }))?.hintContent).toMatch(/2,000 characters/)
  })
})

describe('fromAskV1Response', () => {
  it('turns a plain reply into a hint and keeps request_id for feedback joins', () => {
    const r = fromAskV1Response(reply())
    expect(r).toMatchObject({ responseId: '6f0e5c1a-1', responseType: 'hint', safetyLevel: 'normal', needsTa: false, outOfScope: false, assessedQuestion: false })
    expect(r.hintContent).toContain('(p. 3)')
    expect(r.sources).toEqual([{ chunkId: 22, pageStart: 3, pageEnd: 3, section: '3', type: 'concept', similarity: 0.48 }])
  })

  it('emergency -> red safety banner and a TA flagged', () => {
    const r = fromAskV1Response(reply({ emergency: true, escalate_to_ta: true }, { sources: [] }))
    expect(r).toMatchObject({ responseType: 'safety_warning', safetyLevel: 'danger', needsTa: true })
    expect(r.sources).toBeUndefined()
  })

  it('out of scope -> "Ask a TA", marked so the prompt can say it is not in the manual', () => {
    expect(fromAskV1Response(reply({ out_of_scope: true, escalate_to_ta: true }))).toMatchObject({ responseType: 'escalate_to_ta', needsTa: true, outOfScope: true })
  })

  it('escalates even if a server forgets escalate_to_ta on an emergency', () => {
    expect(fromAskV1Response(reply({ emergency: true })).needsTa).toBe(true)
  })

  it('keeps the assessed-question flag for evals without changing how it looks', () => {
    expect(fromAskV1Response(reply({ assessed_question_in_context: true }))).toMatchObject({ responseType: 'hint', assessedQuestion: true })
  })

  it('survives a malformed reply', () => {
    const r = fromAskV1Response({ reply: 'ok', flags: 'nope', sources: [{ bad: 1 }, null] })
    expect(r.hintContent).toBe('ok')
    expect(r.responseId).toMatch(/^resp/)
    expect(r.sources).toBeUndefined()
  })
})

describe('validateAskV1Response', () => {
  it('accepts the contract example', () => {
    expect(validateAskV1Response(reply())).toEqual([])
  })
  it('names every missing piece', () => {
    expect(validateAskV1Response({ reply: '' })).toEqual(expect.arrayContaining(['request_id: required string', 'reply: required non-empty string', 'sources: array', 'flags: object']))
    expect(validateAskV1Response(reply({ emergency: true }))).toContain('flags.emergency should set escalate_to_ta')
  })
  it('maps unknown chunk types to null', () => {
    expect(toManualSource({ chunk_id: 1, type: 'exclude', similarity: 0.1 })?.type).toBeNull()
  })
})

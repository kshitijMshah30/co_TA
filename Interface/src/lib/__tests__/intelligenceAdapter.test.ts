import { describe, expect, it } from 'vitest'
import {
  dataUrlToBlob,
  fromIntelligenceResponse,
  normalizeBox,
  normalizeResponseType,
  normalizeSafetyLevel,
  toIntelligenceRequest,
  toMultipart,
  validateIntelligenceResponse,
} from '../intelligenceAdapter'
import type { StudentQueryPayload } from '../../types/api'

const TINY_JPEG = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q=='

const base: StudentQueryPayload = {
  studentId: 'student_1',
  sessionId: 'session_abc123',
  courseId: 'ece20007',
  labModuleId: 'lab01-ohms-law',
  labStep: 'ohms_law_sweep',
  query: 'Why is my DMM reading 0 mA?',
  measurements: { current: '0 mA' },
  history: [
    { role: 'student', content: 'earlier' },
    { role: 'ta', content: 'earlier hint' },
  ],
}

describe('toIntelligenceRequest', () => {
  it('produces the flow-doc example shape in minimal mode', () => {
    const req = toIntelligenceRequest({ ...base, pinnedImage: { url: 'https://x/breadboard123.jpg', name: 'b.jpg' } }, { minimal: true })
    expect(req).toEqual({
      session_id: 'session_abc123',
      lab_id: 'lab_1',
      lab_step: 'ohms_law_sweep',
      question: 'Why is my DMM reading 0 mA?',
      image_url: 'https://x/breadboard123.jpg',
      measurements: { current: '0 mA' },
    })
  })
  it('adds only optional extensions in full mode', () => {
    const req = toIntelligenceRequest(
      { ...base, analysisRequest: true, priorSessions: [{ sessionId: 's0', labModuleId: 'lab02-kirchhoff-dividers', endedAt: '2026-09-10T00:00:00Z', solved: true, summary: 'sum' }] },
      { now: () => '2026-09-14T12:00:00Z' },
    )
    expect(req.student_id).toBe('student_1')
    expect(req.course_id).toBe('ece20007')
    expect(req.history).toHaveLength(2)
    expect(req.analysis_request).toBe(true)
    expect(req.prior_sessions).toEqual([{ session_id: 's0', lab_id: 'lab_2', ended_at: '2026-09-10T00:00:00Z', solved: true, summary: 'sum' }])
    expect(req.client_time).toBe('2026-09-14T12:00:00Z')
    expect(req).not.toHaveProperty('image_url')
  })
  it('omits lab_step and measurements when unknown', () => {
    const req = toIntelligenceRequest({ ...base, labStep: undefined, measurements: undefined, history: [] }, { minimal: true })
    expect(req).not.toHaveProperty('lab_step')
    expect(req).not.toHaveProperty('measurements')
  })
  it('falls back to the module id for labs the catalog does not map', () => {
    expect(toIntelligenceRequest({ ...base, labModuleId: 'lab99-unknown' }, { minimal: true }).lab_id).toBe('lab99-unknown')
  })
})

describe('toMultipart', () => {
  it('moves an inline image into a file part and keeps flat fields', () => {
    const req = toIntelligenceRequest({ ...base, pinnedImage: { url: TINY_JPEG, name: 'b.jpg' } }, { minimal: true })
    const form = toMultipart(req)
    const payload = JSON.parse(form.get('payload') as string)
    expect(payload).not.toHaveProperty('image_url')
    expect(form.get('session_id')).toBe('session_abc123')
    expect(form.get('lab_step')).toBe('ohms_law_sweep')
    expect(JSON.parse(form.get('measurements') as string)).toEqual({ current: '0 mA' })
    const file = form.get('image') as File
    expect(file).toBeInstanceOf(Blob)
    expect(file.type).toBe('image/jpeg')
    expect(file.size).toBeGreaterThan(100)
  })
  it('passes a remote URL through untouched', () => {
    const form = toMultipart({ session_id: 's', lab_id: 'l', question: 'q', image_url: 'https://x/y.jpg' })
    expect(form.get('image_url')).toBe('https://x/y.jpg')
    expect(form.get('image')).toBeNull()
  })
  it('dataUrlToBlob rejects garbage', () => {
    expect(dataUrlToBlob('not a data url')).toBeNull()
  })
})

describe('normalizeBox', () => {
  it('accepts every shape the flow doc left open', () => {
    const want = { x: 0.1, y: 0.2, w: 0.3, h: 0.4 }
    expect(normalizeBox({ box: want })).toEqual(want)
    expect(normalizeBox({ x: 0.1, y: 0.2, w: 0.3, h: 0.4 })).toEqual(want)
    expect(normalizeBox({ bbox: [0.1, 0.2, 0.3, 0.4], format: 'xywh' })).toEqual(want)
    expect(normalizeBox({ bbox: [0.1, 0.2, 0.4, 0.6], format: 'xyxy' })).toEqual({ x: 0.1, y: 0.2, w: 0.30000000000000004, h: 0.39999999999999997 })
    expect(normalizeBox({ x1: 0.1, y1: 0.2, x2: 0.4, y2: 0.6 })!.w).toBeCloseTo(0.3)
    expect(normalizeBox({ x_min: 0.1, y_min: 0.2, x_max: 0.4, y_max: 0.6 })!.h).toBeCloseTo(0.4)
  })
  it('divides pixel boxes by the image size', () => {
    expect(normalizeBox({ bbox: [100, 200, 300, 400], format: 'xywh' }, { width: 1000, height: 1000 })).toEqual({ x: 0.1, y: 0.2, w: 0.3, h: 0.4 })
    expect(normalizeBox({ x1: 0, y1: 0, x2: 640, y2: 480 }, { width: 1280, height: 960 })).toEqual({ x: 0, y: 0, w: 0.5, h: 0.5 })
  })
  it('drops empty or unparseable boxes', () => {
    expect(normalizeBox({ box: { x: 0.1, y: 0.1, w: 0, h: 0.2 } })).toBeNull()
    expect(normalizeBox({ label: 'no coords' })).toBeNull()
    expect(normalizeBox({ bbox: [1, 2, 3] })).toBeNull()
  })
})

describe('normalizeResponseType / normalizeSafetyLevel', () => {
  it('passes the enum through and tolerates variants', () => {
    expect(normalizeResponseType('safety_warning')).toBe('safety_warning')
    expect(normalizeResponseType('Safety-Warning')).toBe('safety_warning')
    expect(normalizeResponseType('escalate')).toBe('escalate_to_ta')
    expect(normalizeResponseType('clarification')).toBe('clarifying_question')
    expect(normalizeResponseType('resolved')).toBe('solved')
    expect(normalizeResponseType(undefined)).toBe('hint')
    expect(normalizeResponseType('banana')).toBe('hint')
  })
  it('derives danger from a safety warning when the level is missing', () => {
    expect(normalizeSafetyLevel(undefined, 'safety_warning')).toBe('danger')
    expect(normalizeSafetyLevel('normal', 'hint')).toBe('normal')
    expect(normalizeSafetyLevel('HIGH', 'hint')).toBe('danger')
    expect(normalizeSafetyLevel('warning', 'hint')).toBe('caution')
  })
})

describe('fromIntelligenceResponse', () => {
  it('maps the flow-doc example', () => {
    const out = fromIntelligenceResponse({
      message: 'Before checking the wiring again, look at which DMM port your red probe is connected to.',
      response_type: 'hint',
      safety_level: 'normal',
      needs_ta: false,
      solved: false,
      annotations: [],
    })
    expect(out.hintContent).toMatch(/red probe/)
    expect(out.responseType).toBe('hint')
    expect(out.safetyLevel).toBe('normal')
    expect(out.needsTa).toBe(false)
    expect(out.solved).toBe(false)
    expect(out.socraticQuestions).toEqual([])
    expect(out.citedConcepts).toEqual([])
    expect(out).not.toHaveProperty('annotations')
    expect(out.responseId).toMatch(/^resp_/)
  })
  it('forces needs_ta for escalation and danger, and solved for the solved type', () => {
    expect(fromIntelligenceResponse({ message: 'x', response_type: 'escalate_to_ta' }).needsTa).toBe(true)
    expect(fromIntelligenceResponse({ message: 'x', response_type: 'safety_warning' }).needsTa).toBe(true)
    expect(fromIntelligenceResponse({ message: 'x', response_type: 'safety_warning' }).safetyLevel).toBe('danger')
    expect(fromIntelligenceResponse({ message: 'x', response_type: 'solved' }).solved).toBe(true)
  })
  it('uses the extension fields when present', () => {
    const out = fromIntelligenceResponse({
      message: 'm',
      response_type: 'hint',
      follow_up_questions: ['Which jack?', ''],
      cited_concepts: ['Series measurement'],
      response_id: 'srv_1',
      annotations: [
        { id: 'a1', label: 'Rail', kind: 'measure', bbox: [10, 20, 100, 50], format: 'xywh', note: 'n' },
        { type: 'fault', x1: 0.5, y1: 0.5, x2: 0.9, y2: 0.8 },
        { label: 'bad', kind: 'part' },
      ],
      image_size: { width: 1000, height: 500 },
    })
    expect(out.responseId).toBe('srv_1')
    expect(out.socraticQuestions).toEqual(['Which jack?'])
    expect(out.citedConcepts).toEqual(['Series measurement'])
    expect(out.annotations).toHaveLength(2)
    expect(out.annotations![0]).toEqual({ id: 'a1', label: 'Rail', kind: 'check', box: { x: 0.01, y: 0.04, w: 0.1, h: 0.1 }, note: 'n' })
    expect(out.annotations![1].kind).toBe('issue')
    expect(out.annotations![1].label).toBe('Region 2')
  })
  it('survives a camelCase or bare-text body', () => {
    expect(fromIntelligenceResponse({ hintContent: 'legacy', responseType: 'concept_explanation' }).responseType).toBe('concept_explanation')
    expect(fromIntelligenceResponse({}).hintContent).toBe('')
  })
})

describe('validateIntelligenceResponse', () => {
  it('accepts the flow-doc example and rejects the obvious breaks', () => {
    expect(validateIntelligenceResponse({ message: 'ok', response_type: 'hint', safety_level: 'normal', needs_ta: false, solved: false, annotations: [] })).toEqual([])
    expect(validateIntelligenceResponse({ message: '', response_type: 'nope' })).toHaveLength(2)
    expect(validateIntelligenceResponse({ message: 'x', response_type: 'safety_warning', needs_ta: false })).toContain('safety_warning should set needs_ta=true')
    expect(validateIntelligenceResponse({ message: 'x', response_type: 'hint', annotations: [{ label: 'no box' }] })).toContain('annotations[0]: no usable box')
    expect(validateIntelligenceResponse(null)).toEqual(['response is not an object'])
  })
})

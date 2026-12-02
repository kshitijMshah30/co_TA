import { describe, expect, it } from 'vitest'
import { assemblePayload, toHistory } from '../contextAssembly'
import type { ChatMessage } from '../../types/api'

const messages: ChatMessage[] = [
  { id: 's1', role: 'student', content: 'first', intent: 'free', createdAt: 1 },
  { id: 't1', role: 'ta', responseId: 'r1', hintContent: 'hint one', socraticQuestions: ['q?'], citedConcepts: [], status: 'done', vote: null, createdAt: 2 },
  { id: 't2', role: 'ta', responseId: null, hintContent: 'local note', socraticQuestions: [], citedConcepts: [], status: 'done', vote: null, local: true, createdAt: 3 },
  { id: 't3', role: 'ta', responseId: null, hintContent: 'partial', socraticQuestions: [], citedConcepts: [], status: 'error', vote: null, createdAt: 4 },
]

describe('assemblePayload', () => {
  it('carries session id, step and merged measurements', () => {
    const p = assemblePayload({
      studentId: 'st',
      sessionId: 'se',
      courseId: 'ece20007',
      labModuleId: 'lab01-ohms-law',
      labStep: 'ohms_law_sweep',
      query: '  the meter reads 0 mA and the supply says 5 V  ',
      measurements: { current: '12 mA' },
      messages,
    })
    expect(p.sessionId).toBe('se')
    expect(p.labStep).toBe('ohms_law_sweep')
    expect(p.query).toBe('the meter reads 0 mA and the supply says 5 V')
    expect(p.measurements).toEqual({ current: '12 mA', voltage: '5 V' })
    expect(p.history).toEqual([
      { role: 'student', content: 'first' },
      { role: 'ta', content: 'hint one\nQ: q?' },
    ])
  })
  it('leaves step and measurements out when there is nothing to send', () => {
    const p = assemblePayload({ studentId: 'st', sessionId: 'se', courseId: 'c', labModuleId: 'l', labStep: '', query: 'hello there', messages: [] })
    expect(p).not.toHaveProperty('labStep')
    expect(p).not.toHaveProperty('measurements')
  })
  it('toHistory excludes local and errored TA turns', () => {
    expect(toHistory(messages).map((h) => h.role)).toEqual(['student', 'ta'])
  })
})

import { describe, expect, it } from 'vitest'
import { groupQuestions, questionTokens, summarizeSession, summaryText } from '../summary'
import type { LabSession, SessionEvent } from '../types'

const T0 = Date.UTC(2026, 9, 28, 18, 30)
const session: LabSession = { id: 'labsession-test', courseId: 'ece20007', labModuleId: 'lab01-ohms-law', startedAt: T0, endsAt: T0 + 110 * 60_000, endedAt: null }

let n = 0
const q = (participant: string, question: string, extra: Partial<SessionEvent> = {}): SessionEvent => ({
  participant,
  at: T0 + ++n * 60_000,
  kind: 'question',
  labModuleId: 'lab01-ohms-law',
  labStep: 'measure-current',
  question,
  responseType: 'hint',
  ...extra,
})

describe('questionTokens', () => {
  it('drops filler words and keeps numbers and units', () => {
    expect([...questionTokens('Why does my DMM read 0 mA?')]).toEqual(['dmm', 'read', '0', 'ma'])
  })
  it('folds common endings so "measuring" and "measure" match', () => {
    expect(questionTokens('measuring the current').has('measur')).toBe(true)
    expect(questionTokens('measures current').has('measur')).toBe(true)
  })
})

describe('groupQuestions', () => {
  const asked = (texts: Array<[string, string]>) => texts.map(([participant, text]) => ({ text, tokens: questionTokens(text), participant, labStep: 'x', safety: false }))

  it('puts differently worded versions of one question together', () => {
    const groups = groupQuestions(
      asked([
        ['a', 'My DMM reads 0 mA when I measure the current'],
        ['b', 'dmm reads 0 mA on the current'],
        ['c', 'The resistor smells hot, is that ok?'],
        ['d', 'Why does the DMM read 0 mA current?'],
      ]),
    )
    expect(groups[0]).toMatchObject({ count: 3, students: 3 })
    expect(groups[1]).toMatchObject({ count: 1, label: 'The resistor smells hot, is that ok?' })
  })

  it('counts a student who asks the same thing twice once in `students`', () => {
    const [g] = groupQuestions(asked([['a', 'supply shows CC'], ['a', 'Supply shows CC'], ['b', 'supply shows cc']]))
    expect(g).toMatchObject({ count: 3, students: 2, examples: [] })
  })

  it('caps the list', () => {
    expect(groupQuestions(asked(Array.from({ length: 20 }, (_, i) => ['a', `unrelated topic number${i} word${i}`] as [string, string])), 5)).toHaveLength(5)
  })
})

describe('summarizeSession', () => {
  const events: SessionEvent[] = [
    q('a', 'My DMM reads 0 mA when I measure the current'),
    q('b', 'dmm reads 0 mA on current', { labStep: '' }),
    q('c', 'The resistor smells hot', { responseType: 'safety_warning', safetyLevel: 'danger', needsTa: true, labStep: 'build' }),
    q('d', 'What is a voltage divider?', { labModuleId: 'lab02-dividers' }),
    { participant: 'a', at: T0 + 30 * 60_000, kind: 'not_solved', labModuleId: 'lab01-ohms-law', labStep: '' },
    { participant: 'a', at: T0 + 40 * 60_000, kind: 'solved', labModuleId: 'lab01-ohms-law', labStep: '' },
    { participant: 'b', at: T0 + 41 * 60_000, kind: 'not_solved', labModuleId: 'lab01-ohms-law', labStep: '' },
  ]
  const s = summarizeSession({ ...session, endedAt: T0 + 60 * 60_000 }, events, {
    stepOrder: ['build', 'measure-current'],
    stepLabel: (id) => ({ build: 'Build the circuit', 'measure-current': 'Measure the current' })[id],
  })

  it('counts questions, students, safety and hand-offs', () => {
    expect(s).toMatchObject({ questions: 4, participants: 4, safetyWarnings: 1, handoffs: 1, otherLabQuestions: 1 })
  })
  it('uses each student’s last "solved" answer', () => {
    expect(s).toMatchObject({ solved: 1, notSolved: 1 })
  })
  it('lists steps in manual order with "no step" last', () => {
    expect(s.steps.map((x) => [x.label, x.count])).toEqual([
      ['Build the circuit', 1],
      ['Measure the current', 1],
      ['No step picked', 1],
    ])
  })
  it('flags groups that got a safety warning, and leaves other labs out of the groups', () => {
    expect(s.topQuestions.map((g) => [g.count, g.safety])).toEqual([
      [2, false],
      [1, true],
    ])
  })
  it('buckets the lab into 10-minute slots up to when it ended', () => {
    expect(s.timeline).toHaveLength(6)
    expect(s.timeline[0].count).toBe(4)
    expect(s.busiest?.start).toBe(T0)
  })
  it('writes a plain-text summary for pasting', () => {
    const text = summaryText('ECE 20007 Lab 1', session, s, (id) => id)
    expect(text).toContain('4 questions from 4 students')
    // Two wordings tie on likeness, so the shorter one stands for the group.
    expect(text).toContain('1. dmm reads 0 mA on current (2x, 2 students, measure-current)')
    expect(text).toContain('2. The resistor smells hot (1x, 1 student, build)')
    expect(text).toContain('Students who said it was solved: 1 of 2.')
  })
  it('keeps pasted questions from pinging people or turning into markdown', () => {
    const pasted = summaryText('x', session, summarizeSession(session, [q('a', '@everyone why is my *output* `0`?')]))
    expect(pasted).not.toContain('@everyone')
    expect(pasted).toContain('\\*output\\*')
  })
  it('handles a session nobody asked anything in', () => {
    expect(summarizeSession(session, [])).toMatchObject({ questions: 0, participants: 0, topQuestions: [], busiest: null, firstQuestionAt: null })
  })
})

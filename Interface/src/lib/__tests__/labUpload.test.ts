import { describe, expect, it } from 'vitest'
import {
  applyOutline,
  draftFromLabFile,
  draftFromModule,
  emptyDraft,
  isUploadedLab,
  moduleFromDraft,
  slugify,
  suggestLabId,
  toLabFile,
  toSteps,
  validateDraft,
  type LabDraft,
} from '../labUpload'
import { BENCH_BASE, COURSES } from '../../data/labCatalog'

const draft = (patch: Partial<LabDraft> = {}): LabDraft => ({
  ...emptyDraft('ece20007'),
  label: 'Lab 3 · Thévenin Equivalents',
  intelligenceLabId: 'custom_lab_3_thevenin_equivalents',
  steps: 'Build the network in Figure 2 (§4.1)\nMeasure the open-circuit voltage (§4.2)',
  ...patch,
})
const rules = { takenLabIds: ['lab_1', 'lab_2'], courseIds: ['ece20007'] }

describe('ids', () => {
  it('slugifies accents and the catalog separator', () => {
    expect(slugify('Lab 3 · Thévenin Equivalents')).toBe('lab_3_thevenin_equivalents')
    expect(slugify('Lab 3 · Thévenin Equivalents', '-')).toBe('lab-3-thevenin-equivalents')
  })
  it('suggests a custom_ knowledge-base id that is not taken', () => {
    expect(suggestLabId('Lab 3 · Op-Amps')).toBe('custom_lab_3_op_amps')
    expect(suggestLabId('Lab 3 · Op-Amps', ['custom_lab_3_op_amps'])).toBe('custom_lab_3_op_amps_2')
  })
  it('turns lines into unique snake_case step ids, ignoring list markers and section refs', () => {
    expect(toSteps('1. Measure V_oc (§4.2)\n- Measure V_oc (§4.3)\n\n4.4 Find R_th')).toEqual([
      { id: 'measure_v_oc', label: 'Measure V_oc (§4.2)' },
      { id: 'measure_v_oc_2', label: 'Measure V_oc (§4.3)' },
      { id: 'step_4_4_find_r_th', label: '4.4 Find R_th' },
    ])
  })
  it('keeps an existing step id when its label is unchanged, so lab_step stays stable', () => {
    const known = [{ id: 'voc', label: 'Measure the open-circuit voltage (§4.2)' }]
    expect(toSteps('Build it (§4.1)\nMeasure the open-circuit voltage (§4.2)', known).map((s) => s.id)).toEqual(['build_it', 'voc'])
  })
})

describe('validateDraft', () => {
  it('accepts a complete draft', () => {
    expect(validateDraft(draft(), rules)).toEqual({})
  })
  it('asks for a name, a well-formed unique id and a known course', () => {
    const e = validateDraft(draft({ label: ' ', intelligenceLabId: 'lab_1', courseId: 'nope' }), rules)
    expect(Object.keys(e).sort()).toEqual(['courseId', 'intelligenceLabId', 'label'])
    expect(validateDraft(draft({ intelligenceLabId: 'Lab 3!' }), rules).intelligenceLabId).toMatch(/lowercase/)
  })
  it('caps the number of steps', () => {
    expect(validateDraft(draft({ steps: Array.from({ length: 41 }, (_, i) => `Step ${i}`).join('\n') }), rules).steps).toMatch(/40/)
  })
})

describe('moduleFromDraft', () => {
  it('builds a catalog module with four identical benches and upload metadata', () => {
    const mod = moduleFromDraft(draft({ keyConcepts: 'KVL, Loading, kvl', objectives: '- Measure V_oc\n- Measure V_oc' }), { id: 'upload-x', now: 5 })
    expect(mod.stations.map((s) => s.id)).toEqual(['bench-01', 'bench-02', 'bench-03', 'bench-04'])
    expect(mod.stations[3].equipment).toEqual(BENCH_BASE)
    expect(mod.keyConcepts).toEqual(['KVL', 'Loading'])
    expect(mod.objectives).toEqual(['Measure V_oc'])
    expect(mod.upload).toEqual({ courseId: 'ece20007', createdAt: 5, updatedAt: 5 })
    expect(isUploadedLab(mod)).toBe(true)
  })
  it('round-trips through the editor draft and keeps createdAt on edit', () => {
    const first = moduleFromDraft(draft(), { id: 'upload-x', now: 5, manual: { name: 'lab3.pdf', type: 'application/pdf', size: 10 } })
    const again = moduleFromDraft(draftFromModule(first, 'ece20007'), { id: first.id, previous: first, manual: first.upload?.manual, now: 9 })
    expect(again).toEqual({ ...first, upload: { ...first.upload!, updatedAt: 9 } })
  })
})

describe('applyOutline', () => {
  it('fills only what the student has not written', () => {
    const outline = { label: 'Lab 9 · Diodes', summary: 'S', steps: ['A (§1.1)', 'B (§1.2)'], objectives: ['O'], equipment: ['DMM'], keyConcepts: ['Diodes'] }
    const { draft: next, filled } = applyOutline(draft(), outline, new Set(['label']))
    expect(filled).toEqual(['summary', 'steps', 'objectives', 'keyConcepts', 'equipment'])
    expect(next.label).toBe('Lab 3 · Thévenin Equivalents')
    expect(next.steps).toBe('A (§1.1)\nB (§1.2)')
  })
  it('ignores a single stray step', () => {
    expect(applyOutline(draft(), { steps: ['Only one (§2)'], objectives: [], equipment: [], keyConcepts: [] }, new Set()).filled).toEqual([])
  })
})

describe('lab files', () => {
  const courses = { courseIds: ['ece20007'], fallbackCourseId: 'ece20007' }

  it('exports and imports an uploaded lab without losing step ids', () => {
    const mod = moduleFromDraft(draft({ summary: 'Sum', objectives: 'O1', keyConcepts: 'KVL' }), { id: 'upload-x', now: 5 })
    const result = draftFromLabFile(JSON.parse(toLabFile(mod, 'ece20007', new Date(0))), courses)
    if (!('draft' in result)) throw new Error(result.error)
    const back = moduleFromDraft(result.draft, { id: 'upload-y', now: 7 })
    expect(back.steps).toEqual(mod.steps)
    expect(back.intelligenceLabId).toBe(mod.intelligenceLabId)
    expect(back.summary).toBe('Sum')
    expect(back.stations[0].equipment).toEqual(mod.stations[0].equipment)
  })
  it('accepts a module pasted straight from the catalog', () => {
    const builtIn = COURSES[0].modules[1]
    const result = draftFromLabFile(JSON.parse(JSON.stringify(builtIn)), courses)
    if (!('draft' in result)) throw new Error(result.error)
    expect(result.draft.label).toBe(builtIn.label)
    expect(result.draft.knownSteps).toEqual(builtIn.steps)
    expect(result.draft.equipment.split('\n')).toEqual(builtIn.stations[0].equipment)
  })
  it('explains what is wrong with a file that is not a lab', () => {
    expect(draftFromLabFile([1, 2], courses)).toHaveProperty('error')
    expect(draftFromLabFile({ steps: ['a'] }, courses)).toEqual({ error: 'This lab file has no lab name in it.' })
  })
  it('falls back to the current course and drops an unusable lab id', () => {
    const result = draftFromLabFile({ lab: { label: 'X', courseId: 'other', intelligenceLabId: 'Bad Id' } }, courses)
    expect('draft' in result && result.draft.courseId).toBe('ece20007')
    expect('draft' in result && result.draft.intelligenceLabId).toBe('')
  })
})

describe('isUploadedLab', () => {
  it('rejects anything that would break the catalog', () => {
    expect(isUploadedLab(COURSES[0].modules[0])).toBe(false) // built in: no upload block
    expect(isUploadedLab({ id: 'x', label: 'X', upload: { courseId: 'c' } })).toBe(false)
    expect(isUploadedLab(null)).toBe(false)
  })
})

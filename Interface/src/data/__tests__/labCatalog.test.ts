import { afterEach, describe, expect, it } from 'vitest'
import { COURSES, DEFAULT_CONTEXT, benchStations, findModule, findStep, getCourses, getStudentCourses, resolveContext, setCourseProfiles, setStudentCourses, type LabModule } from '../labCatalog'
import { ECE20007, newCourse } from '../../courses/profile'
import type { CourseProfile } from '../../courses/types'
import { toIntelligenceLabId } from '../../lib/intelligenceAdapter'

const modules = COURSES.flatMap((c) => c.modules)

describe('labCatalog', () => {
  it('covers exactly the manuals we have (ECE 20007 Labs 1, 2 and 5)', () => {
    expect(modules.map((m) => m.intelligenceLabId)).toEqual(['lab_1', 'lab_2', 'lab_5'])
  })

  it('uses unique module ids and lab_N knowledge-base keys', () => {
    expect(new Set(modules.map((m) => m.id)).size).toBe(modules.length)
    for (const m of modules) expect(m.intelligenceLabId).toMatch(/^lab_\d+$/)
  })

  it('gives every module snake_case step ids that are unique within the lab and cite a manual section', () => {
    for (const m of modules) {
      const ids = m.steps.map((s) => s.id)
      expect(new Set(ids).size).toBe(ids.length)
      for (const s of m.steps) {
        expect(s.id).toMatch(/^[a-z][a-z0-9_]*$/)
        expect(s.label).toMatch(/\(§\d+(\.\d+)?(–\d+(\.\d+)?)?\)$/)
      }
    }
  })

  it('points the default context at a real lab and bench', () => {
    expect(resolveContext(DEFAULT_CONTEXT)).toEqual(DEFAULT_CONTEXT)
  })
})

describe('resolveContext', () => {
  it('repairs a context saved before the catalog rebuild', () => {
    const stale = { courseId: 'ece20007', labModuleId: 'lab03-ohms-law', stationId: 'bench-02', labStep: 'measure_current' }
    expect(resolveContext(stale)).toEqual({ courseId: 'ece20007', labModuleId: 'lab01-ohms-law', stationId: 'bench-02', labStep: '' })
  })

  it('falls back to the first course when the saved course is gone', () => {
    const stale = { courseId: 'ece20008', labModuleId: 'lab02-rlc-resonance', stationId: 'bench-01', labStep: 'build_rlc' }
    expect(resolveContext(stale)).toEqual(DEFAULT_CONTEXT)
  })

  it('keeps a valid step and bench', () => {
    const ok = { courseId: 'ece20007', labModuleId: 'lab02-kirchhoff-dividers', stationId: 'bench-03', labStep: 'divider_loading' }
    expect(resolveContext(ok)).toEqual(ok)
  })
})

const ece = ECE20007.profile
const physics: CourseProfile = { ...newCourse('PHYS 15200', 'Mechanics Lab', ['ece20007']), id: 'phys15200' }
const withLabs = (labs: LabModule[], extra: CourseProfile[] = []) => setCourseProfiles([{ ...ece, labs }, ...extra])

describe('uploaded labs', () => {
  const uploaded: LabModule = {
    id: 'upload-lab-3-thevenin-ab12',
    label: 'Lab 3 · Thévenin Equivalents',
    intelligenceLabId: 'custom_lab_3_thevenin_equivalents',
    summary: '',
    objectives: [],
    keyConcepts: [],
    steps: [{ id: 'measure_voc', label: 'Measure the open-circuit voltage (§4.2)' }],
    stations: benchStations(['DMM']),
    upload: { courseId: 'ece20007', createdAt: 1, updatedAt: 1 },
  }
  afterEach(() => withLabs([]))

  it('appear after the course labs, without touching the built-in list', () => {
    withLabs([uploaded])
    expect(getCourses()[0].modules.map((m) => m.id)).toEqual(['lab01-ohms-law', 'lab02-kirchhoff-dividers', 'lab05-rc-debounce', uploaded.id])
    expect(COURSES[0].modules).toHaveLength(3)
  })

  it('resolve like built-in labs everywhere the app looks one up', () => {
    withLabs([uploaded])
    expect(findModule('ece20007', uploaded.id)?.label).toBe(uploaded.label)
    expect(findStep('ece20007', uploaded.id, 'measure_voc')?.label).toMatch(/§4\.2/)
    expect(toIntelligenceLabId('ece20007', uploaded.id)).toBe('custom_lab_3_thevenin_equivalents')
    const ctx = { courseId: 'ece20007', labModuleId: uploaded.id, stationId: 'bench-02', labStep: 'measure_voc' }
    expect(resolveContext(ctx)).toEqual(ctx)
  })

  it('fall back to the first course lab once deleted', () => {
    withLabs([uploaded])
    const ctx = { courseId: 'ece20007', labModuleId: uploaded.id, stationId: 'bench-02', labStep: 'measure_voc' }
    withLabs([])
    expect(resolveContext(ctx)).toEqual({ courseId: 'ece20007', labModuleId: 'lab01-ohms-law', stationId: 'bench-02', labStep: '' })
  })
})

describe('courses from TA profiles', () => {
  afterEach(() => {
    setStudentCourses(null)
    withLabs([])
  })

  it('gives a course with no labs yet a general module, so students can still ask', () => {
    withLabs([], [physics])
    const phys = getCourses().find((c) => c.id === 'phys15200')
    expect(phys?.modules.map((m) => m.label)).toEqual(['General lab help'])
    expect(resolveContext({ courseId: 'phys15200' })).toEqual({ courseId: 'phys15200', labModuleId: 'phys15200-general', stationId: 'bench-01', labStep: '' })
  })

  it('keeps a signed-in student inside their own course', () => {
    withLabs([], [physics])
    setStudentCourses(['phys15200'])
    expect(getStudentCourses().map((c) => c.id)).toEqual(['phys15200'])
    expect(resolveContext({ courseId: 'ece20007', labModuleId: 'lab01-ohms-law' }).courseId).toBe('phys15200')
    setStudentCourses(null)
    expect(getStudentCourses().map((c) => c.id)).toEqual(['ece20007', 'phys15200'])
  })

  it('falls back to the first course when the student’s course was deleted', () => {
    withLabs([])
    setStudentCourses(['phys15200'])
    expect(resolveContext({ courseId: 'phys15200' }).courseId).toBe('ece20007')
  })

  it('lets a student in several courses switch between just those', () => {
    const chem = { ...physics, id: 'chm11500', code: 'CHM 11500' }
    withLabs([], [physics, chem])
    setStudentCourses(['chm11500', 'phys15200'])
    expect(getStudentCourses().map((c) => c.id)).toEqual(['chm11500', 'phys15200'])
    expect(resolveContext({ courseId: 'phys15200' }).courseId).toBe('phys15200')
    // Not one of theirs: lands in the first course they joined.
    expect(resolveContext({ courseId: 'ece20007', labModuleId: 'lab01-ohms-law' }).courseId).toBe('chm11500')
  })

  it('drops a joined course the TA deleted and keeps the others', () => {
    withLabs([], [physics])
    setStudentCourses(['gone101', 'phys15200'])
    expect(getStudentCourses().map((c) => c.id)).toEqual(['phys15200'])
  })
})

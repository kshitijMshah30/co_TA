import { afterEach, describe, expect, it } from 'vitest'
import { benchStations, findModule, getCourses, type LabModule } from '../../data/labCatalog'
import { CLASS_PASSWORD_SHA256 } from '../../lib/auth'
import { browserCourses, COURSES_KEY, LEGACY_LABS_KEY } from '../repository'
import { courseIdFor, ECE20007, fromCourseFile, newCourse, sha256Hex, toCourseFile, toProfile } from '../profile'
import { NEW_COURSE_TOOLS, suggestTools } from '../tools'
import { setCourseRepository, toolsFor, useCourseStore } from '../../store/useCourseStore'

function fakeStorage() {
  const m = new Map<string, string>()
  return { map: m, getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) }
}

const lab = (over: Partial<LabModule> = {}): LabModule => ({
  id: 'upload-lab-3-ab12',
  label: 'Lab 3 · Thévenin Equivalents',
  intelligenceLabId: 'custom_lab_3',
  summary: 'Build the circuit on the breadboard and find its Thévenin equivalent.',
  objectives: ['Measure the open-circuit voltage with the DMM'],
  keyConcepts: ['Thévenin equivalent'],
  steps: [{ id: 'build', label: 'Wire the 4.7 kΩ and 10 kΩ resistors (§4.1)' }],
  stations: benchStations(['Digital multimeter (DMM)']),
  upload: { courseId: 'ece20100', createdAt: 1, updatedAt: 1 },
  ...over,
})

describe('suggestTools', () => {
  it('suggests the tools a manual calls for, citing where', () => {
    const s = suggestTools([lab()], NEW_COURSE_TOOLS)
    expect(s.map((x) => x.id).sort()).toEqual(['benchPhoto', 'resistor'])
    expect(s.find((x) => x.id === 'resistor')?.reason).toMatch(/Lab 3 .*mentions “Wire the 4\.7 kΩ/)
  })

  it('suggests the capacitor & inductor tool for an RC lab', () => {
    const rc = lab({ summary: 'Charge a 100 nF capacitor through 10 kΩ and measure the time constant.', steps: [] })
    expect(suggestTools([rc], NEW_COURSE_TOOLS).map((x) => x.id)).toContain('capInductor')
  })

  it('never suggests a tool that is already on, or one the labs don’t mention', () => {
    const plain = lab({ summary: 'Pendulum period vs. length.', objectives: [], keyConcepts: [], steps: [{ id: 'time', label: 'Time 10 swings' }], stations: benchStations(['Stopwatch']) })
    expect(suggestTools([plain], { benchPhoto: false, measurements: false, resistor: false, capInductor: false, board: false, memory: false })).toEqual([])
    expect(suggestTools([lab()], { benchPhoto: true, measurements: true, resistor: true, capInductor: true, board: true, memory: true })).toEqual([])
  })
})

describe('course profiles', () => {
  it('makes readable, unique ids from the course code', () => {
    expect(courseIdFor('ECE 20100')).toBe('ece20100')
    expect(courseIdFor('ECE 20100', ['ece20100'])).toBe('ece20100-2')
    expect(courseIdFor('PHYS 152-L')).toBe('phys152-l')
  })

  it('rejects junk and repairs what it can (missing tools, labs from another course)', () => {
    expect(toProfile(null)).toBeNull()
    expect(toProfile({ id: 'Bad Id', code: 'X' })).toBeNull()
    const p = toProfile({ id: 'ece20100', code: ' ECE  20100 ', tools: { resistor: true }, labs: [lab({ upload: { courseId: 'elsewhere', createdAt: 1, updatedAt: 1 } }), { junk: true }] })
    expect(p?.code).toBe('ECE 20100')
    expect(p?.tools).toEqual({ ...NEW_COURSE_TOOLS, resistor: true })
    expect(p?.labs).toHaveLength(1)
    expect(p?.labs[0].upload?.courseId).toBe('ece20100')
  })

  it('round-trips through a course file, keeping only the password hash', async () => {
    const hash = await sha256Hex('volts-and-amps')
    const course = { profile: { ...newCourse('ECE 20100', 'Circuits Lab', []), labs: [lab()] }, classPasswordSha256: hash }
    const json = toCourseFile(course)
    expect(json).not.toContain('volts-and-amps')
    const back = fromCourseFile(JSON.parse(json))
    expect('profile' in back && back.profile.labs[0].label).toBe('Lab 3 · Thévenin Equivalents')
    expect('profile' in back && back.classPasswordSha256).toBe(hash)
    expect('error' in fromCourseFile({ format: 'something-else' })).toBe(true)
  })
})

describe('browser course store', () => {
  it('starts with ECE 20007 and its existing class password', async () => {
    const repo = browserCourses(() => fakeStorage())
    expect(repo.cached().map((c) => c.id)).toEqual(['ece20007'])
    expect(repo.passwordHash('ece20007')).toBe(CLASS_PASSWORD_SHA256)
    expect(repo.isBuiltIn('ece20007')).toBe(true)
  })

  it('matches each class password to its own course', async () => {
    const ls = fakeStorage()
    const repo = browserCourses(() => ls)
    await repo.save(newCourse('PHYS 15200', 'Mechanics Lab', ['ece20007']), { classPassword: 'pendulum-42' })
    expect(await repo.courseForClassPassword('pendulum-42')).toBe('phys15200')
    expect(await repo.courseForClassPassword('nope')).toBeNull()
    // Survives a reload, and the password itself is never stored.
    expect(browserCourses(() => ls).cached().find((c) => c.id === 'phys15200')?.classPasswordSet).toBe(true)
    expect(ls.map.get(COURSES_KEY)).not.toContain('pendulum-42')
  })

  it('refuses a password another course already uses, and deleting a built-in course', async () => {
    const ls = fakeStorage()
    const repo = browserCourses(() => ls)
    await repo.save(newCourse('PHYS 15200', '', ['ece20007']), { classPassword: 'pendulum-42' })
    await expect(repo.save(newCourse('CHM 11500', '', ['ece20007']), { classPassword: 'pendulum-42' })).rejects.toThrow(/PHYS 15200 already uses/)
    await expect(repo.remove('ece20007')).rejects.toThrow(/can’t be deleted/)
    await repo.remove('phys15200')
    expect((await repo.list()).map((c) => c.id)).toEqual(['ece20007'])
  })

  it('keeps an edited built-in course instead of the shipped one', async () => {
    const ls = fakeStorage()
    const repo = browserCourses(() => ls)
    await repo.save({ ...ECE20007.profile, tools: { ...ECE20007.profile.tools, resistor: false } })
    expect(browserCourses(() => ls).cached()[0].tools.resistor).toBe(false)
    expect(browserCourses(() => ls).passwordHash('ece20007')).toBe(CLASS_PASSWORD_SHA256)
  })
})

describe('labs saved before courses existed', () => {
  /** A storage that can list its keys, like localStorage. */
  function listingStorage() {
    const m = new Map<string, string>()
    return {
      map: m,
      getItem: (k: string) => m.get(k) ?? null,
      setItem: (k: string, v: string) => void m.set(k, v),
      removeItem: (k: string) => void m.delete(k),
      key: (i: number) => [...m.keys()][i] ?? null,
      get length() {
        return m.size
      },
    }
  }
  const persisted = (labs: unknown[]) => JSON.stringify({ state: { labs }, version: 0 })

  it('moves each student’s uploaded labs into a course once, and clears the old keys', () => {
    const ls = listingStorage()
    ls.setItem(LEGACY_LABS_KEY, persisted([lab({ id: 'upload-a', upload: { courseId: 'ece20007', createdAt: 1, updatedAt: 1 } })]))
    ls.setItem(`${LEGACY_LABS_KEY}:alice@purdue.edu`, persisted([lab({ id: 'upload-b', upload: { courseId: 'gone', createdAt: 1, updatedAt: 1 } }), { not: 'a lab' }]))
    ls.setItem('ai-ta-session-v1:alice@purdue.edu', '{}')

    const ece = browserCourses(() => ls).cached().find((c) => c.id === 'ece20007')!
    expect(ece.labs.map((l) => l.id)).toEqual(['upload-a', 'upload-b'])
    expect(ece.labs.every((l) => l.upload?.courseId === 'ece20007')).toBe(true)
    expect([...ls.map.keys()].filter((k) => k.startsWith(LEGACY_LABS_KEY))).toEqual([])
    expect(ls.getItem('ai-ta-session-v1:alice@purdue.edu')).toBe('{}')

    // A second load finds nothing left to move and adds no duplicates.
    expect(browserCourses(() => ls).cached().find((c) => c.id === 'ece20007')!.labs).toHaveLength(2)
  })
})

/** One storage for the repository's whole life (a fresh one per call would forget every save). */
const memoryRepo = () => {
  const ls = fakeStorage()
  return browserCourses(() => ls)
}

describe('course store', () => {
  afterEach(() => setCourseRepository(memoryRepo()))

  it('puts a TA’s lab into its course for the catalog, and moves it when its course changes', async () => {
    setCourseRepository(memoryRepo())
    const { saveCourse, saveLab } = useCourseStore.getState()
    await saveCourse(newCourse('ECE 20100', 'Circuits', ['ece20007']))
    await saveLab(lab())
    expect(findModule('ece20100', 'upload-lab-3-ab12')?.label).toBe('Lab 3 · Thévenin Equivalents')

    await saveLab(lab({ upload: { courseId: 'ece20007', createdAt: 1, updatedAt: 2 } }))
    expect(findModule('ece20100', 'upload-lab-3-ab12')).toBeUndefined()
    expect(getCourses().find((c) => c.id === 'ece20007')?.modules.map((m) => m.id)).toContain('upload-lab-3-ab12')
  })

  it('reports each course’s tools, and the default course’s for one it doesn’t know', async () => {
    setCourseRepository(memoryRepo())
    await useCourseStore.getState().saveCourse(newCourse('PHYS 15200', '', ['ece20007']))
    expect(toolsFor('phys15200')).toEqual(NEW_COURSE_TOOLS)
    expect(toolsFor('unknown').resistor).toBe(true)
  })
})

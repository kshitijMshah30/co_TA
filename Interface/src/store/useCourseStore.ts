/**
 * Course profiles (courses/types.ts) for the whole app: the TA's Course setup edits them, and the
 * student side reads which tools and labs its course has. data/labCatalog.ts mirrors `courses`,
 * so every lab lookup (sidebar, payload, TA summary, mock engine) sees the TA's uploaded labs.
 */
import { create } from 'zustand'
import { setCourseProfiles, type LabModule } from '../data/labCatalog'
import { browserCourses, serverCourses, type CourseRepository } from '../courses/repository'
import { DEFAULT_COURSE_ID, type StoredCourse } from '../courses/profile'
import { ALL_TOOLS_ON } from '../courses/tools'
import type { CourseProfile, ToolSettings } from '../courses/types'
import { AUTH_BASE_URL, COURSE_STORE } from '../services/config'
import { createTASession } from '../auth/taSession'

const TA_KEY_SLOT = 'ai-ta-ta-key'

function readTaKey(): string {
  try {
    return sessionStorage.getItem(TA_KEY_SLOT) ?? ''
  } catch {
    return ''
  }
}

const taSession = createTASession({ baseUrl: AUTH_BASE_URL })

let repo: CourseRepository =
  COURSE_STORE === 'server' ? serverCourses({ baseUrl: AUTH_BASE_URL, taKey: () => useCourseStore.getState().taKey }) : browserCourses()

interface CourseState {
  courses: CourseProfile[]
  /** 'loading' only until the server first answers; browser courses are ready at once. */
  status: 'loading' | 'ready' | 'error'
  error: string | null
  /** Server store only: the TA key the student server checks before a course changes. Kept for this tab. */
  taKey: string
  /** Server store only: the TEST TA signed in on this browser (npm run server:test-ta); replaces the TA key. */
  taEmail: string | null

  load: () => Promise<void>
  saveCourse: (profile: CourseProfile, opts?: { classPassword?: string }) => Promise<CourseProfile>
  importCourse: (course: StoredCourse) => Promise<CourseProfile>
  removeCourse: (id: string) => Promise<void>
  /** Saves an uploaded lab into the course named by `lab.upload.courseId` (moving it if it changed course). */
  saveLab: (lab: LabModule) => Promise<void>
  removeLab: (labId: string) => Promise<void>
  setTaKey: (key: string) => void
  taSignIn: (email: string, password: string) => Promise<void>
  /** Picks up a TA still signed in from an earlier visit. */
  taRestore: () => Promise<void>
  taSignOut: () => Promise<void>
}

export const useCourseStore = create<CourseState>()((set, get) => {
  const replace = (p: CourseProfile) => set((s) => ({ courses: s.courses.some((c) => c.id === p.id) ? s.courses.map((c) => (c.id === p.id ? p : c)) : [...s.courses, p] }))

  return {
    courses: repo.cached(),
    status: repo.kind === 'browser' ? 'ready' : 'loading',
    error: null,
    taKey: readTaKey(),
    taEmail: null,

    load: async () => {
      try {
        set({ courses: await repo.list(), status: 'ready', error: null })
      } catch (err) {
        set({ status: 'error', error: (err as Error).message })
      }
    },

    saveCourse: async (profile, opts) => {
      const saved = await repo.save(profile, opts)
      replace(saved)
      return saved
    },

    importCourse: async (course) => {
      const saved = await repo.importCourse(course)
      replace(saved)
      return saved
    },

    removeCourse: async (id) => {
      await repo.remove(id)
      set((s) => ({ courses: s.courses.filter((c) => c.id !== id) }))
    },

    saveLab: async (lab) => {
      const target = lab.upload?.courseId
      const owner = get().courses.find((c) => c.labs.some((l) => l.id === lab.id))
      if (owner && owner.id !== target) await get().saveCourse({ ...owner, labs: owner.labs.filter((l) => l.id !== lab.id) })
      const course = get().courses.find((c) => c.id === target)
      if (!course) throw new Error('That course no longer exists.')
      const labs = course.labs.some((l) => l.id === lab.id) ? course.labs.map((l) => (l.id === lab.id ? lab : l)) : [...course.labs, lab]
      await get().saveCourse({ ...course, labs })
    },

    removeLab: async (labId) => {
      const course = get().courses.find((c) => c.labs.some((l) => l.id === labId))
      if (course) await get().saveCourse({ ...course, labs: course.labs.filter((l) => l.id !== labId) })
    },

    setTaKey: (taKey) => {
      try {
        sessionStorage.setItem(TA_KEY_SLOT, taKey)
      } catch {
        /* kept in memory only */
      }
      set({ taKey })
    },

    taSignIn: async (email, password) => set({ taEmail: await taSession.signIn(email, password) }),
    taRestore: async () => {
      if (COURSE_STORE === 'server') set({ taEmail: await taSession.restore() })
    },
    taSignOut: async () => {
      await taSession.signOut()
      set({ taEmail: null })
    },
  }
})

// Keep the catalog in step. Registered before any other subscriber, so it always runs first.
setCourseProfiles(useCourseStore.getState().courses)
useCourseStore.subscribe((s, prev) => {
  if (s.courses !== prev.courses) setCourseProfiles(s.courses)
})

export function getCourseRepository(): CourseRepository {
  return repo
}

/** Test seam: swap the backing store and reload from it. */
export function setCourseRepository(next: CourseRepository) {
  repo = next
  useCourseStore.setState({ courses: next.cached(), status: 'ready', error: null })
}

export function findProfile(courseId: string): CourseProfile | undefined {
  return useCourseStore.getState().courses.find((c) => c.id === courseId)
}

/** The tools a course has on. An unknown course (still loading) gets everything, like the app before courses. */
export function toolsFor(courseId: string): ToolSettings {
  return findProfile(courseId)?.tools ?? findProfile(DEFAULT_COURSE_ID)?.tools ?? ALL_TOOLS_ON
}

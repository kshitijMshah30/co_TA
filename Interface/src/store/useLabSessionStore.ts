/**
 * Lab sessions on the student side: which session is live for the student's course, and logging
 * their questions and "solved" answers into it. The TA side (components/ta/LabSessions.tsx) talks
 * to the same repository directly. Sessions live where courses do (VITE_COURSE_STORE): in this
 * browser, or on the class server. See docs/LAB_SESSIONS.md.
 */
import { create } from 'zustand'
import { browserLabSessions, serverLabSessions, type LabSessionRepository } from '../sessions/repository'
import { isLive, type LabSession, type SessionEventInput } from '../sessions/types'
import { AUTH_BASE_URL, COURSE_STORE } from '../services/config'
import { useCourseStore } from './useCourseStore'

/** How often a student's app asks whether a session started or ended. */
const POLL_MS = 30_000

let repo: LabSessionRepository =
  COURSE_STORE === 'server' ? serverLabSessions({ baseUrl: AUTH_BASE_URL, taKey: () => useCourseStore.getState().taKey }) : browserLabSessions()

interface LabSessionState {
  /** The live session for `courseId`, or null. */
  live: LabSession | null
  courseId: string | null
  /** Asks again now. Quiet on failure: a student's chat must never break over this. */
  refresh: (courseId: string) => Promise<void>
}

export const useLabSessionStore = create<LabSessionState>()((set, get) => ({
  live: null,
  courseId: null,
  refresh: async (courseId) => {
    try {
      const live = await repo.live(courseId)
      set({ live, courseId })
    } catch {
      if (get().courseId !== courseId) set({ live: null, courseId })
    }
  },
}))

/**
 * Logs one thing the student did, if a session is live for that course. Fire-and-forget: never
 * throws, never delays the chat. A session that ended in the meantime is dropped on the next refresh.
 */
export function reportLabEvent(courseId: string, studentId: string, event: SessionEventInput): void {
  const { live, refresh } = useLabSessionStore.getState()
  if (!live || live.courseId !== courseId) return
  if (!isLive(live)) {
    void refresh(courseId)
    return
  }
  repo.record(live.id, studentId, event).catch(() => void refresh(courseId))
}

/** Keeps `live` current for a course: on mount, every 30 s, when the tab comes back, and (browser store) when another tab changes it. */
export function watchLabSession(courseId: string): () => void {
  const { refresh } = useLabSessionStore.getState()
  void refresh(courseId)
  const timer = setInterval(() => void refresh(courseId), POLL_MS)
  const onVisible = () => document.visibilityState === 'visible' && void refresh(courseId)
  const onStorage = (e: StorageEvent) => e.key?.startsWith('ai-ta-lab-sessions') && void refresh(courseId)
  document.addEventListener('visibilitychange', onVisible)
  window.addEventListener('storage', onStorage)
  return () => {
    clearInterval(timer)
    document.removeEventListener('visibilitychange', onVisible)
    window.removeEventListener('storage', onStorage)
  }
}

export function getLabSessionRepository(): LabSessionRepository {
  return repo
}

/** Test seam. */
export function setLabSessionRepository(next: LabSessionRepository) {
  repo = next
  useLabSessionStore.setState({ live: null, courseId: null })
}

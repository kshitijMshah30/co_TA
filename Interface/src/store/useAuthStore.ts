/**
 * Who is signed in. Provider-agnostic: it asks getAuthProvider() (local accounts today,
 * server accounts, or Purdue Login) and keys the student's saved history by `user.id`.
 * Nothing here knows about passwords or Purdue; see src/auth/.
 */
import { create } from 'zustand'
import { useSessionStore } from './useSessionStore'
import { historyScope, type SaveStatus } from '../lib/history'
import { useLabStore } from './useLabStore'
import { resolveContext, setStudentCourses } from '../data/labCatalog'
import { uid } from '../lib/id'
import { getAuthProvider, type JoinResult, type StudentIdentity } from '../auth'

type AuthStatus = 'loading' | 'signed-out' | 'signed-in'

interface AuthState {
  status: AuthStatus
  user: StudentIdentity | null
  /** Problem restoring the session (e.g. the sign-in server is down); shown on the login screen. */
  error: string | null
  /** Whether chats are reaching the student server (always 'ok' with browser history). */
  saveStatus: SaveStatus
  /** Run once on page load: asks the provider whether someone is still signed in. */
  init: () => Promise<void>
  /** Called by the login screen after the provider accepted the student. */
  completeSignIn: (user: StudentIdentity) => void
  /** Adds the course a class password opens to the signed-in student and switches to it. */
  joinCourse: (classPassword: string) => Promise<JoinResult>
  signOut: () => Promise<void>
}

/** Point the session store at this student's saved history and course, and load them. */
function loadHistoryFor(user: StudentIdentity) {
  // Courses first: the restored context is resolved into one of them (data/labCatalog.ts resolveContext).
  setStudentCourses(user.courseIds)
  historyScope.setUser(user.id)
  // A new student has no saved history to merge, so move the fresh context into their course too.
  void Promise.resolve(useSessionStore.persist.rehydrate()).then(() => {
    const { context } = useSessionStore.getState()
    const next = resolveContext(context)
    if (next.courseId !== context.courseId || next.labModuleId !== context.labModuleId) useSessionStore.setState({ context: next })
  })
}

/** Empty the screen without touching anyone's saved history. */
function clearScreen() {
  useSessionStore.getState().stopStreaming()
  // Detach storage first so clearing the screen cannot overwrite the saved history.
  historyScope.setUser(null)
  useSessionStore.setState({
    ...useSessionStore.getInitialState(),
    studentId: uid('student'),
    sessionId: uid('session'),
    sessionStartedAt: Date.now(),
  })
  useLabStore.setState({ editor: null, stash: null, justSaved: null })
  setStudentCourses(null)
}

let initOnce: Promise<void> | null = null

export const useAuthStore = create<AuthState>()((set, get) => ({
  status: 'loading',
  user: null,
  error: null,
  saveStatus: 'ok',

  init: () => {
    // React StrictMode runs effects twice in development; restore only once.
    initOnce ??= (async () => {
      try {
        const user = await getAuthProvider().restore()
        if (user) get().completeSignIn(user)
        else set({ status: 'signed-out', user: null })
      } catch (err) {
        set({ status: 'signed-out', user: null, error: (err as Error).message })
      }
    })()
    return initOnce
  },

  completeSignIn: (user) => {
    loadHistoryFor(user)
    set({ status: 'signed-in', user, error: null })
  },

  joinCourse: async (classPassword) => {
    const result = await getAuthProvider().joinCourse(classPassword)
    setStudentCourses(result.user.courseIds)
    set({ user: result.user })
    const { context, isStreaming, setContext } = useSessionStore.getState()
    if (!isStreaming && context.courseId !== result.courseId) setContext({ courseId: result.courseId })
    return result
  },

  signOut: async () => {
    // Save the last change (e.g. the message just sent) while the session cookie is still valid.
    await historyScope.flush().catch(() => {})
    clearScreen()
    set({ status: 'signed-out', user: null, error: null })
    await getAuthProvider().signOut()
  },
}))

historyScope.onStatus((saveStatus) => useAuthStore.setState({ saveStatus }))

/** Test seam: forget that init already ran. */
export function resetAuthForTests() {
  initOnce = null
  useAuthStore.setState({ status: 'loading', user: null, error: null })
}

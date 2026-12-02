/**
 * Client store. Owns chat history, lab context, streaming state, feedback,
 * attachment stubs, the pinned bench photo, the session archive (dashboard +
 * model context) and layout preferences. Persisted to localStorage so a page
 * refresh in the lab doesn't wipe a student's session.
 */
import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'
import { historyScope } from '../lib/history'
import { REQUIRE_LOGIN } from '../services/config'
import type {
  AppView,
  ArchivedSession,
  ChatMessage,
  ImageAnnotation,
  LabContext,
  PinnedImage,
  QuickIntent,
  SessionFeedback,
  TAMessage,
  Vote,
} from '../types/api'
import { DEFAULT_CONTEXT, findCourse, findModule, resolveContext } from '../data/labCatalog'
import { toolsFor, useCourseStore } from './useCourseStore'
import { assemblePayload } from '../lib/contextAssembly'
import { entriesToMeasurements, type MeasurementEntry } from '../lib/measurements'
import { getAIClient, isAbortError } from '../services/aiClient'
import { reportLabEvent } from './useLabSessionStore'
import { uid } from '../lib/id'
import { mergeTARequest, type LocalTARequest } from '../lib/taRequest'

export interface PendingAttachment {
  id: string
  type: 'image' | 'video'
  name: string
  /** Object URL for preview. In production this becomes an uploaded asset URL. */
  url: string
  size: number
}

/** How many finished sessions the browser keeps. Oldest are dropped first. */
export const ARCHIVE_LIMIT = 30

interface SessionState {
  studentId: string
  sessionId: string
  sessionStartedAt: number
  context: LabContext
  messages: ChatMessage[]
  pendingAttachments: PendingAttachment[]
  isStreaming: boolean
  feedback: SessionFeedback
  /** Transient confirmation shown next to the feedback buttons. */
  feedbackNotice: { text: string; at: number } | null
  draft: string
  /** Readings the student typed into the sidebar tray; sent as `measurements` on every turn. */
  measurements: MeasurementEntry[]
  /** Set when the student pressed "Ask a TA" (or the backend escalated); cleared on new session. */
  taRequest: LocalTARequest | null

  // Layout
  view: AppView
  sidebarCollapsed: boolean

  // Bench photo
  pinnedImage: PinnedImage | null
  activeAnnotationId: string | null
  pinnedPanelOpen: boolean

  // Memory across sessions
  archive: ArchivedSession[]
  includePriorContext: boolean

  setView: (view: AppView) => void
  toggleSidebar: () => void
  setContext: (patch: Partial<LabContext>) => void
  setDraft: (draft: string) => void
  setLabStep: (labStep: string) => void
  addMeasurement: (entry?: Partial<MeasurementEntry>) => void
  updateMeasurement: (id: string, patch: Partial<MeasurementEntry>) => void
  removeMeasurement: (id: string) => void
  clearMeasurements: () => void
  requestTA: (reason: string) => void
  clearTARequest: () => void
  addAttachment: (a: PendingAttachment) => void
  removeAttachment: (id: string) => void
  sendQuery: (query: string, intent: QuickIntent) => Promise<void>
  stopStreaming: () => void
  retryLast: () => Promise<void>
  vote: (messageId: string, vote: Vote) => void
  setSolved: (solved: boolean | null) => void
  clearFeedbackNotice: () => void
  resetSession: () => void
  exportSession: () => string

  pinImage: (img: Omit<PinnedImage, 'annotations' | 'analyzedAt'>) => void
  unpinImage: () => void
  setActiveAnnotation: (id: string | null) => void
  setPinnedPanelOpen: (open: boolean) => void
  analyzePinnedImage: () => Promise<void>

  setIncludePriorContext: (on: boolean) => void
  resumeArchived: (sessionId: string) => void
  deleteArchived: (sessionId: string) => void
  clearArchive: () => void
  exportArchived: (sessionId: string) => string | null
}

let controller: AbortController | null = null

/** Attachments are blob URLs and would be dead outside this tab; keep names only. */
function stripAttachments(messages: ChatMessage[]): ChatMessage[] {
  return messages.map((m) =>
    m.role === 'student' && m.attachments
      ? { ...m, attachments: m.attachments.map(({ type, name }) => ({ type, name, url: '' })) }
      : m,
  )
}

function toArchived(s: Pick<SessionState, 'sessionId' | 'sessionStartedAt' | 'context' | 'messages' | 'feedback' | 'pinnedImage'>): ArchivedSession {
  return {
    sessionId: s.sessionId,
    context: s.context,
    startedAt: s.sessionStartedAt,
    endedAt: Date.now(),
    solved: s.feedback.solved,
    turns: s.messages.filter((m) => m.role === 'student').length,
    helpfulVotes: s.messages.filter((m) => m.role === 'ta' && m.vote === 'up').length,
    messages: stripAttachments(s.messages),
    pinnedImageName: s.pinnedImage?.name,
  }
}

function localTA(hint: string, questions: string[], concepts: string[] = []): TAMessage {
  return {
    id: uid('msg'),
    role: 'ta',
    responseId: null,
    hintContent: hint,
    socraticQuestions: questions,
    citedConcepts: concepts,
    status: 'done',
    vote: null,
    local: true,
    createdAt: Date.now(),
  }
}

const SOLVED_WRAP_UP = () =>
  localTA(
    `Nice work. Before you move on, lock in *why* it worked. A fix is only useful next week if you can say what was actually wrong and which symptom pointed to it.

Write one line in your lab notebook: "The symptom was ___, the cause was ___, and I knew because ___." I have recorded this session as solved; it will show on your dashboard and I will remember it next time you come back to this lab.`,
    [
      'What single measurement would have found this in under a minute if you had taken it first?',
      'What is the next step in the procedure, and what do you predict you will measure?',
    ],
    ['Root cause vs. symptom', 'Predict then measure'],
  )

const NOT_YET_NUDGE = () =>
  localTA(
    `Still stuck is useful information. It means the last change did not touch the real cause, so we can rule it out.

Tell me the one thing you changed since my last hint and the reading you got afterwards, and I will point you at the next thing to check. If you have not measured anything yet, that is the first move.`,
    [
      'What did you change since the last hint, and what did you measure afterwards?',
      'Which of the earlier questions have you not answered with a real reading yet?',
      'Can you reproduce the problem with the simplest possible version of the circuit?',
    ],
    ['One variable at a time'],
  )

export const useSessionStore = create<SessionState>()(
  persist(
    (set, get) => ({
      studentId: uid('student'),
      sessionId: uid('session'),
      sessionStartedAt: Date.now(),
      context: DEFAULT_CONTEXT,
      messages: [],
      pendingAttachments: [],
      isStreaming: false,
      feedback: { solved: null, answeredAt: null },
      feedbackNotice: null,
      draft: '',
      measurements: [],
      taRequest: null,

      view: 'chat',
      sidebarCollapsed: false,

      pinnedImage: null,
      activeAnnotationId: null,
      pinnedPanelOpen: true,

      archive: [],
      includePriorContext: true,

      setView: (view) => set({ view }),
      toggleSidebar: () => set((s) => ({ sidebarCollapsed: !s.sidebarCollapsed })),

      setContext: (patch) =>
        set((s) => {
          const next = { ...s.context, ...patch }
          // Cascade: changing the course resets the module (unless the patch names one in it);
          // changing the module resets the station and step.
          if (patch.courseId && patch.courseId !== s.context.courseId) {
            const course = findCourse(patch.courseId)
            const mod = course?.modules.find((m) => m.id === patch.labModuleId) ?? course?.modules[0]
            next.labModuleId = mod?.id ?? ''
            next.stationId = mod?.stations[0]?.id ?? ''
            next.labStep = ''
          } else if (patch.labModuleId && patch.labModuleId !== s.context.labModuleId) {
            const mod = findModule(next.courseId, patch.labModuleId)
            next.stationId = mod?.stations[0]?.id ?? ''
            next.labStep = ''
          }
          return { context: next }
        }),

      setDraft: (draft) => set({ draft }),
      setLabStep: (labStep) => set((s) => ({ context: { ...s.context, labStep } })),

      addMeasurement: (entry) =>
        set((s) => ({ measurements: [...s.measurements, { id: uid('meas'), key: '', value: '', ...entry }] })),
      updateMeasurement: (id, patch) =>
        set((s) => ({ measurements: s.measurements.map((m) => (m.id === id ? { ...m, ...patch } : m)) })),
      removeMeasurement: (id) => set((s) => ({ measurements: s.measurements.filter((m) => m.id !== id) })),
      clearMeasurements: () => set({ measurements: [] }),

      requestTA: (reason) => set(s => ({ taRequest: mergeTARequest(s.taRequest, reason, s.context) })),
      clearTARequest: () => set({ taRequest: null }),

      addAttachment: (a) => set((s) => ({ pendingAttachments: [...s.pendingAttachments, a] })),
      removeAttachment: (id) =>
        set((s) => {
          const target = s.pendingAttachments.find((a) => a.id === id)
          if (target?.url.startsWith('blob:')) URL.revokeObjectURL(target.url)
          return { pendingAttachments: s.pendingAttachments.filter((a) => a.id !== id) }
        }),

      sendQuery: async (query, intent) => {
        const trimmed = query.trim()
        if (!trimmed || get().isStreaming) return
        const { context, studentId, sessionId, pendingAttachments, archive, includePriorContext } = get()
        // Only what the TA turned on for this course goes out (courses/tools.ts). Readings typed in
        // the question itself are still picked up, since that's just the student's own words.
        const tools = toolsFor(context.courseId)
        const pinnedImage = tools.benchPhoto ? get().pinnedImage : null
        const measurements = tools.measurements ? get().measurements : []

        const studentMsg: ChatMessage = {
          id: uid('msg'),
          role: 'student',
          content: trimmed,
          intent,
          attachments: pendingAttachments.length
            ? pendingAttachments.map(({ type, url, name }) => ({ type, url, name }))
            : undefined,
          createdAt: Date.now(),
        }
        const taMsg: TAMessage = {
          id: uid('msg'),
          role: 'ta',
          responseId: null,
          hintContent: '',
          socraticQuestions: [],
          citedConcepts: [],
          status: 'streaming',
          vote: null,
          createdAt: Date.now(),
        }

        // What the TA's lab session sees: the photo's file name ("jsmith_lab3.jpg") could name the student.
        const photoName = get().pinnedImage?.name
        const reported = photoName ? trimmed.split(photoName).join('photo') : trimmed

        // History is assembled from messages *before* this turn.
        const payload = assemblePayload({
          studentId,
          sessionId,
          courseId: context.courseId,
          labModuleId: context.labModuleId,
          labStep: context.labStep,
          query: trimmed,
          measurements: entriesToMeasurements(measurements),
          messages: get().messages,
          attachments: studentMsg.attachments,
          pinnedImage,
          analysisRequest: intent === 'analyze' && pinnedImage !== null,
          archive: includePriorContext && tools.memory ? archive : [],
        })

        set((s) => ({
          messages: [...s.messages, studentMsg, taMsg],
          pendingAttachments: [],
          draft: '',
          isStreaming: true,
          view: 'chat',
        }))

        controller = new AbortController()
        const patchTA = (patch: Partial<TAMessage>) =>
          set((s) => ({
            messages: s.messages.map((m): ChatMessage => (m.id === taMsg.id && m.role === 'ta' ? { ...m, ...patch } : m)),
          }))

        try {
          const res = await getAIClient().ask(payload, {
            signal: controller.signal,
            onChunk: (chunk) =>
              set((s) => ({
                messages: s.messages.map((m): ChatMessage =>
                  m.id === taMsg.id && m.role === 'ta' ? { ...m, hintContent: m.hintContent + chunk } : m,
                ),
              })),
          })
          const annotations = res.annotations && res.annotations.length > 0 ? res.annotations : undefined
          patchTA({
            responseId: res.responseId,
            hintContent: res.hintContent,
            socraticQuestions: res.socraticQuestions,
            citedConcepts: res.citedConcepts ?? [],
            annotations,
            responseType: res.responseType ?? 'hint',
            safetyLevel: res.safetyLevel ?? 'normal',
            needsTa: res.needsTa ?? false,
            solved: res.solved ?? false,
            ...(res.outOfScope ? { outOfScope: true } : {}),
            ...(res.assessedQuestion ? { assessedQuestion: true } : {}),
            ...(res.sources?.length ? { sources: res.sources } : {}),
            status: 'done',
          })
          // Into the TA's lab session, if one is running for this course (no name; sessions/types.ts).
          reportLabEvent(context.courseId, studentId, {
            kind: 'question',
            labModuleId: context.labModuleId,
            labStep: context.labStep,
            question: reported,
            responseType: res.responseType ?? 'hint',
            safetyLevel: res.safetyLevel ?? 'normal',
            needsTa: res.needsTa ?? false,
          })
          // The backend asked for a human: surface the banner without waiting for a click.
          if (res.needsTa || res.safetyLevel === 'danger' || res.responseType === 'safety_warning') {
            set(s => ({ taRequest: mergeTARequest(s.taRequest, res.safetyLevel === 'danger' || res.responseType === 'safety_warning' ? 'safety' : 'escalated', context) }))
          }
          if (annotations && get().pinnedImage) {
            set((s) => ({
              pinnedImage: s.pinnedImage ? { ...s.pinnedImage, annotations, analyzedAt: Date.now() } : null,
              pinnedPanelOpen: true,
              activeAnnotationId: null,
            }))
          }
        } catch (err) {
          if (isAbortError(err)) {
            // Keep whatever streamed; mark it complete so it stays useful.
            patchTA({ status: 'done' })
            reportLabEvent(context.courseId, studentId, { kind: 'question', labModuleId: context.labModuleId, labStep: context.labStep, question: reported })
          } else {
            patchTA({ status: 'error', error: (err as Error).message || 'Unknown error' })
          }
        } finally {
          controller = null
          set({ isStreaming: false })
        }
      },

      stopStreaming: () => controller?.abort(),

      retryLast: async () => {
        const msgs = get().messages
        const lastTA = [...msgs].reverse().find((m) => m.role === 'ta')
        const lastStudent = [...msgs].reverse().find((m) => m.role === 'student')
        if (!lastTA || !lastStudent || lastStudent.role !== 'student') return
        set({ messages: msgs.filter((m) => m.id !== lastTA.id && m.id !== lastStudent.id) })
        await get().sendQuery(lastStudent.content, lastStudent.intent)
      },

      vote: (messageId, vote) =>
        set((s) => ({
          messages: s.messages.map((m): ChatMessage => (m.id === messageId && m.role === 'ta' ? { ...m, vote } : m)),
        })),

      /**
       * Session-level feedback. Recording the answer is the eval signal; the TA also
       * responds to it so the button visibly does something: a wrap-up on "solved",
       * a nudge toward the next measurement on "not yet".
       */
      setSolved: (solved) => {
        const { feedback, isStreaming } = get()
        const changed = feedback.solved !== solved
        set({ feedback: { solved, answeredAt: solved === null ? null : Date.now() } })
        if (!changed || solved === null) {
          set({ feedbackNotice: solved === null ? { text: 'Cleared', at: Date.now() } : null })
          return
        }
        {
          const { context, studentId } = get()
          reportLabEvent(context.courseId, studentId, { kind: solved ? 'solved' : 'not_solved', labModuleId: context.labModuleId, labStep: context.labStep })
        }
        if (isStreaming) {
          set({ feedbackNotice: { text: 'Recorded', at: Date.now() } })
          return
        }
        set((s) => ({
          messages: [...s.messages, solved ? SOLVED_WRAP_UP() : NOT_YET_NUDGE()],
          feedbackNotice: { text: 'Recorded', at: Date.now() },
          view: 'chat',
        }))
      },

      clearFeedbackNotice: () => set({ feedbackNotice: null }),

      resetSession: () => {
        controller?.abort()
        const s = get()
        s.pendingAttachments.forEach((a) => a.url.startsWith('blob:') && URL.revokeObjectURL(a.url))
        const hadTurns = s.messages.some((m) => m.role === 'student')
        const archive = hadTurns ? [toArchived(s), ...s.archive].slice(0, ARCHIVE_LIMIT) : s.archive
        set({
          sessionId: uid('session'),
          sessionStartedAt: Date.now(),
          messages: [],
          pendingAttachments: [],
          isStreaming: false,
          feedback: { solved: null, answeredAt: null },
          feedbackNotice: null,
          draft: '',
          measurements: [],
          taRequest: null,
          archive,
          // The photo belongs to the bench, not the conversation; keep it but drop stale marks.
          pinnedImage: s.pinnedImage ? { ...s.pinnedImage, annotations: [], analyzedAt: null } : null,
          activeAnnotationId: null,
          view: 'chat',
        })
      },

      exportSession: () => {
        const { sessionId, studentId, context, messages, feedback, pinnedImage, measurements, taRequest } = get()
        return JSON.stringify(
          {
            exportedAt: new Date().toISOString(),
            sessionId,
            studentId,
            context,
            measurements: entriesToMeasurements(measurements),
            taRequest,
            feedback,
            pinnedImage: pinnedImage ? { name: pinnedImage.name, annotations: pinnedImage.annotations } : null,
            messages: stripAttachments(messages),
          },
          null,
          2,
        )
      },

      pinImage: (img) =>
        set({ pinnedImage: { ...img, annotations: [], analyzedAt: null }, activeAnnotationId: null, pinnedPanelOpen: true }),
      unpinImage: () => set({ pinnedImage: null, activeAnnotationId: null }),
      setActiveAnnotation: (id) => set({ activeAnnotationId: id }),
      setPinnedPanelOpen: (open) => set({ pinnedPanelOpen: open }),

      analyzePinnedImage: async () => {
        const { pinnedImage, isStreaming } = get()
        if (!pinnedImage || isStreaming) return
        await get().sendQuery(`Look at my pinned photo (${pinnedImage.name}). What parts can you identify, and what should I check first?`, 'analyze')
      },

      setIncludePriorContext: (on) => set({ includePriorContext: on }),

      resumeArchived: (sessionId) => {
        const s = get()
        if (s.isStreaming) return
        const target = s.archive.find((a) => a.sessionId === sessionId)
        if (!target) return
        const hadTurns = s.messages.some((m) => m.role === 'student')
        const rest = s.archive.filter((a) => a.sessionId !== sessionId)
        const archive = hadTurns ? [toArchived(s), ...rest].slice(0, ARCHIVE_LIMIT) : rest
        set({
          sessionId: target.sessionId,
          sessionStartedAt: target.startedAt,
          // The session's lab may have been deleted (uploaded labs) or renamed (catalog) since.
          context: resolveContext(target.context),
          messages: target.messages,
          feedback: { solved: target.solved, answeredAt: target.solved === null ? null : target.endedAt },
          feedbackNotice: null,
          pendingAttachments: [],
          draft: '',
          measurements: [],
          taRequest: null,
          archive,
          activeAnnotationId: null,
          view: 'chat',
        })
      },

      deleteArchived: (sessionId) => set((s) => ({ archive: s.archive.filter((a) => a.sessionId !== sessionId) })),
      clearArchive: () => set({ archive: [] }),

      exportArchived: (sessionId) => {
        const a = get().archive.find((x) => x.sessionId === sessionId)
        return a ? JSON.stringify({ exportedAt: new Date().toISOString(), studentId: get().studentId, ...a }, null, 2) : null
      },
    }),
    {
      name: 'ai-ta-session-v1',
      // With login on, history is saved per signed-in student (this browser or the student server,
      // see lib/history.ts) and hydration waits for sign-in (useAuthStore). With it off, one history
      // per browser, exactly as before login existed.
      storage: createJSONStorage(() => (REQUIRE_LOGIN ? historyScope.storage : localStorage)),
      skipHydration: REQUIRE_LOGIN,
      merge: (persisted, current) => {
        const p = (persisted ?? {}) as Partial<SessionState>
        // The catalog can change between visits, so a restored context is re-validated against it.
        return { ...current, ...p, context: resolveContext({ ...current.context, ...(p.context ?? {}) }) }
      },
      partialize: (s) => ({
        studentId: s.studentId,
        sessionId: s.sessionId,
        sessionStartedAt: s.sessionStartedAt,
        context: s.context,
        // Never persist an in-flight stream; downgrade it to an error the student can retry.
        messages: s.messages.map((m): ChatMessage =>
          m.role === 'ta' && m.status === 'streaming' ? { ...m, status: 'error', error: 'Interrupted' } : m,
        ),
        feedback: s.feedback,
        draft: s.draft,
        measurements: s.measurements,
        taRequest: s.taRequest,
        view: s.view,
        sidebarCollapsed: s.sidebarCollapsed,
        pinnedImage: s.pinnedImage,
        pinnedPanelOpen: s.pinnedPanelOpen,
        archive: s.archive,
        includePriorContext: s.includePriorContext,
      }),
    },
  ),
)

// Another device saved newer history (or this tab came back into view): load it, unless the TA is
// mid-answer, in which case the next save notices the newer version and reloads then.
historyScope.onRemoteChange(() => {
  if (!useSessionStore.getState().isStreaming) void useSessionStore.persist.rehydrate()
})

// A TA can delete or rename a lab, or the server's courses arrive after the saved context: keep it on a real lab.
useCourseStore.subscribe((s, prev) => {
  if (s.courses === prev.courses) return
  const { context } = useSessionStore.getState()
  const next = resolveContext(context)
  if (next.courseId !== context.courseId || next.labModuleId !== context.labModuleId || next.stationId !== context.stationId || next.labStep !== context.labStep) {
    useSessionStore.setState({ context: next })
  }
})

/** Selector helpers shared by the dashboard and sidebar. */
export function selectStats(s: SessionState) {
  const finished = s.archive
  const answered = finished.filter((a) => a.solved !== null)
  const solved = answered.filter((a) => a.solved === true).length
  const votes = [...finished.flatMap((a) => a.messages), ...s.messages].filter((m) => m.role === 'ta' && m.vote !== null)
  const helpful = votes.filter((m) => m.role === 'ta' && m.vote === 'up').length
  return {
    sessions: finished.length + (s.messages.some((m) => m.role === 'student') ? 1 : 0),
    solvedRate: answered.length ? solved / answered.length : null,
    helpfulRate: votes.length ? helpful / votes.length : null,
    turnsThisSession: s.messages.filter((m) => m.role === 'student').length,
  }
}

export type { ImageAnnotation }

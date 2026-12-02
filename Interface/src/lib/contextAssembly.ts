/**
 * Context Assembly Layer.
 *
 * Turns UI state (query, selected lab context, conversation, pinned photo,
 * previous sessions) into the StudentQueryPayload the Intelligence team
 * consumes. Kept pure so the eval team can unit-test it and so the shape is
 * reviewable in one place.
 */
import type { ArchivedSession, ChatMessage, Measurements, PinnedImage, PriorSessionContext, StudentQueryPayload } from '../types/api'
import { findModule } from '../data/labCatalog'
import { mergeMeasurements, parseMeasurements } from './measurements'

/** Number of prior turns to include. Keeps payloads bounded for the model context window. */
export const HISTORY_WINDOW = 12
/** Number of previous sessions summarized into the payload. */
export const PRIOR_SESSION_WINDOW = 3

export function toHistory(messages: ChatMessage[]): StudentQueryPayload['history'] {
  return messages
    .filter((m) => (m.role === 'ta' ? m.status === 'done' && !m.local : true))
    .map((m) =>
      m.role === 'student'
        ? { role: 'student' as const, content: m.content }
        : {
            role: 'ta' as const,
            // Serialize a TA turn as hint + questions so the model sees what it already asked.
            content: [m.hintContent, ...m.socraticQuestions.map((q) => `Q: ${q}`)].join('\n'),
          },
    )
    .slice(-HISTORY_WINDOW)
}

function firstSentence(text: string, max = 160): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  const cut = flat.search(/[.!?]\s/)
  const s = cut > 0 ? flat.slice(0, cut + 1) : flat
  return s.length > max ? `${s.slice(0, max - 1)}…` : s
}

/** One-paragraph memory of a finished session. Plain prose so any model can read it. */
export function summarizeSession(a: ArchivedSession): string {
  const lab = findModule(a.context.courseId, a.context.labModuleId)?.label ?? a.context.labModuleId
  const opening = a.messages.find((m) => m.role === 'student')
  const lastHint = [...a.messages].reverse().find((m) => m.role === 'ta' && m.status === 'done' && !m.local)
  const parts = [
    `${lab}: ${a.turns} student turn${a.turns === 1 ? '' : 's'}`,
    a.solved === true ? 'marked solved' : a.solved === false ? 'marked not solved' : 'no outcome recorded',
  ]
  if (opening) parts.push(`opened with "${firstSentence(opening.content, 140)}"`)
  if (lastHint && lastHint.role === 'ta') parts.push(`last hint: "${firstSentence(lastHint.hintContent, 140)}"`)
  return `${parts.join('; ')}.`
}

export function toPriorSessions(archive: ArchivedSession[], courseId: string): PriorSessionContext[] {
  return archive
    .filter((a) => a.context.courseId === courseId && a.turns > 0)
    .sort((a, b) => b.endedAt - a.endedAt)
    .slice(0, PRIOR_SESSION_WINDOW)
    .map((a) => ({
      sessionId: a.sessionId,
      labModuleId: a.context.labModuleId,
      endedAt: new Date(a.endedAt).toISOString(),
      solved: a.solved,
      summary: summarizeSession(a),
    }))
}

export interface AssembleInput {
  studentId: string
  sessionId: string
  courseId: string
  labModuleId: string
  /** Procedure step id, '' when unknown. */
  labStep?: string
  query: string
  /** Readings typed into the sidebar tray; numbers in the query text are parsed and merged. */
  measurements?: Measurements
  messages: ChatMessage[]
  attachments?: Array<{ type: 'image' | 'video'; url: string }>
  pinnedImage?: PinnedImage | null
  analysisRequest?: boolean
  /** Archive to summarize; pass an empty array when the student opted out. */
  archive?: ArchivedSession[]
}

export function assemblePayload(input: AssembleInput): StudentQueryPayload {
  const query = input.query.trim()
  const payload: StudentQueryPayload = {
    studentId: input.studentId,
    sessionId: input.sessionId,
    courseId: input.courseId,
    labModuleId: input.labModuleId,
    query,
    history: toHistory(input.messages),
  }
  if (input.labStep) payload.labStep = input.labStep
  const measurements = mergeMeasurements(input.measurements ?? {}, parseMeasurements(query))
  if (measurements) payload.measurements = measurements
  if (input.attachments && input.attachments.length > 0) {
    payload.attachments = input.attachments.map(({ type, url }) => ({ type, url }))
  }
  if (input.pinnedImage) {
    payload.pinnedImage = { url: input.pinnedImage.dataUrl, name: input.pinnedImage.name }
    if (input.analysisRequest) payload.analysisRequest = true
  }
  if (input.archive && input.archive.length > 0) {
    const priors = toPriorSessions(input.archive, input.courseId)
    if (priors.length > 0) payload.priorSessions = priors
  }
  return payload
}

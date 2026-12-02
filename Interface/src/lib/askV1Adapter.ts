/**
 * Adapter between the UI's camelCase contract (`types/api.ts`) and Intelligence API v0.1
 * (`types/askV1.ts`, POST /v1/ask).
 *
 *   askV1Gap            StudentQueryPayload -> a local reply when v0.1 can't take this question
 *   toAskV1Request      StudentQueryPayload -> AskV1Request
 *   fromAskV1Response   AskV1Response       -> AIResponsePayload
 *
 * v0.1 is text only: no lab step, readings, photo, course or student id goes out. The UI keeps
 * collecting them (the mock engine and the older contract still use them).
 * Pure and defensive, like lib/intelligenceAdapter.ts.
 */
import type { AIResponsePayload, ManualSource, StudentQueryPayload } from '../types/api'
import {
  ASK_V1_LAB_ID,
  ASK_V1_MAX_HISTORY,
  ASK_V1_MAX_MESSAGE,
  ASK_V1_MAX_TURN_CHARS,
  type AskV1Request,
  type AskV1Response,
  type AskV1Turn,
} from '../types/askV1'
import { toIntelligenceLabId } from './intelligenceAdapter'
import { uid } from './id'

/**
 * Turns of history sent with each question. Intelligence reads only the newest 6
 * (RAG_MAX_HISTORY_TURNS), so sending more would just move more student text over the network.
 */
export const ASK_V1_HISTORY_SENT = 6

/** The module id our catalog uses for the "General question" entry (no lab manual behind it). */
const GENERAL_LAB_ID = 'general'

/**
 * Questions v0.1 can't take, answered locally instead of sending a request that would fail:
 *   - "General question" has no lab, and v0.1 needs one.
 *   - Labs whose id isn't `lab_<n>` (every TA-uploaded lab is `custom_…`) would get a 422.
 *   - Messages over 2000 characters would get a 422 (the composer already stops at 2000).
 * Returns null when the question can go out as is.
 */
export function askV1Gap(p: StudentQueryPayload): AIResponsePayload | null {
  const labId = toIntelligenceLabId(p.courseId, p.labModuleId)
  if (labId === GENERAL_LAB_ID) {
    return localReply(
      'Right now I can only answer questions about a specific lab, using its manual. Pick your lab in the sidebar and ask again. For anything else, a lab TA can help.',
      { needsTa: false },
    )
  }
  if (!ASK_V1_LAB_ID.test(labId)) {
    return localReply(
      'This lab isn’t connected to the TA’s lab-manual search yet, so I can’t answer from its manual. Ask a lab TA at your bench, or switch to a lab that is connected.',
      { needsTa: true },
    )
  }
  if (p.query.trim().length > ASK_V1_MAX_MESSAGE) {
    return localReply(`That message is longer than ${ASK_V1_MAX_MESSAGE.toLocaleString('en-US')} characters. Shorten it to the part you’re stuck on and send it again.`, {
      needsTa: false,
    })
  }
  return null
}

function localReply(text: string, { needsTa }: { needsTa: boolean }): AIResponsePayload {
  return {
    responseId: uid('local'),
    hintContent: text,
    socraticQuestions: [],
    citedConcepts: [],
    responseType: needsTa ? 'escalate_to_ta' : 'hint',
    safetyLevel: 'normal',
    needsTa,
    solved: false,
    outOfScope: true,
  }
}

const clip = (s: string, max: number) => (s.length > max ? s.slice(0, max) : s)

/** Our `student` / `ta` turns as v0.1 `user` / `assistant`, newest ASK_V1_HISTORY_SENT, oldest first. */
export function toAskV1History(history: StudentQueryPayload['history']): AskV1Turn[] {
  return history
    .filter((t) => typeof t.content === 'string' && t.content.trim().length > 0)
    .map((t): AskV1Turn => ({ role: t.role === 'student' ? 'user' : 'assistant', content: clip(t.content, ASK_V1_MAX_TURN_CHARS) }))
    .slice(-Math.min(ASK_V1_HISTORY_SENT, ASK_V1_MAX_HISTORY))
}

export function toAskV1Request(p: StudentQueryPayload): AskV1Request {
  const req: AskV1Request = {
    lab_id: toIntelligenceLabId(p.courseId, p.labModuleId),
    message: clip(p.query.trim(), ASK_V1_MAX_MESSAGE),
    session_id: p.sessionId,
  }
  const history = toAskV1History(p.history)
  if (history.length) req.history = history
  return req
}

// ---------------------------------------------------------------- response

const CHUNK_TYPES = ['concept', 'procedure', 'safety', 'assessed_question'] as const
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)

export function toManualSource(raw: unknown): ManualSource | null {
  if (!raw || typeof raw !== 'object') return null
  const s = raw as Record<string, unknown>
  const chunkId = num(s.chunk_id)
  if (chunkId === null) return null
  return {
    chunkId,
    pageStart: num(s.page_start),
    pageEnd: num(s.page_end),
    section: typeof s.section === 'string' ? s.section : null,
    type: (CHUNK_TYPES as readonly unknown[]).includes(s.type) ? (s.type as ManualSource['type']) : null,
    similarity: num(s.similarity) ?? 0,
  }
}

/**
 * v0.1 has no response_type; the flags carry the meaning:
 *   emergency      -> safety_warning, danger, TA flagged (red banner)
 *   escalate_to_ta -> escalate_to_ta ("Ask a TA"); out_of_scope words that prompt for "not in the manual"
 *   otherwise      -> hint (assessed_question_in_context is kept for evals; the reply is already guidance only)
 */
export function fromAskV1Response(res: AskV1Response | Record<string, unknown>): AIResponsePayload {
  const r = res as Record<string, unknown>
  const flags = (r.flags && typeof r.flags === 'object' ? r.flags : {}) as Record<string, unknown>
  const emergency = flags.emergency === true
  const outOfScope = flags.out_of_scope === true
  const escalate = flags.escalate_to_ta === true || emergency || outOfScope
  const sources = Array.isArray(r.sources) ? r.sources.map(toManualSource).filter((s): s is ManualSource => s !== null) : []

  return {
    responseId: typeof r.request_id === 'string' && r.request_id ? r.request_id : uid('resp'),
    hintContent: typeof r.reply === 'string' ? r.reply : '',
    socraticQuestions: [],
    citedConcepts: [],
    responseType: emergency ? 'safety_warning' : escalate ? 'escalate_to_ta' : 'hint',
    safetyLevel: emergency ? 'danger' : 'normal',
    needsTa: escalate,
    solved: false,
    outOfScope,
    assessedQuestion: flags.assessed_question_in_context === true,
    ...(sources.length ? { sources } : {}),
  }
}

/** Shape check for the contract-check script and the tests. Empty array = valid. */
export function validateAskV1Response(r: unknown): string[] {
  const errors: string[] = []
  if (!r || typeof r !== 'object') return ['response is not an object']
  const o = r as Record<string, unknown>
  if (typeof o.request_id !== 'string' || !o.request_id) errors.push('request_id: required string')
  if (typeof o.reply !== 'string' || !o.reply.trim()) errors.push('reply: required non-empty string')
  if (!Array.isArray(o.sources)) errors.push('sources: array')
  else o.sources.forEach((s, i) => toManualSource(s) || errors.push(`sources[${i}]: needs a numeric chunk_id`))
  const f = o.flags as Record<string, unknown> | undefined
  if (!f || typeof f !== 'object') errors.push('flags: object')
  else for (const k of ['out_of_scope', 'assessed_question_in_context', 'escalate_to_ta', 'emergency']) if (typeof f[k] !== 'boolean') errors.push(`flags.${k}: boolean`)
  if (f && f.emergency === true && f.escalate_to_ta !== true) errors.push('flags.emergency should set escalate_to_ta')
  if (f && f.out_of_scope === true && f.escalate_to_ta !== true) errors.push('flags.out_of_scope should set escalate_to_ta')
  return errors
}

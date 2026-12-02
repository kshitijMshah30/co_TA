/**
 * Lab sessions: a TA starts one for the length of a lab (like starting class in iClicker). While it
 * is live, every question a student in that course asks is logged without their name; when it ends
 * the TA gets a summary of what the class asked (sessions/summary.ts). See docs/LAB_SESSIONS.md.
 */
import type { ResponseType, SafetyLevel } from '../types/api'

export interface LabSession {
  id: string
  courseId: string
  /** The lab the TA is running; questions from students on other labs are still kept, but the summary leads with this one. */
  labModuleId: string
  startedAt: number
  /** Planned end. The session stops taking questions at this time even if the TA forgets to end it. */
  endsAt: number
  /** When the TA ended it early, else null. */
  endedAt: number | null
}

export type SessionEventKind = 'question' | 'solved' | 'not_solved'

/** One thing a student did during a live session. Never carries a name or email. */
export interface SessionEvent {
  /** Stable per student within one session (a hash), so the summary can count students without naming them. */
  participant: string
  at: number
  kind: SessionEventKind
  labModuleId: string
  /** Step the student had picked, or ''. */
  labStep: string
  /** The question as typed ('question' events only). */
  question?: string
  /** What the AI turn was (questions only), so the summary can count safety warnings and hand-offs. */
  responseType?: ResponseType
  safetyLevel?: SafetyLevel
  needsTa?: boolean
}

/** What a student sends when recording; the participant is filled in by whoever stores it. */
export type SessionEventInput = Omit<SessionEvent, 'participant' | 'at'>

/** Longest question kept; longer ones are cut. */
export const MAX_QUESTION_CHARS = 2000
/** Most events one student can add to one session (a 2-hour lab is far below this). */
export const MAX_EVENTS_PER_PARTICIPANT = 300
/** Most events one session keeps. */
export const MAX_EVENTS_PER_SESSION = 10_000
export const MIN_SESSION_MINUTES = 5
export const MAX_SESSION_MINUTES = 6 * 60
/** ECE 20007 labs run 1 h 50 min. */
export const DEFAULT_SESSION_MINUTES = 110

export const isLive = (s: LabSession, now = Date.now()) => s.endedAt === null && now < s.endsAt

/** When the session stopped (or will stop) taking questions. */
export const closedAt = (s: LabSession) => s.endedAt ?? s.endsAt

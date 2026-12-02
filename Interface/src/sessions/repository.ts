/**
 * Where lab sessions live, behind one interface (like courses/repository.ts):
 *
 *   browser  localStorage on this computer. The TA and the students have to use the same browser,
 *            so this is for the demo and for trying it out; a real lab needs the server.
 *   server   the student server's database (docs/LAB_SESSIONS.md): the TA starts a session on their
 *            laptop and every signed-in student in the course is part of it.
 *
 *   GET    {base}/api/lab-sessions/live?courseId=   signed-in student or TA -> {session} (session null when none)
 *   POST   {base}/api/lab-sessions/:id/events       signed-in student in the course -> 204
 *   GET    {base}/api/lab-sessions?courseId=        TA -> [listing]
 *   POST   {base}/api/lab-sessions                  TA {courseId, labModuleId, minutes} -> 201 session
 *   POST   {base}/api/lab-sessions/:id/end          TA -> 200 session
 *   GET    {base}/api/lab-sessions/:id/events?after= TA -> {session, events, cursor}  (only events after the cursor)
 *   DELETE {base}/api/lab-sessions/:id              TA -> 204
 */
import { sha256Hex } from '../lib/auth'
import { uid } from '../lib/id'
import {
  isLive,
  MAX_EVENTS_PER_PARTICIPANT,
  MAX_EVENTS_PER_SESSION,
  MAX_QUESTION_CHARS,
  MAX_SESSION_MINUTES,
  MIN_SESSION_MINUTES,
  type LabSession,
  type SessionEvent,
  type SessionEventInput,
} from './types'

/** A session plus the counts the TA's list shows. */
export interface LabSessionListing extends LabSession {
  questions: number
  participants: number
}

export interface LabSessionRepository {
  readonly kind: 'browser' | 'server'
  /** The course's live session, or null. */
  live(courseId: string): Promise<LabSession | null>
  /** Logs one thing a student did. The browser store hashes `studentId`; the server ignores it and uses the sign-in cookie. */
  record(sessionId: string, studentId: string, event: SessionEventInput): Promise<void>

  /** TA: the course's sessions, newest first. */
  list(courseId: string): Promise<LabSessionListing[]>
  start(courseId: string, labModuleId: string, minutes: number): Promise<LabSession>
  end(id: string): Promise<LabSession>
  /** Events after `after` (a cursor from an earlier call; 0 = from the start), so a live view only fetches what's new. */
  events(id: string, after?: number): Promise<{ session: LabSession; events: SessionEvent[]; cursor: number }>
  remove(id: string): Promise<void>
}

export class LabSessionError extends Error {
  readonly field: 'taKey' | 'general'
  constructor(message: string, field: LabSessionError['field'] = 'general') {
    super(message)
    this.name = 'LabSessionError'
    this.field = field
  }
}

const RESPONSE_TYPES = new Set(['hint', 'clarifying_question', 'concept_explanation', 'safety_warning', 'escalate_to_ta', 'solved'])
const SAFETY_LEVELS = new Set(['normal', 'caution', 'danger'])
const short = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '')

/** The event as it will be stored, or null when it isn't one. Same rules as the server (server/student-server.mjs). */
export function cleanEvent(raw: unknown): SessionEventInput | null {
  if (!raw || typeof raw !== 'object') return null
  const e = raw as Record<string, unknown>
  if (e.kind !== 'question' && e.kind !== 'solved' && e.kind !== 'not_solved') return null
  const labModuleId = short(e.labModuleId, 100)
  if (!labModuleId) return null
  const out: SessionEventInput = { kind: e.kind, labModuleId, labStep: short(e.labStep, 100) }
  if (e.kind === 'question') {
    const question = short(e.question, MAX_QUESTION_CHARS).trim()
    if (!question) return null
    out.question = question
    if (typeof e.responseType === 'string' && RESPONSE_TYPES.has(e.responseType)) out.responseType = e.responseType as SessionEventInput['responseType']
    if (typeof e.safetyLevel === 'string' && SAFETY_LEVELS.has(e.safetyLevel)) out.safetyLevel = e.safetyLevel as SessionEventInput['safetyLevel']
    if (e.needsTa === true) out.needsTa = true
  }
  return out
}

export function minutesError(minutes: number): string | null {
  if (!Number.isInteger(minutes) || minutes < MIN_SESSION_MINUTES || minutes > MAX_SESSION_MINUTES)
    return `Pick a length between ${MIN_SESSION_MINUTES} minutes and ${MAX_SESSION_MINUTES / 60} hours.`
  return null
}

// ---------------------------------------------------------------- browser

type Backing = Pick<Storage, 'getItem' | 'setItem'>

export const LAB_SESSIONS_KEY = 'ai-ta-lab-sessions-v1'
/** Older sessions past this many are dropped from the browser, oldest first. */
const MAX_BROWSER_SESSIONS = 50

interface Saved {
  /** Each with its `salt` (random, never returned), like the server's lab_sessions row. */
  sessions: Array<LabSession & { salt?: string }>
  events: Record<string, SessionEvent[]>
}

/** A stored session without its salt. */
const bare = ({ id, courseId, labModuleId, startedAt, endsAt, endedAt }: LabSession): LabSession => ({ id, courseId, labModuleId, startedAt, endsAt, endedAt })

export function browserLabSessions(backing: () => Backing | undefined = () => (typeof localStorage === 'undefined' ? undefined : localStorage), now = () => Date.now()): LabSessionRepository {
  const read = (): Saved => {
    try {
      const raw = JSON.parse(backing()?.getItem(LAB_SESSIONS_KEY) ?? 'null') as Partial<Saved> | null
      const sessions = Array.isArray(raw?.sessions) ? raw.sessions.filter((s): s is LabSession => typeof s?.id === 'string' && typeof s.courseId === 'string') : []
      const events = raw?.events && typeof raw.events === 'object' ? raw.events : {}
      return { sessions, events }
    } catch {
      return { sessions: [], events: {} }
    }
  }
  const write = (next: Saved) => {
    const b = backing()
    if (!b) throw new LabSessionError('This browser is blocking site storage, so the session can’t be saved.')
    const keep = [...next.sessions].sort((a, b) => b.startedAt - a.startedAt).slice(0, MAX_BROWSER_SESSIONS)
    const ids = new Set(keep.map((s) => s.id))
    b.setItem(LAB_SESSIONS_KEY, JSON.stringify({ sessions: keep, events: Object.fromEntries(Object.entries(next.events).filter(([id]) => ids.has(id))) }))
  }
  const find = (saved: Saved, id: string) => {
    const s = saved.sessions.find((x) => x.id === id)
    if (!s) throw new LabSessionError('That lab session no longer exists.')
    return s
  }

  return {
    kind: 'browser',

    live: async (courseId) => {
      const s = read().sessions.find((x) => x.courseId === courseId && isLive(x, now()))
      return s ? bare(s) : null
    },

    async record(sessionId, studentId, input) {
      const event = cleanEvent(input)
      const saved = read()
      const session = saved.sessions.find((s) => s.id === sessionId)
      if (!event || !session || !isLive(session, now())) return
      const participant = (await sha256Hex(`${session.salt ?? sessionId}:${studentId}`)).slice(0, 16)
      const list = saved.events[sessionId] ?? []
      if (list.length >= MAX_EVENTS_PER_SESSION || list.filter((e) => e.participant === participant).length >= MAX_EVENTS_PER_PARTICIPANT) return
      write({ ...saved, events: { ...saved.events, [sessionId]: [...list, { ...event, participant, at: now() }] } })
    },

    async list(courseId) {
      const saved = read()
      return saved.sessions
        .filter((s) => s.courseId === courseId)
        .sort((a, b) => b.startedAt - a.startedAt)
        .map((s) => {
          const ev = saved.events[s.id] ?? []
          return { ...bare(s), questions: ev.filter((e) => e.kind === 'question').length, participants: new Set(ev.map((e) => e.participant)).size }
        })
    },

    async start(courseId, labModuleId, minutes) {
      const problem = minutesError(minutes)
      if (problem) throw new LabSessionError(problem)
      const saved = read()
      if (saved.sessions.some((s) => s.courseId === courseId && isLive(s, now()))) throw new LabSessionError('This course already has a live session. End it before starting another.')
      const t = now()
      const session: LabSession = { id: uid('labsession'), courseId, labModuleId, startedAt: t, endsAt: t + minutes * 60_000, endedAt: null }
      write({ ...saved, sessions: [...saved.sessions, { ...session, salt: uid('salt') + uid('') }] })
      return session
    },

    async end(id) {
      const saved = read()
      const s = find(saved, id)
      // Once it stops taking questions the salt isn't needed; without it nobody can redo the hash.
      const ended = { ...s, endedAt: isLive(s, now()) ? now() : s.endedAt, salt: '' }
      write({ ...saved, sessions: saved.sessions.map((x) => (x.id === id ? ended : x)) })
      return bare(ended)
    },

    async events(id, after = 0) {
      const saved = read()
      const all = saved.events[id] ?? []
      return { session: bare(find(saved, id)), events: all.slice(after), cursor: all.length }
    },

    async remove(id) {
      const saved = read()
      const { [id]: _gone, ...events } = saved.events
      write({ sessions: saved.sessions.filter((s) => s.id !== id), events })
    },
  }
}

// ---------------------------------------------------------------- server

export interface ServerLabSessionsOptions {
  baseUrl?: string
  fetchImpl?: typeof fetch
  /** The TA key the server was started with (TA_KEY); a TA signed in with the TEST TA cookie doesn't need it. */
  taKey?: () => string
}

function toSession(raw: unknown): LabSession | null {
  if (!raw || typeof raw !== 'object') return null
  const s = raw as Record<string, unknown>
  if (typeof s.id !== 'string' || typeof s.courseId !== 'string' || typeof s.labModuleId !== 'string') return null
  if (typeof s.startedAt !== 'number' || typeof s.endsAt !== 'number') return null
  return { id: s.id, courseId: s.courseId, labModuleId: s.labModuleId, startedAt: s.startedAt, endsAt: s.endsAt, endedAt: typeof s.endedAt === 'number' ? s.endedAt : null }
}

export function serverLabSessions(options: ServerLabSessionsOptions = {}): LabSessionRepository {
  const base = (options.baseUrl ?? '').replace(/\/$/, '')
  const doFetch = options.fetchImpl ?? ((...args: Parameters<typeof fetch>) => fetch(...args))
  const taKey = options.taKey ?? (() => '')

  async function call(method: string, path: string, body?: object, asTa = false): Promise<unknown> {
    let res: Response
    try {
      res = await doFetch(`${base}${path}`, {
        method,
        credentials: 'include',
        headers: { Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}), ...(asTa ? { 'X-TA-Key': taKey() } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      })
    } catch {
      throw new LabSessionError('Can’t reach the class server. Is it running (npm run server)?')
    }
    if (res.status === 204) return null
    const data = (await res.json().catch(() => null)) as { error?: string; field?: string } | null
    if (!res.ok) throw new LabSessionError(data?.error ?? `The class server responded ${res.status}.`, data?.field === 'taKey' ? 'taKey' : 'general')
    return data
  }

  const parse = (raw: unknown) => {
    const s = toSession(raw)
    if (!s) throw new LabSessionError('The class server sent a session this app can’t read.')
    return s
  }
  const q = (courseId: string) => `?courseId=${encodeURIComponent(courseId)}`
  const at = (id: string) => `/api/lab-sessions/${encodeURIComponent(id)}`

  return {
    kind: 'server',

    async live(courseId) {
      // With the TA key when there is one, so a TA's own check works too (students have none; it isn't counted as a miss).
      const data = (await call('GET', `/api/lab-sessions/live${q(courseId)}`, undefined, Boolean(taKey()))) as { session?: unknown } | null
      return toSession(data?.session)
    },

    async record(sessionId, _studentId, input) {
      const event = cleanEvent(input)
      if (event) await call('POST', `${at(sessionId)}/events`, event)
    },

    async list(courseId) {
      const data = await call('GET', `/api/lab-sessions${q(courseId)}`, undefined, true)
      return (Array.isArray(data) ? data : []).flatMap((raw) => {
        const s = toSession(raw)
        const r = raw as { questions?: unknown; participants?: unknown }
        return s ? [{ ...s, questions: Number(r.questions) || 0, participants: Number(r.participants) || 0 }] : []
      })
    },

    start: async (courseId, labModuleId, minutes) => parse(await call('POST', '/api/lab-sessions', { courseId, labModuleId, minutes }, true)),
    end: async (id) => parse(await call('POST', `${at(id)}/end`, {}, true)),

    async events(id, after = 0) {
      const data = (await call('GET', `${at(id)}/events${after > 0 ? `?after=${after}` : ''}`, undefined, true)) as { session?: unknown; events?: unknown; cursor?: unknown } | null
      const events = (Array.isArray(data?.events) ? data.events : []).flatMap((raw): SessionEvent[] => {
        const e = cleanEvent(raw)
        const r = raw as { participant?: unknown; at?: unknown }
        return e && typeof r.participant === 'string' && typeof r.at === 'number' ? [{ ...e, participant: r.participant, at: r.at }] : []
      })
      return { session: parse(data?.session), events, cursor: typeof data?.cursor === 'number' ? data.cursor : after }
    },

    async remove(id) {
      await call('DELETE', at(id), undefined, true)
    },
  }
}

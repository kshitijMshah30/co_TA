/**
 * Client for Intelligence API v0.1 (co_TA `API_CONTRACT.md`):
 *
 *   POST {base}/v1/ask   body AskV1Request (JSON)  ->  200 AskV1Response (JSON, not streamed in v0.1)
 *
 * Two routes to it, chosen by VITE_ASK_VIA (services/config.ts):
 *   relay   POST /api/ai-ta/ask on our student server, which checks the student is signed in and adds
 *           Intelligence's service token (what the contract asks for before real students use it)
 *   direct  the browser calls Intelligence itself; local development only (their CORS must allow us)
 * Both speak the same body, so this one class serves both.
 *
 * Selected with VITE_BACKEND_CONTRACT=ask-v1 (the default). The older flow-doc client
 * (services/intelligenceClient.ts) is untouched and still selectable.
 */
import type { AIResponsePayload, StudentQueryPayload } from '../types/api'
import { ASK_V1_PATH, type AskV1Response } from '../types/askV1'
import { askV1Gap, fromAskV1Response, toAskV1Request } from '../lib/askV1Adapter'
import { uid } from '../lib/id'
import type { AIClient, StreamHandlers } from './aiClient'

/** Path of the student server's relay (server/student-server.mjs). */
export const ASK_RELAY_PATH = '/api/ai-ta/ask'

export interface AskV1ClientOptions {
  /** Intelligence's origin (direct) or the student server's origin, '' for same origin (relay). */
  baseUrl: string
  path?: string
  timeoutMs?: number
  /** Direct mode only, for a protected dev server. Never a real service token: that lives on the relay. */
  authHeader?: string
  /** Relay mode: send the session cookie. */
  withCredentials?: boolean
  fetchImpl?: typeof fetch
}

/** The contract asks for a friendly fallback on any non-200. */
const UNAVAILABLE = 'co_TA is having trouble right now. Please ask a lab TA at your bench.'

export class AskV1Client implements AIClient {
  readonly mode = 'http' as const
  private readonly baseUrl: string
  private readonly path: string
  private readonly timeoutMs: number
  private readonly authHeader?: string
  private readonly withCredentials: boolean
  private readonly fetchImpl: typeof fetch

  constructor(o: AskV1ClientOptions) {
    this.baseUrl = o.baseUrl.replace(/\/$/, '')
    this.path = o.path || ASK_V1_PATH
    this.timeoutMs = o.timeoutMs && o.timeoutMs > 0 ? o.timeoutMs : 60_000
    this.authHeader = o.authHeader || undefined
    this.withCredentials = Boolean(o.withCredentials)
    this.fetchImpl = o.fetchImpl ?? ((...a) => fetch(...a))
  }

  get url(): string {
    return `${this.baseUrl}${this.path}`
  }

  async ask(payload: StudentQueryPayload, { onChunk, signal }: StreamHandlers): Promise<AIResponsePayload> {
    const local = payload.analysisRequest ? photoNotice() : askV1Gap(payload)
    if (local) {
      onChunk(local.hintContent)
      return local
    }

    const req = toAskV1Request(payload)
    const headers: Record<string, string> = { Accept: 'application/json', 'Content-Type': 'application/json' }
    if (this.authHeader) headers.Authorization = this.authHeader

    const timeout = AbortSignal.timeout(this.timeoutMs)
    const combined = signal ? AbortSignal.any([signal, timeout]) : timeout

    if (import.meta.env?.DEV) {
      console.groupCollapsed(`%c[aiClient:ask-v1] POST ${this.url} lab=${req.lab_id} history=${req.history?.length ?? 0}`, 'color:#0e7c5b;font-weight:600')
      console.log(JSON.stringify(req, null, 2))
      console.groupEnd()
    }

    let res: Response
    try {
      res = await this.fetchImpl(this.url, {
        method: 'POST',
        headers,
        body: JSON.stringify(req),
        signal: combined,
        ...(this.withCredentials ? { credentials: 'include' as const } : {}),
      })
    } catch (err) {
      if (timeout.aborted && !signal?.aborted) throw new Error(`The TA didn’t answer within ${Math.round(this.timeoutMs / 1000)} s. ${UNAVAILABLE}`)
      if ((err as Error).name === 'AbortError') throw err
      throw new Error(`Could not reach the TA backend at ${this.url}. ${UNAVAILABLE}`)
    }
    if (!res.ok) throw new Error(await errorText(res))

    let raw: AskV1Response
    try {
      raw = (await res.json()) as AskV1Response
    } catch {
      throw new Error(`The TA backend sent a reply this app can’t read. ${UNAVAILABLE}`)
    }
    const out = fromAskV1Response(raw)
    if (!out.hintContent.trim()) throw new Error(`The TA backend sent an empty reply. ${UNAVAILABLE}`)
    onChunk(out.hintContent)
    if (import.meta.env?.DEV) console.log('%c[aiClient:ask-v1] response', 'color:#0e7c5b;font-weight:600', raw, '->', out)
    return out
  }
}

/** v0.1 takes no images; "Analyze board" is hidden in this mode, but a stray request still gets a clear answer. */
function photoNotice(): AIResponsePayload {
  return {
    responseId: uid('local'),
    hintContent: 'The live TA can’t look at photos yet. Describe what you see on the board (which parts, where the wires go, what the meter reads) and I’ll help from there.',
    socraticQuestions: [],
    citedConcepts: [],
    responseType: 'clarifying_question',
    safetyLevel: 'normal',
    needsTa: false,
    solved: false,
  }
}

/** One sentence the student can act on, with the server's detail kept short for whoever debugs it. */
async function errorText(res: Response): Promise<string> {
  let detail = ''
  try {
    const body = (await res.json()) as { error?: unknown; detail?: unknown }
    const d = body.error ?? body.detail
    detail = typeof d === 'string' ? d : d ? JSON.stringify(d) : ''
  } catch {
    /* not JSON */
  }
  const tail = detail ? ` (${res.status}: ${detail.slice(0, 160)})` : ` (${res.status})`
  switch (res.status) {
    case 401:
      return `Sign in again to keep asking the TA.${tail}`
    case 422:
      return `The TA backend couldn’t accept this question.${tail}`
    case 429:
      return `You’re sending questions faster than the TA can take them. Wait a minute and try again.${tail}`
    case 501:
      return `The TA backend isn’t connected on this server yet. Ask a lab TA at your bench.${tail}`
    default:
      return `${UNAVAILABLE}${tail}`
  }
}

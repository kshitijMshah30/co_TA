/**
 * Adapter for the Intelligence team's endpoint (flow doc pages 02 and 08):
 *
 *   POST {base}/api/ai-ta/query
 *   body: IntelligenceQueryRequest   (JSON, or multipart/form-data with the image as a file)
 *   response: IntelligenceQueryResponse as application/json,
 *             or text/event-stream with `chunk` {text} events then one `done` event
 *
 * Selected with VITE_BACKEND_CONTRACT=intelligence. Image transfer is chosen by
 * VITE_IMAGE_TRANSFER: `inline` (data URL in image_url, default) or `multipart`.
 * Both are open decisions in the flow doc, so both are supported and switchable
 * without a code change.
 */
import type { AIResponsePayload, StudentQueryPayload } from '../types/api'
import type { IntelligenceQueryResponse } from '../types/intelligence'
import { INTELLIGENCE_QUERY_PATH } from '../types/intelligence'
import { fromIntelligenceResponse, toIntelligenceRequest, toMultipart } from '../lib/intelligenceAdapter'
import { readSse } from './sse'
import type { AIClient, StreamHandlers } from './aiClient'

export type ImageTransfer = 'inline' | 'multipart'

export interface IntelligenceClientOptions {
  baseUrl: string
  path?: string
  imageTransfer?: ImageTransfer
  /** Send only the PDF's fields (no history / prior sessions / student id). */
  minimal?: boolean
  /** Per-request timeout; the student can still press Stop earlier. */
  timeoutMs?: number
  /** Optional bearer token or API key header, read from env; never hard-code. */
  authHeader?: string
}

export class IntelligenceAIClient implements AIClient {
  readonly mode = 'http' as const
  private readonly opts: Required<Omit<IntelligenceClientOptions, 'authHeader'>> & { authHeader?: string }

  constructor(options: IntelligenceClientOptions) {
    // Drop undefined overrides so an unset env var cannot erase a default.
    const defined = Object.fromEntries(Object.entries(options).filter(([, v]) => v !== undefined)) as IntelligenceClientOptions
    this.opts = {
      path: INTELLIGENCE_QUERY_PATH,
      imageTransfer: 'inline',
      minimal: false,
      timeoutMs: 60_000,
      ...defined,
      baseUrl: options.baseUrl.replace(/\/$/, ''),
    }
  }

  get url(): string {
    return `${this.opts.baseUrl}${this.opts.path}`
  }

  async ask(payload: StudentQueryPayload, { onChunk, signal }: StreamHandlers): Promise<AIResponsePayload> {
    const req = toIntelligenceRequest(payload, { minimal: this.opts.minimal })
    const useMultipart = this.opts.imageTransfer === 'multipart' && Boolean(req.image_url)

    const headers: Record<string, string> = { Accept: 'text/event-stream, application/json' }
    if (!useMultipart) headers['Content-Type'] = 'application/json'
    if (this.opts.authHeader) headers.Authorization = this.opts.authHeader

    const timeout = AbortSignal.timeout(this.opts.timeoutMs)
    const combined = signal ? AbortSignal.any([signal, timeout]) : timeout

    if (import.meta.env.DEV) {
      console.groupCollapsed(`%c[aiClient:intelligence] POST ${this.url} lab=${req.lab_id} step=${req.lab_step ?? '-'} image=${req.image_url ? (useMultipart ? 'multipart' : 'inline') : 'none'}`, 'color:#0e7c5b;font-weight:600')
      console.log(JSON.stringify({ ...req, image_url: req.image_url ? `${req.image_url.slice(0, 40)}… (${req.image_url.length} chars)` : undefined }, null, 2))
      console.groupEnd()
    }

    let res: Response
    try {
      res = await fetch(this.url, {
        method: 'POST',
        headers,
        body: useMultipart ? toMultipart(req) : JSON.stringify(req),
        signal: combined,
      })
    } catch (err) {
      if (timeout.aborted && !signal?.aborted) throw new Error(`The TA backend did not answer within ${Math.round(this.opts.timeoutMs / 1000)} s.`)
      if ((err as Error).name === 'AbortError') throw err
      throw new Error(`Could not reach the TA backend at ${this.url}. Is it running, and does it allow this origin (CORS)?`)
    }
    if (!res.ok) {
      const detail = await res.text().catch(() => '')
      throw new Error(`TA backend responded ${res.status} ${res.statusText}${detail ? `: ${detail.slice(0, 200)}` : ''}`)
    }

    const type = res.headers.get('content-type') ?? ''
    let raw: IntelligenceQueryResponse
    if (type.includes('text/event-stream') && res.body) {
      raw = await readSse<IntelligenceQueryResponse>(res.body, onChunk)
    } else {
      raw = (await res.json()) as IntelligenceQueryResponse
    }
    const out = fromIntelligenceResponse(raw)
    if (!type.includes('text/event-stream')) onChunk(out.hintContent)
    if (import.meta.env.DEV) console.log('%c[aiClient:intelligence] response', 'color:#0e7c5b;font-weight:600', raw, '->', out)
    return out
  }
}

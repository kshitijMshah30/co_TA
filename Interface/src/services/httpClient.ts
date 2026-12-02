/**
 * Legacy adapter (our original v1 contract), kept behind
 * VITE_BACKEND_CONTRACT=legacy for any backend that adopted it:
 *
 *   POST {base}/api/query
 *   body: StudentQueryPayload (camelCase)
 *   response: application/json AIResponsePayload, or SSE `chunk` {text} … `done` AIResponsePayload
 *
 * New work targets ./intelligenceClient.ts, which speaks the Intelligence team's schema.
 */
import type { AIResponsePayload, StudentQueryPayload } from '../types/api'
import type { AIClient, StreamHandlers } from './aiClient'
import { readSse } from './sse'

export class HttpAIClient implements AIClient {
  readonly mode = 'http' as const
  private readonly url: string
  constructor(baseUrl: string, path = '/api/query') {
    this.url = `${baseUrl.replace(/\/$/, '')}${path}`
  }

  async ask(payload: StudentQueryPayload, { onChunk, signal }: StreamHandlers): Promise<AIResponsePayload> {
    const res = await fetch(this.url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream, application/json' },
      body: JSON.stringify(payload),
      signal,
    })
    if (!res.ok) throw new Error(`Backend responded ${res.status} ${res.statusText}`)

    const type = res.headers.get('content-type') ?? ''
    if (!type.includes('text/event-stream') || !res.body) {
      const data = (await res.json()) as AIResponsePayload
      onChunk(data.hintContent)
      return data
    }
    return readSse<AIResponsePayload>(res.body, onChunk)
  }
}

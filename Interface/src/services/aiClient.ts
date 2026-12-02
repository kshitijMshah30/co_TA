/**
 * Abstract AI client. The UI only ever talks to `getAIClient()`.
 *
 * Four implementations, chosen by env (see ./config.ts):
 *   mock          in-browser Socratic engine (VITE_USE_MOCK=true)
 *   ask-v1        Intelligence API v0.1, POST /v1/ask, directly or through the student server's relay
 *                 (VITE_BACKEND_CONTRACT=ask-v1, the default)
 *   intelligence  POST /api/ai-ta/query, snake_case flow-doc contract (VITE_BACKEND_CONTRACT=intelligence)
 *   legacy        POST /api/query, camelCase StudentQueryPayload (VITE_BACKEND_CONTRACT=legacy)
 * Nothing in /components or /store needs to change when switching.
 */
import type { AIResponsePayload, StudentQueryPayload } from '../types/api'
import { MockAIClient } from './mockClient'
import { HttpAIClient } from './httpClient'
import { IntelligenceAIClient } from './intelligenceClient'
import { ASK_RELAY_PATH, AskV1Client } from './askV1Client'
import { API_AUTH, API_BASE_URL, API_PATH, API_TIMEOUT_MS, ASK_VIA, AUTH_BASE_URL, BACKEND_CONTRACT, CONTRACT_MINIMAL, IMAGE_TRANSFER, USE_MOCK } from './config'

export { USE_MOCK, BACKEND_CONTRACT, BACKEND_LABEL, BACKEND_READS_PHOTOS } from './config'

export interface StreamHandlers {
  /** Called with each incremental chunk of `hintContent`. */
  onChunk: (chunk: string) => void
  /** Abort signal; clients must stop streaming and reject with AbortError. */
  signal?: AbortSignal
}

export interface AIClient {
  readonly mode: 'mock' | 'http'
  /**
   * Sends a student query. Resolves with the full payload once the stream
   * has finished (socraticQuestions and citedConcepts arrive with the final
   * payload, hintContent is delivered incrementally through onChunk).
   */
  ask(payload: StudentQueryPayload, handlers: StreamHandlers): Promise<AIResponsePayload>
}

let instance: AIClient | null = null

export function getAIClient(): AIClient {
  if (instance) return instance
  if (USE_MOCK) instance = new MockAIClient()
  else if (BACKEND_CONTRACT === 'ask-v1')
    instance =
      ASK_VIA === 'relay'
        ? new AskV1Client({ baseUrl: AUTH_BASE_URL, path: ASK_RELAY_PATH, timeoutMs: API_TIMEOUT_MS, withCredentials: true })
        : new AskV1Client({ baseUrl: API_BASE_URL, path: API_PATH, timeoutMs: API_TIMEOUT_MS, authHeader: API_AUTH })
  else if (BACKEND_CONTRACT === 'intelligence')
    instance = new IntelligenceAIClient({ baseUrl: API_BASE_URL, path: API_PATH, imageTransfer: IMAGE_TRANSFER, minimal: CONTRACT_MINIMAL, timeoutMs: API_TIMEOUT_MS, authHeader: API_AUTH })
  else instance = new HttpAIClient(API_BASE_URL, API_PATH)
  return instance
}

/** Test seam. */
export function setAIClient(client: AIClient | null) {
  instance = client
}

export function isAbortError(err: unknown): boolean {
  return err instanceof DOMException ? err.name === 'AbortError' : (err as Error)?.name === 'AbortError'
}

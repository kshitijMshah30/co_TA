/**
 * Intelligence API v0.1 wire contract (co_TA repo, `API_CONTRACT.md`, section 1, DRAFT v0.1 of
 * 2026-11-03; implementation `Intelligence/rag/api.py`). snake_case on purpose: this is exactly what
 * crosses the network. `lib/askV1Adapter.ts` converts to and from the UI's camelCase payloads.
 *
 * This replaces the flow-doc contract in `types/intelligence.ts` (POST /api/ai-ta/query), which stays
 * selectable with VITE_BACKEND_CONTRACT=intelligence.
 */

export const ASK_V1_PATH = '/v1/ask'
export const ASK_V1_HEALTH_PATH = '/v1/health'

/** What the Intelligence API accepts as `lab_id` (pydantic pattern in api.py). */
export const ASK_V1_LAB_ID = /^lab_\d+$/
/** `message`: 1–2000 characters. */
export const ASK_V1_MAX_MESSAGE = 2000
/** `history`: at most 20 turns, each turn's content at most 4000 characters. */
export const ASK_V1_MAX_HISTORY = 20
export const ASK_V1_MAX_TURN_CHARS = 4000

export interface AskV1Turn {
  role: 'user' | 'assistant'
  content: string
}

export interface AskV1Request {
  /** `lab_<n>`, a lab Intelligence has ingested. */
  lab_id: string
  message: string
  /** Opaque, owned by Human Interface; echoed back. Keys the hint ladder from v0.3. */
  session_id?: string
  /** Prior turns, oldest first. Human Interface owns conversation state in v0.1. */
  history?: AskV1Turn[]
}

export type AskV1ChunkType = 'concept' | 'procedure' | 'safety' | 'assessed_question' | null

/** One manual chunk the reply was grounded on, best match first. */
export interface AskV1Source {
  chunk_id: number
  page_start: number | null
  page_end: number | null
  section: string | null
  type: AskV1ChunkType
  similarity: number
}

export interface AskV1Flags {
  /** Nothing in the lab's manual matched; the reply says so and no LLM was called. */
  out_of_scope: boolean
  /** The question touches graded pre-lab/in-lab work; the reply is guidance only. */
  assessed_question_in_context: boolean
  /** A human should step in (true when out of scope or emergency). */
  escalate_to_ta: boolean
  /** Fire, smoke, burns, shock, sparks, injury... The reply tells the student to stop and get the TA. */
  emergency: boolean
}

export interface AskV1Response {
  /** Matches the row in Intelligence's `query_logs`; send it with any feedback. */
  request_id: string
  session_id: string | null
  /** Markdown for the student. */
  reply: string
  sources: AskV1Source[]
  flags: AskV1Flags
  meta: { llm_backend: string; prompt_version: string; latency_ms: number; api_version: string }
}

export interface AskV1Health {
  status: string
  api_version: string
  embedding_model?: string
  llm_backend?: string
  prompt_version?: string
}

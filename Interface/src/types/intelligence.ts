/**
 * Intelligence team wire contract.
 *
 * Transcribed from "AI TA Glasses - Intelligence Team: How Human Interface talks
 * to Intelligence" (AI_TA_Glasses_Intelligence_Flow_Expanded.pdf, pages 02 and 08).
 * snake_case on purpose: this is exactly what crosses the network. The UI never
 * touches these types directly; `lib/intelligenceAdapter.ts` converts to and from
 * the camelCase `StudentQueryPayload` / `AIResponsePayload` the components use.
 *
 * Fields marked "extension" are not in the PDF. They are optional, so a backend
 * that ignores them still works, and they carry context the UI already has.
 */

export const INTELLIGENCE_QUERY_PATH = '/api/ai-ta/query'

/** Page 02: "Send raw facts the UI already knows." */
export interface IntelligenceQueryRequest {
  /** Lets the backend recover conversation context. */
  session_id: string
  /** Which knowledge base to search (e.g. "lab_1"). */
  lab_id: string
  /** Preferred when the UI knows it; Intelligence can infer it otherwise. */
  lab_step?: string
  /** The student's raw message, always preserved. */
  question: string
  /** Optional, used for visual troubleshooting. Either a URL or an inline data URL. */
  image_url?: string
  /** Free-form readings the student reported, e.g. { "current": "0 mA" }. */
  measurements?: Record<string, string>

  // ---- extensions (optional, not in the PDF) ----
  /** Stable anonymous id so the backend can key long-term memory. */
  student_id?: string
  /** Course the lab belongs to, for backends that index more than one course. */
  course_id?: string
  /** Bounded recent turns, oldest first, so a stateless backend can still see the thread. */
  history?: Array<{ role: 'student' | 'ta'; content: string }>
  /** True when the student explicitly pressed "Analyze board". */
  analysis_request?: boolean
  /** One-paragraph summaries of previous sessions in the same course, newest first. */
  prior_sessions?: Array<{
    session_id: string
    lab_id: string
    ended_at: string
    solved: boolean | null
    summary: string
  }>
  /** ISO timestamp the request was assembled, for logs and evals. */
  client_time?: string
}

/** Page 08: "Recommended response types". */
export const RESPONSE_TYPES = ['hint', 'clarifying_question', 'concept_explanation', 'safety_warning', 'escalate_to_ta', 'solved'] as const
export type IntelligenceResponseType = (typeof RESPONSE_TYPES)[number]

/** Page 08 shows "normal"; the guardrail slide implies at least one elevated level. */
export const SAFETY_LEVELS = ['normal', 'caution', 'danger'] as const
export type IntelligenceSafetyLevel = (typeof SAFETY_LEVELS)[number]

/**
 * Annotation coordinates were explicitly left open in the PDF ("if the
 * Intelligence system returns coordinates"). The adapter accepts every shape
 * listed here and normalizes to the UI's 0..1 {x, y, w, h}. Our recommendation
 * to the Intelligence team is the first form.
 */
export type IntelligenceAnnotation = {
  id?: string
  label?: string
  /** Free text; mapped to the UI's part / issue / check. */
  kind?: string
  type?: string
  note?: string
  message?: string
} & (
  | { box: { x: number; y: number; w: number; h: number } }
  | { bbox: [number, number, number, number]; format?: 'xywh' | 'xyxy'; normalized?: boolean }
  | { x: number; y: number; w: number; h: number }
  | { x1: number; y1: number; x2: number; y2: number }
  | { x_min: number; y_min: number; x_max: number; y_max: number }
)

/** Page 08: the structured JSON the UI reacts to. */
export interface IntelligenceQueryResponse {
  message: string
  response_type: IntelligenceResponseType
  safety_level?: IntelligenceSafetyLevel | string
  needs_ta?: boolean
  solved?: boolean
  annotations?: IntelligenceAnnotation[]

  // ---- extensions (optional, not in the PDF) ----
  /** Follow-up checks, if the backend chooses to split them out of `message`. */
  follow_up_questions?: string[]
  /** Concept names the hint leaned on, for the concept chips. */
  cited_concepts?: string[]
  /** Server-side id for eval joins. */
  response_id?: string
  /** Pixel size of the image the annotations were computed on, if boxes are in pixels. */
  image_size?: { width: number; height: number }
}

/**
 * Streaming variant. If the backend streams, the UI accepts Server-Sent Events:
 *   event: chunk   data: {"text": "..."}          (pieces of `message`)
 *   event: done    data: IntelligenceQueryResponse (the full object, once)
 * A plain application/json body of IntelligenceQueryResponse also works.
 */
export interface IntelligenceChunkEvent {
  text: string
}

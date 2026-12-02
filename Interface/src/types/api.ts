/**
 * API contract shared with the Intelligence and Inference teams.
 *
 * These two interfaces are the ONLY thing the UI and the backend agree on.
 * Keep them stable; extend with optional fields rather than breaking changes.
 */

/** A region of the pinned bench photo the model wants the student to look at. */
export interface ImageAnnotation {
  id: string
  label: string
  /** part = identified component/area, issue = suspected fault, check = measurement to take */
  kind: 'part' | 'issue' | 'check'
  /** Normalized 0..1 box relative to the image (x, y = top-left corner). */
  box: { x: number; y: number; w: number; h: number }
  note?: string
}

/** Compact memory of a previous session, so the model can pick up where the student left off. */
export interface PriorSessionContext {
  sessionId: string
  labModuleId: string
  endedAt: string
  solved: boolean | null
  /** One-paragraph summary: opening question, turn count, last hint. */
  summary: string
}

/** Readings the student reported, free-form keys ("current", "v_out") to display strings ("0 mA"). */
export type Measurements = Record<string, string>

/** Meaning of a TA turn, mirrored from the Intelligence `response_type` enum. */
export type ResponseType = 'hint' | 'clarifying_question' | 'concept_explanation' | 'safety_warning' | 'escalate_to_ta' | 'solved'
export type SafetyLevel = 'normal' | 'caution' | 'danger'

// Payload sent to Intelligence / Inference Teams
export interface StudentQueryPayload {
  studentId: string
  /** Lets the backend recover conversation context across turns. */
  sessionId: string
  courseId: string
  labModuleId: string
  /** Procedure step the student says they are on; omitted when unknown so the backend can infer it. */
  labStep?: string
  query: string
  /** Readings typed in the measurements tray plus any parsed from the question. */
  measurements?: Measurements
  history: Array<{ role: 'student' | 'ta'; content: string }>
  attachments?: Array<{ type: 'image' | 'video'; url: string }>
  /** Persistent bench photo the student pinned; sent with every turn while pinned. */
  pinnedImage?: { url: string; name: string }
  /** True when the student explicitly asked the TA to look at the pinned image. */
  analysisRequest?: boolean
  /** Previous sessions in the same course, most recent first (opt-in, capped). */
  priorSessions?: PriorSessionContext[]
}

// Response expected from Backend
export interface AIResponsePayload {
  responseId: string
  hintContent: string // Guidance without direct answers
  socraticQuestions: string[] // Follow-up checks
  citedConcepts?: string[]
  /** Regions on the pinned image. Only meaningful when the request carried pinnedImage. */
  annotations?: ImageAnnotation[]
  /** What the turn means. Absent from older backends; the UI treats absent as 'hint'. */
  responseType?: ResponseType
  safetyLevel?: SafetyLevel
  /** The backend wants a human TA involved (safety or unresolved). */
  needsTa?: boolean
  /** The backend believes the student's issue is resolved. */
  solved?: boolean
  /** Intelligence v0.1: nothing in this lab's manual matched, so the reply only points to a TA. */
  outOfScope?: boolean
  /** Intelligence v0.1: the question touches graded pre-lab/in-lab work; the reply is guidance only. */
  assessedQuestion?: boolean
  /** Intelligence v0.1: manual chunks the reply was grounded on, best match first. Kept for evals, not shown. */
  sources?: ManualSource[]
}

/** A lab-manual passage a reply was grounded on (Intelligence v0.1 `sources[]`). */
export interface ManualSource {
  chunkId: number
  pageStart: number | null
  pageEnd: number | null
  section: string | null
  type: 'concept' | 'procedure' | 'safety' | 'assessed_question' | null
  similarity: number
}

/**
 * Client-side extensions below. These never leave the browser unless the
 * student exports a session for the eval team.
 */

export type QuickIntent = 'debug' | 'equipment' | 'concept' | 'analyze' | 'free'

export type Vote = 'up' | 'down' | null

export type AppView = 'chat' | 'labs' | 'dashboard' | 'resistor' | 'capInductor' | 'board'

export interface StudentMessage {
  id: string
  role: 'student'
  content: string
  intent: QuickIntent
  attachments?: Array<{ type: 'image' | 'video'; url: string; name: string }>
  createdAt: number
}

export interface TAMessage {
  id: string
  role: 'ta'
  responseId: string | null
  hintContent: string
  socraticQuestions: string[]
  citedConcepts: string[]
  annotations?: ImageAnnotation[]
  responseType?: ResponseType
  safetyLevel?: SafetyLevel
  needsTa?: boolean
  solved?: boolean
  outOfScope?: boolean
  assessedQuestion?: boolean
  sources?: ManualSource[]
  status: 'streaming' | 'done' | 'error'
  error?: string
  vote: Vote
  /** True for turns generated client-side (session wrap-up), never sent to the backend as TA history. */
  local?: boolean
  createdAt: number
}

export type ChatMessage = StudentMessage | TAMessage

export interface LabContext {
  courseId: string
  labModuleId: string
  stationId: string
  /** Step id from the module's procedure, or '' when the student has not said. */
  labStep: string
}

export interface SessionFeedback {
  /** "Did this help you solve it?" answered at session level. */
  solved: boolean | null
  answeredAt: number | null
}

export interface PinnedImage {
  name: string
  /** Resized JPEG data URL so it survives a refresh and can be decoded server-side. */
  dataUrl: string
  width: number
  height: number
  pinnedAt: number
  /** Latest annotations returned for this image. */
  annotations: ImageAnnotation[]
  analyzedAt: number | null
}

/** A finished session kept in the browser for the dashboard and for model context. */
export interface ArchivedSession {
  sessionId: string
  context: LabContext
  startedAt: number
  endedAt: number
  solved: boolean | null
  turns: number
  helpfulVotes: number
  messages: ChatMessage[]
  pinnedImageName?: string
}

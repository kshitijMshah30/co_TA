/**
 * Adapter between the UI's camelCase contract (`types/api.ts`) and the
 * Intelligence team's snake_case wire contract (`types/intelligence.ts`).
 *
 *   toIntelligenceRequest   StudentQueryPayload     -> IntelligenceQueryRequest
 *   fromIntelligenceResponse IntelligenceQueryResponse -> AIResponsePayload
 *
 * Everything here is pure and defensive: the response side tolerates missing
 * or oddly shaped fields (the annotation format is still undecided) and always
 * yields something the components can render. Behind the
 * VITE_BACKEND_CONTRACT=intelligence flag; the legacy `/api/query` path is untouched.
 */
import type { AIResponsePayload, ImageAnnotation, ResponseType, SafetyLevel, StudentQueryPayload } from '../types/api'
import { RESPONSE_TYPES, SAFETY_LEVELS, type IntelligenceAnnotation, type IntelligenceQueryRequest, type IntelligenceQueryResponse } from '../types/intelligence'
import { findModule } from '../data/labCatalog'
import { uid } from './id'

/** Maps the catalog's module id to the id the Intelligence knowledge base is keyed on. */
export function toIntelligenceLabId(courseId: string, labModuleId: string): string {
  return findModule(courseId, labModuleId)?.intelligenceLabId ?? labModuleId
}

export interface ToRequestOptions {
  /** Omit history / prior sessions / student id to send exactly the PDF's shape. */
  minimal?: boolean
  now?: () => string
}

export function toIntelligenceRequest(p: StudentQueryPayload, opts: ToRequestOptions = {}): IntelligenceQueryRequest {
  const req: IntelligenceQueryRequest = {
    session_id: p.sessionId,
    lab_id: toIntelligenceLabId(p.courseId, p.labModuleId),
    question: p.query,
  }
  if (p.labStep) req.lab_step = p.labStep
  if (p.measurements && Object.keys(p.measurements).length) req.measurements = p.measurements
  // The pinned bench photo is the one image the backend can decode today (data URL).
  // A per-message attachment is preview-only until a media endpoint exists.
  if (p.pinnedImage?.url) req.image_url = p.pinnedImage.url
  if (opts.minimal) return req

  req.student_id = p.studentId
  req.course_id = p.courseId
  if (p.history.length) req.history = p.history
  if (p.analysisRequest) req.analysis_request = true
  if (p.priorSessions?.length) {
    req.prior_sessions = p.priorSessions.map((s) => ({
      session_id: s.sessionId,
      lab_id: toIntelligenceLabId(p.courseId, s.labModuleId),
      ended_at: s.endedAt,
      solved: s.solved,
      summary: s.summary,
    }))
  }
  req.client_time = (opts.now ?? (() => new Date().toISOString()))()
  return req
}

/**
 * Multipart form for backends that prefer a file over a data URL (PDF page 02:
 * "the image can also be sent directly with multipart/form-data"). The JSON
 * request minus `image_url` travels in a `payload` field; the decoded image in `image`.
 */
export function toMultipart(req: IntelligenceQueryRequest): FormData {
  const form = new FormData()
  const { image_url, ...rest } = req
  form.append('payload', JSON.stringify(rest))
  // Flat fields too, so a FastAPI `Form(...)` handler can read them without parsing JSON.
  form.append('session_id', req.session_id)
  form.append('lab_id', req.lab_id)
  form.append('question', req.question)
  if (req.lab_step) form.append('lab_step', req.lab_step)
  if (req.measurements) form.append('measurements', JSON.stringify(req.measurements))
  if (image_url?.startsWith('data:')) {
    const blob = dataUrlToBlob(image_url)
    if (blob) form.append('image', blob, `board.${blob.type.split('/')[1] || 'jpg'}`)
  } else if (image_url) {
    form.append('image_url', image_url)
  }
  return form
}

export function dataUrlToBlob(dataUrl: string): Blob | null {
  const m = /^data:([^;,]+)?(;base64)?,(.*)$/s.exec(dataUrl)
  if (!m) return null
  const [, type = 'application/octet-stream', b64, body] = m
  if (typeof atob !== 'function') return null
  const raw = b64 ? atob(body) : decodeURIComponent(body)
  const bytes = new Uint8Array(raw.length)
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i)
  return new Blob([bytes], { type })
}

// ---------------------------------------------------------------- response

const KIND_ALIASES: Record<string, ImageAnnotation['kind']> = {
  part: 'part', component: 'part', label: 'part', identified: 'part', region: 'part',
  issue: 'issue', fault: 'issue', error: 'issue', problem: 'issue', warning: 'issue', suspect: 'issue',
  check: 'check', measure: 'check', measurement: 'check', probe: 'check', test: 'check', verify: 'check',
}

export function normalizeKind(raw: unknown): ImageAnnotation['kind'] {
  if (typeof raw !== 'string') return 'part'
  return KIND_ALIASES[raw.trim().toLowerCase()] ?? 'part'
}

const clamp01 = (n: number) => Math.min(1, Math.max(0, n))
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

/**
 * Accepts {box}, {bbox:[...]} (xywh or xyxy, normalized or pixel), {x,y,w,h},
 * {x1,y1,x2,y2}, {x_min,...}. Pixel boxes are divided by `imageSize` when given,
 * otherwise by the largest value seen (any coordinate above 1 means pixels).
 * Returns null when no usable box is present, so a bad annotation is dropped
 * instead of drawing a zero-size hotspot.
 */
export function normalizeBox(a: Record<string, unknown>, imageSize?: { width: number; height: number }): ImageAnnotation['box'] | null {
  let x: number, y: number, w: number, h: number
  const box = a.box as Record<string, unknown> | undefined
  const bbox = a.bbox as unknown
  if (box && isNum(box.x) && isNum(box.y) && isNum(box.w) && isNum(box.h)) {
    ;({ x, y, w, h } = box as { x: number; y: number; w: number; h: number })
  } else if (Array.isArray(bbox) && bbox.length === 4 && bbox.every(isNum)) {
    const [b0, b1, b2, b3] = bbox as [number, number, number, number]
    const xyxy = a.format === 'xyxy' || (a.format !== 'xywh' && b2 > b0 && b3 > b1 && (b2 <= 1 ? b2 + b0 > 1 || b3 + b1 > 1 : false))
    if (xyxy) [x, y, w, h] = [b0, b1, b2 - b0, b3 - b1]
    else [x, y, w, h] = [b0, b1, b2, b3]
  } else if (isNum(a.x) && isNum(a.y) && isNum(a.w) && isNum(a.h)) {
    ;({ x, y, w, h } = a as { x: number; y: number; w: number; h: number })
  } else if (isNum(a.x1) && isNum(a.y1) && isNum(a.x2) && isNum(a.y2)) {
    const { x1, y1, x2, y2 } = a as { x1: number; y1: number; x2: number; y2: number }
    ;[x, y, w, h] = [x1, y1, x2 - x1, y2 - y1]
  } else if (isNum(a.x_min) && isNum(a.y_min) && isNum(a.x_max) && isNum(a.y_max)) {
    const { x_min, y_min, x_max, y_max } = a as { x_min: number; y_min: number; x_max: number; y_max: number }
    ;[x, y, w, h] = [x_min, y_min, x_max - x_min, y_max - y_min]
  } else {
    return null
  }
  const pixels = a.normalized === false || [x, y, w, h].some((v) => v > 1.0001)
  if (pixels) {
    const W = imageSize?.width, H = imageSize?.height
    if (W && H) [x, y, w, h] = [x / W, y / H, w / W, h / H]
    else {
      const max = Math.max(x + w, y + h, 1)
      ;[x, y, w, h] = [x / max, y / max, w / max, h / max]
    }
  }
  if (w <= 0 || h <= 0) return null
  return { x: clamp01(x), y: clamp01(y), w: clamp01(w), h: clamp01(h) }
}

export function normalizeAnnotation(raw: IntelligenceAnnotation | Record<string, unknown>, i: number, imageSize?: { width: number; height: number }): ImageAnnotation | null {
  const a = raw as Record<string, unknown>
  const box = normalizeBox(a, imageSize)
  if (!box) return null
  const label = typeof a.label === 'string' && a.label.trim() ? a.label.trim() : typeof a.name === 'string' ? a.name : `Region ${i + 1}`
  const note = typeof a.note === 'string' ? a.note : typeof a.message === 'string' ? a.message : typeof a.description === 'string' ? a.description : undefined
  return {
    id: typeof a.id === 'string' && a.id ? a.id : uid('ann'),
    label,
    kind: normalizeKind(a.kind ?? a.type),
    box,
    ...(note ? { note } : {}),
  }
}

export function normalizeResponseType(raw: unknown): ResponseType {
  if (typeof raw !== 'string') return 'hint'
  const t = raw.trim().toLowerCase().replace(/[\s-]+/g, '_')
  if ((RESPONSE_TYPES as readonly string[]).includes(t)) return t as ResponseType
  if (t.includes('safety') || t.includes('danger')) return 'safety_warning'
  if (t.includes('escalat') || t.includes('human')) return 'escalate_to_ta'
  if (t.includes('clarif') || t.includes('question')) return 'clarifying_question'
  if (t.includes('concept') || t.includes('explain')) return 'concept_explanation'
  if (t.includes('solve') || t.includes('resolved') || t.includes('done')) return 'solved'
  return 'hint'
}

export function normalizeSafetyLevel(raw: unknown, responseType: ResponseType): SafetyLevel {
  if (typeof raw === 'string') {
    const s = raw.trim().toLowerCase()
    if ((SAFETY_LEVELS as readonly string[]).includes(s)) return s as SafetyLevel
    if (['high', 'critical', 'severe', 'urgent', 'stop'].includes(s)) return 'danger'
    if (['medium', 'elevated', 'warning', 'warn', 'low'].includes(s)) return 'caution'
  }
  return responseType === 'safety_warning' ? 'danger' : 'normal'
}

/** Split "Question one? Question two?" style tails into follow-ups when the backend did not. */
export function extractQuestions(message: string): string[] {
  const sentences = message.replace(/\s+/g, ' ').match(/[^.!?]+[?]/g) ?? []
  return sentences.map((s) => s.trim()).filter((s) => s.length >= 12 && s.length <= 220).slice(0, 3)
}

export function fromIntelligenceResponse(res: IntelligenceQueryResponse | Record<string, unknown>): AIResponsePayload {
  const r = res as Record<string, unknown>
  const message = typeof r.message === 'string' ? r.message : typeof r.hintContent === 'string' ? r.hintContent : typeof r.text === 'string' ? r.text : ''
  const responseType = normalizeResponseType(r.response_type ?? r.responseType)
  const safetyLevel = normalizeSafetyLevel(r.safety_level ?? r.safetyLevel, responseType)
  const needsTa = Boolean(r.needs_ta ?? r.needsTa) || responseType === 'escalate_to_ta' || safetyLevel === 'danger'
  const solved = Boolean(r.solved) || responseType === 'solved'

  const explicitQs = (r.follow_up_questions ?? r.socraticQuestions ?? r.questions) as unknown
  const socraticQuestions = Array.isArray(explicitQs)
    ? explicitQs.filter((q): q is string => typeof q === 'string' && q.trim().length > 0)
    : responseType === 'clarifying_question'
      ? [] // the message itself is the question; the UI renders it as one
      : []

  const concepts = (r.cited_concepts ?? r.citedConcepts ?? r.concepts) as unknown
  const imageSize = r.image_size as { width: number; height: number } | undefined
  const rawAnns = (r.annotations as unknown[] | undefined) ?? []
  const annotations = rawAnns
    .map((a, i) => (a && typeof a === 'object' ? normalizeAnnotation(a as Record<string, unknown>, i, imageSize) : null))
    .filter((a): a is ImageAnnotation => a !== null)

  const out: AIResponsePayload = {
    responseId: typeof r.response_id === 'string' ? r.response_id : typeof r.responseId === 'string' ? r.responseId : uid('resp'),
    hintContent: message,
    socraticQuestions,
    citedConcepts: Array.isArray(concepts) ? concepts.filter((c): c is string => typeof c === 'string') : [],
    responseType,
    safetyLevel,
    needsTa,
    solved,
  }
  if (annotations.length) out.annotations = annotations
  return out
}

/** Shape check used by the stub server tests and the contract-check script. */
export function validateIntelligenceResponse(r: unknown): string[] {
  const errors: string[] = []
  if (!r || typeof r !== 'object') return ['response is not an object']
  const o = r as Record<string, unknown>
  if (typeof o.message !== 'string' || !o.message.trim()) errors.push('message: required non-empty string')
  if (typeof o.response_type !== 'string' || !(RESPONSE_TYPES as readonly string[]).includes(o.response_type)) errors.push(`response_type: must be one of ${RESPONSE_TYPES.join(', ')}`)
  if (o.safety_level !== undefined && typeof o.safety_level !== 'string') errors.push('safety_level: string')
  if (o.needs_ta !== undefined && typeof o.needs_ta !== 'boolean') errors.push('needs_ta: boolean')
  if (o.solved !== undefined && typeof o.solved !== 'boolean') errors.push('solved: boolean')
  if (o.annotations !== undefined) {
    if (!Array.isArray(o.annotations)) errors.push('annotations: array')
    else o.annotations.forEach((a, i) => {
      if (!a || typeof a !== 'object' || !normalizeBox(a as Record<string, unknown>)) errors.push(`annotations[${i}]: no usable box`)
    })
  }
  if (o.response_type === 'safety_warning' && o.needs_ta === false) errors.push('safety_warning should set needs_ta=true')
  if (o.response_type === 'solved' && o.solved === false) errors.push('solved response_type should set solved=true')
  return errors
}

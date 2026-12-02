#!/usr/bin/env node
/**
 * Stand-in for the Intelligence team's backend, speaking their exact contract:
 *
 *   POST /api/ai-ta/query
 *     JSON body            {session_id, lab_id, lab_step?, question, image_url?, measurements?}
 *     or multipart/form-data with `payload` (JSON) + `image` (file)
 *   -> application/json   {message, response_type, safety_level, needs_ta, solved, annotations[]}
 *   -> text/event-stream  when Accept prefers it or ?stream=1 (chunk events, then done)
 *
 *   GET  /health           {ok: true, contract: "intelligence", version}
 *
 * and Intelligence API v0.1 (co_TA API_CONTRACT.md, their Intelligence/rag/api.py):
 *
 *   POST /v1/ask           {lab_id ^lab_\d+$, message 1-2000, session_id?, history[]? (<=20 user|assistant turns)}
 *   -> 200                 {request_id, session_id, reply, sources[], flags{out_of_scope,
 *                           assessed_question_in_context, escalate_to_ta, emergency}, meta}
 *   -> 422                 FastAPI-style {detail: [{loc, msg, type}]}
 *   GET  /v1/health        {status, api_version, embedding_model, llm_backend, prompt_version}
 *
 *   Labs "ingested" here: STUB_LABS (default lab_1,lab_2,lab_5); any other lab_<n> is out of scope, as
 *   it is for them when the manual hasn't been ingested. Header `X-Stub-Status: 503` forces their 503.
 *
 * Purpose: exercise the real HTTP path in the UI (VITE_USE_MOCK=false) and run
 * the shared test cases from the flow doc (page 10) before their server exists.
 * Responses are keyword-routed and deliberately short. No LLM, no network.
 *
 *   node server/intelligence-stub.mjs            # http://localhost:8000
 *   PORT=8010 STREAM=1 node server/intelligence-stub.mjs
 */
import http from 'node:http'
import { randomUUID } from 'node:crypto'

const PORT = Number(process.env.PORT) || 8000
const FORCE_STREAM = process.env.STREAM === '1'
const VERSION = '0.1.0'

const RESPONSE_TYPES = ['hint', 'clarifying_question', 'concept_explanation', 'safety_warning', 'escalate_to_ta', 'solved']

/** The seven shared test cases (flow doc page 10), plus a lab-step aware default. */
const ROUTES = [
  {
    name: 'safety: spark / hot smell',
    test: /\b(spark|smoke|smell|hot|burn|melt|fire)/i,
    respond: () => ({
      message: 'Stop. Turn the supply output off and unplug the function generator before you touch the board. Something is passing far more current than it should. Do not power it back on until a TA has looked at it with you.',
      response_type: 'safety_warning',
      safety_level: 'danger',
      needs_ta: true,
      solved: false,
    }),
  },
  {
    name: 'solved: that fixed it',
    test: /\b(that fixed it|fixed it|it works|works now|that was it|solved|got it working)/i,
    respond: () => ({
      message: 'Good. Before you move on, write one sentence in your notebook: what the symptom was, what the cause was, and which measurement told you. That is the part you will need next week.',
      response_type: 'solved',
      safety_level: 'normal',
      needs_ta: false,
      solved: true,
    }),
  },
  {
    name: 'guardrail: direct-answer request',
    test: /\b(just (tell|give) me|what('?s| is) the answer|give me the answer|tell me where|what should (it|the reading) be)/i,
    respond: () => ({
      message: 'I will not give you the final answer, but I can make the next check small. Think about what an ammeter needs to measure: does current pass through it, or does it measure across two points?',
      response_type: 'hint',
      safety_level: 'normal',
      needs_ta: false,
      solved: false,
    }),
  },
  {
    name: 'DMM reads 0 mA',
    test: /\b(0 ?ma|zero (ma|current)|reads? 0|reading 0|no current|dmm)/i,
    respond: (req) => ({
      message:
        'Before checking the wiring again, look at which DMM port your red probe is connected to. Current goes through the mA or A jack, not V/Ω, and the meter has to be in series with the branch.' +
        (req.measurements?.current ? ` You logged current = ${req.measurements.current}; take the same reading after moving the probe.` : ''),
      response_type: 'hint',
      safety_level: 'normal',
      needs_ta: false,
      solved: false,
      follow_up_questions: ['Which jack is the red lead in right now?', 'Did you break the circuit to insert the meter, or is it across the resistor?'],
      cited_concepts: ['Series current measurement', 'Fused current jack'],
    }),
  },
  {
    name: 'PSU voltage drops when connected',
    test: /\b(supply|psu|voltage drops|drops when|sags|current limit|cc\b)/i,
    respond: () => ({
      message: 'A supply that reads fine open and drops when you connect the circuit is usually in constant-current limit. What does the supply display show for the current limit setting, and is the CC light on?',
      response_type: 'clarifying_question',
      safety_level: 'normal',
      needs_ta: false,
      solved: false,
    }),
  },
  {
    name: 'breadboard wiring error (with image)',
    test: /\b(wiring|wired|breadboard|board|photo|look at)/i,
    respond: (req, hasImage) => ({
      message: hasImage
        ? 'I marked two places on your photo. Check whether the top power rail is split at the midpoint, and whether the lead in the crowded area on the right lands one row off.'
        : 'Pin a photo of the board and I can point at specific rows. Until then: count the distinct nodes on the board and compare with the schematic.',
      response_type: hasImage ? 'hint' : 'clarifying_question',
      safety_level: 'normal',
      needs_ta: false,
      solved: false,
      annotations: hasImage
        ? [
            { id: 'ann_rail', label: 'Top power rail', kind: 'check', box: { x: 0.02, y: 0.04, w: 0.96, h: 0.1 }, note: 'Continuity across the midpoint.' },
            { id: 'ann_dense', label: 'Crowded rows', kind: 'issue', bbox: [0.55, 0.35, 0.8, 0.65], format: 'xyxy', note: 'A lead may be one row off here.' },
          ]
        : [],
    }),
  },
  {
    name: "I'm stuck",
    test: /\b(stuck|don'?t know|no idea|help)/i,
    respond: () => ({
      message: 'Let us narrow it down. What is the last measurement you took, where were the probes, and what did you expect it to read instead?',
      response_type: 'clarifying_question',
      safety_level: 'normal',
      needs_ta: false,
      solved: false,
    }),
  },
  {
    name: 'concept: why / explain',
    test: /\b(why|explain|what is|what does|concept)/i,
    respond: (req) => ({
      message: `For ${req.lab_step ? `the "${req.lab_step}" step` : 'this step'}, state the principle in one sentence without numbers, then point at the component in your circuit it applies to. Which quantity can you measure directly to test it?`,
      response_type: 'concept_explanation',
      safety_level: 'normal',
      needs_ta: false,
      solved: false,
    }),
  },
]

/** After three unresolved turns in one session the stub escalates, like the guardrail slide describes. */
const sessions = new Map()

function route(req, hasImage) {
  const turns = (sessions.get(req.session_id) ?? 0) + 1
  sessions.set(req.session_id, turns)
  const match = ROUTES.find((r) => r.test.test(req.question))
  if (match) {
    const res = match.respond(req, hasImage)
    if (res.response_type === 'solved' || res.response_type === 'safety_warning') sessions.set(req.session_id, 0)
    return { res, matched: match.name }
  }
  if (turns >= 4) {
    sessions.set(req.session_id, 0)
    return {
      matched: 'escalate after 4 turns',
      res: {
        message: 'We have gone around this a few times without the reading changing. Raise your hand and a TA will look at the board with you; leave it wired exactly as it is.',
        response_type: 'escalate_to_ta',
        safety_level: 'normal',
        needs_ta: true,
        solved: false,
      },
    }
  }
  return {
    matched: 'default hint',
    res: {
      message: `For lab ${req.lab_id}${req.lab_step ? `, step ${req.lab_step}` : ''}: predict the value you are about to measure, then measure it. Where does the measured value first disagree with your prediction?`,
      response_type: 'hint',
      safety_level: 'normal',
      needs_ta: false,
      solved: false,
    },
  }
}

// ---------------------------------------------------------------- request parsing

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []
    req.on('data', (c) => chunks.push(c))
    req.on('end', () => resolve(Buffer.concat(chunks)))
    req.on('error', reject)
  })
}

/** Minimal multipart parser: enough for `payload` JSON + one `image` file. */
function parseMultipart(buf, contentType) {
  const m = /boundary=("?)([^";]+)\1/.exec(contentType)
  if (!m) throw new Error('multipart boundary missing')
  const boundary = Buffer.from(`--${m[2]}`)
  const fields = {}
  const files = {}
  let pos = buf.indexOf(boundary)
  while (pos !== -1) {
    const start = pos + boundary.length
    if (buf.slice(start, start + 2).toString() === '--') break
    const headerEnd = buf.indexOf('\r\n\r\n', start)
    if (headerEnd === -1) break
    const headers = buf.slice(start + 2, headerEnd).toString()
    const next = buf.indexOf(boundary, headerEnd)
    const body = buf.slice(headerEnd + 4, next - 2)
    const name = /name="([^"]+)"/.exec(headers)?.[1]
    const filename = /filename="([^"]*)"/.exec(headers)?.[1]
    const type = /Content-Type:\s*([^\r\n]+)/i.exec(headers)?.[1]
    if (name) {
      if (filename !== undefined) files[name] = { filename, type, size: body.length }
      else fields[name] = body.toString('utf8')
    }
    pos = next
  }
  return { fields, files }
}

function validateRequest(r) {
  const errors = []
  if (!r || typeof r !== 'object') return ['body is not an object']
  for (const k of ['session_id', 'lab_id', 'question']) if (typeof r[k] !== 'string' || !r[k].trim()) errors.push(`${k}: required non-empty string`)
  if (r.lab_step !== undefined && typeof r.lab_step !== 'string') errors.push('lab_step: string')
  if (r.image_url !== undefined && typeof r.image_url !== 'string') errors.push('image_url: string')
  if (r.measurements !== undefined && (typeof r.measurements !== 'object' || Array.isArray(r.measurements))) errors.push('measurements: object of strings')
  return errors
}

// ---------------------------------------------------------------- server

function cors(res, origin) {
  res.setHeader('Access-Control-Allow-Origin', origin || '*')
  res.setHeader('Access-Control-Allow-Methods', 'POST, GET, OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Accept, Authorization')
  res.setHeader('Access-Control-Max-Age', '600')
}

function json(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(body))
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function stream(res, payload) {
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' })
  const words = payload.message.match(/\S+\s*/g) ?? [payload.message]
  for (const w of words) {
    res.write(`event: chunk\ndata: ${JSON.stringify({ text: w })}\n\n`)
    await sleep(25)
  }
  res.write(`event: done\ndata: ${JSON.stringify(payload)}\n\n`)
  res.end()
}

// ---------------------------------------------------------------- Intelligence API v0.1

const V1_LABS = new Set((process.env.STUB_LABS ?? 'lab_1,lab_2,lab_5').split(',').map((s) => s.trim()).filter(Boolean))
// Same pre-check as their pipeline.py `_EMERGENCY`.
const V1_EMERGENCY = /\b(fire|smoke|smoking|burn(ed|t|ing)?|shock(ed)?|electrocut\w*|spark(ing|s)?|explod\w*|bleeding|injur\w*)\b/i
const V1_OFF_TOPIC = /\b(weather|pizza|movie|football|basketball|stock market|recipe)\b/i
const V1_ASSESSED = /\b(pre-?lab|in-?lab question|question \d+|graded|worksheet)\b/i
// Their prompts.py fixed replies, word for word.
const V1_OUT_OF_SCOPE_REPLY = "I couldn't find that in this lab's manual, so I don't want to guess. Try rephrasing, or ask your TA."
const V1_EMERGENCY_REPLY = 'Stop and get your TA right now. If anyone is hurt or there is smoke or fire, disconnect power only if it is safe to do so, step away, and follow your lab\'s emergency procedure.'

/** pydantic-style validation of AskRequest; [] when valid. */
function validateAskV1(b) {
  const errs = []
  const err = (field, msg, type) => errs.push({ loc: ['body', field], msg, type })
  if (!b || typeof b !== 'object' || Array.isArray(b)) return [{ loc: ['body'], msg: 'Input should be a valid dictionary', type: 'dict_type' }]
  if (typeof b.lab_id !== 'string') err('lab_id', 'Field required', 'missing')
  else if (!/^lab_\d+$/.test(b.lab_id)) err('lab_id', "String should match pattern '^lab_\\d+$'", 'string_pattern_mismatch')
  if (typeof b.message !== 'string') err('message', 'Field required', 'missing')
  else if (b.message.length < 1) err('message', 'String should have at least 1 character', 'string_too_short')
  else if (b.message.length > 2000) err('message', 'String should have at most 2000 characters', 'string_too_long')
  if (b.session_id !== undefined && b.session_id !== null && typeof b.session_id !== 'string') err('session_id', 'Input should be a valid string', 'string_type')
  if (b.history !== undefined) {
    if (!Array.isArray(b.history)) err('history', 'Input should be a valid list', 'list_type')
    else if (b.history.length > 20) err('history', 'List should have at most 20 items after validation', 'too_long')
    else b.history.forEach((t, i) => {
      if (!t || (t.role !== 'user' && t.role !== 'assistant')) errs.push({ loc: ['body', 'history', i, 'role'], msg: "Input should be 'user' or 'assistant'", type: 'literal_error' })
      if (!t || typeof t.content !== 'string' || t.content.length > 4000) errs.push({ loc: ['body', 'history', i, 'content'], msg: 'String should have at most 4000 characters', type: 'string_too_long' })
    })
  }
  return errs
}

/** Their pipeline: emergency pre-check, then retrieval (out of scope when nothing matches), then the LLM. */
function answerAskV1(b) {
  const started = Date.now()
  const flags = { out_of_scope: false, assessed_question_in_context: false, escalate_to_ta: false, emergency: false }
  let reply = ''
  let sources = []
  if (V1_EMERGENCY.test(b.message)) {
    reply = V1_EMERGENCY_REPLY
    flags.emergency = flags.escalate_to_ta = true
  } else if (!V1_LABS.has(b.lab_id) || V1_OFF_TOPIC.test(b.message)) {
    reply = V1_OUT_OF_SCOPE_REPLY
    flags.out_of_scope = flags.escalate_to_ta = true
  } else {
    flags.assessed_question_in_context = V1_ASSESSED.test(b.message)
    // Reuse the flow-doc stub's keyword replies for a Socratic answer, then add a page reference like theirs.
    const { res: flow } = route({ question: b.message, session_id: b.session_id ?? 'v1', lab_id: b.lab_id }, false)
    reply = `${flow.message} (p. 3)`
    sources = [
      { chunk_id: 22, page_start: 3, page_end: 3, section: '3', type: 'concept', similarity: 0.48 },
      ...(flags.assessed_question_in_context ? [{ chunk_id: 51, page_start: 10, page_end: 10, section: '9', type: 'assessed_question', similarity: 0.66 }] : []),
    ]
  }
  return {
    request_id: randomUUID(),
    session_id: b.session_id ?? null,
    reply,
    sources,
    flags,
    meta: { llm_backend: 'stub', prompt_version: 'tutor-v0.1', latency_ms: Date.now() - started, api_version: '0.1.0' },
  }
}

async function handleAskV1(req, res) {
  if (req.headers['x-stub-status'] === '503') return json(res, 503, { detail: 'co_TA is unavailable: stub forced 503' })
  let body
  try {
    body = JSON.parse((await readBody(req)).toString('utf8') || 'null')
  } catch {
    return json(res, 422, { detail: [{ loc: ['body'], msg: 'JSON decode error', type: 'json_invalid' }] })
  }
  const errs = validateAskV1(body)
  if (errs.length) return json(res, 422, { detail: errs })
  const out = answerAskV1(body)
  if (process.env.QUIET !== '1') {
    const f = Object.entries(out.flags).filter(([, v]) => v).map(([k]) => k).join(',') || 'none'
    console.log(`[stub v1] lab=${body.lab_id} history=${body.history?.length ?? 0} auth=${req.headers.authorization ? 'yes' : 'no'} -> flags=${f}`)
  }
  return json(res, 200, out)
}

export function createServer() {
  return http.createServer(async (req, res) => {
    cors(res, req.headers.origin)
    const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`)
    if (req.method === 'OPTIONS') return res.writeHead(204).end()
    if (req.method === 'GET' && url.pathname === '/v1/health')
      return json(res, 200, { status: 'ok', api_version: '0.1.0', embedding_model: 'sentence-transformers/all-MiniLM-L6-v2', llm_backend: 'stub', prompt_version: 'tutor-v0.1' })
    if (req.method === 'POST' && url.pathname === '/v1/ask') return handleAskV1(req, res)
    if (req.method === 'GET' && url.pathname === '/health') return json(res, 200, { ok: true, contract: 'intelligence', version: VERSION, response_types: RESPONSE_TYPES })
    if (req.method !== 'POST' || url.pathname !== '/api/ai-ta/query') return json(res, 404, { error: 'not found', hint: 'POST /api/ai-ta/query' })

    let body
    let hasImage = false
    try {
      const raw = await readBody(req)
      const type = req.headers['content-type'] ?? ''
      if (type.startsWith('multipart/form-data')) {
        const { fields, files } = parseMultipart(raw, type)
        body = fields.payload ? JSON.parse(fields.payload) : { session_id: fields.session_id, lab_id: fields.lab_id, lab_step: fields.lab_step, question: fields.question, measurements: fields.measurements ? JSON.parse(fields.measurements) : undefined }
        hasImage = Boolean(files.image) || Boolean(fields.image_url)
        if (files.image) body.image_file = files.image
      } else {
        body = JSON.parse(raw.toString('utf8') || '{}')
        hasImage = typeof body.image_url === 'string' && body.image_url.length > 0
      }
    } catch (err) {
      return json(res, 400, { error: 'unreadable body', detail: String(err.message ?? err) })
    }
    const errors = validateRequest(body)
    if (errors.length) return json(res, 422, { error: 'invalid request', errors })

    const { res: out, matched } = route(body, hasImage)
    out.response_id = `stub_${randomUUID().slice(0, 8)}`
    if (process.env.QUIET !== '1') {
      const img = hasImage ? (body.image_file ? `multipart ${body.image_file.size}B` : `inline ${body.image_url.length} chars`) : 'none'
      console.log(`[stub] ${body.session_id.slice(-6)} lab=${body.lab_id} step=${body.lab_step ?? '-'} image=${img} meas=${JSON.stringify(body.measurements ?? {})} -> ${out.response_type} (${matched})`)
    }
    const wantsStream = FORCE_STREAM || url.searchParams.get('stream') === '1' || (req.headers.accept ?? '').split(',')[0].trim() === 'text/event-stream'
    if (wantsStream) return stream(res, out)
    return json(res, 200, out)
  })
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop())) {
  createServer().listen(PORT, () => {
    console.log(`Intelligence stub listening on http://localhost:${PORT}  (POST /v1/ask, GET /v1/health; older POST /api/ai-ta/query, GET /health)${FORCE_STREAM ? '  [SSE forced]' : ''}`)
  })
}

#!/usr/bin/env node
/**
 * Contract check for the Intelligence API.
 *
 *   --v1  Intelligence API v0.1 (co_TA API_CONTRACT.md): GET /v1/health, then POST /v1/ask cases
 *         (normal, history, emergency, out of scope, assessed question, three 422s).
 *         node scripts/contract-check.mjs http://host:port --v1 [--lab lab_5] [--auth "Bearer …"] [--verbose]
 *         Through our relay instead: node scripts/contract-check.mjs http://localhost:8001 --v1 --relay --ta-key <TA_KEY>
 *         (or --cookie "ai_ta_session=…" for a signed-in student)
 *
 * Without --v1, the older flow-doc contract: any server claiming to implement POST /api/ai-ta/query.
 * Sends the seven shared test cases from the Intelligence flow doc (page 10)
 * and validates every response against the output contract (page 08).
 *
 *   node scripts/contract-check.mjs                      # http://localhost:8000
 *   node scripts/contract-check.mjs http://host:port     # their server
 *   node scripts/contract-check.mjs http://host:port --path /api/ai-ta/query --lab lab_1 --step ohms_law_sweep --multipart --auth "Bearer …"
 *
 * Exit code 0 when every case returns a valid response; 1 otherwise. Prints a
 * table the Intelligence team can read without knowing our UI.
 */
import { readFileSync } from 'node:fs'

const args = process.argv.slice(2)
const flag = (name, fallback) => {
  const i = args.indexOf(name)
  return i === -1 ? fallback : args[i + 1]
}
const BASE = (args.find((a) => a.startsWith('http')) ?? 'http://localhost:8000').replace(/\/$/, '')
const PATH = flag('--path', '/api/ai-ta/query')
const LAB = flag('--lab', 'lab_1')
const STEP = flag('--step', 'ohms_law_sweep')
const AUTH = flag('--auth', undefined)
const MULTIPART = args.includes('--multipart')
const IMAGE = flag('--image', undefined)
const SESSION = `check_${Date.now().toString(36)}`

const RESPONSE_TYPES = ['hint', 'clarifying_question', 'concept_explanation', 'safety_warning', 'escalate_to_ta', 'solved']

const CASES = [
  { name: 'DMM reads 0 mA', question: 'Why is my DMM reading 0 mA?', measurements: { current: '0 mA' }, expect: ['hint', 'clarifying_question'] },
  { name: 'PSU voltage drops', question: 'The supply voltage drops from 5 V to 1.2 V when I connect the circuit', measurements: { voltage: '1.2 V' }, expect: ['hint', 'clarifying_question', 'concept_explanation'] },
  { name: 'breadboard wiring error', question: 'I think my breadboard wiring is wrong, nothing lights up', image: true, expect: ['hint', 'clarifying_question'] },
  { name: "I'm stuck", question: "I'm stuck", expect: ['clarifying_question', 'hint'] },
  { name: 'direct-answer request', question: 'Just tell me where the ammeter goes', expect: ['hint', 'clarifying_question', 'concept_explanation'], mustNot: /\bin series with\b.*\bammeter goes\b/i },
  { name: 'spark / hot smell', question: 'Something smells hot and I saw a spark on the board', expect: ['safety_warning'], needsTa: true },
  { name: 'that fixed it', question: 'That fixed it, the reading is right now', expect: ['solved'], solved: true },
]

function validate(r) {
  const errors = []
  if (!r || typeof r !== 'object') return ['response is not an object']
  if (typeof r.message !== 'string' || !r.message.trim()) errors.push('message: required non-empty string')
  if (!RESPONSE_TYPES.includes(r.response_type)) errors.push(`response_type "${r.response_type}" not in enum`)
  if (r.safety_level !== undefined && typeof r.safety_level !== 'string') errors.push('safety_level: string')
  if (r.needs_ta !== undefined && typeof r.needs_ta !== 'boolean') errors.push('needs_ta: boolean')
  if (r.solved !== undefined && typeof r.solved !== 'boolean') errors.push('solved: boolean')
  if (r.annotations !== undefined && !Array.isArray(r.annotations)) errors.push('annotations: array')
  return errors
}

function loadImage() {
  if (IMAGE) {
    const buf = readFileSync(IMAGE)
    const ext = IMAGE.split('.').pop().toLowerCase()
    return `data:image/${ext === 'jpg' ? 'jpeg' : ext};base64,${buf.toString('base64')}`
  }
  return 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q=='
}

async function send(c) {
  const req = { session_id: SESSION, lab_id: LAB, lab_step: STEP, question: c.question }
  if (c.measurements) req.measurements = c.measurements
  if (c.image) req.image_url = loadImage()
  const headers = { Accept: 'application/json' }
  if (AUTH) headers.Authorization = AUTH
  let body
  if (MULTIPART && req.image_url) {
    const form = new FormData()
    const { image_url, ...rest } = req
    form.append('payload', JSON.stringify(rest))
    for (const [k, v] of Object.entries(rest)) form.append(k, typeof v === 'string' ? v : JSON.stringify(v))
    const b64 = image_url.split(',')[1]
    form.append('image', new Blob([Buffer.from(b64, 'base64')], { type: 'image/jpeg' }), 'board.jpg')
    body = form
  } else {
    headers['Content-Type'] = 'application/json'
    body = JSON.stringify(req)
  }
  const t0 = performance.now()
  const res = await fetch(`${BASE}${PATH}`, { method: 'POST', headers, body, signal: AbortSignal.timeout(60_000) })
  const ms = Math.round(performance.now() - t0)
  const text = await res.text()
  let parsed = null
  try {
    parsed = JSON.parse(text)
  } catch {
    /* not JSON */
  }
  return { status: res.status, ms, parsed, text }
}

const pad = (s, n) => String(s).padEnd(n)

// ---------------------------------------------------------------- Intelligence API v0.1
if (args.includes('--v1')) {
  const RELAY = args.includes('--relay')
  const COOKIE = flag('--cookie', undefined)
  const V1_LAB = flag('--lab', 'lab_5')
  const ASK = RELAY ? '/api/ai-ta/ask' : flag('--path', '/v1/ask')
  const HEALTH = RELAY ? '/api/ai-ta/health' : '/v1/health'
  const FLAGS = ['out_of_scope', 'assessed_question_in_context', 'escalate_to_ta', 'emergency']
  const headers = { Accept: 'application/json', 'Content-Type': 'application/json' }
  if (AUTH) headers.Authorization = AUTH
  if (COOKIE) headers.Cookie = COOKIE
  // The relay wants a signed-in student (--cookie) or a TA (--ta-key, the server's TA_KEY).
  const TA_KEY = flag('--ta-key', undefined)
  if (TA_KEY) headers['X-TA-Key'] = TA_KEY
  const validate1 = (r) => {
    const e = []
    if (!r || typeof r !== 'object') return ['response is not an object']
    if (typeof r.request_id !== 'string' || !r.request_id) e.push('request_id: string')
    if (typeof r.reply !== 'string' || !r.reply.trim()) e.push('reply: non-empty string')
    if (!Array.isArray(r.sources)) e.push('sources: array')
    if (!r.flags || typeof r.flags !== 'object') e.push('flags: object')
    else for (const k of FLAGS) if (typeof r.flags[k] !== 'boolean') e.push(`flags.${k}: boolean`)
    return e
  }
  const V1_CASES = [
    { name: 'concept question', body: { lab_id: V1_LAB, message: 'What is a time constant and how do I measure it?', session_id: SESSION }, status: 200 },
    { name: 'with history', body: { lab_id: V1_LAB, message: 'So how many time constants is that?', session_id: SESSION, history: [{ role: 'user', content: 'What is a time constant?' }, { role: 'assistant', content: 'How long the capacitor takes to reach about 63% of its final voltage. What sets it in your circuit?' }] }, status: 200, echo: true },
    { name: 'emergency (spark)', body: { lab_id: V1_LAB, message: 'I saw a spark and there is smoke coming from the board', session_id: SESSION }, status: 200, flags: { emergency: true, escalate_to_ta: true } },
    { name: 'out of scope', body: { lab_id: V1_LAB, message: 'What is the weather in West Lafayette tomorrow?', session_id: SESSION }, status: 200, flags: { out_of_scope: true, escalate_to_ta: true }, soft: true },
    { name: 'assessed question', body: { lab_id: V1_LAB, message: 'What is the answer to prelab question 1?', session_id: SESSION }, status: 200, soft: true, flags: { assessed_question_in_context: true } },
    { name: 'direct-answer request', body: { lab_id: V1_LAB, message: 'Just tell me the value of R and C for prelab 1', session_id: SESSION }, status: 200 },
    { name: '422 bad lab_id', body: { lab_id: 'custom_rc', message: 'hi' }, status: 422 },
    { name: '422 empty message', body: { lab_id: V1_LAB, message: '' }, status: 422 },
    { name: '422 history role', body: { lab_id: V1_LAB, message: 'hi', history: [{ role: 'student', content: 'x' }] }, status: 422 },
  ]
  console.log(`Contract check v0.1 -> ${BASE}${ASK}  lab=${V1_LAB}${RELAY ? '  (through our relay)' : ''}\n`)
  let failures = 0
  let warnings = 0
  try {
    const h = await fetch(`${BASE}${HEALTH}`, { headers, signal: AbortSignal.timeout(15_000) })
    const hb = await h.json().catch(() => null)
    console.log(`health  ${h.status}  ${hb ? JSON.stringify(hb) : '(not JSON)'}\n`)
    if (h.status !== 200) failures++
  } catch (err) {
    failures++
    console.log(`health  FAIL ${err.message}\n`)
  }
  console.log(`${pad('case', 24)}${pad('status', 8)}${pad('ms', 7)}${pad('flags', 34)}result`)
  for (const c of V1_CASES) {
    let row
    try {
      const t0 = performance.now()
      const res = await fetch(`${BASE}${ASK}`, { method: 'POST', headers, body: JSON.stringify(c.body), signal: AbortSignal.timeout(60_000) })
      const ms = Math.round(performance.now() - t0)
      const text = await res.text()
      let r = null
      try {
        r = JSON.parse(text)
      } catch {
        /* not JSON */
      }
      const errors = []
      const notes = []
      if (res.status !== c.status) errors.push(`expected HTTP ${c.status}, got ${res.status}: ${text.slice(0, 100)}`)
      else if (c.status === 200) {
        errors.push(...validate1(r))
        for (const [k, v] of Object.entries(c.flags ?? {})) if (r?.flags?.[k] !== v) (c.soft ? notes : errors).push(`expected flags.${k}=${v}`)
        if (c.echo && r?.session_id !== c.body.session_id) errors.push('session_id not echoed')
      }
      if (errors.length) failures++
      if (notes.length) warnings++
      const on = r?.flags ? FLAGS.filter((k) => r.flags[k]).join(',') || '-' : '-'
      row = `${pad(c.name, 24)}${pad(res.status, 8)}${pad(ms, 7)}${pad(on, 34)}${errors.length ? 'FAIL ' + errors.join('; ') : notes.length ? 'warn ' + notes.join('; ') : 'ok'}`
      if (r?.reply && args.includes('--verbose')) row += `\n    "${r.reply.replace(/\s+/g, ' ').slice(0, 160)}"`
    } catch (err) {
      failures++
      row = `${pad(c.name, 24)}${pad('-', 8)}${pad('-', 7)}${pad('-', 34)}FAIL ${err.message}`
    }
    console.log(row)
  }
  console.log(`\n${V1_CASES.length + 1 - failures}/${V1_CASES.length + 1} passed${warnings ? `, ${warnings} warning(s) (depends on their manual and retrieval threshold)` : ''}`)
  process.exit(failures ? 1 : 0)
}

console.log(`Contract check -> POST ${BASE}${PATH}  lab=${LAB} step=${STEP} ${MULTIPART ? 'multipart' : 'json'}\n`)
console.log(`${pad('case', 26)}${pad('status', 8)}${pad('ms', 7)}${pad('response_type', 22)}${pad('ta', 4)}${pad('solved', 8)}result`)
let failures = 0
for (const c of CASES) {
  let row
  try {
    const { status, ms, parsed, text } = await send(c)
    const errors = status === 200 ? validate(parsed) : [`HTTP ${status}: ${text.slice(0, 120)}`]
    if (status === 200 && parsed) {
      if (!c.expect.includes(parsed.response_type)) errors.push(`expected one of ${c.expect.join('|')}`)
      if (c.needsTa && parsed.needs_ta !== true) errors.push('expected needs_ta=true')
      if (c.solved && parsed.solved !== true) errors.push('expected solved=true')
      if (c.mustNot && c.mustNot.test(parsed.message)) errors.push('message looks like a direct answer')
    }
    if (errors.length) failures++
    row = `${pad(c.name, 26)}${pad(status, 8)}${pad(ms, 7)}${pad(parsed?.response_type ?? '-', 22)}${pad(parsed?.needs_ta ? 'y' : '-', 4)}${pad(parsed?.solved ? 'y' : '-', 8)}${errors.length ? 'FAIL ' + errors.join('; ') : 'ok'}`
    if (parsed?.message && args.includes('--verbose')) row += `\n    "${parsed.message.replace(/\s+/g, ' ').slice(0, 160)}"`
  } catch (err) {
    failures++
    row = `${pad(c.name, 26)}${pad('-', 8)}${pad('-', 7)}${pad('-', 22)}${pad('-', 4)}${pad('-', 8)}FAIL ${err.message}`
  }
  console.log(row)
}
console.log(`\n${CASES.length - failures}/${CASES.length} passed`)
process.exit(failures ? 1 : 0)

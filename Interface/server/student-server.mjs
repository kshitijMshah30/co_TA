#!/usr/bin/env node
/**
 * Student server: accounts that work on every device, and each student's chat history,
 * saved in a database (server/db.mjs). The website talks to it through two URL prefixes:
 *
 *   Sign-in (same contract as docs/AUTH.md, so Purdue Login plugs into this same server)
 *     GET  /auth/me                      200 {id, email, courseIds} or 401
 *     POST /auth/logout                  204
 *     POST /auth/password/register       {email, classPassword, password}  -> 201 + session cookie
 *     POST /auth/password/login          {email, password}                 -> 200 + session cookie
 *     GET  /auth/login?return_to=        Purdue Login. Not connected yet (501), or a TEST page with TEST_SSO=1
 *
 *   TEST TA sign-in (only with TEST_TA=1 / --test-ta; stands in until Purdue Login gives TAs roles)
 *     POST /auth/ta/login  {email, password}  -> 200 {email} + TA cookie; that cookie can change courses
 *     GET  /auth/ta/me                         200 {email} or 401
 *     POST /auth/ta/logout                     204
 *
 *   Courses (docs/COURSES.md): what a TA set up per course. Reading is open; changing needs the TA key.
 *     GET    /api/courses                 200 [profile]   (profile.classPasswordSet, never the hash)
 *     PUT    /api/courses/:id  {profile, classPassword? | classPasswordSha256?}  X-TA-Key or TA cookie -> 200 profile
 *     DELETE /api/courses/:id             X-TA-Key or TA cookie -> 204
 *
 *   Reading an uploaded lab manual with AI (TA only: X-TA-Key or TA cookie; server/lab-ai.mjs)
 *     POST /api/labs/extract  {fileName, text}  -> 200 outline {label, summary, steps, objectives, equipment,
 *                                                   keyConcepts, starterQuestions}; 501 when no Anthropic key is set
 *
 *   Reading an uploaded board pinout with AI (TA only, same limits; server/board-ai.mjs, docs/BOARDS.md)
 *     POST /api/boards/extract  {fileName, mediaType, data (base64)} or {fileName, mediaType: 'text/plain', text}
 *                               -> 200 {board, problems}; 501 when no Anthropic key is set
 *
 *   Lab sessions (docs/LAB_SESSIONS.md): a TA runs one per lab; students' questions are logged without names
 *     GET    /api/lab-sessions/live?courseId=   signed-in student in the course (or TA) -> {session | null}
 *     POST   /api/lab-sessions/:id/events       signed-in student in the course {kind, labModuleId, labStep, question?, ...} -> 204
 *     GET    /api/lab-sessions?courseId=        TA -> [session + {questions, participants}]
 *     POST   /api/lab-sessions                  TA {courseId, labModuleId, minutes} -> 201 session (409 if one is live)
 *     POST   /api/lab-sessions/:id/end          TA -> 200 session
 *     GET    /api/lab-sessions/:id/events       TA -> {session, events}   (participant ids, never names)
 *     DELETE /api/lab-sessions/:id              TA -> 204
 *
 *   Asking the TA: relay to the Intelligence API v0.1 (co_TA API_CONTRACT.md), so the browser never holds
 *   their service token and only signed-in students can use it
 *     POST /api/ai-ta/ask     signed-in student (or TA) {lab_id, message, session_id?, history?} -> their 200 reply as is;
 *                             422 bad question, 429 too fast, 501 not connected (no INTELLIGENCE_URL), 503 unavailable
 *     GET  /api/ai-ta/health  {connected, ...their /v1/health} or 501 / 503
 *
 *   Joining another course (any signed-in student; one account, many courses)
 *     POST /api/enrollments  {classPassword}  -> 200 {user, courseId, already}
 *
 *   Chat history (only for the signed-in student; the cookie says who)
 *     GET  /api/history                  200 {state, version}   (state = null for a new student)
 *     PUT  /api/history  {state, baseVersion}  200 {version}, or 409 {state, version} if another device saved first
 *
 * Run:  npm run server           (http://localhost:8001, database in data/ai-ta.sqlite)
 * Then: npm run dev:server       (website on :5173; Vite forwards /auth and /api/history here)
 *
 * Settings (environment variables, all optional):
 *   PORT=8001  DB_PATH=data/ai-ta.sqlite  SESSION_DAYS=14
 *   PASSWORD_ACCOUNTS=1    turn OFF (0) once Purdue Login is live; see docs/SERVER.md
 *   TEST_SSO=0             1 (or --test-sso) = /auth/login shows a test "pretend to be a student" page instead of Purdue
 *   COOKIE_SECURE=0        1 when served over https (production)
 *   CLASS_PASSWORD_SHA256  sha256 of ECE 20007's class password, used when the course is first created
 *                          (defaults to the one in src/lib/auth.ts). Other courses' passwords are set by TAs.
 *   TA_KEY                 shared secret TAs type into Course setup to change courses. Unset = courses are read-only.
 *                          Stand-in until Purdue Login gives TAs real roles.
 *   ANTHROPIC_API_KEY      lets TAs' lab uploads be read by Claude (steps, summary, objectives, starter
 *                          questions). Unset = the lab editor uses its rule-based reader instead.
 *                          Every read is billed to this key, so the two limits below cap the spend.
 *   LAB_AI_MAX_PER_HOUR=20 AI lab-manual reads the whole server allows per hour; past it the lab editor
 *                          falls back to the rule-based reader. 0 turns AI manual reading off without removing the key.
 *   BOARD_AI=0             1 = TAs can have a board's pinout read by AI (POST /api/boards/extract). Off by default,
 *                          like the app's VITE_BOARD_AI: a pinout PDF costs far more to read than a manual's text.
 *   BOARD_AI_MAX_PER_HOUR=5  AI pinout reads per hour, counted apart from manuals so they can't use up that budget.
 *   LAB_AI_MAX_CHARS=200000  longest manual text (characters, ~50k tokens) sent to the AI; longer ones use
 *                          the rule-based reader.
 *   TEST_TA=0              1 (or --test-ta) = a TEST TA account can sign in on the TA side of the login screen
 *                          (TEST_TA_ACCOUNT below). Never turn this on for real students: its password is
 *                          public, so the server refuses to start with it on when COOKIE_SECURE=1 (https).
 *   ALLOWED_RETURN         comma-separated origins /auth/login may send students back to
 *   INTELLIGENCE_URL       Intelligence API origin, e.g. http://localhost:8000 (their `uvicorn rag.api:app`).
 *                          Unset = /api/ai-ta/ask answers 501 and the app says the TA isn't connected.
 *   INTELLIGENCE_TOKEN     shared service token, sent to them as "Authorization: Bearer …" (v0.1 doesn't check it yet)
 *   ASK_MAX_PER_MINUTE=20  questions one student (or TA) can relay per minute; 0 = no limit
 *   ASK_TIMEOUT_MS=60000   how long to wait for Intelligence before answering 503
 *   TRUST_PROXY=0          1 when behind a reverse proxy (or Vite's dev proxy): read the student's
 *                          address from X-Forwarded-For, so the retry limits apply per student, not to everyone
 */
import http from 'node:http'
import { readdirSync, readFileSync } from 'node:fs'
import { createHash, randomBytes, scrypt as scryptCb, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import { openDatabase } from './db.mjs'
import { createLabExtractor, LabAiError } from './lab-ai.mjs'
import { BOARD_MEDIA_TYPES, createBoardExtractor } from './board-ai.mjs'

const scrypt = promisify(scryptCb)

/** Same hash as src/lib/auth.ts; the plain class password is never in the code. */
const DEFAULT_CLASS_PASSWORD_SHA256 = '74928861a189c620f00868479f811675281c75c89c59ef55ead8cbb9a92d2148'
/** Same as src/courses/profile.ts ECE20007; its built-in labs live in the app, so `labs` starts empty. */
const DEFAULT_COURSE = {
  id: 'ece20007',
  code: 'ECE 20007',
  title: 'Electrical Engineering Fundamentals I Lab',
  tools: { benchPhoto: true, measurements: true, resistor: true, capInductor: true, memory: true },
  starterQuestions: [
    'The DMM reads 0 mA when I try to measure the current through the 1 kΩ resistor.',
    'The supply lights CC and drops below 5 V when I attach the 220 Ω resistor.',
    'My 2.5 V divider drops a lot when I attach the 4.7 kΩ load.',
    'The relay never clicks, even when I cover the LDR.',
  ],
  labs: [],
}
const COURSE_ID = /^[a-z][a-z0-9-]{1,47}$/
const SHA256_HEX = /^[0-9a-f]{64}$/
const MIN_CLASS_PASSWORD = 6
/** A course with a dozen uploaded labs is far below this. */
const MAX_COURSE_BODY = 1024 * 1024
/** A long lab manual's text is a few hundred KB. */
const MAX_MANUAL_BODY = 2 * 1024 * 1024
/** A board's pinout pages as base64 (a 15 MB file is about 20 MB of base64). */
const MAX_BOARD_BODY = 21 * 1024 * 1024
/** Claude takes pictures up to 5 MB; base64 is 4/3 the size. Same limit as src/lib/boardAi.ts. */
const MAX_BOARD_IMAGE_BASE64 = Math.ceil((5 * 1024 * 1024 * 4) / 3) + 4
/** Pages Claude reads in one PDF; same as MAX_BOARD_PDF_PAGES in src/lib/boardAi.ts. */
const MAX_BOARD_PDF_PAGES = 100
const LAB_AI_WINDOW_MS = 60 * 60 * 1000
const SHIPPED_DIR = new URL('../src/courses/shipped/', import.meta.url)
const COOKIE = 'ai_ta_session'
/** TA sign-in gets its own cookie, so one browser can be a student and a TA at the same time. */
const TA_COOKIE = 'ai_ta_ta_session'
/** The one TEST TA (TEST_TA=1). Fixed and public on purpose: it is for trying Course setup locally. */
export const TEST_TA_ACCOUNT = { email: 'ta.test@purdue.edu', password: 'ta-test-2026' }
const PURDUE_EMAIL = /^[a-z0-9._%+-]+@purdue\.edu$/
const MIN_PASSWORD = 8
const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 64 }
const MAX_JSON_BODY = 64 * 1024
/** A student's whole history, including a pinned photo, fits comfortably under this. */
const MAX_HISTORY_BODY = 8 * 1024 * 1024
/** Lab sessions: same limits as src/sessions/types.ts. */
const LAB_SESSION_ID = /^labsession-[A-Za-z0-9_-]{8,40}$/
const LAB_SESSION_MINUTES = { min: 5, max: 6 * 60 }
const LAB_EVENT_LIMITS = { perSession: 10_000, perParticipant: 300 }
const MAX_QUESTION_CHARS = 2000
const RESPONSE_TYPES = new Set(['hint', 'clarifying_question', 'concept_explanation', 'safety_warning', 'escalate_to_ta', 'solved'])
const SAFETY_LEVELS = new Set(['normal', 'caution', 'danger'])
const FAIL_WINDOW_MS = 15 * 60 * 1000
/** Intelligence API v0.1 request rules (their api.py), checked here so a bad request never leaves. */
const ASK = { labId: /^lab_\d+$/, maxMessage: 2000, maxHistory: 20, maxTurnChars: 4000, maxSessionId: 128 }
/** 20 turns of 4000 characters plus the message, as UTF-8 JSON. */
const MAX_ASK_BODY = 256 * 1024
const MAX_FAILS = 8
/** Wrong class passwords from one address across all emails (a whole lab can share one address). */
const MAX_FAILS_PER_ADDRESS = 30

const sha256 = (s) => createHash('sha256').update(s).digest('hex')
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])

// ---------------------------------------------------------------- passwords

async function hashPassword(password) {
  const salt = randomBytes(16)
  const key = await scrypt(password, salt, SCRYPT.keylen, { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p })
  return `scrypt:${SCRYPT.N}:${SCRYPT.r}:${SCRYPT.p}:${salt.toString('base64')}:${key.toString('base64')}`
}

async function verifyPassword(password, stored) {
  const [alg, N, r, p, saltB64, keyB64] = String(stored).split(':')
  if (alg !== 'scrypt') return false
  const expected = Buffer.from(keyB64, 'base64')
  const key = await scrypt(password, Buffer.from(saltB64, 'base64'), expected.length, { N: Number(N), r: Number(r), p: Number(p) })
  return timingSafeEqual(key, expected)
}

/** Used when the email has no account, so "no account" and "wrong password" take the same time. */
const DUMMY_HASH = `scrypt:${SCRYPT.N}:${SCRYPT.r}:${SCRYPT.p}:${Buffer.alloc(16).toString('base64')}:${Buffer.alloc(64).toString('base64')}`

// ---------------------------------------------------------------- history -> chat_sessions

/** Pulls one row per chat session out of the app's saved state (src/store/useSessionStore.ts). */
export function extractChats(stateJson) {
  let s
  try {
    s = JSON.parse(stateJson)?.state
  } catch {
    return null
  }
  if (!s || typeof s !== 'object') return null
  const turns = (messages) => (Array.isArray(messages) ? messages.filter((m) => m?.role === 'student').length : 0)
  const out = []
  const add = (c) => {
    if (typeof c.sessionId !== 'string' || !c.sessionId || c.turns === 0) return
    out.push(c)
  }
  for (const a of Array.isArray(s.archive) ? s.archive : []) {
    add({
      sessionId: a?.sessionId,
      labModuleId: a?.context?.labModuleId ?? null,
      startedAt: Number(a?.startedAt) || null,
      endedAt: Number(a?.endedAt) || null,
      solved: a?.solved === true ? 1 : a?.solved === false ? 0 : null,
      turns: turns(a?.messages),
      messagesJson: JSON.stringify(a?.messages ?? []),
    })
  }
  if (!out.some((c) => c.sessionId === s.sessionId)) {
    add({
      sessionId: s.sessionId,
      labModuleId: s.context?.labModuleId ?? null,
      startedAt: Number(s.sessionStartedAt) || null,
      endedAt: null,
      solved: s.feedback?.solved === true ? 1 : s.feedback?.solved === false ? 0 : null,
      turns: turns(s.messages),
      messagesJson: JSON.stringify(s.messages ?? []),
    })
  }
  return out
}

// ---------------------------------------------------------------- http helpers

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    req.on('data', (c) => {
      size += c.length
      if (size > limit) {
        reject(Object.assign(new Error('too large'), { status: 413 }))
        req.destroy()
      } else chunks.push(c)
    })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

/** JSON bodies only: a plain HTML form from another site cannot send application/json, which blocks CSRF. */
async function readJson(req, limit = MAX_JSON_BODY) {
  if (!(req.headers['content-type'] ?? '').startsWith('application/json')) throw Object.assign(new Error('expected application/json'), { status: 415 })
  let body
  try {
    body = JSON.parse((await readBody(req, limit)) || '{}')
  } catch (err) {
    if (err.status) throw err
    throw Object.assign(new Error('invalid JSON'), { status: 400 })
  }
  // Every route reads fields off the body; `null`, a list or a number would crash it (500).
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw Object.assign(new Error('expected a JSON object'), { status: 400 })
  return body
}

function readForm(req) {
  return readBody(req, MAX_JSON_BODY).then((b) => Object.fromEntries(new URLSearchParams(b)))
}

function readCookie(req, name) {
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const [k, ...v] = part.trim().split('=')
    if (k === name) return decodeURIComponent(v.join('='))
  }
  return null
}

function send(res, status, body, headers = {}) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers })
  res.end(body === undefined ? undefined : JSON.stringify(body))
}


/** Course files committed to src/courses/shipped/ (same format as the app's "Download course file"). */
function shippedCourses() {
  try {
    return readdirSync(SHIPPED_DIR)
      .filter((f) => f.endsWith('.course.json'))
      .map((f) => JSON.parse(readFileSync(new URL(f, SHIPPED_DIR), 'utf8')))
      .filter((f) => f?.format === 'ai-lab-ta/course' && COURSE_ID.test(f.course?.id ?? ''))
  } catch {
    return []
  }
}

/** The stored profile plus whether students can join it yet; the hash itself never leaves the server. */
function publicCourse(row) {
  return { ...JSON.parse(row.profileJson), classPasswordSet: row.passwordHash !== null }
}

/** Light shape check; the app re-validates every course it reads (src/courses/profile.ts toProfile). */
function courseShapeError(id, p) {
  if (!p || typeof p !== 'object' || Array.isArray(p)) return 'expected {profile: {...}}'
  if (p.id !== id) return 'profile.id must match the URL'
  if (typeof p.code !== 'string' || !p.code.trim()) return 'Give the course a code.'
  if (p.labs !== undefined && !Array.isArray(p.labs)) return 'profile.labs must be a list'
  if (p.board != null && (typeof p.board !== 'object' || Array.isArray(p.board) || !Array.isArray(p.board.headers))) return 'profile.board must be a board or null'
  return null
}

/** A lab-session event as stored, or null. Mirrors cleanEvent in src/sessions/repository.ts. */
function labEvent(b) {
  if (!b || typeof b !== 'object') return null
  if (b.kind !== 'question' && b.kind !== 'solved' && b.kind !== 'not_solved') return null
  const str = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '')
  const labModuleId = str(b.labModuleId, 100)
  if (!labModuleId) return null
  const e = { kind: b.kind, labModuleId, labStep: str(b.labStep, 100) }
  if (b.kind === 'question') {
    e.question = str(b.question, MAX_QUESTION_CHARS).trim()
    if (!e.question) return null
    if (RESPONSE_TYPES.has(b.responseType)) e.responseType = b.responseType
    if (SAFETY_LEVELS.has(b.safetyLevel)) e.safetyLevel = b.safetyLevel
    e.needsTa = b.needsTa === true
  }
  return e
}

/** A session as sent to the app: the salt stays on the server. */
const publicLabSession = (s) => {
  if (!s) return null
  const { salt: _salt, ...rest } = s
  return rest
}

/**
 * Pages in a base64 PDF, counted from its page objects. A rough count (pages packed into compressed
 * object streams are missed, giving a low number), used only to refuse files that are clearly too long.
 */
export function pdfPagesInBase64(data) {
  return (Buffer.from(data, 'base64').toString('latin1').match(/\/Type\s*\/Page(?![a-zA-Z])/g) ?? []).length
}

/** A whole number from the environment, or the fallback when unset or not a number. */
function numberEnv(raw, fallback) {
  const n = Number.parseInt(String(raw ?? ''), 10)
  return Number.isFinite(n) && n >= 0 ? n : fallback
}

// ---------------------------------------------------------------- server

export function createStudentServer(options = {}) {
  const env = process.env
  const opt = {
    dbPath: options.dbPath ?? env.DB_PATH ?? 'data/ai-ta.sqlite',
    passwordAccounts: options.passwordAccounts ?? env.PASSWORD_ACCOUNTS !== '0',
    testSso: options.testSso ?? (env.TEST_SSO === '1' || process.argv.includes('--test-sso')),
    cookieSecure: options.cookieSecure ?? env.COOKIE_SECURE === '1',
    classPasswordSha256: options.classPasswordSha256 ?? env.CLASS_PASSWORD_SHA256 ?? DEFAULT_CLASS_PASSWORD_SHA256,
    sessionMs: (Number(options.sessionDays ?? env.SESSION_DAYS) || 14) * 24 * 60 * 60 * 1000,
    allowedReturn: options.allowedReturn ?? (env.ALLOWED_RETURN ?? 'http://localhost:5173,http://127.0.0.1:5173').split(',').map((s) => s.trim()),
    quiet: options.quiet ?? env.QUIET === '1',
    trustProxy: options.trustProxy ?? env.TRUST_PROXY === '1',
    taKey: options.taKey ?? env.TA_KEY ?? '',
    testTa: options.testTa ?? (env.TEST_TA === '1' || process.argv.includes('--test-ta')),
    /** ({fileName, text}) -> outline. Tests pass a stand-in; the default asks Claude. */
    extractLab: options.extractLab ?? createLabExtractor(),
    /** ({fileName, mediaType, data | text}) -> {board, problems}. Tests pass a stand-in; the default asks Claude. */
    extractBoard: options.extractBoard ?? createBoardExtractor(),
    labAiPerHour: options.labAiPerHour ?? numberEnv(env.LAB_AI_MAX_PER_HOUR, 20),
    labAiMaxChars: options.labAiMaxChars ?? numberEnv(env.LAB_AI_MAX_CHARS, 200_000),
    boardAi: options.boardAi ?? env.BOARD_AI === '1',
    boardAiPerHour: options.boardAiPerHour ?? numberEnv(env.BOARD_AI_MAX_PER_HOUR, 5),
    intelligenceUrl: (options.intelligenceUrl ?? env.INTELLIGENCE_URL ?? '').replace(/\/$/, ''),
    intelligenceToken: options.intelligenceToken ?? env.INTELLIGENCE_TOKEN ?? '',
    askPerMinute: options.askPerMinute ?? numberEnv(env.ASK_MAX_PER_MINUTE, 20),
    askTimeoutMs: options.askTimeoutMs ?? (numberEnv(env.ASK_TIMEOUT_MS, 60_000) || 60_000),
    fetchImpl: options.fetchImpl ?? ((...a) => fetch(...a)),
  }
  // The test TA's password is in the source; a server on https is a real deployment, so refuse.
  if (opt.testTa && opt.cookieSecure) throw new Error('TEST_TA is for local testing only and can’t run with COOKIE_SECURE=1: the test TA’s password is public.')
  const db = openDatabase(opt.dbPath)
  /** What /auth/me and sign-in return. The id is the email (see server/db.mjs). */
  const identity = (s) => ({ id: s.id, email: s.id, courseIds: db.coursesOf(s.id) })
  // A fresh database starts with ECE 20007 and any shipped course files; TA edits after that are kept.
  for (const f of shippedCourses()) db.seedCourse(f.course.id, JSON.stringify(f.course), SHA256_HEX.test(f.classPasswordSha256 ?? '') ? f.classPasswordSha256 : null)
  db.seedCourse(DEFAULT_COURSE.id, JSON.stringify(DEFAULT_COURSE), opt.classPasswordSha256)
  const log = (...a) => opt.quiet || console.log('[server]', ...a)
  /** `${ip}|${email}` -> {count, first}: slows down password guessing. */
  const fails = new Map()

  const cookie = (value, maxAgeSec, name = COOKIE) =>
    `${name}=${value}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAgeSec}${opt.cookieSecure ? '; Secure' : ''}`

  /** TEST TA sessions: sha256(cookie token) -> {email, expires}. In memory, so a restart signs TAs out. */
  const taSessions = new Map()
  const currentTa = (req) => {
    if (!opt.testTa) return null
    const token = readCookie(req, TA_COOKIE)
    const s = token ? taSessions.get(sha256(token)) : null
    if (!s || s.expires <= Date.now()) return null
    return s.email
  }

  /** Signs a student in on this device: new session row + cookie. Every sign-in method ends here. */
  function startSession(res, student) {
    const token = randomBytes(32).toString('base64url')
    db.createSession(sha256(token), student.id, opt.sessionMs)
    return cookie(token, Math.floor(opt.sessionMs / 1000))
  }

  const currentStudent = (req) => {
    const token = readCookie(req, COOKIE)
    return token ? db.studentForSession(sha256(token)) : null
  }

  /**
   * Constant-time check of the X-TA-Key header. Returns an error response, or null when allowed.
   * Wrong keys count against the address like wrong passwords do, so the key can't be guessed.
   */
  const taKeyProblem = (req, ip) => {
    if (currentTa(req)) return null
    if (!opt.taKey) return { status: 403, body: { error: 'Course editing is off on this server. Start it with TA_KEY=<a secret> to turn it on.', field: 'taKey' } }
    // No key at all isn't a guess: counting it would let anyone sharing the lab's address lock the TA out.
    if (!req.headers['x-ta-key']) return { status: 401, body: { error: 'This needs the TA key.', field: 'taKey' } }
    const key = `${ip}|ta-key`
    if (tooManyFails(key)) return { status: 429, body: { error: 'Too many wrong TA keys. Wait 15 minutes and try again.', field: 'taKey' } }
    const given = createHash('sha256').update(String(req.headers['x-ta-key'] ?? '')).digest()
    const expected = createHash('sha256').update(opt.taKey).digest()
    if (timingSafeEqual(given, expected)) return null
    noteFail(key)
    return { status: 401, body: { error: 'That TA key isn’t right for this server.', field: 'taKey' } }
  }

  /** A correct X-TA-Key, checked without counting a miss (for reads a student may also make). */
  const taKeyMatches = (req) =>
    Boolean(opt.taKey) &&
    typeof req.headers['x-ta-key'] === 'string' &&
    timingSafeEqual(createHash('sha256').update(req.headers['x-ta-key']).digest(), createHash('sha256').update(opt.taKey).digest())

  /** Start times of AI reads in the last hour, across the whole server: manuals and boards counted apart. */
  const aiCalls = { lab: [], board: [] }
  /** True and counted when another AI read of this kind fits in this hour's budget. */
  const takeAiRead = (kind = 'lab') => {
    const now = Date.now()
    aiCalls[kind] = aiCalls[kind].filter((t) => now - t < LAB_AI_WINDOW_MS)
    if (aiCalls[kind].length >= (kind === 'board' ? opt.boardAiPerHour : opt.labAiPerHour)) return false
    aiCalls[kind].push(now)
    return true
  }

  /** Who -> start times of their relayed questions in the last minute. */
  const asks = new Map()
  const takeAsk = (who) => {
    if (!opt.askPerMinute) return true
    const now = Date.now()
    const recent = (asks.get(who) ?? []).filter((t) => now - t < 60_000)
    if (recent.length >= opt.askPerMinute) {
      asks.set(who, recent)
      return false
    }
    recent.push(now)
    asks.set(who, recent)
    return true
  }

  /**
   * The Intelligence v0.1 request, rebuilt from only the four fields the contract has, or {error}.
   * Nothing else the browser sends (ids, photos, readings) is passed on.
   */
  const askRequest = (b) => {
    const labId = b.lab_id
    if (typeof labId !== 'string' || !ASK.labId.test(labId)) return { error: 'lab_id must look like lab_5', field: 'lab_id' }
    const message = typeof b.message === 'string' ? b.message.trim() : ''
    if (!message || message.length > ASK.maxMessage) return { error: `message must be 1–${ASK.maxMessage} characters`, field: 'message' }
    const out = { lab_id: labId, message }
    if (b.session_id !== undefined && b.session_id !== null) {
      if (typeof b.session_id !== 'string' || b.session_id.length > ASK.maxSessionId) return { error: 'session_id must be a short string', field: 'session_id' }
      out.session_id = b.session_id
    }
    if (b.history !== undefined) {
      if (!Array.isArray(b.history) || b.history.length > ASK.maxHistory) return { error: `history must be a list of at most ${ASK.maxHistory} turns`, field: 'history' }
      const history = []
      for (const t of b.history) {
        if (!t || (t.role !== 'user' && t.role !== 'assistant') || typeof t.content !== 'string' || t.content.length > ASK.maxTurnChars)
          return { error: `each history turn is {role: user|assistant, content: up to ${ASK.maxTurnChars} characters}`, field: 'history' }
        history.push({ role: t.role, content: t.content })
      }
      out.history = history
    }
    return { req: out }
  }

  /** Calls Intelligence; resolves {status, body} or throws on network failure / timeout. */
  const callIntelligence = async (path, init = {}) => {
    const headers = { Accept: 'application/json', ...(init.body ? { 'Content-Type': 'application/json' } : {}) }
    if (opt.intelligenceToken) headers.Authorization = `Bearer ${opt.intelligenceToken}`
    const res = await opt.fetchImpl(`${opt.intelligenceUrl}${path}`, { ...init, headers, signal: AbortSignal.timeout(opt.askTimeoutMs) })
    const text = await res.text()
    let body = null
    try {
      body = JSON.parse(text)
    } catch {
      /* not JSON */
    }
    return { status: res.status, body }
  }

  const safeReturn = (raw) => {
    if (!raw) return '/'
    if (raw.startsWith('/') && !raw.startsWith('//')) return raw
    try {
      const u = new URL(raw)
      return opt.allowedReturn.includes(u.origin) ? u.href : '/'
    } catch {
      return '/'
    }
  }

  const tooManyFails = (key, max = MAX_FAILS) => {
    const f = fails.get(key)
    if (!f) return false
    if (Date.now() - f.first > FAIL_WINDOW_MS) {
      fails.delete(key)
      return false
    }
    return f.count >= max
  }
  const noteFail = (key) => {
    const f = fails.get(key)
    if (!f || Date.now() - f.first > FAIL_WINDOW_MS) fails.set(key, { count: 1, first: Date.now() })
    else f.count++
  }

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost')
    const path = url.pathname
    // Behind a proxy every request arrives from the proxy's address; the student's is the first X-Forwarded-For entry.
    const forwarded = opt.trustProxy ? String(req.headers['x-forwarded-for'] ?? '').split(',')[0].trim() : ''
    const ip = forwarded || (req.socket.remoteAddress ?? '?')
    try {
      // ---------------- sign-in
      if (req.method === 'GET' && path === '/auth/me') {
        const s = currentStudent(req)
        return s ? send(res, 200, identity(s)) : send(res, 401, { error: 'not signed in' })
      }

      if (req.method === 'POST' && path === '/auth/logout') {
        const token = readCookie(req, COOKIE)
        if (token) db.deleteSession(sha256(token))
        return send(res, 204, undefined, { 'Set-Cookie': cookie('', 0) })
      }

      if (req.method === 'POST' && path === '/auth/password/register') {
        if (!opt.passwordAccounts) return send(res, 403, { error: 'Password accounts are turned off. Use Sign in with Purdue.', field: 'general' })
        const b = await readJson(req)
        const email = String(b.email ?? '').trim().toLowerCase()
        if (!PURDUE_EMAIL.test(email)) return send(res, 400, { error: 'Use your @purdue.edu email address.', field: 'email' })
        const password = String(b.password ?? '')
        if (password.length < MIN_PASSWORD) return send(res, 400, { error: `Use at least ${MIN_PASSWORD} characters.`, field: 'password' })
        // Per email, so one person's wrong guesses can't block everyone else's sign-up; plus a looser
        // per-address cap so nobody can guess the class password by cycling through emails.
        const key = `${ip}|register|${email}`
        const addressKey = `${ip}|register`
        if (tooManyFails(key) || tooManyFails(addressKey, MAX_FAILS_PER_ADDRESS)) return send(res, 429, { error: 'Too many tries. Wait 15 minutes and try again.', field: 'general' })
        // The class password picks the course (docs/COURSES.md).
        const courseId = db.courseForPasswordHash(sha256(String(b.classPassword ?? '')))
        if (!courseId) {
          noteFail(key)
          noteFail(addressKey)
          return send(res, 400, { error: 'That isn’t a class password for any course here. Ask your TA for it.', field: 'classPassword' })
        }
        const created = db.createPasswordStudent(email, await hashPassword(password), courseId)
        if (!created) return send(res, 409, { error: 'This email already has an account. Sign in instead.', field: 'email' })
        const student = db.getStudent(email)
        log(`registered ${email}`)
        return send(res, 201, identity(student), { 'Set-Cookie': startSession(res, student) })
      }

      if (req.method === 'POST' && path === '/auth/password/login') {
        if (!opt.passwordAccounts) return send(res, 403, { error: 'Password accounts are turned off. Use Sign in with Purdue.', field: 'general' })
        const b = await readJson(req)
        const email = String(b.email ?? '').trim().toLowerCase()
        const key = `${ip}|${email}`
        if (tooManyFails(key)) return send(res, 429, { error: 'Too many wrong passwords. Wait 15 minutes and try again.', field: 'password' })
        const stored = db.getPasswordHash(email)
        const ok = await verifyPassword(String(b.password ?? ''), stored ?? DUMMY_HASH)
        if (!stored) return send(res, 401, { error: 'No account for this email yet. Create one below.', field: 'email' })
        if (!ok) {
          noteFail(key)
          return send(res, 401, { error: 'That password isn’t right for this email.', field: 'password' })
        }
        fails.delete(key)
        const student = db.getStudent(email)
        return send(res, 200, identity(student), { 'Set-Cookie': startSession(res, student) })
      }

      // Purdue Login goes here (docs/SERVER.md "Turning on Purdue Login").
      if (req.method === 'GET' && path === '/auth/login') {
        const returnTo = safeReturn(url.searchParams.get('return_to'))
        if (opt.testSso) {
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' })
          return res.end(testLoginPage(returnTo))
        }
        res.writeHead(501, { 'Content-Type': 'text/html; charset=utf-8' })
        return res.end('<p>Purdue Login is not connected to this server yet. See docs/SERVER.md.</p>')
      }

      if (req.method === 'POST' && path === '/auth/test-login' && opt.testSso) {
        const form = await readForm(req)
        const email = String(form.email ?? '').trim().toLowerCase()
        const returnTo = safeReturn(form.return_to)
        if (!PURDUE_EMAIL.test(email)) {
          res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' })
          return res.end(testLoginPage(returnTo, 'Use an @purdue.edu address.'))
        }
        // The real Purdue handler does exactly this with the email Purdue sends back.
        const student = db.ensureStudent(email)
        res.writeHead(303, { Location: returnTo, 'Set-Cookie': startSession(res, student) })
        return res.end()
      }

      // ---------------- TEST TA sign-in
      if (path.startsWith('/auth/ta/')) {
        if (!opt.testTa) return send(res, 501, { error: 'TA sign-in is off on this server. Start it with npm run server:test-ta to try it.', field: 'general' })
        if (req.method === 'GET' && path === '/auth/ta/me') {
          const email = currentTa(req)
          return email ? send(res, 200, { email }) : send(res, 401, { error: 'not signed in' })
        }
        if (req.method === 'POST' && path === '/auth/ta/logout') {
          const token = readCookie(req, TA_COOKIE)
          if (token) taSessions.delete(sha256(token))
          return send(res, 204, undefined, { 'Set-Cookie': cookie('', 0, TA_COOKIE) })
        }
        if (req.method === 'POST' && path === '/auth/ta/login') {
          const b = await readJson(req)
          const email = String(b.email ?? '').trim().toLowerCase()
          const key = `${ip}|ta`
          if (tooManyFails(key)) return send(res, 429, { error: 'Too many wrong passwords. Wait 15 minutes and try again.', field: 'password' })
          if (email !== TEST_TA_ACCOUNT.email) return send(res, 401, { error: `No TA account for this email. The test TA is ${TEST_TA_ACCOUNT.email}.`, field: 'email' })
          const given = createHash('sha256').update(String(b.password ?? '')).digest()
          if (!timingSafeEqual(given, createHash('sha256').update(TEST_TA_ACCOUNT.password).digest())) {
            noteFail(key)
            return send(res, 401, { error: 'That password isn’t right for this TA.', field: 'password' })
          }
          fails.delete(key)
          const token = randomBytes(32).toString('base64url')
          taSessions.set(sha256(token), { email, expires: Date.now() + opt.sessionMs })
          log(`TA signed in: ${email}`)
          return send(res, 200, { email }, { 'Set-Cookie': cookie(token, Math.floor(opt.sessionMs / 1000), TA_COOKIE) })
        }
      }

      // ---------------- asking the TA (relay to Intelligence API v0.1)
      if (path === '/api/ai-ta/health' && req.method === 'GET') {
        if (!opt.intelligenceUrl) return send(res, 501, { connected: false, error: 'The TA backend isn’t connected on this server (INTELLIGENCE_URL is not set).' })
        try {
          const r = await callIntelligence('/v1/health')
          if (r.status !== 200 || !r.body) return send(res, 503, { connected: false, error: `Intelligence answered ${r.status}` })
          return send(res, 200, { connected: true, ...r.body })
        } catch {
          return send(res, 503, { connected: false, error: 'Intelligence is unreachable' })
        }
      }

      if (path === '/api/ai-ta/ask' && req.method === 'POST') {
        const student = currentStudent(req)
        const ta = student ? null : currentTa(req) ?? (taKeyMatches(req) ? 'ta-key' : null)
        if (!student && !ta) return send(res, 401, { error: 'not signed in' })
        if (!opt.intelligenceUrl) return send(res, 501, { error: 'The TA backend isn’t connected on this server.' })
        const b = await readJson(req, MAX_ASK_BODY)
        const checked = askRequest(b)
        if (checked.error) return send(res, 422, { error: checked.error, field: checked.field })
        if (!takeAsk(student ? `s|${student.id}` : `ta|${ta}|${ip}`)) return send(res, 429, { error: 'Too many questions in a minute. Wait a moment and ask again.' })
        const started = Date.now()
        let r
        try {
          r = await callIntelligence('/v1/ask', { method: 'POST', body: JSON.stringify(checked.req) })
        } catch (err) {
          // No student text in the log: question content is private (query_logs on their side is the record).
          log(`ask ${checked.req.lab_id}: Intelligence unreachable (${err?.name === 'TimeoutError' ? 'timeout' : 'network'})`)
          return send(res, 503, { error: 'co_TA is unavailable' })
        }
        log(`ask ${checked.req.lab_id}: ${r.status} in ${Date.now() - started} ms`)
        if (r.status === 200 && r.body && typeof r.body.reply === 'string') return send(res, 200, r.body)
        // Their 503 detail can name internal hosts or errors; students get the plain version.
        if (r.status === 422) return send(res, 422, { error: 'Intelligence couldn’t accept this question', detail: r.body?.detail ?? null })
        return send(res, r.status === 200 ? 502 : 503, { error: 'co_TA is unavailable' })
      }

      // ---------------- courses
      if (path === '/api/courses' && req.method === 'GET') return send(res, 200, db.listCourses().map(publicCourse))

      const courseMatch = path.match(/^\/api\/courses\/([^/]+)$/)
      if (courseMatch) {
        let id
        try {
          id = decodeURIComponent(courseMatch[1])
        } catch {
          return send(res, 400, { error: 'bad course id' })
        }
        if (!COURSE_ID.test(id)) return send(res, 400, { error: 'bad course id' })

        if (req.method === 'GET') {
          const row = db.getCourse(id)
          return row ? send(res, 200, publicCourse(row)) : send(res, 404, { error: 'no such course' })
        }

        if (req.method === 'PUT' || req.method === 'DELETE') {
          const problem = taKeyProblem(req, ip)
          if (problem) return send(res, problem.status, problem.body)
        }

        if (req.method === 'PUT') {
          const b = await readJson(req, MAX_COURSE_BODY)
          const shape = courseShapeError(id, b.profile)
          if (shape) return send(res, 400, { error: shape })
          let hash = null
          if (typeof b.classPassword === 'string' && b.classPassword) {
            if (b.classPassword.length < MIN_CLASS_PASSWORD) return send(res, 400, { error: `Use at least ${MIN_CLASS_PASSWORD} characters, so students can’t guess it.`, field: 'classPassword' })
            hash = sha256(b.classPassword)
          } else if (typeof b.classPasswordSha256 === 'string' && SHA256_HEX.test(b.classPasswordSha256)) {
            hash = b.classPasswordSha256
          }
          const clash = hash ? db.courseForPasswordHash(hash) : null
          if (clash && clash !== id) {
            const other = db.getCourse(clash)
            const code = other ? JSON.parse(other.profileJson).code : clash
            return send(res, 409, { error: `${code} already uses this class password. Pick a different one, so each password opens one course.`, field: 'classPassword' })
          }
          const { classPasswordSet: _set, ...profile } = b.profile
          db.saveCourse(id, JSON.stringify({ ...profile, updatedAt: Date.now() }), hash)
          log(`course ${id} saved`)
          return send(res, 200, publicCourse(db.getCourse(id)))
        }

        if (req.method === 'DELETE') {
          if (id === DEFAULT_COURSE.id) return send(res, 400, { error: 'The default course can’t be deleted; students without a course land in it. Turn off what you don’t need instead.' })
          db.deleteCourse(id)
          return send(res, 204, undefined)
        }
      }

      // ---------------- reading a lab manual with AI
      if (path === '/api/labs/extract' && req.method === 'POST') {
        const problem = taKeyProblem(req, ip)
        if (problem) return send(res, problem.status, problem.body)
        const b = await readJson(req, MAX_MANUAL_BODY)
        const text = String(b.text ?? '').trim()
        if (!text) return send(res, 400, { error: 'expected {fileName, text} with the manual’s text' })
        if (text.length > opt.labAiMaxChars) return send(res, 413, { error: 'This manual is too long for AI reading on this server.', field: 'ai' })
        if (!takeAiRead()) return send(res, 429, { error: 'AI reading has hit this server’s hourly limit. Try again later.', field: 'ai' })
        try {
          const outline = await opt.extractLab({ fileName: String(b.fileName ?? 'manual'), text })
          log(`lab manual read with AI: ${String(b.fileName ?? '')}`)
          return send(res, 200, outline)
        } catch (err) {
          if (err instanceof LabAiError) return send(res, err.status, { error: err.message, field: 'ai' })
          throw err
        }
      }

      // ---------------- reading a board pinout with AI
      if (path === '/api/boards/extract' && req.method === 'POST') {
        const problem = taKeyProblem(req, ip)
        if (problem) return send(res, problem.status, problem.body)
        if (!opt.boardAi) return send(res, 501, { error: 'AI pinout reading is off on this server. Pick a built-in board or paste the pin table instead (docs/BOARDS.md).', field: 'ai' })
        const b = await readJson(req, MAX_BOARD_BODY)
        const mediaType = String(b.mediaType ?? '')
        const fileName = String(b.fileName ?? 'pinout').slice(0, 200)
        if (!BOARD_MEDIA_TYPES.includes(mediaType)) return send(res, 400, { error: 'Upload a PDF, a picture (PNG, JPEG, WebP or GIF) or a text file.', field: 'file' })
        const text = mediaType === 'text/plain' ? String(b.text ?? '').trim() : ''
        const data = mediaType === 'text/plain' ? '' : String(b.data ?? '')
        if (mediaType === 'text/plain' ? !text : !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) return send(res, 400, { error: 'expected {fileName, mediaType, data} with the file as base64, or {text}', field: 'file' })
        if (text.length > opt.labAiMaxChars) return send(res, 413, { error: 'This file is too long for AI reading on this server. Upload only the pinout pages.', field: 'ai' })
        if (mediaType.startsWith('image/') && data.length > MAX_BOARD_IMAGE_BASE64) return send(res, 413, { error: 'Pictures can be up to 5 MB. Crop to the pinout or save it smaller.', field: 'file' })
        if (mediaType === 'application/pdf' && pdfPagesInBase64(data) > MAX_BOARD_PDF_PAGES)
          return send(res, 413, { error: `The AI reads up to ${MAX_BOARD_PDF_PAGES} pages. Upload only the pinout pages.`, field: 'file' })
        if (!takeAiRead('board')) return send(res, 429, { error: 'AI pinout reading has hit this server’s hourly limit. Try again later.', field: 'ai' })
        try {
          const reply = await opt.extractBoard({ fileName, mediaType, ...(text ? { text } : { data }) })
          log(`board pinout read with AI: ${fileName}`)
          return send(res, 200, reply)
        } catch (err) {
          if (err instanceof LabAiError) return send(res, err.status, { error: err.message, field: 'ai' })
          throw err
        }
      }

      // ---------------- lab sessions
      if (path === '/api/lab-sessions/live' && req.method === 'GET') {
        const courseId = url.searchParams.get('courseId') ?? ''
        if (!COURSE_ID.test(courseId)) return send(res, 400, { error: 'bad course id' })
        const student = currentStudent(req)
        if (!currentTa(req) && !taKeyMatches(req)) {
          if (!student) return send(res, 401, { error: 'not signed in' })
          if (!db.coursesOf(student.id).includes(courseId)) return send(res, 200, { session: null })
        }
        return send(res, 200, { session: publicLabSession(db.liveLabSession(courseId)) })
      }

      const labSessionMatch = path.match(/^\/api\/lab-sessions(?:\/([^/]+)(?:\/(end|events))?)?$/)
      if (labSessionMatch) {
        let id = null
        try {
          id = labSessionMatch[1] ? decodeURIComponent(labSessionMatch[1]) : null
        } catch {
          return send(res, 404, { error: 'no such lab session' })
        }
        const action = labSessionMatch[2] ?? null
        if (id !== null && !LAB_SESSION_ID.test(id)) return send(res, 404, { error: 'no such lab session' })

        // A student adding to a live session in a course they're in. Anything else here is TA only.
        if (id && action === 'events' && req.method === 'POST') {
          const student = currentStudent(req)
          if (!student) return send(res, 401, { error: 'not signed in' })
          const session = db.getLabSession(id)
          if (!session || !db.coursesOf(student.id).includes(session.courseId)) return send(res, 404, { error: 'no such lab session' })
          if (session.endedAt !== null || Date.now() >= session.endsAt) return send(res, 409, { error: 'This lab session has ended.' })
          const e = labEvent(await readJson(req))
          if (!e) return send(res, 400, { error: 'expected {kind, labModuleId, labStep, question?}' })
          const participant = sha256(`${session.salt}:${student.id}`).slice(0, 16)
          if (!db.addLabEvent(id, participant, e, LAB_EVENT_LIMITS)) return send(res, 429, { error: 'This session has stopped taking questions from this account.' })
          return send(res, 204, undefined)
        }

        const problem = taKeyProblem(req, ip)
        if (problem) return send(res, problem.status, problem.body)
        db.forgetEndedSalts()

        if (!id && req.method === 'GET') {
          const courseId = url.searchParams.get('courseId') ?? ''
          if (!COURSE_ID.test(courseId)) return send(res, 400, { error: 'bad course id' })
          return send(res, 200, db.listLabSessions(courseId).map(publicLabSession))
        }

        if (!id && req.method === 'POST') {
          const b = await readJson(req)
          const courseId = String(b?.courseId ?? '')
          const labModuleId = typeof b?.labModuleId === 'string' ? b.labModuleId.slice(0, 100) : ''
          const minutes = Number(b?.minutes)
          if (!COURSE_ID.test(courseId) || !db.getCourse(courseId)) return send(res, 400, { error: 'Pick a course that exists on this server.' })
          if (!labModuleId) return send(res, 400, { error: 'Pick the lab this session is for.' })
          if (!Number.isInteger(minutes) || minutes < LAB_SESSION_MINUTES.min || minutes > LAB_SESSION_MINUTES.max)
            return send(res, 400, { error: `Pick a length between ${LAB_SESSION_MINUTES.min} minutes and ${LAB_SESSION_MINUTES.max / 60} hours.` })
          if (db.liveLabSession(courseId)) return send(res, 409, { error: 'This course already has a live session. End it before starting another.' })
          const now = Date.now()
          const session = db.createLabSession({
            id: `labsession-${randomBytes(12).toString('base64url')}`,
            courseId,
            labModuleId,
            startedAt: now,
            endsAt: now + minutes * 60_000,
            startedBy: currentTa(req) ?? 'ta-key',
            salt: randomBytes(16).toString('hex'),
          })
          log(`lab session started: ${courseId} ${labModuleId} (${minutes} min)`)
          return send(res, 201, publicLabSession(session))
        }

        const session = id ? db.getLabSession(id) : null
        if (!session) return send(res, 404, { error: 'no such lab session' })
        if (action === 'end' && req.method === 'POST') {
          const ended = db.endLabSession(id)
          db.forgetEndedSalts()
          return send(res, 200, publicLabSession(ended))
        }
        if (action === 'events' && req.method === 'GET') {
          // ?after=<cursor> sends only what is new since the last poll; the cursor is the last event's row id.
          const after = Number.parseInt(url.searchParams.get('after') ?? '0', 10)
          const { events, cursor } = db.labEvents(id, Number.isFinite(after) && after > 0 ? after : 0)
          return send(res, 200, { session: publicLabSession(session), events, cursor })
        }
        if (!action && req.method === 'DELETE') {
          db.deleteLabSession(id)
          log(`lab session deleted: ${id}`)
          return send(res, 204, undefined)
        }
        return send(res, 405, { error: 'method not allowed' })
      }

      // ---------------- joining another course
      if (path === '/api/enrollments' && req.method === 'POST') {
        const student = currentStudent(req)
        if (!student) return send(res, 401, { error: 'Sign in first, then join the course.', field: 'general' })
        const b = await readJson(req)
        // Same limits as sign-up, so a signed-in student can't use this to guess class passwords either.
        const key = `${ip}|register|${student.id}`
        const addressKey = `${ip}|register`
        if (tooManyFails(key) || tooManyFails(addressKey, MAX_FAILS_PER_ADDRESS)) return send(res, 429, { error: 'Too many tries. Wait 15 minutes and try again.', field: 'classPassword' })
        const courseId = db.courseForPasswordHash(sha256(String(b.classPassword ?? '')))
        if (!courseId) {
          noteFail(key)
          noteFail(addressKey)
          return send(res, 400, { error: 'That isn’t a class password for any course here. Ask your TA for it.', field: 'classPassword' })
        }
        const added = db.enroll(student.id, courseId)
        if (added) log(`${student.id} joined ${courseId}`)
        return send(res, 200, { user: identity(student), courseId, already: !added })
      }

      // ---------------- chat history
      if (path === '/api/history') {
        const student = currentStudent(req)
        if (!student) return send(res, 401, { error: 'not signed in' })

        if (req.method === 'GET') return send(res, 200, db.getHistory(student.id) ?? { state: null, version: 0 })

        if (req.method === 'PUT') {
          const b = await readJson(req, MAX_HISTORY_BODY)
          const state = b.state
          const baseVersion = Number(b.baseVersion)
          if (typeof state !== 'string' || !Number.isInteger(baseVersion) || baseVersion < 0) return send(res, 400, { error: 'expected {state: string, baseVersion: integer}' })
          const chats = extractChats(state)
          if (!chats) return send(res, 400, { error: 'state is not the app’s saved format' })
          const result = db.saveHistory(student.id, state, baseVersion, chats)
          if (!result.ok) return send(res, 409, result.current ?? { state: null, version: 0 })
          return send(res, 200, { version: result.version })
        }
      }

      if (req.method === 'GET' && path === '/health') return send(res, 200, { ok: true, passwordAccounts: opt.passwordAccounts, testSso: opt.testSso, testTa: opt.testTa })

      send(res, 404, { error: 'not found' })
    } catch (err) {
      if (err.status) return send(res, err.status, { error: err.message })
      console.error('[server] error', err)
      send(res, 500, { error: 'server error' })
    }
  })

  server.on('close', () => db.close())
  server.db = db
  return server
}

function testLoginPage(returnTo, error = '') {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Test sign-in (not Purdue)</title>
<style>body{font:15px/1.5 system-ui,sans-serif;background:#f4f6f8;color:#14202b;display:grid;place-items:center;min-height:100vh;margin:0}
main{background:#fff;border:1px solid #d9dee4;border-radius:12px;padding:28px;width:min(380px,90vw)}
.tag{display:inline-block;background:#fff3cd;border:1px solid #e0c36a;border-radius:6px;padding:2px 8px;font-size:12px;font-weight:600}
label{display:block;margin:16px 0 6px;font-size:13px;font-weight:600}input{width:100%;box-sizing:border-box;padding:10px;border:1px solid #c5ccd4;border-radius:8px;font:inherit}
button{margin-top:16px;width:100%;padding:11px;border:0;border-radius:8px;background:#14202b;color:#fff;font:inherit;font-weight:600;cursor:pointer}
.err{color:#b42318;font-size:13px;margin-top:8px}p.small{font-size:12.5px;color:#5b6773}</style></head>
<body><main><span class="tag">TEST ONLY · not Purdue Login</span>
<h1 style="font-size:22px;margin:12px 0 4px">Test sign-in</h1>
<p class="small">Stands in for Purdue Login (TEST_SSO=1). Any @purdue.edu address works; there is no password.</p>
<form method="post" action="/auth/test-login">
<input type="hidden" name="return_to" value="${esc(returnTo)}">
<label for="email">Pretend you are</label><input id="email" name="email" type="email" placeholder="jdoe@purdue.edu" autofocus required>
${error ? `<p class="err">${esc(error)}</p>` : ''}
<button type="submit">Continue as this student</button></form></main></body></html>`
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split(/[\\/]/).pop())) {
  const PORT = Number(process.env.PORT) || 8001
  const server = createStudentServer()
  server.listen(PORT, () => {
    console.log(`Student server on http://localhost:${PORT}  (database: ${process.env.DB_PATH ?? 'data/ai-ta.sqlite'})`)
    console.log('Website: run `npm run dev:server` in another terminal, then open http://localhost:5173')
    if (process.env.TEST_SSO === '1' || process.argv.includes('--test-sso')) console.log('Test sign-in is ON: "Sign in with Purdue" shows a test page (website: npm run dev:purdue-test)')
    if (process.env.TEST_TA === '1' || process.argv.includes('--test-ta'))
      console.log(`Test TA sign-in is ON: ${TEST_TA_ACCOUNT.email} / ${TEST_TA_ACCOUNT.password} (Teaching assistant tab on the login screen)`)
  })
}

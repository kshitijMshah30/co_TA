/**
 * Backend configuration, read once from Vite env. Every switch here is a
 * deploy-time flag so the same build can point at the mock, Intelligence API v0.1
 * (`POST /v1/ask`), the older flow-doc contract (`/api/ai-ta/query`), or the legacy `/api/query`.
 *
 *   VITE_USE_MOCK           true | false           in-browser mock engine (default true)
 *   VITE_BACKEND_CONTRACT   ask-v1 | intelligence | legacy
 *                                                  which wire contract the HTTP client speaks (default ask-v1).
 *                                                  ask-v1 = co_TA API_CONTRACT.md v0.1; intelligence = the
 *                                                  Sept flow-doc contract; legacy = camelCase /api/query
 *   VITE_ASK_VIA            relay | direct         ask-v1 only: through the student server's /api/ai-ta/ask
 *                                                  (adds the service token, checks sign-in) or straight from the
 *                                                  browser (local dev). Default relay with server/purdue sign-in,
 *                                                  direct with local sign-in (there's no student server then)
 *   VITE_API_BASE_URL       http://localhost:8000  backend origin (direct mode; relay uses VITE_AUTH_BASE_URL)
 *   VITE_API_PATH           /api/ai-ta/query       override the endpoint path if their router differs
 *   VITE_IMAGE_TRANSFER     inline | multipart     how the pinned photo travels (default inline)
 *   VITE_CONTRACT_MINIMAL   true | false           send only the PDF's fields, no extensions (default false)
 *   VITE_API_TIMEOUT_MS     60000                  request timeout
 *   VITE_API_AUTH           "Bearer …"             optional Authorization header value (dev only; never commit)
 *   VITE_REQUIRE_LOGIN      true | false           student sign-in gate + per-student history (default true; .env.production turns it off for the public demo)
 *   VITE_AUTH_PROVIDER      local | server | purdue  who signs students in (default local; see docs/AUTH.md)
 *   VITE_HISTORY_STORE      browser | server       where chat history is saved (default: server unless sign-in is local)
 *   VITE_AUTH_BASE_URL      ""                     origin of the student server; empty = same origin as the app
 *   VITE_COURSE_STORE       browser | server       where TA course setups live (default: server unless sign-in is local; see docs/COURSES.md)
 *   VITE_BROWSER_COURSE_SETUP true                 false = Course setup is locked when courses live in the browser
 *   VITE_BOARD_AI           true | false           show the paid "AI reads the pinout" upload in Course setup (default false; docs/BOARDS.md)
 */
import type { ImageTransfer } from './intelligenceClient'

export type BackendContract = 'ask-v1' | 'intelligence' | 'legacy'

const env = import.meta.env

const flag = (v: string | undefined, fallback: boolean) => (v === undefined || v === '' ? fallback : v.toLowerCase() !== 'false' && v !== '0')

export const USE_MOCK = flag(env.VITE_USE_MOCK, true)

const contractName = (env.VITE_BACKEND_CONTRACT ?? 'ask-v1').toLowerCase()
export const BACKEND_CONTRACT: BackendContract = contractName === 'legacy' ? 'legacy' : contractName === 'intelligence' ? 'intelligence' : 'ask-v1'

export const API_BASE_URL: string = (env.VITE_API_BASE_URL ?? 'http://localhost:8000').replace(/\/$/, '')

export const API_PATH: string | undefined = env.VITE_API_PATH || undefined

export const IMAGE_TRANSFER: ImageTransfer = (env.VITE_IMAGE_TRANSFER ?? 'inline').toLowerCase() === 'multipart' ? 'multipart' : 'inline'

export const CONTRACT_MINIMAL = flag(env.VITE_CONTRACT_MINIMAL, false)

export const API_TIMEOUT_MS = Number(env.VITE_API_TIMEOUT_MS) > 0 ? Number(env.VITE_API_TIMEOUT_MS) : 60_000

export const API_AUTH: string | undefined = env.VITE_API_AUTH || undefined

/** Off: no sign-in, one history per browser under the original key (how the demo has always behaved). */
export const REQUIRE_LOGIN = flag(env.VITE_REQUIRE_LOGIN, true)

/**
 * Who signs students in (only used when REQUIRE_LOGIN is on). See docs/AUTH.md and docs/SERVER.md.
 *   local   accounts kept in this browser (default; no server needed)
 *   server  accounts on the student server (npm run server): sign in from any device
 *   purdue  Purdue Login through the student server (/auth/login, /auth/me, /auth/logout)
 */
export type AuthProviderName = 'local' | 'server' | 'purdue'
const authName = (env.VITE_AUTH_PROVIDER ?? 'local').toLowerCase()
export const AUTH_PROVIDER: AuthProviderName = authName === 'purdue' ? 'purdue' : authName === 'server' ? 'server' : 'local'

/**
 * Where each student's chat history is saved.
 *   browser  this browser only (default with local accounts)
 *   server   the student server's database, so it follows the student to any device
 *            (default with server or purdue sign-in)
 */
export type HistoryStoreName = 'browser' | 'server'
export const HISTORY_STORE: HistoryStoreName =
  (env.VITE_HISTORY_STORE ?? (AUTH_PROVIDER === 'local' ? 'browser' : 'server')).toLowerCase() === 'server' ? 'server' : 'browser'

/**
 * Where course profiles (tools, labs, class passwords) are kept. See docs/COURSES.md.
 *   browser  this browser, seeded with the built-in courses (default with local accounts)
 *   server   the student server, so a TA's changes reach every student (default with server or purdue sign-in)
 */
export type CourseStoreName = 'browser' | 'server'
export const COURSE_STORE: CourseStoreName =
  (env.VITE_COURSE_STORE ?? (AUTH_PROVIDER === 'local' ? 'browser' : 'server')).toLowerCase() === 'server' ? 'server' : 'browser'

/**
 * Whether the TA workspace can change courses when they are kept in the browser. Nothing checks who
 * is a TA in that mode, so anyone at a shared lab computer could change its courses and class
 * passwords; set VITE_BROWSER_COURSE_SETUP=false on such builds. The server store has its own check
 * (TA key or TA sign-in), so this switch doesn't apply there.
 */
export const BROWSER_COURSE_SETUP = flag(env.VITE_BROWSER_COURSE_SETUP, true)

/** Origin of the student server (sign-in + history). Empty = same origin as the app (recommended: no CORS, cookies just work). */
export const AUTH_BASE_URL: string = (env.VITE_AUTH_BASE_URL ?? '').replace(/\/$/, '')

/** ask-v1 only: who sends the question to Intelligence. See VITE_ASK_VIA above. */
export type AskVia = 'relay' | 'direct'
export const ASK_VIA: AskVia = (env.VITE_ASK_VIA ?? (AUTH_PROVIDER === 'local' ? 'direct' : 'relay')).toLowerCase() === 'relay' ? 'relay' : 'direct'

/**
 * Whether the TA can look at the pinned bench photo ("Analyze board", "Look at my board").
 * Intelligence v0.1 is text only; the mock engine and the flow-doc contract take the photo.
 */
export const BACKEND_READS_PHOTOS = USE_MOCK || BACKEND_CONTRACT !== 'ask-v1'

/** Short label for the top-bar badge. */
export const BACKEND_LABEL = USE_MOCK
  ? 'mock engine'
  : BACKEND_CONTRACT === 'ask-v1'
    ? 'live · intelligence'
    : BACKEND_CONTRACT === 'intelligence'
      ? 'live · flow doc'
      : 'live · legacy'

/**
 * The "let the AI read the board's pinout" upload in Course setup. Off by default: every read is
 * billed to the class server's Anthropic key. Pasting a pin table and the built-in boards are free.
 */
export const BOARD_AI = flag(env.VITE_BOARD_AI, false)

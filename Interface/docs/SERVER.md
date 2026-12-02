# Student server: accounts on every device + saved chat history

Status: **works locally and is tested; not deployed anywhere yet.** The public demo (Netlify) is
unchanged: it has no login and no server.

## 1. What it does

Without the server (default `npm run dev`), accounts and chats live in one browser. With it:

* a student creates an account once and signs in from **any device** (lab computer, laptop, phone)
* every student's chat history (current chat + dashboard history) is saved in a **database**
  and shows up on whichever device they sign in from
* students never see each other's chats; the server only ever returns the signed-in student's history

```
Browser (any device)                       Student server (server/student-server.mjs)         Database (server/db.mjs)
  LoginPage ──── /auth/password/* ──────►  check password, set session cookie        ──►  students, auth_sessions
  useAuthStore ─ /auth/me, /auth/logout ─►  who is this cookie?                       ──►  auth_sessions
  useSessionStore ─ GET/PUT /api/history ─►  load / save this student's history only  ──►  student_history, chat_sessions
```

The AI itself is unchanged: questions still go to the mock or to the Intelligence backend.

## 2. Run it

Needs **Node.js 22.13 or newer** (`node --version`). The database is Node's built-in SQLite, so
there is nothing else to install.

```bash
npm run server        # terminal 1: student server on http://localhost:8001
npm run dev:server    # terminal 2: website on http://localhost:5173, using the server
```

The database is created at `data/ai-ta.sqlite` the first time. `data/` is in `.gitignore`:
**it holds student data and must never be committed.** Delete the folder to start from empty.

Node prints `ExperimentalWarning: SQLite is an experimental feature` once at start. That is
expected and harmless.

**Try another device:** open a second browser (or a private/incognito window, which has its own
cookies) and sign in with the same account. To use a phone on the same Wi-Fi, run
`npm run dev:server -- --host` and open the "Network" address Vite prints.

## 3. Files

| File | What it is |
| --- | --- |
| `server/student-server.mjs` | The server: sign-in, sessions, history endpoints, test Purdue page. Plain Node `http`, no framework. |
| `server/db.mjs` | **Every SQL query, in one file.** Swap this file to change databases. |
| `src/auth/serverProvider.ts` | Website side of server accounts (same screens as local accounts) |
| `src/lib/history.ts` | Where history is saved: `browserHistory` (this browser) or `serverHistory` (the server) |
| `.env.server`, `.env.purdue-test` | Settings used by `npm run dev:server` and `npm run dev:purdue-test` |
| `src/auth/__tests__/studentServer.test.ts` | End-to-end tests: two "devices", isolation, conflicts, Purdue handover |

## 4. The database

Diagram, every field, and example queries: **docs/DATABASE.md**.

| Table | One row per | Notes |
| --- | --- | --- |
| `students` | student | `id` is the lowercase @purdue.edu email for **every** sign-in method (see section 6); `password_hash` (scrypt) is empty for Purdue students |
| `auth_sessions` | signed-in device | stores a SHA-256 of the cookie, never the cookie itself; expires after 14 days |
| `student_history` | student | exactly what the app saves and restores, plus a `version` number |
| `chat_sessions` | chat session | copied out of `student_history` on every save, so a future TA view or eval script can query chats directly |

An older database file is upgraded automatically when the server opens it (`migrate()` in `server/db.mjs`).

### Two devices at once

Every save says which `version` it started from. If the phone saved after the laptop last loaded,
the laptop's next save is refused (`409`), and the laptop reloads the phone's newer history instead
of overwriting it. Tabs also reload when they come back into view. Saves are batched (about one
per second) because typing and streaming change the screen many times a second.

## 5. Security in this prototype

* Passwords: scrypt with a random salt per student; never stored or logged in plain text.
* Sessions: random 256-bit token in an `HttpOnly; SameSite=Lax` cookie (page scripts cannot read it).
  Set `COOKIE_SECURE=1` when served over https.
* Every history request is checked against the cookie; there is no way to ask for another student's history.
* Login endpoints only accept JSON (blocks other sites from posting forms); repeated wrong passwords
  are slowed down (8 tries per 15 minutes).
* The class password is still required to create an account (same hash as the browser version).
* **Not yet:** email verification (anyone with the class password can create an account for any
  @purdue.edu address), password reset, HTTPS, backups. Purdue Login fixes the first two.

**Before any real student uses it:** it stores student chats, so it waits for the team's FERPA
review, and it must run on a server the university approves (not a personal cloud account).

## 6. Turning on Purdue Login later

Nothing in the website changes. On the server:

1. Get access from Purdue (SAML/Shibboleth or CAS; links in `docs/AUTH.md`).
2. In `student-server.mjs`, replace the `GET /auth/login` handler (today: a test page or 501) with a
   redirect to Purdue, and add the callback route Purdue sends the student back to. Use a maintained
   SAML or CAS library.
3. In that callback, do exactly what the test page does today:
   ```js
   const student = db.ensureStudent(email)
   res.writeHead(303, { Location: returnTo, 'Set-Cookie': startSession(res, student) })
   ```
   Because `id` is the email, a student who used a password account before finds the same chats.
4. Start the server with `PASSWORD_ACCOUNTS=0`. Otherwise someone with the class password could
   still sign in with a password as any email. Consider wiping the prototype database at this point
   (it is test data).
5. Build the website with `VITE_AUTH_PROVIDER=purdue` (`.env.purdue-test` shows the settings).

Try the whole Purdue path today with the test page:

```bash
npm run server:test-sso      # terminal 1: server with a TEST "Sign in with Purdue" page
npm run dev:purdue-test      # terminal 2: website using the Purdue sign-in flow
```

`src/auth/__tests__/studentServer.test.ts` ("Purdue Login uses the same student and history")
checks that a student's password-era chats are there after they sign in through the Purdue path.

## 7. Moving to PostgreSQL

Only `server/db.mjs` talks to the database. To move:

1. Rewrite `db.mjs` with the same exported functions using a PostgreSQL client (e.g. `pg`), keeping the
   same tables (the SQL is nearly identical; `INTEGER` timestamps can stay, JSON columns can become `jsonb`).
2. Run the tests: `studentServer.test.ts` exercises every function through the real endpoints.

The functions are synchronous today because SQLite is; with PostgreSQL they become `async` and the
handlers in `student-server.mjs` add `await` (they are already `async`).

## 8. Settings

| Variable | Default | Meaning |
| --- | --- | --- |
| `PORT` | `8001` | server port (Vite forwards `/auth` and `/api/history` here) |
| `DB_PATH` | `data/ai-ta.sqlite` | database file |
| `PASSWORD_ACCOUNTS` | `1` | `0` turns password sign-up/sign-in off (do this once Purdue Login is live) |
| `TEST_SSO` / `--test-sso` | off | "Sign in with Purdue" shows a test page instead of Purdue |
| `COOKIE_SECURE` | `0` | `1` when served over https |
| `SESSION_DAYS` | `14` | how long a device stays signed in |
| `ALLOWED_RETURN` | `http://localhost:5173,…` | where `/auth/login` may send students back to |
| `TRUST_PROXY` | off | `1` when behind a reverse proxy: rate limits use the student's address from `X-Forwarded-For` instead of the proxy's. Leave off when the server is reached directly (the header could be faked) |
| `CLASS_PASSWORD_SHA256` | ECE 20007's class password hash | ECE 20007's password when the database is first created. Other courses' passwords are set by TAs (docs/COURSES.md) |
| `ANTHROPIC_API_KEY` | unset | lets Claude read uploaded lab manuals (steps, summary, objectives, starter questions). Unset = the lab editor uses its rule-based reader |
| `LAB_AI_MAX_PER_HOUR` | 20 | AI manual reads per hour across the server (each is billed to `ANTHROPIC_API_KEY`); `0` = AI reading off |
| `LAB_AI_MAX_CHARS` | 200000 | longest manual text sent to the AI; longer manuals use the rule-based reader |
| `BOARD_AI` | off | `1` = TAs can have a board's pinout PDF or picture read by Claude (`/api/boards/extract`, docs/BOARDS.md). Off = 501, whatever the app's `VITE_BOARD_AI` says |
| `BOARD_AI_MAX_PER_HOUR` | 5 | AI pinout reads per hour, counted apart from `LAB_AI_MAX_PER_HOUR` (a pinout PDF costs far more than a manual's text) |
| `TEST_TA` / `--test-ta` | off | a test TA account (`ta.test@purdue.edu` / `ta-test-2026`) can sign in on the TA side of the login screen. Local testing only: refused together with `COOKIE_SECURE=1` |
| `INTELLIGENCE_URL` | unset | Intelligence API origin (e.g. `http://localhost:8000`). `/api/ai-ta/ask` relays signed-in students' questions to its `POST /v1/ask`. Unset = 501 and the app says the TA isn't connected (docs/INTEGRATION.md) |
| `INTELLIGENCE_TOKEN` | unset | shared service token sent to Intelligence as `Authorization: Bearer …`. Never put it in a `VITE_` variable |
| `ASK_MAX_PER_MINUTE` | 20 | questions one student can relay per minute; `0` = no limit |
| `ASK_TIMEOUT_MS` | 60000 | how long the relay waits for Intelligence before answering 503 |
| `TA_KEY` | unset | secret TAs type into Course setup to change courses (`/api/courses`). Unset = courses are read-only. 8 wrong keys from one address = 15-minute lockout |

Website side (`.env` / `.env.server`): `VITE_AUTH_PROVIDER=server`, `VITE_HISTORY_STORE=server`, `VITE_COURSE_STORE=server`.

## 9. Not done yet

* Deployment: Netlify only serves static files. The server needs a host the team chooses; serve the
  website and the server from the same address so cookies work without extra setup.
* Moving existing browser-only history into the server (local accounts start empty on the server).
* A TA / instructor view (the `chat_sessions` table is ready for it; needs the FERPA review).
* Per-message photo attachments are still not uploaded (unchanged from before).

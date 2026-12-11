# AI Lab TA · Student Interface

> **Human Interface team folder in co_TA.** Copy of the team's development repo at commit `cd42396`
> (2026-12-02), plus `npm run live` and the co_TA Codespaces setup.

## Try it in your browser (co_TA teammates start here)

**[Open in Codespaces](https://codespaces.new/kshitijMshah30/co_TA?quickstart=1)** (or on GitHub:
**Code > Codespaces > Create codespace on main**). Uses your own free GitHub Codespaces hours.

1. **Secrets (once):** Codespaces asks for `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` (get them
   from the Intelligence team; never paste them into a file you commit). Or set them once at
   github.com/settings/codespaces > **Codespaces secrets** for `kshitijMshah30/co_TA`. With them, live
   mode runs the **real Intelligence API**; without them, it falls back to the stub and says why.
   Added them to a codespace that already exists? Stop and restart it so they load.
2. **First start takes about 10-15 minutes** while it installs the app and the Intelligence API
   (Python, CPU-only PyTorch, the embedding model). Later starts take seconds.
3. If VS Code asks **"Do you trust the authors of the files in this folder?"**, click
   **Trust Folder & Continue**. Nothing runs until you do.
4. The app opens in a new tab by itself, already in **live mode**: Intelligence API + student
   server + website, all started by `npm run live`. If no tab opens (pop-up blocked), open the
   **Ports** tab at the bottom and click the globe icon next to **5173 · AI Lab TA (Interface)**.
5. **Create an account:** any `@purdue.edu` email, the **class password** (ask the Human Interface
   team), and a password of your own (8+ characters).
6. **It works if** the top-right badge says **`live · intelligence`** and a question gets a hint
   back. The terminal's first line says which Intelligence is running: `Starting the REAL
   Intelligence API` (lines then start with `[intel]`) or `Using the Intelligence STUB ... because ...`.
   The real API's replies are still its own mock model until the Intelligence team sets
   `LLM_BACKEND` (add it as a Codespaces secret too, e.g. `openai_compatible` + `LLM_BASE_URL` +
   `LLM_MODEL` for the Inference server).

**Demo only (in-browser mock, no servers):** in the terminal press **Ctrl+C**, then run
`cd Interface && npm run dev` (the terminal may already be in `Interface/`).

**Restart live mode** (after Ctrl+C, or if it stopped): `cd Interface && npm run live`.
Reopening a stopped codespace from github.com/codespaces starts it again automatically.
If it says a port is already in use, live mode is already running: just open port 5173.

**Use an Intelligence API hosted elsewhere:**
`INTELLIGENCE_URL=http://<host>:8000 INTELLIGENCE_TOKEN=<token> npm run live`.
**Force the stub:** `LIVE_INTELLIGENCE=stub npm run live`.
**Codespace made before 2026-12-11?** It keeps its old setup (mock or stub). Delete it at
github.com/codespaces and create a new one on main.

**When you're done:** github.com/codespaces > **...** > **Stop codespace** (it also stops after
about 30 idle minutes). Accounts and chats live in that codespace only.

**On your own computer instead** (Node 22+): `cd Interface && npm ci && npm run live`
(for the real Intelligence API, first `bash .devcontainer/setup-intelligence.sh` from the repo root
and fill in `Intelligence/.env`), then open
http://localhost:5173. `npm run dev` for the mock only.

Student-facing chat client for the VIP AI Lab Teaching Assistant (Human Interface vertical).
Guides laboratory troubleshooting through Socratic dialogue instead of giving answers.
Built to run fully standalone against a mock engine while the Intelligence and Inference
teams finish the backend.

## Run it

In co_TA, Codespaces runs everything for you (see **Try it in your browser** above; config in the repo
root `.devcontainer/`). Locally:

```bash
npm install
npm run dev        # http://localhost:5173, mock engine on
npm run live       # whole live path in one terminal: stub :8000 + student server :8001 + website :5173
npm run build      # type-check + production bundle in dist/
npm run preview    # serve dist/
npm test           # 168 tests: adapter, auth, accounts, sign-in providers, student server + database, courses, storage, isolation, catalog, lab upload + manual reading + real HTTP runs against the contract stub
npm run stub       # Intelligence stub on :8000 (POST /v1/ask = API v0.1; also the older POST /api/ai-ta/query)
npm run server     # student server on :8001: accounts + chat history in a database (docs/SERVER.md)
npm run dev:server # website using that server: sign in from any device, history follows the student
npm run contract-check:v1 -- [url]   # checks any server against Intelligence API v0.1 (/v1/health + /v1/ask cases)
npm run contract-check [url]   # the older flow-doc contract: 7 shared test cases against /api/ai-ta/query
npm run check      # tsc + oxlint + tests
```

## Mock vs. live backend

`.env` controls the service layer (copy `.env.example`). Nothing else changes.

| Variable | Default | Meaning |
| --- | --- | --- |
| `VITE_USE_MOCK` | `true` | Use the in-browser Socratic mock (600 ms first-token latency, streamed chunks, payloads logged to the console). |
| `VITE_BACKEND_CONTRACT` | `ask-v1` | Wire contract when live: `ask-v1` = Intelligence API v0.1 `POST /v1/ask` (co_TA `API_CONTRACT.md`); `intelligence` = `POST /api/ai-ta/query` snake_case (the Sept flow doc); `legacy` = our first `POST /api/query` camelCase. |
| `VITE_ASK_VIA` | `relay` with server/purdue sign-in, else `direct` | `ask-v1` only: `relay` = through the student server's `/api/ai-ta/ask` (checks sign-in, adds the service token; server needs `INTELLIGENCE_URL`), `direct` = the browser calls `VITE_API_BASE_URL` (local dev). |
| `VITE_API_BASE_URL` | `http://localhost:8000` | Backend origin, read only when `VITE_USE_MOCK=false`. |
| `VITE_IMAGE_TRANSFER` | `inline` | Pinned photo as a data URL in `image_url`, or `multipart` as a file part. |
| `VITE_CONTRACT_MINIMAL` | `false` | `true` sends only the fields in the flow doc (no history, prior sessions, student id). |
| `VITE_REQUIRE_LOGIN` | `true` | Student accounts: sign up with an @purdue.edu email + the class password + a personal password, then sign in with the personal password. History is saved per student. `.env.production` sets it to `false`, so production builds (the public demo) have no login until the team turns it on. |
| `VITE_AUTH_PROVIDER` | `local` | Who signs students in: `local` = accounts in this browser, `server` = accounts on the student server (any device), `purdue` = Purdue Login (SAML/CAS) through that server. See **`docs/AUTH.md`**, **`docs/SERVER.md`**. |
| `VITE_HISTORY_STORE` | `browser` with local sign-in, else `server` | Where chat history is saved: this browser, or the student server's database. |
| `VITE_COURSE_STORE` | `browser` with local sign-in, else `server` | Where TA course setups (tools, labs, class passwords) live. See **`docs/COURSES.md`**. |
| `VITE_BOARD_AI` | `false` | `true` adds the paid "let the AI read the pinout" upload to Course setup → Microcontroller (needs `ANTHROPIC_API_KEY` on the server). Pasting a pin table is free. See **`docs/BOARDS.md`**. |

To run the whole live path in one command: `npm run live` (stub, student server with the relay, and
the website in server mode; Ctrl+C stops all three). By hand instead: `npm run stub` in one terminal, then
`VITE_USE_MOCK=false npm run dev` in another. The top-bar badge switches to `live · intelligence`.
Through the relay instead: `INTELLIGENCE_URL=http://localhost:8000 npm run server` plus
`VITE_USE_MOCK=false npm run dev:server` (docs/INTEGRATION.md section 0).

Open DevTools in either mode: every outgoing request is logged as a collapsed group, and the
response follows it.

## Intelligence API v0.1 (current integration target)

Intelligence's `API_CONTRACT.md` (co_TA repo, DRAFT v0.1) defines `POST /v1/ask`: `{lab_id, message,
session_id?, history[]}` in, `{request_id, reply, sources[], flags{out_of_scope,
assessed_question_in_context, escalate_to_ta, emergency}, meta}` out. Types `src/types/askV1.ts`,
adapter `src/lib/askV1Adapter.ts`, client `src/services/askV1Client.ts`, relay in
`server/student-server.mjs`. Mapping, flags, relay rules and open decisions: **`docs/INTEGRATION.md`
section 0**.

## Flow-doc contract (September, still behind `VITE_BACKEND_CONTRACT=intelligence`)

The Intelligence team's flow doc defines `POST /api/ai-ta/query` with snake_case fields in
(`session_id`, `lab_id`, `lab_step`, `question`, `image_url`, `measurements`) and a structured
response out (`message`, `response_type`, `safety_level`, `needs_ta`, `solved`, `annotations`).
Wire types are in `src/types/intelligence.ts`; the mapper and response adapter are in
`src/lib/intelligenceAdapter.ts`; the field-by-field mapping, UI treatment per `response_type`,
the annotation-format tolerance, and the open decisions are in **`docs/INTEGRATION.md`**.
A proposed OpenAPI description is in `docs/openapi.yaml`.

What the student sees per `response_type`: `hint` (normal card), `clarifying_question` (green,
"Answer the TA"), `concept_explanation`, `safety_warning` (red "power down" banner, TA flagged),
`escalate_to_ta` / `needs_ta` ("Ask a TA" action + a banner with bench, step and session id, plus a
copyable hand-off summary), `solved` (student confirms with one click).

New inputs the sidebar captures for this contract: **Current step** (sent as `lab_step`, or omitted so
the backend infers it) and a **Measurements** tray (sent as `measurements`; numbers with units in the
question text are parsed and merged automatically, e.g. "reads 0 mA" becomes `{"current": "0 mA"}`).

## Legacy contract (v1, still supported behind `VITE_BACKEND_CONTRACT=legacy`)

Types live in `src/types/api.ts` and are the only coupling between UI and backend.
All additions since v1 are optional fields, so a backend that ignores them still works.

| Field | Direction | Meaning |
| --- | --- | --- |
| `pinnedImage` `{url, name}` | request | The student's persistent bench photo (JPEG data URL, max edge 1280 px). Sent with every turn while pinned. |
| `analysisRequest` | request | `true` when the student pressed "Analyze board" or used the "Look at my board" chip. |
| `priorSessions[]` | request | Up to 3 one-paragraph summaries of finished sessions in the same course, most recent first. Only sent when the student's "Memory" toggle is on. |
| `annotations[]` | response | Regions on the pinned image: `{id, label, kind: part\|issue\|check, box: {x,y,w,h} normalized 0..1, note}`. The UI draws them as clickable hotspots. |

```
POST {VITE_API_BASE_URL}/api/query
Content-Type: application/json
Body: StudentQueryPayload
```

Respond with either:

1. `application/json` body of `AIResponsePayload` (simplest, no streaming), or
2. `text/event-stream` with `event: chunk` / `data: {"text": "..."}` for each piece of
   `hintContent`, then a final `event: done` / `data: <AIResponsePayload>`.

`src/services/httpClient.ts` handles both shapes. Swap the URL, flip the flag, done.

## Courses (tailored by the TA)

The app works for any lab course. In the TA workspace, **Course setup** lets a TA add a course,
set its **class password**, choose which **student tools** are on (bench photo, measurements tray,
resistor color codes, capacitor & inductor codes, microcontroller pinout, memory), pick or upload the course's **board**, upload its
**labs** from their manuals, and write starter questions.
Tools the uploaded manuals call for are suggested. The class password a student signs up with
decides their course, so each class sees its own version of the app. Details, storage options and
the server API: **`docs/COURSES.md`**.

## Lab sessions (for the TA)

In the TA workspace, **Lab sessions** starts a session for the length of a lab, like starting class
in iClicker. Students in the course see a "Lab session live" banner, and every question they ask the
AI TA is logged without their name. When it ends, the TA gets a summary: the questions asked most
(similar wordings grouped), questions by step, safety warnings, hand-offs to a TA, how many said
their problem was solved, and the busiest stretch of the lab. **Copy summary** puts it on the
clipboard. Privacy, storage and the server API: **`docs/LAB_SESSIONS.md`**.

## Views

The top bar switches between four views; state persists across refreshes.

* **Chat**: the Socratic conversation. When a photo is pinned it stays on screen (right column at
  wide widths, above the chat on phones) with the TA's hotspots drawn on it.
* **Labs**: the labs in the student's course and the one in use ("Use this lab"). The sidebar's
  lab list, the top-bar lab name and the chat's empty state all lead here.
* **Dashboard**: session stats, the current session, previous sessions (resume / export / delete),
  the "what the TA remembers" toggle with a preview of the exact summaries sent, and bench tools.
* **Resistor codes** (only when the course has the tool on): 4/5/6-band color code in both directions, with tolerance range, temperature
  coefficient, nearest-standard-value check and an "Ask the TA about this resistor" hand-off.
* **Cap & inductor codes** (only when the course has the tool on): capacitor EIA code in pF (104, 4R7) with tolerance letter and
  voltage prefix (2A104J), inductor color bands and printed code in µH, value -> code, nearest E12, and an "Ask the TA" hand-off.
* **Pinout** (only when the course has the tool on): the course's microcontroller board drawn from its pin data, with
  "Before you wire" warnings, pin search (an exact name like `GPIO2` lights up only that pin), filters by function
  (ADC, PWM, I2C, …), pin details and an "Ask the TA about this pin" hand-off. TAs pick a built-in board
  (nine boards: ESP32 DevKits, Adafruit Feathers, NodeMCU, Raspberry Pi Pico, Arduino Uno, Nucleo-F401RE) or paste the maker's pin table (free, no AI), then check it. See **`docs/BOARDS.md`**.

The sidebar collapses on desktop (top-left button) and is a drawer on phones.

## Uploading a lab

Labs 1 and 2 ship in `data/labCatalog.ts`. A TA adds any other lab to a course in the TA
workspace (**Course setup → Labs**):

* **Drop the manual** (PDF, Word .docx, text or Markdown, up to 25 MB). It is read in the browser
  (`lib/manualText.ts`: pdf.js for PDFs, loaded only when needed; a small unzip for .docx) and
  `lib/labManual.ts` pre-fills the name, summary, numbered procedure steps (with their § section),
  objectives, equipment and key concepts. Filled fields are tagged "from manual"; the TA
  checks them against the live preview, which is the student sidebar's own "This lab" block.
* **Or type it in**, or **upload a lab file** (`.lab.json`, from the download button on any
  uploaded lab). Step ids survive the round trip.
* Saved labs appear in the student sidebar's lab list under "Added by your TA" for everyone in the
  course, work with "Current step", the TA hand-off summary and session history.

Uploaded labs are part of their course profile (`store/useCourseStore.ts`, in this browser or on the
student server; see `docs/COURSES.md`). The manual file stays in the uploading browser's IndexedDB
(`lib/labFiles.ts`). Questions carry the lab
as `lab_id` (`custom_<name>`, editable under "Advanced") and the chosen step as `lab_step`. The
manual itself is not sent anywhere yet; see "Uploaded labs" in `docs/INTEGRATION.md`.

## Session memory

"New session" archives the finished conversation in localStorage (last 30). Each archived session
becomes a one-paragraph summary (`summarizeSession` in `lib/contextAssembly.ts`) that travels in
`priorSessions` so the model can pick up where the student left off. The mock engine demonstrates
this with a "Welcome back" line on the first turn of a new session.

## Session feedback

"Yes, solved" and "Not yet" record the outcome for evals *and* trigger a TA turn: a wrap-up on
solved, a nudge toward the next measurement on not-yet. These turns are marked `local: true` and
are never sent back to the backend as TA history.

## Layout

```
src/
  types/api.ts             UI contract + client-side message types
  types/intelligence.ts    Intelligence wire contract (snake_case), transcribed from the flow doc
  services/config.ts       Env flags -> one config object
  types/askV1.ts           Intelligence API v0.1 wire types (POST /v1/ask)
  services/aiClient.ts     getAIClient() factory: mock / ask-v1 / intelligence / legacy
  services/askV1Client.ts  POST /v1/ask, directly or through the student server's /api/ai-ta/ask relay
  lib/askV1Adapter.ts      v0.1 request mapper, flags -> response types, local answers for what v0.1 can't take
  services/mockClient.ts   Socratic mock engine (keyword library + fallbacks, emits response types)
  services/intelligenceClient.ts  POST /api/ai-ta/query (JSON, multipart, SSE, timeout, CORS-aware errors)
  services/httpClient.ts   Legacy v1 adapter (JSON or SSE)
  services/sse.ts          Shared Server-Sent Events reader
  lib/intelligenceAdapter.ts  camelCase <-> snake_case, annotation normalizer, response validator
  lib/measurements.ts      Parse "0 mA" style readings out of text; merge with the tray
  lib/taSummary.ts         Plain-text hand-off for a human TA
  lib/contextAssembly.ts   Query + lab context + step + measurements + history + photo + priors -> StudentQueryPayload
  lib/resistor.ts          Color code math (bands <-> ohms, E-series check)
  lib/capacitor.ts, lib/inductor.ts, lib/passiveCodes.ts   Capacitor / inductor code math
  boards/                  Microcontroller boards: types, checks + search (board.ts), pasted pin tables (pinTable.ts), built-in boards (docs/BOARDS.md)
  lib/boardAi.ts           Optional (VITE_BOARD_AI): sends an uploaded pinout to the server's AI reader
  lib/imageTools.ts        Photo resize to data URL + pixel heuristics used by the mock's board analysis
  store/useSessionStore.ts Zustand store, persisted to localStorage
  data/labCatalog.ts       ECE 20007 Lab 1 + Lab 2 from the manuals: modules (intelligenceLabId + steps) -> bench stations; mirrors every course profile
  courses/                 Course profiles: tools registry + suggestions, built-in/shipped courses, browser/server stores (docs/COURSES.md)
  store/useCourseStore.ts  Courses the TA set up; which tools and labs each has
  store/useLabStore.ts     The lab editor's working state (labs themselves belong to their course)
  lib/labUpload.ts         Upload form draft, validation, draft -> catalog module, .lab.json import/export
  lib/labManual.ts         Manual text -> outline (title, steps, objectives, equipment, concepts)
  lib/manualText.ts        Text out of a PDF (pdf.js, lazy), .docx (lib/docxText.ts) or text file
  lib/labFiles.ts          Manuals in IndexedDB; open / download
  lib/auth.ts              @purdue.edu check + class password (hash only), required to create an account
  lib/accounts.ts          Per-student accounts in localStorage: salted PBKDF2-SHA256 password hashes, never the password
  auth/                    Sign-in providers behind one interface: local, server accounts, Purdue Login (docs/AUTH.md)
  lib/history.ts           Where history is saved: this browser or the student server (docs/SERVER.md)
  lib/userStorage.ts       localStorage partitioned by signed-in email
  store/useAuthStore.ts    Signed-in student; loads that student's saved history
server/intelligence-stub.mjs  Contract stub: keyword-routed responses for the 7 shared test cases
server/student-server.mjs     Student server: accounts, sessions, chat history, test Purdue page (docs/SERVER.md)
server/board-ai.mjs           Reads an uploaded board pinout (PDF / picture) with Claude (docs/BOARDS.md)
server/db.mjs                 Every database query (SQLite now; swap this file for PostgreSQL)
scripts/contract-check.mjs    CLI that validates any server against the contract
docs/INTEGRATION.md           Field mapping, UI treatment table, open decisions
docs/openapi.yaml             Proposed OpenAPI 3.1 description of the endpoint
docs/AUTH.md                  Sign-in design and how to plug in Purdue Login (SAML/CAS)
docs/SERVER.md                Student server + database: run, tables, security, Purdue, PostgreSQL
docs/DATABASE.md              Database diagram (ERD), every table and field, example analysis queries
docs/BOARDS.md                Microcontroller tab: board data, built-in boards, AI pinout reading, adding a board
docs/LAB_SESSIONS.md          Lab sessions: what the TA gets, privacy, storage, server API
  components/
    LoginPage     Sign in / create account (only when VITE_REQUIRE_LOGIN is on)
    TopBar        Title, view switcher (Chat / Labs / Dashboard / Resistor codes / Cap & inductor codes / Pinout), current lab (opens Labs), mock/live badge, sidebar toggle
    Sidebar       Course / module / step / station selectors, bench photo, measurements tray, memory toggle, lab specs, feedback, Ask a TA, export
    LabLibrary    Labs view (students): the course's lab cards, use this lab, open manual
    LabEditor     Upload or edit a course lab (TA): manual drop, fields, live sidebar preview
    ta/CourseSetup  TA workspace tab: courses, class password, student tools (+ suggestions), labs, starters
    ta/LabSessions  TA workspace tab: start/end a lab session, live + end-of-lab summary
    LabSessionBanner  Student banner while the TA's lab session is live (switch-to-lab button)
    LabSpecs      "This lab" block shared by the sidebar and the editor preview
    ManualDropZone  Drop target + picker for manuals and lab files
    MeasurementsTray  Key/value readings sent as `measurements`
    TARequestBanner   Sticky banner once a TA is requested (bench, step, session id, copy summary)
    PinnedImagePanel  The pinned photo with hotspots + analyze / replace / unpin
    Dashboard     Stats, current + previous sessions, memory preview, tools
    ResistorTool  Color code calculator
    CapInductorTool  Capacitor and inductor code reader
    ChatFeed      Scrollable stream with "jump to latest"
    MessageBubble Student bubble; TA hint card + Socratic question card + concept tags + votes
    PromptBar     Composer, quick-action chips, attachment stub, stop button
    Markdown      react-markdown + GFM + KaTeX (lazy-loaded)
```

## Data collected for evals

* Per-response thumbs up / down (`vote` on each TA message)
* Session-level "Did this help you solve it?" (`feedback.solved`)
* Quick-action intent on each student turn (`intent`)
* "Export JSON" in the sidebar downloads the whole session in one file

## Keyboard

* Enter sends, Shift+Enter inserts a newline
* Esc stops a streaming response (or closes the mobile sidebar)
* Clicking a Socratic question drops it into the composer as a reply prompt

## Not yet wired (needs the other teams)

* A reachable Intelligence server. Everything on our side runs against `server/intelligence-stub.mjs`.
* `lab_id` and `lab_step` vocabularies: we send `lab_N` and our own step ids until theirs are known.
* An upload endpoint that returns an image id. Inline data URL and multipart both work today.
* The annotation box format. The adapter tolerates every likely shape; see `docs/INTEGRATION.md`.
* A TA queue. "Ask a TA" is client-side: it raises the banner and produces a copyable summary.

## Not yet wired (by design)

* Per-message attachments preview locally and their names travel in the payload, but no upload
  happens. The **pinned** photo is different: it is sent inline as a data URL, so the backend can
  decode it today without a media endpoint.
* In mock mode, "Analyze board" runs pixel heuristics in the browser (rail stripe rows, densest
  cell) so the hotspots follow the actual photo, but it cannot identify components. The live
  model returns real `annotations`.
* Student identity and history: by default (`npm run dev`) accounts and chats live in the browser.
  With the student server (`npm run server` + `npm run dev:server`) accounts work on every device and
  each student's history is saved in a database (`docs/SERVER.md`); it is tested locally but not
  deployed, and real use waits for the FERPA review. Real identity needs Purdue Login (SAML/CAS),
  which plugs into that server without website changes (`docs/AUTH.md`, `docs/SERVER.md` section 6).
  The id sent to the AI backend is still a random `studentId`, never the email.
* Instructor / TA view: not built. It needs a shared server and a FERPA review first.

## Hosting (Netlify is temporary)

`npm run build` produces `dist/`, a folder of static files. Any web server can host it: a Purdue
server, the Intelligence team's server, or anything that serves files. Two things to carry over:

* **SPA fallback**: unknown paths must serve `index.html` (see `netlify.toml` `[[redirects]]`).
* **Security headers**: copy the `[[headers]]` block in `netlify.toml` (CSP, frame, referrer,
  HSTS). If the API lives on another origin, add it to `connect-src` and have that server allow
  CORS from this origin. Serving the app and the API from the same host avoids CORS entirely.

The current demo (vip-ai-ta-demo.netlify.app) is built with the mock engine and no login.

## Contributing

See **CONTRIBUTING.md**: branch, run `npm run check`, open a pull request.

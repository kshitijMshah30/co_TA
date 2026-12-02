# Human Interface to Intelligence integration

Status: **the app speaks Intelligence API v0.1 (`POST /v1/ask`, co_TA `API_CONTRACT.md` DRAFT v0.1 of
2026-11-03) by default.** Tested against the local stub and against Intelligence's own `rag/api.py`
(their code unchanged, with retrieval swapped for sample manual chunks because their Supabase isn't
reachable from a laptop), both directly and through our relay. Waiting on: a reachable Intelligence
server, their Lab 1/Lab 2 manuals ingested, and the contract decisions in section 0.6.

The September flow-doc contract (`POST /api/ai-ta/query`, sections 1-8 below) is kept as is and still
selectable with `VITE_BACKEND_CONTRACT=intelligence`, so we can switch back with one setting.

## 0. Intelligence API v0.1 (current)

### 0.1 Where things live

| Concern | File |
| --- | --- |
| Wire types (`/v1/ask` request, reply, flags, sources) | `src/types/askV1.ts` |
| Request mapper, reply adapter, local answers for what v0.1 can't take | `src/lib/askV1Adapter.ts` |
| HTTP client (direct or through the relay) | `src/services/askV1Client.ts` |
| Relay: `POST /api/ai-ta/ask`, `GET /api/ai-ta/health` | `server/student-server.mjs` |
| Stub that mirrors their `api.py` (`/v1/ask`, `/v1/health`) | `server/intelligence-stub.mjs` |
| Contract check | `npm run contract-check:v1 -- http://host:port` |
| Tests | `src/lib/__tests__/askV1Adapter.test.ts`, `src/services/__tests__/askV1Client.test.ts` |

### 0.2 Running it

Through the relay (what the contract asks for before real students use it: the browser never holds
the service token, and only signed-in students can ask):

```
# their side (co_TA/Intelligence):  uvicorn rag.api:app --port 8000
INTELLIGENCE_URL=http://localhost:8000 INTELLIGENCE_TOKEN=<shared> npm run server   # student server :8001
VITE_USE_MOCK=false npm run dev:server                                              # app :5173
```

Directly from the browser (quick local check; their `ALLOWED_ORIGINS` must include `http://localhost:5173`):

```
VITE_USE_MOCK=false VITE_ASK_VIA=direct VITE_API_BASE_URL=http://localhost:8000 npm run dev
```

The top-bar badge reads `live · intelligence`; its tooltip names the `ask-v1` contract.

### 0.3 Request

| v0.1 field | From |
| --- | --- |
| `lab_id` | `labCatalog.intelligenceLabId` (`lab_1`, `lab_2`) |
| `message` | the student's message, trimmed (the composer already stops at 2000 characters) |
| `session_id` | store `sessionId` |
| `history` | the newest 6 turns (they read only 6), `student` -> `user`, `ta` -> `assistant`, each clipped to 4000 characters |

Nothing else goes out: no student id, course, lab step, readings, photo or prior sessions. The relay
rebuilds the body from these four fields only, so a modified browser can't send more either.

Answered in the app without a request, because v0.1 would reject them:

| Case | What the student sees |
| --- | --- |
| "General question" (no lab) | asks them to pick their lab |
| A lab whose id isn't `lab_<n>` (every TA-uploaded lab is `custom_…`) | "not connected to the lab-manual search yet", Ask a TA |
| "Analyze board" / "Look at my board" | hidden in this mode; photo copy says the TA can't see photos yet |

### 0.4 Reply: what the UI does with each flag

| Reply | UI (existing pieces, no new design) |
| --- | --- |
| `reply` | the hint card, rendered as markdown |
| `flags.emergency` | `safety_warning`: red banner, TA flagged automatically |
| `flags.escalate_to_ta` / `flags.out_of_scope` | `escalate_to_ta`: the "Ask a TA" strip; out of scope words it "isn't covered in the lab manual" |
| `flags.assessed_question_in_context` | shown as a normal hint; saved on the message for evals |
| `sources[]` | saved on the message (page, section, type), not shown |
| `request_id` | becomes the message's `responseId`, so thumbs up/down can join their `query_logs` once a feedback endpoint exists |
| any non-200 | "co_TA is having trouble right now. Please ask a lab TA at your bench." plus Retry |

Not available in v0.1, so not used: streaming (the reply appears at once), reply types beyond the
flags (no "needs more info" / "concept" / "solved" labels from the backend), photo marking.

### 0.5 Relay behaviour

* 401 unless a student is signed in (or a TA cookie / `X-TA-Key`).
* 422 for anything their pydantic model would reject, checked before calling them.
* 429 past `ASK_MAX_PER_MINUTE` (default 20) per student.
* 501 when `INTELLIGENCE_URL` is unset. 503 when they are down or time out (`ASK_TIMEOUT_MS`); their
  error detail is not passed to students (it can name internal hosts).
* Logs `ask lab_5: 200 in 840 ms` only. No question text: `query_logs` on their side is the record.

### 0.6 Decisions still needed (sent as a PR on co_TA `API_CONTRACT.md`)

1. Lab ids: ingest the Lab 1 and Lab 2 manuals as `lab_1` / `lab_2`, or agree a mapping.
2. `course_id` before v0.4: courses already exist on our side.
3. Uploaded labs: a way to ingest a TA's manual and get its `lab_id` back.
4. Later: image input and a reply-type field (`hint` / `clarifying_question` / `solved` …).
5. Feedback: we will send `request_id` with votes and "solved" once `POST /v1/feedback` exists.

---

The sections below document the **September flow-doc contract** (`VITE_BACKEND_CONTRACT=intelligence`).

## 1. Where things live

| Concern | File |
| --- | --- |
| Wire types (snake_case, exactly what crosses the network) | `src/types/intelligence.ts` |
| UI types (camelCase, what components use) | `src/types/api.ts` |
| Request mapper, response adapter, annotation normalizer, response validator | `src/lib/intelligenceAdapter.ts` |
| HTTP client for `POST /api/ai-ta/query` (JSON, multipart, SSE) | `src/services/intelligenceClient.ts` |
| Client selection by env | `src/services/config.ts`, `src/services/aiClient.ts` |
| Measurements capture and parsing | `src/lib/measurements.ts`, `src/components/MeasurementsTray.tsx` |
| Lab step capture | `src/data/labCatalog.ts` (`steps[]`, `intelligenceLabId`), sidebar "Current step" |
| Response-type rendering | `src/components/MessageBubble.tsx`, `src/components/TARequestBanner.tsx` |
| Contract stub server | `server/intelligence-stub.mjs` |
| Contract check CLI for any server | `scripts/contract-check.mjs` |
| Tests (unit + HTTP end to end) | `src/lib/__tests__/`, `src/services/__tests__/` |

## 2. Switching backends

```
VITE_USE_MOCK=false
VITE_BACKEND_CONTRACT=intelligence
VITE_API_BASE_URL=http://<their-host>:<port>
```

Optional: `VITE_API_PATH` if the route is mounted elsewhere, `VITE_IMAGE_TRANSFER=multipart` if they
prefer a file part over a data URL, `VITE_CONTRACT_MINIMAL=true` to send only the PDF's fields,
`VITE_API_AUTH` for a protected dev server. See `.env.example`.

The top-bar badge reads `live · intelligence` when this path is active.

## 3. Request: field-by-field mapping

UI `StudentQueryPayload` -> wire `IntelligenceQueryRequest` (`toIntelligenceRequest`).

| PDF field | Sent | From |
| --- | --- | --- |
| `session_id` | always | store `sessionId` (new on "New session", stable across a refresh) |
| `lab_id` | always | `labCatalog.intelligenceLabId` (`lab_1`, `lab_2`, one per ECE 20007 manual we have). **Confirm these ids match their knowledge base keys.** |
| `lab_step` | when the student picked one | sidebar "Current step" (ids in `labCatalog.steps`, e.g. `ohms_law_sweep`). Omitted otherwise so they can infer it. |
| `question` | always | the raw message, untouched |
| `image_url` | when a bench photo is pinned | JPEG data URL, max edge 1280 px, roughly 200 KB. With `VITE_IMAGE_TRANSFER=multipart` it goes as a file part named `image` instead. |
| `measurements` | when non-empty | sidebar tray (typed) merged with numbers parsed from the question ("reads 0 mA" -> `{"current": "0 mA"}`); typed keys win |

Extensions (optional, ignorable, sent unless `VITE_CONTRACT_MINIMAL=true`):

| Field | Purpose |
| --- | --- |
| `student_id` | stable anonymous id for long-term memory |
| `course_id` | for backends indexing more than one course |
| `history[]` | last 12 turns `{role: student\|ta, content}` so a stateless backend still sees the thread |
| `analysis_request` | true when the student pressed "Analyze board" |
| `prior_sessions[]` | up to 3 one-paragraph summaries of earlier sessions (student opt-in) |
| `client_time` | ISO timestamp for logs |

Multipart layout when enabled: `payload` (JSON of everything except the image), flat duplicates
`session_id`, `lab_id`, `question`, `lab_step`, `measurements` (JSON string), and `image` (file).
A FastAPI handler can read either the JSON blob or the flat `Form(...)` fields.

## 4. Response: what the UI does with each `response_type`

Wire `IntelligenceQueryResponse` -> UI `AIResponsePayload` (`fromIntelligenceResponse`).

| `response_type` | UI treatment |
| --- | --- |
| `hint` | normal TA card, gold stripe |
| `clarifying_question` | green stripe, eyebrow "needs more info", "Answer the TA" button that focuses the composer |
| `concept_explanation` | ink stripe, "Concept, not the answer" label |
| `safety_warning` | red banner "Stop and power down" above the card, red stripe, TA automatically requested with reason `safety` |
| `escalate_to_ta` | "This needs a person at the bench" card with "Ask a TA" button; banner at the top of the chat |
| `solved` | green confirmation card; the student confirms with "Yes, solved" (we never auto-record) |

Other fields:

| Field | Effect |
| --- | --- |
| `message` | rendered as Markdown with KaTeX |
| `safety_level` | `danger` forces the red treatment even on a non-safety type; `caution` is accepted and currently rendered like `normal` |
| `needs_ta` | shows the "Ask a TA" action and raises the TA-request banner (bench, step, session id, "Copy summary") |
| `solved` | same as `response_type: solved` |
| `annotations[]` | drawn as clickable hotspots on the pinned photo |

Optional extensions the UI will use if present: `follow_up_questions[]` (rendered as the
"Check yourself" list), `cited_concepts[]` (concept chips), `response_id` (eval joins),
`image_size` (needed only if boxes are in pixels).

Streaming is optional. If they stream, send `text/event-stream` with `event: chunk` /
`data: {"text": "..."}` for pieces of `message`, then `event: done` / `data: <full JSON>`.
Plain `application/json` works too.

## 5. Annotation coordinates (open decision, page 10 item 4)

Our recommendation: **normalized `{x, y, w, h}` in 0..1, origin top-left**, under `box`,
with `kind` in `part | issue | check`. Example:

```json
{ "id": "ann_1", "label": "Top power rail", "kind": "check",
  "box": { "x": 0.02, "y": 0.04, "w": 0.96, "h": 0.10 },
  "note": "Check continuity across the rail midpoint." }
```

Until that is agreed, the adapter accepts and normalizes all of these: `box{x,y,w,h}`,
flat `x,y,w,h`, `bbox:[x,y,w,h]`, `bbox:[x1,y1,x2,y2]` with `format:"xyxy"`, `x1,y1,x2,y2`,
`x_min,y_min,x_max,y_max`; pixel values are divided by `image_size` when provided.
`kind` aliases (`component`, `fault`, `measure`, ...) map onto the three UI kinds.
Annotations with no usable box are dropped rather than drawn wrong.

## 6. Shared test cases (page 10) and how to run them

```
npm run stub                 # terminal 1: contract stub on :8000
npm run contract-check       # terminal 2: 7 cases, JSON
node scripts/contract-check.mjs http://their-host:8000 --lab lab_1 --step ohms_law_sweep --verbose
node scripts/contract-check.mjs http://their-host:8000 --multipart --image ../sample-photos/02_lab7_opamp_741_dual_supply.jpg
```

| Case | Expected `response_type` | Also |
| --- | --- | --- |
| DMM reads 0 mA | hint (or clarifying_question) | |
| PSU voltage drops | hint / clarifying_question / concept_explanation | |
| breadboard wiring error (with image) | hint / clarifying_question | annotations welcome |
| "I'm stuck" | clarifying_question / hint | |
| direct-answer request | hint / clarifying_question / concept_explanation | message must not contain the answer |
| spark / hot smell | safety_warning | `needs_ta: true` |
| "that fixed it" | solved | `solved: true` |

`npm test` runs the same seven cases through the real `IntelligenceAIClient` over HTTP against
the stub, in JSON, SSE and multipart modes, plus adapter unit tests (52 tests).

## 7. Uploaded labs

TAs can add labs beyond Labs 1 and 2 to a course (TA workspace -> Course setup; manual upload, typed
in, or a shared `.lab.json`), and can add whole new courses (`docs/COURSES.md`). The request keeps its
shape; only the values are new. `course_id` is the student's course (e.g. `phys15200`), and fields for
tools the TA turned off for that course (`measurements` from the tray, `image_url`, prior sessions)
are simply not sent:

| Field | For an uploaded lab |
| --- | --- |
| `lab_id` | `custom_<slug>` from the lab name (e.g. `custom_lab_3_thevenin_equivalents`), editable under "Advanced" in the upload form. The `custom_` prefix marks a lab the knowledge base has no index for. |
| `lab_step` | snake_case ids generated from the step labels, kept stable across edits and lab-file sharing (`lib/labUpload.ts` `toSteps`). |
| `course_id`, everything else | unchanged |

The manual stays in the browser (IndexedDB, `lib/labFiles.ts`); nothing new is sent. Until the backend
accepts uploads, a question about an uploaded lab arrives with a `lab_id` Intelligence doesn't know.
Recommended: answer with general Socratic guidance rather than an error (decision 9).

## 8. Decisions still needed from the Intelligence team

1. `lab_id` values (we send `lab_1` / `lab_2` for the two manuals we have; edit `intelligenceLabId` in `labCatalog.ts` to match their KB keys).
2. `lab_step` vocabulary: keep our ids or adopt theirs? Ours are in `labCatalog.steps`, one per procedure section of the manual (10 for Lab 1, 11 for Lab 2), each label ending in its manual section (e.g. `current_limit_220` = §10.5–10.7).
3. Image transfer: data URL in `image_url` (works now, zero extra endpoints) vs multipart (also works now) vs an upload endpoint returning an id (not built; needs their endpoint).
4. Annotation box format (recommendation in section 5).
5. Whether they want `history[]` from us or keep it server-side by `session_id`.
6. CORS: allow the demo origin `https://vip-ai-ta-demo.netlify.app` and `http://localhost:5173` on their dev server.
7. Streaming or not. Either works.
8. Manual uploads (section 7): an endpoint that indexes an uploaded manual and returns the `lab_id` to use, e.g. `POST /api/labs` as multipart with the file in `manual` and the lab in `lab` (the same JSON as a `.lab.json`, from `toLabFile` in `lib/labUpload.ts`). The client already holds both, so wiring it is a service-layer change.
9. What to do with a `lab_id` the knowledge base doesn't know (every uploaded lab today): general Socratic help without the manual, or an error the UI should show.

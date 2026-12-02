# Courses: one app, tailored per course by its TA

The student app isn't tied to ECE 20007 any more. Each course has a **course profile** that a TA
edits in the TA workspace (**Course setup** tab). The **class password** a student signs up with
decides which course they join, so every student sees their own course's version of the app.

## What a TA can tailor

| Setting | What students see |
| --- | --- |
| Code + title | The course name in the sidebar, Labs view and dashboard |
| Class password | Students who sign up with it join this course. Each course needs its own. Stored only as a SHA-256 hash. |
| Student tools | Which features are on (registry: `src/courses/tools.ts`): **Bench photo** (pin + "Look at my board"), **Measurements tray**, **Resistor color codes** tab, **Capacitor & inductor codes** tab, **Microcontroller pinout** tab, **Memory across sessions**. Whatever is off is hidden *and* left out of the request to the TA backend. |
| Labs | Built-in labs (ECE 20007 Labs 1–2, from `data/labCatalog.ts`) plus labs the TA uploads from a manual with the lab editor (Logan's upload flow). A course with no labs yet shows "General lab help". |
| Microcontroller | The board in the students' **Pinout** tab: pick a built-in board, paste its pin table, or type it (all free; AI reading is optional). Saved on the course as `board`. See **`docs/BOARDS.md`**. |
| Starter questions | The suggestions on an empty chat for the course's built-in labs. Each uploaded lab has its own (see below); a lab with none gets questions built from its steps. |

**AI reads uploaded manuals.** With the server course store, dropping a manual into the lab editor sends its
text to the student server, which asks Claude (`server/lab-ai.mjs`, model `claude-opus-5-5`) for the lab's
name, summary, procedure steps, objectives, equipment, key concepts and four **starter questions** written
the way students ask when stuck. Filled fields are tagged "from AI"; the TA checks and edits them before
saving. Start the server with `ANTHROPIC_API_KEY=<key>` to turn it on. Only a TA (TA key or test TA
sign-in) can use it. Without a key, or if the AI call fails, the editor says why and uses the rule-based
reader (`lib/labManual.ts`), which fills what it can but can't write starter questions.
Every AI read is billed to that key, so the server caps it: `LAB_AI_MAX_PER_HOUR` reads per hour across
the server (default 20; `0` turns AI reading off) and `LAB_AI_MAX_CHARS` characters of manual text
(default 200,000, about 50k tokens). Past either limit the editor uses the rule-based reader.

**Tool suggestions from manuals.** After a lab is uploaded, Course setup reads its text (summary,
objectives, steps, equipment) and suggests tools that are still off, quoting the line that triggered
the suggestion. For example, a manual step "Wire the 4.7 kΩ and 10 kΩ resistors" suggests the
resistor tool, and "breadboard" suggests the bench photo. The rules are the `hints` patterns in
`src/courses/tools.ts`.

## How a student ends up in a course (or several)

One account works for every course; a student never signs up twice.

1. TA sets a class password for the course in Course setup.
2. Student creates an account with their @purdue.edu email, that class password, and their own password. That course is their first.
3. Taking another course? In the sidebar, **Join another course** asks for that course's class password and adds it to the same account.
4. The account stores its courses (`courseId` + `joined` on the browser account, the `enrollments` table on the server).
5. On every sign-in (any device) the sidebar's course picker lists only the student's own courses, each with its own labs and tools. With one course there is nothing to pick, so it just shows the name.

Accounts made before courses existed, and a first Purdue Login sign-in (no class password involved),
start with no courses and see the default course (`ece20007`) until they join one. With sign-in
turned off (the public demo), the sidebar lists every course.

Changing a course's password only affects new joins; students already in the course stay. Deleting a
course drops it from its students' lists.

## Where courses are saved

`VITE_COURSE_STORE` (default follows the sign-in provider, like `VITE_HISTORY_STORE`):

| Store | Who sees a TA's changes | Notes |
| --- | --- | --- |
| `browser` (with local accounts) | Students on the **same browser** | Fine for a demo on one machine. Use course files to move a course. |
| `server` (with `server` / `purdue` sign-in) | **Every** student, any device | Run `TA_KEY=<secret> npm run server`. TAs type that key into Course setup. Without `TA_KEY`, courses are read-only. |

In the `browser` store nothing checks who is a TA: anyone who opens the TA workspace on that computer
can change its courses and class passwords. That is fine for a demo, but on a shared lab computer build
with `VITE_BROWSER_COURSE_SETUP=false` to lock Course setup, or use the `server` store.

Labs students uploaded themselves before courses existed (the old Labs view, saved under
`ai-ta-labs-v1`) are moved into the course they were tagged with (ECE 20007 if that course is gone) the
first time the browser store loads, and the old keys are removed. The `server` store doesn't move them.

**Course files.** **Download course file** saves `<id>.course.json` (profile, labs, and the password
*hash*; never the password itself). **Import a course file** on another computer or server restores
it. Commit a file to `src/courses/shipped/` to build that course into the app: every browser and every
fresh server database starts with it. A shipped `ece20007.course.json` replaces the built-in ECE 20007.

Lab manuals (the PDFs themselves) are still kept only in the uploading browser's IndexedDB. Students
on other computers get the lab's steps and details but not the manual file until the backend accepts uploads.

## Server API (student server)

```
GET    /api/courses                 200 [profile]        open; classPasswordSet, never the hash
GET    /api/courses/:id             200 profile | 404
PUT    /api/courses/:id             {profile, classPassword? | classPasswordSha256?}
                                    X-TA-Key: <TA_KEY>  -> 200 profile
                                    401/403 {field: "taKey"}, 409 {field: "classPassword"} if another course uses it
DELETE /api/courses/:id             X-TA-Key -> 204 (the default course can't be deleted)
POST   /auth/password/register      the class password picks the first course; identity has courseIds
GET    /auth/me                     {id, email, courseIds}
POST   /api/enrollments             {classPassword} (signed-in student) -> 200 {user, courseId, already}
                                    400 {field: "classPassword"}; same retry limits as sign-up
POST   /api/labs/extract            {fileName, text}  X-TA-Key or TA cookie -> 200 outline
                                    501 {field: "ai"} when the server has no Anthropic key
POST   /api/boards/extract          {fileName, mediaType, data (base64) | text}  X-TA-Key or TA cookie
                                    -> 200 {board, problems}; same limits as lab reading (docs/BOARDS.md)
```

`TA_KEY` is a shared secret standing in for real TA roles until Purdue Login can say who is a TA.
Wrong keys count like wrong passwords: 8 from one address within 15 minutes and that address gets 429
until the window ends. Use a long random key (for example `openssl rand -base64 24`).

**Test TA sign-in.** `npm run server:test-ta` (or `TEST_TA=1`) turns on one fixed test TA account,
`ta.test@purdue.edu` / `ta-test-2026` (printed at startup). Sign in on the **Teaching assistant** tab of
the login screen. The TA gets their own cookie (`ai_ta_ta_session`), so the same browser can also be
signed in as a student, and Course setup saves without the TA key. TA sessions are kept in memory, so
restarting the server signs the TA out. Never turn this on for a server that real students use: the
server refuses to start with `TEST_TA` and `COOKIE_SECURE=1` (https) together.

```
POST   /auth/ta/login               {email, password} -> 200 {email} + TA cookie   (501 when TEST_TA is off)
GET    /auth/ta/me                  200 {email} | 401
POST   /auth/ta/logout              204
```

## Code map

```
src/courses/types.ts        CourseProfile, ToolId
src/courses/tools.ts        Tool registry + suggestTools(labs) (pure, tested)
src/courses/profile.ts      Built-in ECE 20007, toProfile() validation, course files, shipped/ loader
src/courses/repository.ts   browserCourses() / serverCourses() behind one CourseRepository
src/courses/useCourse.ts    useTools(), useActiveCourse() for components
src/courses/shipped/        Course files built into the app
src/store/useCourseStore.ts Course state; mirrors into data/labCatalog.ts (setCourseProfiles)
src/components/ta/CourseSetup.tsx   The TA's Course setup tab
src/components/ta/BoardSetup.tsx    Its Microcontroller card and board editor (docs/BOARDS.md)
```

**Adding a new tool:** add its id to `ToolId`, an entry to `TOOLS` (label, description, hint
pattern), then gate the feature with `useTools().<id>` in components and `toolsFor(courseId)` in
`useSessionStore.sendQuery` if it sends anything. Stored courses missing the new id get the
`NEW_COURSE_TOOLS` default.

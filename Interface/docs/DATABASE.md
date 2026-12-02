# Database guide

The student server's database: what each table and column holds, and what it can tell you.
All queries live in `server/db.mjs`; how to run the server is in `docs/SERVER.md`.
The file is `data/ai-ta.sqlite` (never committed; it holds student data).

## Diagram

```mermaid
erDiagram
    students ||--o{ enrollments : "joined"
    courses ||--o{ enrollments : "has students"
    students ||--o{ auth_sessions : "signed in on"
    students ||--o| student_history : "has saved app state"
    students ||--o{ chat_sessions : "had"
    student_history ||..o{ chat_sessions : "copied out on every save"
    courses ||--o{ lab_sessions : "TA ran"
    lab_sessions ||--o{ lab_session_events : "questions (no names)"

    students {
        TEXT id PK "lowercase @purdue.edu email"
        TEXT password_hash "scrypt hash; empty for Purdue sign-in"
        INTEGER created_at "first sign-up (ms)"
        TEXT course_id "old one-course column; unused since enrollments"
    }
    enrollments {
        TEXT student_id PK,FK "students.id"
        TEXT course_id PK "courses.id"
        INTEGER joined_at "ms; the order courses are listed in"
    }
    courses {
        TEXT id PK "ece20007"
        TEXT profile_json "tools, labs, starter questions"
        TEXT class_password_sha256 "unique; NULL until set"
        INTEGER updated_at "last TA change (ms)"
    }
    auth_sessions {
        TEXT token_hash PK "SHA-256 of the cookie"
        TEXT student_id FK "students.id"
        INTEGER expires_at "sign-in ends (ms)"
    }
    student_history {
        TEXT student_id PK,FK "students.id"
        TEXT state_json "everything the app restores"
        INTEGER version "+1 on every save"
        INTEGER updated_at "last save (ms)"
    }
    chat_sessions {
        TEXT session_id PK "one chat"
        TEXT student_id FK "students.id"
        TEXT lab_module_id "e.g. lab01-ohms-law"
        INTEGER started_at "chat began (ms)"
        INTEGER ended_at "NULL = still the current chat"
        INTEGER solved "1, 0, or NULL"
        INTEGER turns "student messages"
        TEXT messages_json "every message, as JSON"
    }
    lab_sessions {
        TEXT id PK "labsession-..."
        TEXT course_id "courses.id"
        TEXT lab_module_id "the lab it ran for"
        INTEGER started_at "ms"
        INTEGER ends_at "planned end (ms)"
        INTEGER ended_at "early end, or NULL"
        TEXT started_by "TA email or ta-key"
        TEXT salt "random; never sent"
    }
    lab_session_events {
        INTEGER id PK
        TEXT session_id FK "lab_sessions.id"
        TEXT participant "sha256(salt + student id), 16 chars"
        INTEGER at "ms"
        TEXT kind "question, solved, not_solved"
        TEXT lab_step "step picked, or empty"
        TEXT question "as typed, max 2000"
        TEXT response_type "what the AI answered with"
    }
```

How to read it: `||--o{` means "one student, zero or more rows here"; `||--o|` means "zero or one".
The dotted line means `chat_sessions` is **derived**: the server rebuilds it from
`student_history` on every save, so the two always agree. It is the only deliberate duplicate,
kept because it makes analysis a simple query. Deleting a student deletes all their rows in every
table (`ON DELETE CASCADE`). All times are **milliseconds since 1970 (UTC)**; in SQL,
`datetime(created_at / 1000, 'unixepoch')` turns one into a readable date.

Kept deliberately small: 4 tables, 18 columns. Anything that could be worked out from another
column was left out (e.g. a separate email column, "last seen", how the student signed in).
An older database file is upgraded automatically the first time the server opens it.

## Tables and fields

### `students`: who uses the TA
One row per account, whatever way they signed in.

| Field | What it holds | What it tells you |
| --- | --- | --- |
| `id` | Lowercase @purdue.edu email. The key every other table points to. | Who a row belongs to. Being the email means a student keeps the same row when Purdue Login replaces passwords. |
| `password_hash` | `scrypt:N:r:p:salt:hash`. The real password cannot be recovered from it. Empty for students who sign in with Purdue. | Whether the account can still sign in with a password (empty = Purdue). Nothing about the password itself, by design. |
| `created_at` | First sign-up. | Sign-ups over time, e.g. how many joined in week 1. |
| `course_id` | Old: the one course a student could be in. Version 4 copied it into `enrollments`; nothing reads it now. | Nothing; use `enrollments`. |

### `enrollments`: which courses each student is in
One row per student per course. One account can be in any number of courses: the class password at sign-up adds the first row, and **Join another course** in the sidebar adds the rest.

| Field | What it holds | What it tells you |
| --- | --- | --- |
| `student_id` | `students.id`. | Whose enrollment. |
| `course_id` | `courses.id`. No foreign key: if a TA deletes a course, its rows stay but are skipped. | Students per course. |
| `joined_at` | When they joined. | The order the student's courses are listed in; sign-ups per course over time. |

### `courses`: what each course's TA set up
One row per course (docs/COURSES.md).

| Field | What it holds | What it tells you |
| --- | --- | --- |
| `id` | Course key, like `ece20007`. | What `enrollments.course_id` points to. |
| `profile_json` | The app's course profile: code, title, tools on/off, uploaded labs, starter questions. | Which tools and labs each course uses. |
| `class_password_sha256` | SHA-256 of the class password. Unique, so a password opens one course. Empty until the TA sets one. | Whether students can join yet. |
| `updated_at` | Last change in Course setup. | When the course was last edited. |

### `auth_sessions`: signed-in devices
One row each time a student signs in on a browser or device. Removed on sign-out; expired rows are cleaned up automatically.

| Field | What it holds | What it tells you |
| --- | --- | --- |
| `token_hash` | SHA-256 of the cookie. The cookie itself is never stored, so a copy of the database can't be used to sign in as anyone. | Nothing useful on its own. |
| `student_id` | Who signed in. | How many devices each student is signed in on right now. |
| `expires_at` | When that sign-in stops working (14 days by default). | Which sign-ins are still active. |

### `student_history`: what the app restores
Exactly what the website loads when the student signs in: current chat, dashboard history, pinned photo, measurements, settings.

| Field | What it holds | What it tells you |
| --- | --- | --- |
| `student_id` | Whose history. | — |
| `state_json` | The app's saved state as one JSON text (see "Inside the JSON fields" below). | Everything, but awkward to query; use `chat_sessions` for chats. |
| `version` | Goes up by 1 on every save. Used to stop two devices overwriting each other. | Rough activity level: a high number means a lot of use. |
| `updated_at` | Last save. | **Last time the student actually used the TA** (who is active, who stopped). |

### `chat_sessions`: one row per chat (the table for analysis)
Copied out of `student_history` on every save, one row per chat, including the current one. Empty chats are skipped; chats the student deletes from the dashboard are deleted here too.

| Field | What it holds | What it tells you |
| --- | --- | --- |
| `session_id` | The chat's id (same id the AI backend receives as `session_id`). | Join with Intelligence-team logs for evals. |
| `student_id` | Whose chat. | Chats per student. |
| `lab_module_id` | e.g. `lab01-ohms-law`, `lab02-kirchhoff-dividers`. | **Which labs students need the most help with.** |
| `started_at` | When the chat began. | When help is needed; with `ended_at`, how long chats last. |
| `ended_at` | When the student pressed "New session"; `NULL` = still their current chat. | Finished vs. ongoing chats. |
| `solved` | `1` = "Yes, solved", `0` = "Not yet", `NULL` = didn't answer. | **Solve rate per lab: is the TA actually helping?** |
| `turns` | Number of student messages. | Effort: how many questions it took. Long unsolved chats show where students get stuck. |
| `messages_json` | Every message in the chat, as JSON (see below). | What students asked and how the TA answered. |

### `lab_sessions`: lab sessions a TA ran (docs/LAB_SESSIONS.md)

| Field | What it holds | What it tells you |
| --- | --- | --- |
| `id` | `labsession-…`, made by the server. | |
| `course_id`, `lab_module_id` | The course and the lab the TA ran it for. | Which labs get sessions. |
| `started_at`, `ends_at`, `ended_at` | Start, planned end, and early end (`NULL` if it ran its full length). | How long labs really run. |
| `started_by` | The TEST TA's email, or `ta-key`. | |
| `salt` | Random, per session. Never sent to anyone. | Makes `participant` ids unguessable. |

### `lab_session_events`: what students did during a session

No names or emails: `participant` is `sha256(salt + student id)`, cut to 16 characters, so it
counts students within one session but can't be matched to an email or across sessions.

| Field | What it holds | What it tells you |
| --- | --- | --- |
| `session_id` | The session (rows are deleted with it). | |
| `participant` | Per-session student id. | Students per session; questions per student. |
| `at` | When. | Busy stretches of the lab. |
| `kind` | `question`, `solved` or `not_solved`. | |
| `lab_module_id`, `lab_step` | The lab and step the student had picked. | **Which step the class got stuck on.** |
| `question` | The question as typed (up to 2,000 characters). | **What the class asked most.** |
| `response_type`, `safety_level`, `needs_ta` | What kind of answer the AI gave. | Safety warnings and hand-offs per lab. |

## Inside the JSON fields

Each message in `messages_json` has these fields:

| Field | On | Meaning | Use it for |
| --- | --- | --- | --- |
| `role` | all | `student` or `ta` | separating questions from answers |
| `content` | student | the question text | what students ask (no names; they type freely) |
| `intent` | student | quick-chip used: `debug`, `equipment`, `concept`, `analyze`, `free` | which kinds of help are requested |
| `hintContent` | ta | the TA's answer | reviewing answer quality; checking it never gave the answer |
| `socraticQuestions` | ta | follow-up questions the TA asked | how Socratic the answers are |
| `citedConcepts` | ta | concepts the answer used, e.g. "Voltage divider" | **most confusing concepts** |
| `responseType` | ta | `hint`, `clarifying_question`, `concept_explanation`, `safety_warning`, `escalate_to_ta`, `solved` | **safety incidents and escalations** |
| `safetyLevel`, `needsTa` | ta | danger flag; a human TA was needed | how often a person had to step in |
| `vote` | ta | `up`, `down` or `null` (the thumbs) | **answer quality as students rate it** |
| `local` | ta | `true` for the app's own wrap-up notes (not from the AI) | exclude these when judging the AI |
| `createdAt` | all | time of the message (ms) | response times, pacing |

`state_json` is `{"state": {...}, "version": 0}`. Inside `state`: `sessionId`, `context`
(course, lab, **bench station**, **lab step**), `messages`, `feedback`, `measurements` (readings
typed in the sidebar), `pinnedImage` (the photo as a data URL, plus the regions the TA marked),
`taRequest`, `archive` (finished chats for the dashboard, up to 30), and screen settings
(`view`, `draft`, `sidebarCollapsed`, ...).

## Example questions and the SQL that answers them

Run these in DB Browser for SQLite (Execute SQL tab), with the database opened **read-only**.

**Which labs need the most help, and is the TA solving them?**
```sql
SELECT lab_module_id,
       COUNT(*)                                        AS chats,
       ROUND(AVG(turns), 1)                            AS avg_questions,
       SUM(CASE WHEN solved = 1 THEN 1 ELSE 0 END)     AS solved,
       SUM(CASE WHEN solved IS NOT NULL THEN 1 ELSE 0 END) AS answered
FROM chat_sessions
GROUP BY lab_module_id
ORDER BY chats DESC;
```

**How do students rate the TA's answers?**
```sql
SELECT json_extract(m.value, '$.vote') AS vote, COUNT(*) AS answers
FROM chat_sessions c, json_each(c.messages_json) m
WHERE json_extract(m.value, '$.role') = 'ta'
  AND COALESCE(json_extract(m.value, '$.local'), 0) = 0
GROUP BY vote;
```

**How often did the TA give a safety warning or call a human?**
```sql
SELECT json_extract(m.value, '$.responseType') AS type, COUNT(*) AS times
FROM chat_sessions c, json_each(c.messages_json) m
WHERE json_extract(m.value, '$.role') = 'ta'
GROUP BY type
ORDER BY times DESC;
```

**Which concepts come up most?**
```sql
SELECT concept.value AS concept, COUNT(*) AS times
FROM chat_sessions c, json_each(c.messages_json) m, json_each(json_extract(m.value, '$.citedConcepts')) concept
WHERE json_extract(m.value, '$.role') = 'ta'
GROUP BY concept.value
ORDER BY times DESC
LIMIT 15;
```

**Who is active this week?**
```sql
SELECT student_id, datetime(updated_at / 1000, 'unixepoch') AS last_used_utc
FROM student_history
WHERE updated_at > (strftime('%s', 'now') - 7 * 24 * 3600) * 1000
ORDER BY updated_at DESC;
```

## Not in the tables yet (worth adding later)

* **Lab step and bench station** are only inside `state_json` (`context`), not columns of
  `chat_sessions`, so "which **step** is hardest" needs a JSON query today (during a lab session,
  `lab_session_events.lab_step` already answers it). Adding `lab_step` and
  `station_id` columns to `chat_sessions` would make it one `GROUP BY`.
* **Measurements** typed in the sidebar are only in `state_json`.
* **Requests for a human TA** ("Ask a TA" button) are in `state_json.taRequest` for the current
  chat only; a `ta_requests` table would keep every one, with time and bench.
* **Questions sent to the AI backend** are logged by the Intelligence side, not here; join them on
  `session_id`.

Any report that names students, or a TA view of chats, waits for the FERPA review.

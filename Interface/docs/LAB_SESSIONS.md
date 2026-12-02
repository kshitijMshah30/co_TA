# Lab sessions

A TA starts a **lab session** for the length of a lab, much like starting class in iClicker. While
it is live, every question a student in that course asks the AI TA is logged **without their name**.
When it ends, the TA gets a summary of how the class used the AI TA during the lab.

## What the TA does

TA workspace → **Lab sessions**:

1. Pick the course, the lab, and how long it runs (default 110 minutes, from 5 minutes to 6 hours).
2. **Start session.** Students in that course see a green "Lab session live" banner under the top
   bar. It says their questions go into the TA's summary without their name. A student who has a
   different lab picked gets a "Switch to Lab N" button.
3. While it runs, the summary on the right refreshes every 15 seconds.
4. **End session now**, or let it run out: it stops taking questions at its planned end even if
   nobody ends it, so a forgotten session can't keep logging into the next section's lab.
5. Read the summary, **Copy summary** to paste it into Discord, an email or course notes, and
   **Delete** a session (with its questions) once it isn't needed.

## What the summary shows

`src/sessions/summary.ts` (pure, tested in `src/sessions/__tests__/summary.test.ts`):

| Part | What it is |
| --- | --- |
| Questions, students | Questions asked while live; different students who asked or answered "solved". |
| Safety warnings | Questions the AI answered with a safety warning (`responseType: safety_warning` or `safetyLevel: danger`). |
| Hand-offs to a TA | Questions where the AI said a person should step in (`needsTa` or `escalate_to_ta`). |
| Said it was solved | Each student's latest answer to "Did this help you solve it?" during the session. |
| Most asked | Questions worded alike are grouped (shared words after dropping filler words; numbers and units like `0 mA` count). Each group shows how often it was asked, by how many students, the step most of them were on, up to three other wordings, and a Safety tag if any got a safety warning. |
| Questions by step | Per procedure step of the session's lab, in manual order, then "No step picked". |
| Through the lab | Questions per 10 minutes, with the busiest stretch called out. |

Questions asked with a **different lab** picked count in the totals but are left out of the lists
(the summary says how many).

The counts are **what students' apps report**: the server can't check that a "safety warning" really
came from the AI, so a student who scripts requests could add made-up questions or flags (up to 300
per session). Read the numbers as a guide to where the class struggled, not as records. When the
Intelligence backend is live, logging on its side (which sees the real answers) can replace this.

**Copy summary** makes student text safe to paste: `@everyone` and other mentions can't ping anyone,
and markdown characters show as typed.

Grouping is word overlap, not AI: it is free, instant and works offline. Short questions inside
longer ones ("dmm reads 0 mA" inside "the DMM reads 0 mA on the 1 kΩ resistor") count as the same
question. If the Intelligence team adds embeddings later, `groupQuestions` is the one function to
swap.

## Privacy

* **No names or emails** are stored with a session. Each student is a `participant` id:
  `sha256(salt + student id)`, cut to 16 hex characters. Every session has its own random `salt`
  that never leaves the server, so the same student has different ids in different sessions, and a
  TA who has the class roster can't work out which id belongs to whom by hashing emails. Once a
  session stops taking questions its salt is erased, so after that nobody can redo the hash.
* What is kept: the question text, the lab and step, the time, and what kind of answer the AI gave.
  Not the AI's answer, photos, measurements or attachments. A pinned photo's file name
  ("jsmith_lab3.jpg") is replaced with "photo" before the question is logged.
* **Limits of the promise.** It holds for what a TA sees through the app. Someone with the database
  file itself can still line questions up with students: the same text sits in that student's
  `chat_sessions` row (their own chat history). Treat the database file as student records.
* Students are told on screen while a session is live. They are counted only if they are signed in
  and enrolled in that course.
* Question text can still identify someone ("I'm at bench 3, it's Alex"). Treat summaries like other
  course records, and check FERPA requirements with the advisors before using this in a real lab.

## Where sessions are kept

Same switch as courses (`VITE_COURSE_STORE`, docs/COURSES.md):

* **browser** (default with local accounts, and the public demo): `localStorage` key
  `ai-ta-lab-sessions-v1`, the newest 50 sessions. The TA and the students must use **the same
  browser**, so this is for trying it out (start a session in TA preview, go back to the student
  side, ask questions, come back and read the summary).
* **server** (`npm run server` + `npm run dev:server`): tables `lab_sessions` and
  `lab_session_events` in the student server's database (`server/db.mjs`, schema version 5). The TA
  starts a session on their laptop and every signed-in student in the course is part of it.
  Students' apps check for a live session every 30 seconds and when the tab comes back into view;
  the TA's open summary asks only for questions newer than the last ones it got.

## Server API

All JSON; TA routes need the `X-TA-Key` header (the server's `TA_KEY`) or the TEST TA cookie. Wrong
keys count toward the same 8-per-15-minutes lockout as Course setup; a request with no key at all
doesn't, so students sharing the lab's address can't lock their TA out. The server doesn't check
`labModuleId` against the course's labs (built-in labs live in the app, not the database); it is
only used to label the session.

| Route | Who | Does |
| --- | --- | --- |
| `GET /api/lab-sessions/live?courseId=` | signed-in student in the course, or TA | `{session}`, `session: null` when none is live (also for a student not in the course) |
| `POST /api/lab-sessions/:id/events` | signed-in student in the course | `{kind: question \| solved \| not_solved, labModuleId, labStep, question?, responseType?, safetyLevel?, needsTa?}` → 204; 409 once ended; 429 past 300 events per student per session |
| `GET /api/lab-sessions?courseId=` | TA | sessions, newest first, each with `questions` and `participants` counts |
| `POST /api/lab-sessions` | TA | `{courseId, labModuleId, minutes}` → 201 session; 409 if the course already has a live one |
| `POST /api/lab-sessions/:id/end` | TA | ends it now → 200 session |
| `GET /api/lab-sessions/:id/events?after=` | TA | `{session, events, cursor}`: up to 2,000 events after the cursor (0 or none = from the start); pass `cursor` back as `after` to get only new ones. Participant ids, never names |
| `DELETE /api/lab-sessions/:id` | TA | deletes the session and its events → 204 |

Limits (the same in `src/sessions/types.ts` and `server/student-server.mjs`): questions are cut at
2,000 characters, 300 events per student per session, 10,000 per session.

## Code

```
src/sessions/types.ts            LabSession, SessionEvent, limits
src/sessions/summary.ts          The summary (grouping, steps, timeline) + plain-text copy
src/sessions/repository.ts       Browser and server stores behind one interface
src/store/useLabSessionStore.ts  Student side: which session is live, recording events
src/components/LabSessionBanner.tsx  The student banner
src/components/ta/LabSessions.tsx    The TA tab
server/student-server.mjs        /api/lab-sessions routes
server/db.mjs                    lab_sessions, lab_session_events
```

Questions are recorded from `sendQuery` in `src/store/useSessionStore.ts` once the AI's answer is
back (so a failed request that the student retries counts once), and "solved" answers from
`setSolved`. Recording never blocks or breaks the chat: if it fails, the app quietly checks
whether the session is still live.

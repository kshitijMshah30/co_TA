/**
 * Every database query the student server makes lives in this one file.
 *
 * Today: SQLite through Node's built-in `node:sqlite` (Node 22.13+), stored in one file
 * (data/ai-ta.sqlite by default; never committed). Nothing to install or run.
 * Later: to move to PostgreSQL, rewrite only this file with the same functions
 * (see docs/SERVER.md "Moving to PostgreSQL"). student-server.mjs does not change.
 *
 * Tables (diagram and field guide: docs/DATABASE.md)
 *   students         one row per student. id = lowercase @purdue.edu email for every sign-in method,
 *                    so a student keeps the same row (and history) when Purdue Login replaces passwords.
 *                    password_hash is empty for students who sign in with Purdue.
 *   auth_sessions    who is signed in on which device: hashed cookie token -> student, with an expiry.
 *   student_history  exactly what the app saves and restores (its persisted state, as JSON), with a
 *                    version number so two devices cannot silently overwrite each other.
 *   chat_sessions    one row per chat, copied out of student_history on every save, so a future TA
 *                    view or eval script can query chats without parsing app state.
 *   courses          one row per course a TA set up (docs/COURSES.md): the app's course profile as JSON,
 *                    and the sha256 of its class password, which decides the course a student joins.
 *   enrollments      which courses each student joined: one account, any number of courses. A row is
 *                    added at sign-up and by "Join another course". (students.course_id is the old,
 *                    one-course column; version 4 copied it here and nothing reads it any more.)
 *   lab_sessions     one row per lab session a TA started (docs/LAB_SESSIONS.md): course, lab, start
 *                    and planned end. `salt` makes each session's participant ids unguessable; it is
 *                    never sent to anyone.
 *   lab_session_events  what students did during a live session: their questions and "solved" answers,
 *                    under a participant id (sha256 of salt + student id), never a name or email.
 */
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

/** Bump when the tables change, and add a step to migrate(). */
const SCHEMA_VERSION = 5

const SCHEMA = `
CREATE TABLE IF NOT EXISTS students (
  id             TEXT PRIMARY KEY,             -- lowercase @purdue.edu email
  password_hash  TEXT,                         -- "scrypt:N:r:p:<salt>:<hash>"; NULL for Purdue sign-in
  created_at     INTEGER NOT NULL,             -- ms since 1970
  course_id      TEXT                          -- course whose class password they signed up with; NULL = default course
);
CREATE TABLE IF NOT EXISTS courses (
  id                     TEXT PRIMARY KEY,     -- "ece20007"
  profile_json           TEXT NOT NULL,        -- src/courses/types.ts CourseProfile (tools, labs, starters)
  class_password_sha256  TEXT UNIQUE,          -- NULL until the TA sets one; one password opens one course
  updated_at             INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS enrollments (
  student_id     TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  course_id      TEXT NOT NULL,                -- no foreign key: a deleted course's rows are skipped, not lost
  joined_at      INTEGER NOT NULL,             -- ms since 1970; the order courses are listed in
  PRIMARY KEY (student_id, course_id)
);
CREATE TABLE IF NOT EXISTS auth_sessions (
  token_hash     TEXT PRIMARY KEY,             -- sha256 of the cookie; the cookie itself is never stored
  student_id     TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  expires_at     INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS student_history (
  student_id     TEXT PRIMARY KEY REFERENCES students(id) ON DELETE CASCADE,
  state_json     TEXT NOT NULL,
  version        INTEGER NOT NULL,
  updated_at     INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS chat_sessions (
  session_id     TEXT PRIMARY KEY,
  student_id     TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  lab_module_id  TEXT,
  started_at     INTEGER,
  ended_at       INTEGER,                      -- NULL while it is the student's current chat
  solved         INTEGER,                      -- 1, 0, or NULL (no answer)
  turns          INTEGER NOT NULL,
  messages_json  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS chat_sessions_by_student ON chat_sessions(student_id, started_at);
CREATE TABLE IF NOT EXISTS lab_sessions (
  id             TEXT PRIMARY KEY,
  course_id      TEXT NOT NULL,                -- no foreign key, like enrollments: a deleted course keeps its summaries
  lab_module_id  TEXT NOT NULL,
  started_at     INTEGER NOT NULL,             -- ms since 1970
  ends_at        INTEGER NOT NULL,             -- planned end; no questions are taken after it
  ended_at       INTEGER,                      -- set when the TA ends it early
  started_by     TEXT NOT NULL,                -- TA email, or 'ta-key'
  salt           TEXT NOT NULL                 -- random; participant = sha256(salt + student id)
);
CREATE INDEX IF NOT EXISTS lab_sessions_by_course ON lab_sessions(course_id, started_at);
CREATE TABLE IF NOT EXISTS lab_session_events (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id     TEXT NOT NULL REFERENCES lab_sessions(id) ON DELETE CASCADE,
  participant    TEXT NOT NULL,
  at             INTEGER NOT NULL,
  kind           TEXT NOT NULL,                -- question | solved | not_solved
  lab_module_id  TEXT NOT NULL,
  lab_step       TEXT NOT NULL,
  question       TEXT,
  response_type  TEXT,
  safety_level   TEXT,
  needs_ta       INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS lab_session_events_by_session ON lab_session_events(session_id, at);
`

const columns = (db, table) => db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name)

/**
 * Brings an older database file up to SCHEMA_VERSION without losing accounts or chats.
 * Version 1 (first release) had more columns and a separate password_logins table.
 */
function migrate(db) {
  const current = Number(db.prepare('PRAGMA user_version').get().user_version)
  if (current >= SCHEMA_VERSION) return
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((t) => t.name)
  const isV1 = tables.includes('password_logins') || (tables.includes('students') && columns(db, 'students').includes('email'))
  if (isV1) {
    db.exec('PRAGMA foreign_keys = OFF; BEGIN')
    try {
      db.exec(`
        CREATE TABLE students_v2 (id TEXT PRIMARY KEY, password_hash TEXT, created_at INTEGER NOT NULL);
        INSERT INTO students_v2 (id, password_hash, created_at)
          SELECT s.id, ${tables.includes('password_logins') ? '(SELECT p.hash FROM password_logins p WHERE p.student_id = s.id)' : 'NULL'}, s.created_at FROM students s;
        CREATE TABLE auth_sessions_v2 (token_hash TEXT PRIMARY KEY, student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE, expires_at INTEGER NOT NULL);
        INSERT INTO auth_sessions_v2 SELECT token_hash, student_id, expires_at FROM auth_sessions;
        CREATE TABLE chat_sessions_v2 (session_id TEXT PRIMARY KEY, student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
          lab_module_id TEXT, started_at INTEGER, ended_at INTEGER, solved INTEGER, turns INTEGER NOT NULL, messages_json TEXT NOT NULL);
        INSERT INTO chat_sessions_v2 SELECT session_id, student_id, lab_module_id, started_at, ended_at, solved, turns, messages_json FROM chat_sessions;
        DROP INDEX IF EXISTS chat_sessions_by_student;
        DROP TABLE chat_sessions; DROP TABLE auth_sessions; ${tables.includes('password_logins') ? 'DROP TABLE password_logins;' : ''} DROP TABLE students;
        ALTER TABLE students_v2 RENAME TO students;
        ALTER TABLE auth_sessions_v2 RENAME TO auth_sessions;
        ALTER TABLE chat_sessions_v2 RENAME TO chat_sessions;
      `)
      db.exec('COMMIT')
    } catch (err) {
      db.exec('ROLLBACK')
      throw err
    } finally {
      db.exec('PRAGMA foreign_keys = ON')
    }
  }
  db.exec(SCHEMA)
  // Version 2 -> 3: students joined a course (the v1 rebuild above also lands here without the column).
  if (!columns(db, 'students').includes('course_id')) db.exec('ALTER TABLE students ADD COLUMN course_id TEXT')
  // Version 3 -> 4: one account, many courses. Each student's one course becomes their first enrollment.
  if (current < 4) db.exec('INSERT OR IGNORE INTO enrollments (student_id, course_id, joined_at) SELECT id, course_id, created_at FROM students WHERE course_id IS NOT NULL')
  db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`)
}

/**
 * @param {string} path  file path, or ':memory:' for tests
 */
export function openDatabase(path = 'data/ai-ta.sqlite') {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true })
  const db = new DatabaseSync(path)
  if (path !== ':memory:') db.exec('PRAGMA journal_mode = WAL;')
  migrate(db)
  db.exec('PRAGMA foreign_keys = ON;')

  const q = {
    studentById: db.prepare('SELECT id FROM students WHERE id = ?'),
    enroll: db.prepare('INSERT INTO enrollments (student_id, course_id, joined_at) VALUES (?, ?, ?) ON CONFLICT DO NOTHING'),
    coursesOf: db.prepare(`
      SELECT e.course_id FROM enrollments e JOIN courses c ON c.id = e.course_id
      WHERE e.student_id = ? ORDER BY e.joined_at, e.course_id`),
    listCourses: db.prepare('SELECT id, profile_json, class_password_sha256 FROM courses ORDER BY id'),
    getCourse: db.prepare('SELECT id, profile_json, class_password_sha256 FROM courses WHERE id = ?'),
    courseByHash: db.prepare('SELECT id FROM courses WHERE class_password_sha256 = ?'),
    insertCourse: db.prepare('INSERT INTO courses (id, profile_json, class_password_sha256, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO NOTHING'),
    upsertCourse: db.prepare(`
      INSERT INTO courses (id, profile_json, class_password_sha256, updated_at) VALUES (?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET profile_json = excluded.profile_json,
        class_password_sha256 = COALESCE(excluded.class_password_sha256, courses.class_password_sha256), updated_at = excluded.updated_at`),
    deleteCourse: db.prepare('DELETE FROM courses WHERE id = ?'),
    insertStudent: db.prepare('INSERT INTO students (id, password_hash, created_at) VALUES (?, ?, ?) ON CONFLICT(id) DO NOTHING'),
    getPassword: db.prepare('SELECT password_hash FROM students WHERE id = ?'),
    setPassword: db.prepare('UPDATE students SET password_hash = ? WHERE id = ? AND password_hash IS NULL'),
    insertSession: db.prepare('INSERT INTO auth_sessions (token_hash, student_id, expires_at) VALUES (?, ?, ?)'),
    sessionStudent: db.prepare(`
      SELECT s.id FROM auth_sessions a JOIN students s ON s.id = a.student_id
      WHERE a.token_hash = ? AND a.expires_at > ?`),
    deleteSession: db.prepare('DELETE FROM auth_sessions WHERE token_hash = ?'),
    deleteExpired: db.prepare('DELETE FROM auth_sessions WHERE expires_at <= ?'),
    getHistory: db.prepare('SELECT state_json, version FROM student_history WHERE student_id = ?'),
    insertHistory: db.prepare('INSERT INTO student_history (student_id, state_json, version, updated_at) VALUES (?, ?, 1, ?)'),
    updateHistory: db.prepare('UPDATE student_history SET state_json = ?, version = version + 1, updated_at = ? WHERE student_id = ? AND version = ?'),
    upsertChat: db.prepare(`
      INSERT INTO chat_sessions (session_id, student_id, lab_module_id, started_at, ended_at, solved, turns, messages_json)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(session_id) DO UPDATE SET
        lab_module_id = excluded.lab_module_id, started_at = excluded.started_at, ended_at = excluded.ended_at,
        solved = excluded.solved, turns = excluded.turns, messages_json = excluded.messages_json
      WHERE chat_sessions.student_id = excluded.student_id`), // a student can never overwrite someone else's row
    chatIds: db.prepare('SELECT session_id FROM chat_sessions WHERE student_id = ?'),
    deleteChat: db.prepare('DELETE FROM chat_sessions WHERE student_id = ? AND session_id = ?'),
    listChats: db.prepare('SELECT session_id, lab_module_id, started_at, ended_at, solved, turns FROM chat_sessions WHERE student_id = ? ORDER BY started_at DESC'),
    insertLabSession: db.prepare('INSERT INTO lab_sessions (id, course_id, lab_module_id, started_at, ends_at, ended_at, started_by, salt) VALUES (?, ?, ?, ?, ?, NULL, ?, ?)'),
    getLabSession: db.prepare('SELECT * FROM lab_sessions WHERE id = ?'),
    liveLabSession: db.prepare('SELECT * FROM lab_sessions WHERE course_id = ? AND ended_at IS NULL AND ends_at > ? ORDER BY started_at DESC LIMIT 1'),
    listLabSessions: db.prepare(`
      SELECT s.*, (SELECT COUNT(*) FROM lab_session_events e WHERE e.session_id = s.id AND e.kind = 'question') AS questions,
        (SELECT COUNT(DISTINCT e.participant) FROM lab_session_events e WHERE e.session_id = s.id) AS participants
      FROM lab_sessions s WHERE s.course_id = ? ORDER BY s.started_at DESC LIMIT 200`),
    endLabSession: db.prepare('UPDATE lab_sessions SET ended_at = ? WHERE id = ? AND ended_at IS NULL AND ends_at > ?'),
    deleteLabSession: db.prepare('DELETE FROM lab_sessions WHERE id = ?'),
    countLabEvents: db.prepare('SELECT COUNT(*) AS n FROM lab_session_events WHERE session_id = ?'),
    countParticipantEvents: db.prepare('SELECT COUNT(*) AS n FROM lab_session_events WHERE session_id = ? AND participant = ?'),
    insertLabEvent: db.prepare(`
      INSERT INTO lab_session_events (session_id, participant, at, kind, lab_module_id, lab_step, question, response_type, safety_level, needs_ta)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`),
    labEvents: db.prepare('SELECT id, participant, at, kind, lab_module_id, lab_step, question, response_type, safety_level, needs_ta FROM lab_session_events WHERE session_id = ? AND id > ? ORDER BY id LIMIT 2000'),
    forgetSalts: db.prepare(`UPDATE lab_sessions SET salt = '' WHERE salt != '' AND (ended_at IS NOT NULL OR ends_at <= ?)`),
  }

  const toLabEvent = (r) => ({
    participant: r.participant,
    at: Number(r.at),
    kind: r.kind,
    labModuleId: r.lab_module_id,
    labStep: r.lab_step,
    ...(r.question !== null ? { question: r.question } : {}),
    ...(r.response_type !== null ? { responseType: r.response_type } : {}),
    ...(r.safety_level !== null ? { safetyLevel: r.safety_level } : {}),
    ...(r.needs_ta ? { needsTa: true } : {}),
  })

  /** A lab_sessions row as the app sees it (no salt, no started_by). */
  const labSession = (r) =>
    r ? { id: r.id, courseId: r.course_id, labModuleId: r.lab_module_id, startedAt: Number(r.started_at), endsAt: Number(r.ends_at), endedAt: r.ended_at === null ? null : Number(r.ended_at), salt: r.salt } : null

  /** Runs fn inside one transaction so a save is all-or-nothing. */
  const tx = (fn) => {
    db.exec('BEGIN IMMEDIATE')
    try {
      const out = fn()
      db.exec('COMMIT')
      return out
    } catch (err) {
      db.exec('ROLLBACK')
      throw err
    }
  }

  return {
    /** @returns {{id: string} | null} */
    getStudent: (id) => q.studentById.get(id) ?? null,

    /** The courses a student joined, oldest first. Courses a TA deleted are left out. */
    coursesOf: (studentId) => q.coursesOf.all(studentId).map((r) => r.course_id),

    /** Adds a course to a student. Returns false if they were already in it. */
    enroll: (studentId, courseId) => Number(q.enroll.run(studentId, courseId, Date.now()).changes) === 1,

    /** Creates the student if new (used by Purdue sign-in). Returns the row. */
    ensureStudent(id) {
      q.insertStudent.run(id, null, Date.now())
      return q.studentById.get(id)
    },

    getPasswordHash: (studentId) => q.getPassword.get(studentId)?.password_hash ?? null,

    /** Creates a password account in a course. Returns false if the email already has a password. */
    createPasswordStudent(id, hash, courseId = null) {
      return tx(() => {
        q.insertStudent.run(id, null, Date.now())
        const created = Number(q.setPassword.run(hash, id).changes) === 1
        if (created && courseId) q.enroll.run(id, courseId, Date.now())
        return created
      })
    },

    // ---- courses: profile_json is opaque here; the server checks its shape.

    /** @returns {{id: string, profileJson: string, passwordHash: string | null}[]} */
    listCourses: () => q.listCourses.all().map((r) => ({ id: r.id, profileJson: r.profile_json, passwordHash: r.class_password_sha256 })),
    getCourse(id) {
      const r = q.getCourse.get(id)
      return r ? { id: r.id, profileJson: r.profile_json, passwordHash: r.class_password_sha256 } : null
    },
    /** The course a class password hash opens, or null. */
    courseForPasswordHash: (hash) => q.courseByHash.get(hash)?.id ?? null,
    /** Adds a course only if it isn't there yet (seeding built-in courses at startup). */
    seedCourse: (id, profileJson, passwordHash) => void q.insertCourse.run(id, profileJson, passwordHash, Date.now()),
    /** Creates or replaces a course. passwordHash null keeps the current password. */
    saveCourse: (id, profileJson, passwordHash) => void q.upsertCourse.run(id, profileJson, passwordHash, Date.now()),
    deleteCourse: (id) => void q.deleteCourse.run(id),

    createSession(tokenHash, studentId, ttlMs) {
      const now = Date.now()
      q.deleteExpired.run(now)
      q.insertSession.run(tokenHash, studentId, now + ttlMs)
    },
    studentForSession: (tokenHash) => q.sessionStudent.get(tokenHash, Date.now()) ?? null,
    deleteSession: (tokenHash) => void q.deleteSession.run(tokenHash),

    /** @returns {{state: string, version: number} | null} */
    getHistory(studentId) {
      const row = q.getHistory.get(studentId)
      return row ? { state: row.state_json, version: Number(row.version) } : null
    },

    /**
     * Saves only if the caller saw the latest version (baseVersion; 0 = "I saw nothing yet").
     * @returns {{ok: true, version: number} | {ok: false, current: {state: string, version: number} | null}}
     */
    saveHistory(studentId, stateJson, baseVersion, chats) {
      return tx(() => {
        const now = Date.now()
        const row = q.getHistory.get(studentId)
        const current = row ? { state: row.state_json, version: Number(row.version) } : null
        if ((current?.version ?? 0) !== baseVersion) return { ok: false, current }
        if (current) q.updateHistory.run(stateJson, now, studentId, baseVersion)
        else q.insertHistory.run(studentId, stateJson, now)

        // Mirror the chats into chat_sessions: upsert what is there, delete what the student deleted.
        const keep = new Set()
        for (const c of chats) {
          keep.add(c.sessionId)
          q.upsertChat.run(c.sessionId, studentId, c.labModuleId, c.startedAt, c.endedAt, c.solved, c.turns, c.messagesJson)
        }
        for (const { session_id } of q.chatIds.all(studentId)) if (!keep.has(session_id)) q.deleteChat.run(studentId, session_id)
        return { ok: true, version: baseVersion + 1 }
      })
    },

    /** For a future TA view / eval scripts; also used by tests. */
    listChatSessions: (studentId) => q.listChats.all(studentId),

    // ---- lab sessions (docs/LAB_SESSIONS.md). Rows come back with `salt`; the server strips it before sending.

    createLabSession(s) {
      q.insertLabSession.run(s.id, s.courseId, s.labModuleId, s.startedAt, s.endsAt, s.startedBy, s.salt)
      return labSession(q.getLabSession.get(s.id))
    },
    getLabSession: (id) => labSession(q.getLabSession.get(id)),
    liveLabSession: (courseId, now = Date.now()) => labSession(q.liveLabSession.get(courseId, now)),
    listLabSessions: (courseId) =>
      q.listLabSessions.all(courseId).map((r) => ({ ...labSession(r), questions: Number(r.questions), participants: Number(r.participants) })),
    /** Ends a live session now. Returns the session (unchanged if it had already ended). */
    endLabSession(id, now = Date.now()) {
      q.endLabSession.run(now, id, now)
      return labSession(q.getLabSession.get(id))
    },
    deleteLabSession: (id) => void q.deleteLabSession.run(id),
    /**
     * Adds an event unless the session or this participant is at its cap.
     * @returns {boolean} whether it was stored
     */
    addLabEvent(sessionId, participant, e, limits) {
      return tx(() => {
        if (Number(q.countLabEvents.get(sessionId).n) >= limits.perSession) return false
        if (Number(q.countParticipantEvents.get(sessionId, participant).n) >= limits.perParticipant) return false
        q.insertLabEvent.run(sessionId, participant, Date.now(), e.kind, e.labModuleId, e.labStep, e.question ?? null, e.responseType ?? null, e.safetyLevel ?? null, e.needsTa ? 1 : 0)
        return true
      })
    },
    /**
     * A session's events after row id `after` (0 = from the start), at most 2000 at a time.
     * @returns {{events: object[], cursor: number}} cursor = the last row id sent (pass it back as `after`)
     */
    labEvents(sessionId, after = 0) {
      const rows = q.labEvents.all(sessionId, after)
      return { events: rows.map(toLabEvent), cursor: rows.length ? Number(rows.at(-1).id) : after }
    },
    /** Once a session stops taking questions its salt is no longer needed; dropping it means nobody can redo the hash. */
    forgetEndedSalts: (now = Date.now()) => void q.forgetSalts.run(now),

    close: () => db.close(),
  }
}

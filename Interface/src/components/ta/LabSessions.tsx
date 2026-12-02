/**
 * TA workspace -> Lab sessions: start a session for the length of a lab (like starting class in
 * iClicker), watch questions come in, and get a summary when it ends: the questions the class asked
 * most, the steps they got stuck on, safety warnings and hand-offs, and when the room was busiest.
 * Students are never named. Data: sessions/repository.ts; summary: sessions/summary.ts.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { CircleAlert, ClipboardCopy, Play, Radio, RefreshCw, ShieldAlert, Square, Trash2, Users, MessageSquareText, Hand, CheckCircle2 } from 'lucide-react'
import { useCourseStore } from '../../store/useCourseStore'
import { getLabSessionRepository, useLabSessionStore } from '../../store/useLabSessionStore'
import { findCourse, findModule, findStep } from '../../data/labCatalog'
import { useCatalog } from '../../courses/useCourse'
import { minutesError, type LabSessionListing } from '../../sessions/repository'
import { summarizeSession, summaryText, type SessionSummary } from '../../sessions/summary'
import { closedAt, DEFAULT_SESSION_MINUTES, isLive, MAX_SESSION_MINUTES, MIN_SESSION_MINUTES, type LabSession, type SessionEvent } from '../../sessions/types'
import { COURSE_STORE } from '../../services/config'
import { TAKeyCard } from './CourseSetup'

/** How often an open live session's summary refreshes. */
const LIVE_REFRESH_MS = 15_000

const time = (at: number) => new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
const day = (at: number) => new Date(at).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })
const labName = (courseId: string, labModuleId: string) => findModule(courseId, labModuleId)?.label ?? labModuleId

type Notice = { tone: 'ok' | 'error'; text: string } | null

/** The time, updated every 30 seconds (for "ends at" and "min left"). */
function useNow(): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(t)
  }, [])
  return now
}

export function LabSessions() {
  useCatalog()
  const courses = useCourseStore((s) => s.courses)
  const [courseId, setCourseId] = useState(() => courses[0]?.id ?? '')
  const [sessions, setSessions] = useState<LabSessionListing[]>([])
  const [selected, setSelected] = useState<string | null>(null)
  const [notice, setNotice] = useState<Notice>(null)
  /** The course the list was last loaded for; anything else means it is still loading. */
  const [loadedFor, setLoadedFor] = useState<string | null>(null)
  const loading = loadedFor !== courseId
  const repo = getLabSessionRepository()

  // The course picked most recently; a slower answer for one picked before it is dropped.
  const wanted = useRef(courseId)
  useEffect(() => {
    wanted.current = courseId
  }, [courseId])
  const reload = useCallback(
    () =>
      repo
        .list(courseId)
        .then((list) => {
          if (wanted.current !== courseId) return
          setSessions(list)
          setSelected((cur) => (cur && list.some((s) => s.id === cur) ? cur : (list[0]?.id ?? null)))
        })
        .catch((err: Error) => setNotice({ tone: 'error', text: err.message }))
        .finally(() => setLoadedFor(courseId)),
    [courseId, repo],
  )

  useEffect(() => {
    void reload()
  }, [reload])

  const live = sessions.find((s) => isLive(s))
  const current = sessions.find((s) => s.id === selected) ?? null

  // Keeps the student side of this browser in step (browser store: the TA and students share it).
  const refreshStudentSide = () => void useLabSessionStore.getState().refresh(courseId)

  return (
    <div className="grid items-start gap-5 lg:grid-cols-[300px_minmax(0,1fr)]">
      <div className="flex flex-col gap-5">
        {COURSE_STORE === 'server' && <TAKeyCard />}
        <section className="card flex flex-col gap-3 p-4" aria-labelledby="ls-course-h">
          <h2 id="ls-course-h" className="font-display text-lg">
            Course
          </h2>
          <select className="field" aria-label="Course" value={courseId} onChange={(e) => setCourseId(e.target.value)}>
            {courses.map((c) => (
              <option key={c.id} value={c.id}>
                {c.code}
                {c.title ? ` · ${c.title}` : ''}
              </option>
            ))}
          </select>
        </section>
        {live ? (
          <LiveCard
            session={live}
            onEnded={async () => {
              await reload()
              refreshStudentSide()
            }}
            onNotice={setNotice}
          />
        ) : (
          <StartCard
            courseId={courseId}
            onStarted={async (s) => {
              setNotice({ tone: 'ok', text: `Session started for ${labName(s.courseId, s.labModuleId)}. Students in this course now see a banner.` })
              await reload()
              setSelected(s.id)
              refreshStudentSide()
            }}
            onNotice={setNotice}
          />
        )}
        <SessionList sessions={sessions} selected={selected} onSelect={setSelected} loading={loading} />
      </div>

      <div className="flex min-w-0 flex-col gap-4">
        {COURSE_STORE === 'browser' && (
          <p className="rounded-lg border border-gold/30 bg-gold-soft px-4 py-3 text-[13px] text-gold-deep">
            Sessions are saved in this browser, so only questions asked in this same browser are counted. That’s enough to try it out; a real lab needs the class server (docs/LAB_SESSIONS.md).
          </p>
        )}
        <div role="status" aria-live="polite">
          {notice && (
            <p className={`rounded-lg border px-4 py-3 text-sm ${notice.tone === 'ok' ? 'border-scope-line bg-scope-soft text-scope-deep' : 'border-alert/40 bg-alert-soft text-alert'}`}>{notice.text}</p>
          )}
        </div>
        {current ? (
          <SummaryPanel
            key={current.id}
            session={current}
            onDeleted={async () => {
              setNotice({ tone: 'ok', text: 'Session and its questions deleted.' })
              setSelected(null)
              await reload()
              refreshStudentSide()
            }}
            onNotice={setNotice}
          />
        ) : (
          !loading && (
            <section className="card p-6 text-sm text-ink-2">
              <h2 className="font-display text-xl text-ink">No sessions for this course yet</h2>
              <p className="mt-2 max-w-prose">
                Start one when the lab begins. While it runs, every question students in the course ask the AI TA is logged without their name. When it ends you get the questions asked most, the steps people got stuck on, and safety warnings.
              </p>
            </section>
          )
        )}
      </div>
    </div>
  )
}

/* ------------------------------------------------------------------
   Left column
------------------------------------------------------------------- */

function StartCard({ courseId, onStarted, onNotice }: { courseId: string; onStarted: (s: LabSession) => Promise<void>; onNotice: (n: Notice) => void }) {
  const labs = (findCourse(courseId)?.modules ?? []).filter((m) => m.intelligenceLabId !== 'general')
  const [labModuleId, setLabModuleId] = useState('')
  const [minutes, setMinutes] = useState(String(DEFAULT_SESSION_MINUTES))
  const [busy, setBusy] = useState(false)
  const now = useNow()
  const lab = labs.find((l) => l.id === labModuleId) ?? labs[0]
  const minutesProblem = minutesError(Number(minutes))

  const start = async (e: FormEvent) => {
    e.preventDefault()
    if (!lab || minutesProblem || busy) return
    setBusy(true)
    onNotice(null)
    try {
      await onStarted(await getLabSessionRepository().start(courseId, lab.id, Number(minutes)))
    } catch (err) {
      onNotice({ tone: 'error', text: (err as Error).message })
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="card flex flex-col gap-3 p-4" aria-labelledby="ls-start-h" onSubmit={(e) => void start(e)}>
      <h2 id="ls-start-h" className="font-display text-lg">
        Start a lab session
      </h2>
      {labs.length === 0 ? (
        <p className="text-[13px] text-ink-muted">This course has no labs yet. Add one in Course setup first.</p>
      ) : (
        <>
          <label className="text-xs font-medium text-ink" htmlFor="ls-lab">
            Lab
          </label>
          <select id="ls-lab" className="field" value={lab?.id ?? ''} onChange={(e) => setLabModuleId(e.target.value)}>
            {labs.map((l) => (
              <option key={l.id} value={l.id}>
                {l.label}
              </option>
            ))}
          </select>
          <label className="text-xs font-medium text-ink" htmlFor="ls-minutes">
            Length (minutes)
          </label>
          <input
            id="ls-minutes"
            className="field field-text"
            type="number"
            inputMode="numeric"
            min={MIN_SESSION_MINUTES}
            max={MAX_SESSION_MINUTES}
            value={minutes}
            onChange={(e) => setMinutes(e.target.value)}
            aria-invalid={minutesProblem ? true : undefined}
            aria-describedby="ls-minutes-help"
          />
          <p id="ls-minutes-help" className={`text-[12px] ${minutesProblem ? 'text-alert' : 'text-ink-muted'}`}>
            {minutesProblem ?? `It stops taking questions after this, even if you forget to end it. Ends about ${time(now + Number(minutes) * 60_000)}.`}
          </p>
          <button type="submit" className="chip justify-center bg-ink text-paper-2 hover:bg-ink-2" disabled={busy || !!minutesProblem}>
            <Play size={14} aria-hidden="true" /> {busy ? 'Starting…' : 'Start session'}
          </button>
        </>
      )}
    </form>
  )
}

function LiveCard({ session, onEnded, onNotice }: { session: LabSessionListing; onEnded: () => Promise<void>; onNotice: (n: Notice) => void }) {
  const [busy, setBusy] = useState(false)
  const now = useNow()
  const left = Math.max(0, Math.round((session.endsAt - now) / 60_000))

  const end = async () => {
    if (busy) return
    setBusy(true)
    try {
      await getLabSessionRepository().end(session.id)
      onNotice({ tone: 'ok', text: 'Session ended. The summary below is final.' })
      await onEnded()
    } catch (err) {
      onNotice({ tone: 'error', text: (err as Error).message })
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="card flex flex-col gap-2 border-scope-line p-4" aria-labelledby="ls-live-h">
      <h2 id="ls-live-h" className="flex items-center gap-2 font-display text-lg">
        <Radio size={16} className="text-scope-deep" aria-hidden="true" /> Session live
      </h2>
      <p className="text-[13px] text-ink">{labName(session.courseId, session.labModuleId)}</p>
      <p className="text-[12.5px] text-ink-muted">
        Started {time(session.startedAt)} · ends {time(session.endsAt)} ({left} min left)
      </p>
      <button type="button" className="chip mt-1 justify-center border-alert/40 text-alert" onClick={() => void end()} disabled={busy}>
        <Square size={13} aria-hidden="true" /> {busy ? 'Ending…' : 'End session now'}
      </button>
    </section>
  )
}

function SessionList({ sessions, selected, onSelect, loading }: { sessions: LabSessionListing[]; selected: string | null; onSelect: (id: string) => void; loading: boolean }) {
  return (
    <section className="card overflow-hidden" aria-labelledby="ls-list-h">
      <h2 id="ls-list-h" className="border-b border-line px-4 py-3 font-display text-lg">
        Sessions
      </h2>
      {loading ? (
        <p className="p-4 text-[13px] text-ink-muted">Loading…</p>
      ) : sessions.length === 0 ? (
        <p className="p-4 text-[13px] text-ink-muted">None yet.</p>
      ) : (
        <ul className="divide-y divide-line">
          {sessions.map((s) => (
            <li key={s.id}>
              <button
                type="button"
                onClick={() => onSelect(s.id)}
                aria-pressed={selected === s.id}
                className={`flex w-full flex-col items-start gap-0.5 border-l-4 px-4 py-3 text-left transition-colors hover:bg-gold-soft/50 ${selected === s.id ? 'border-l-gold bg-gold-soft/50' : 'border-l-transparent'}`}
              >
                <span className="flex items-center gap-2 text-[13px] font-medium text-ink">
                  {day(s.startedAt)} · {time(s.startedAt)}
                  {isLive(s) && <span className="rounded-full bg-scope-soft px-2 py-0.5 text-[11px] font-semibold text-scope-deep">LIVE</span>}
                </span>
                <span className="line-clamp-1 text-[12.5px] text-ink-2">{labName(s.courseId, s.labModuleId)}</span>
                <span className="text-[11.5px] text-ink-muted">
                  {s.questions} {s.questions === 1 ? 'question' : 'questions'} · {s.participants} {s.participants === 1 ? 'student' : 'students'}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

/* ------------------------------------------------------------------
   Summary
------------------------------------------------------------------- */

function SummaryPanel({ session, onDeleted, onNotice }: { session: LabSessionListing; onDeleted: () => Promise<void>; onNotice: (n: Notice) => void }) {
  const [data, setData] = useState<{ session: LabSession; events: SessionEvent[] } | null>(null)
  const [error, setError] = useState('')
  const [confirmDelete, setConfirmDelete] = useState(false)
  /** The button says "Copied" for a moment; the notice at the top may be scrolled out of view. */
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!copied) return
    const t = setTimeout(() => setCopied(false), 2500)
    return () => clearTimeout(t)
  }, [copied])
  const repo = getLabSessionRepository()
  const live = isLive(session)

  // Only what's new since the last poll is fetched; a long lab can have thousands of questions.
  const cursor = useRef(0)
  const load = useCallback(() => {
    const from = cursor.current
    return repo
      .events(session.id, from)
      .then((d) => {
        // Two polls that started from the same place (or a slow one overtaken by a newer one): keep one.
        if (cursor.current !== from) return
        cursor.current = d.cursor
        setData((prev) => ({ session: d.session, events: prev ? [...prev.events, ...d.events] : d.events }))
        setError('')
      })
      .catch((err: Error) => setError(err.message))
  }, [repo, session.id])

  useEffect(() => {
    void load()
    if (!live) return
    const t = setInterval(() => void load(), LIVE_REFRESH_MS)
    return () => clearInterval(t)
  }, [load, live, session.endedAt])

  const lab = findModule(session.courseId, session.labModuleId)
  const stepLabel = useCallback((id: string) => findStep(session.courseId, session.labModuleId, id)?.label ?? id, [session.courseId, session.labModuleId])
  const summary = useMemo<SessionSummary | null>(
    () => (data ? summarizeSession(data.session, data.events, { stepLabel, stepOrder: lab?.steps.map((s) => s.id) ?? [] }) : null),
    [data, stepLabel, lab],
  )
  const course = findCourse(session.courseId)

  const copy = async () => {
    if (!summary || !data) return
    try {
      await navigator.clipboard.writeText(summaryText(`${course?.code ?? session.courseId} ${lab?.label ?? ''}`.trim(), data.session, summary, stepLabel))
      setCopied(true)
      onNotice({ tone: 'ok', text: 'Summary copied. Paste it into Discord, an email or your notes.' })
    } catch {
      onNotice({ tone: 'error', text: 'This browser blocked copying. Select the text on the page instead.' })
    }
  }

  const remove = async () => {
    try {
      await repo.remove(session.id)
      await onDeleted()
    } catch (err) {
      onNotice({ tone: 'error', text: (err as Error).message })
    }
  }

  return (
    <section className="card flex flex-col gap-6 p-5 md:p-6" aria-labelledby="ls-summary-h">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="eyebrow">
            {course?.code ?? session.courseId} · {day(session.startedAt)} · {time(session.startedAt)}–{time(closedAt(session))}
          </p>
          <h2 id="ls-summary-h" className="mt-1 font-display text-2xl text-ink md:text-3xl">
            {lab?.label ?? session.labModuleId}
          </h2>
          <p className="mt-1 text-sm text-ink-2">{live ? 'Live: this summary updates every 15 seconds.' : 'Session ended. What the class asked the AI TA during the lab.'}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {live && (
            <button type="button" className="chip" onClick={() => void load()}>
              <RefreshCw size={14} aria-hidden="true" /> Refresh
            </button>
          )}
          <button type="button" className="chip" onClick={() => void copy()} disabled={!summary}>
            {copied ? <CheckCircle2 size={14} className="text-scope-deep" aria-hidden="true" /> : <ClipboardCopy size={14} aria-hidden="true" />}
            <span aria-live="polite">{copied ? 'Copied' : 'Copy summary'}</span>
          </button>
          {!live &&
            (confirmDelete ? (
              <span className="flex items-center gap-2">
                <button type="button" className="chip border-alert/40 text-alert" onClick={() => void remove()}>
                  <Trash2 size={14} aria-hidden="true" /> Delete for good
                </button>
                <button type="button" className="chip" onClick={() => setConfirmDelete(false)}>
                  Keep
                </button>
              </span>
            ) : (
              <button type="button" className="chip" onClick={() => setConfirmDelete(true)}>
                <Trash2 size={14} aria-hidden="true" /> Delete
              </button>
            ))}
        </div>
      </header>

      {error && (
        <p role="alert" className="flex items-center gap-2 text-sm text-alert">
          <CircleAlert size={16} aria-hidden="true" /> {error}
        </p>
      )}

      {summary && (
        <>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
            <Stat icon={MessageSquareText} label="Questions" value={summary.questions} />
            <Stat icon={Users} label="Students" value={summary.participants} />
            <Stat icon={ShieldAlert} label="Safety warnings" value={summary.safetyWarnings} tone={summary.safetyWarnings ? 'alert' : undefined} />
            <Stat icon={Hand} label="Hand-offs to a TA" value={summary.handoffs} />
            <Stat icon={CheckCircle2} label="Said it was solved" value={summary.solved + summary.notSolved ? `${summary.solved} of ${summary.solved + summary.notSolved}` : '–'} />
          </div>

          {summary.questions === 0 ? (
            <p className="rounded-lg border border-line bg-paper px-4 py-3 text-sm text-ink-2">
              No questions yet. Students in {course?.code ?? 'this course'} see a “Lab session live” banner; anything they ask the AI TA while it runs shows up here.
            </p>
          ) : (
            <>
              <TopQuestions summary={summary} stepLabel={stepLabel} />
              <div className="grid gap-6 xl:grid-cols-2">
                <StepBars summary={summary} />
                <Timeline summary={summary} />
              </div>
              {summary.otherLabQuestions > 0 && (
                <p className="text-[13px] text-ink-muted">
                  {summary.otherLabQuestions} {summary.otherLabQuestions === 1 ? 'question was' : 'questions were'} asked with a different lab picked and {summary.otherLabQuestions === 1 ? 'is' : 'are'} left out of the lists above (counted in the totals).
                </p>
              )}
            </>
          )}
          <p className="text-[12px] text-ink-muted">Students are never named here. Each one is counted under a random id that only means something inside this session.</p>
        </>
      )}
    </section>
  )
}

function Stat({ icon: Icon, label, value, tone }: { icon: typeof Users; label: string; value: number | string; tone?: 'alert' }) {
  return (
    <div className="flex items-center gap-3 rounded-xl border border-line bg-paper p-4">
      <Icon size={20} className={tone === 'alert' ? 'text-alert' : 'text-gold-deep'} aria-hidden="true" />
      <div>
        <p className="font-display text-2xl leading-none text-ink">{value}</p>
        <p className="mt-1 text-[12.5px] text-ink-muted">{label}</p>
      </div>
    </div>
  )
}

function TopQuestions({ summary, stepLabel }: { summary: SessionSummary; stepLabel: (id: string) => string }) {
  return (
    <div>
      <h3 className="font-display text-xl text-ink">Most asked</h3>
      <p className="mt-1 text-[12.5px] text-ink-muted">Questions worded alike are grouped. The quote is the wording closest to the rest of its group.</p>
      <ol className="mt-3 flex flex-col gap-3">
        {summary.topQuestions.map((g, i) => (
          <li key={`${i}-${g.label}`} className={`rounded-xl border p-4 ${g.safety ? 'border-alert/40 bg-alert-soft/60' : 'border-line bg-paper'}`}>
            <div className="flex flex-wrap items-center gap-2 text-[12px]">
              <span className="rounded-full bg-ink px-2 py-0.5 font-mono font-semibold text-paper-2">
                {g.count}×
              </span>
              <span className="text-ink-muted">
                {g.students} {g.students === 1 ? 'student' : 'students'}
              </span>
              {g.labStep && <span className="rounded-full border border-line bg-paper-2 px-2 py-0.5 text-ink-2">{stepLabel(g.labStep)}</span>}
              {g.safety && (
                <span className="flex items-center gap-1 font-semibold text-alert">
                  <ShieldAlert size={13} aria-hidden="true" /> Safety
                </span>
              )}
            </div>
            <p className="mt-2 text-[15px] leading-6 text-ink">“{g.label}”</p>
            {g.examples.length > 0 && (
              <ul className="mt-2 flex flex-col gap-1 border-l-2 border-gold/50 pl-3 text-[13px] text-ink-2">
                {g.examples.map((ex) => (
                  <li key={ex}>{ex}</li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </ol>
    </div>
  )
}

function StepBars({ summary }: { summary: SessionSummary }) {
  const max = Math.max(1, ...summary.steps.map((s) => s.count))
  return (
    <div>
      <h3 className="font-display text-xl text-ink">Questions by step</h3>
      <ul className="mt-3 flex flex-col gap-2.5">
        {summary.steps.map((s) => (
          <li key={s.labStep || 'none'} className="text-[13px]">
            <div className="flex justify-between gap-3">
              <span className={`min-w-0 truncate ${s.labStep ? 'text-ink' : 'text-ink-muted'}`} title={s.label}>
                {s.label}
              </span>
              <span className="font-mono text-ink-2">{s.count}</span>
            </div>
            <div className="mt-1 h-2 rounded-full bg-paper-3" aria-hidden="true">
              <div className="h-2 rounded-full bg-gold" style={{ width: `${(s.count / max) * 100}%` }} />
            </div>
          </li>
        ))}
      </ul>
    </div>
  )
}

function Timeline({ summary }: { summary: SessionSummary }) {
  const max = Math.max(1, ...summary.timeline.map((b) => b.count))
  return (
    <div>
      <h3 className="font-display text-xl text-ink">Through the lab</h3>
      <p className="mt-1 text-[12.5px] text-ink-muted">
        {summary.busiest ? `Busiest: ${time(summary.busiest.start)} to ${time(summary.busiest.start + 10 * 60_000)} (${summary.busiest.count} ${summary.busiest.count === 1 ? 'question' : 'questions'}).` : 'Questions per 10 minutes.'}
      </p>
      {/* Capped width, so the first minutes of a live session aren't one wall-to-wall bar. */}
      <div style={{ maxWidth: `${summary.timeline.length * 52}px` }}>
        <div className="mt-3 flex h-28 items-end gap-1" role="img" aria-label={`Questions per 10 minutes: ${summary.timeline.map((b) => `${time(b.start)} ${b.count}`).join(', ')}`}>
          {summary.timeline.map((b) => (
            <div key={b.start} className="flex h-full min-w-0 flex-1 flex-col justify-end" title={`${time(b.start)}: ${b.count}`}>
              <div className={`rounded-t ${b === summary.busiest ? 'bg-scope-deep' : 'bg-scope-line'}`} style={{ height: `${Math.max(b.count ? 6 : 2, (b.count / max) * 100)}%` }} />
            </div>
          ))}
        </div>
        <div className="mt-1 flex justify-between font-mono text-[11px] text-ink-muted">
          <span>{summary.timeline[0] ? time(summary.timeline[0].start) : ''}</span>
          <span>{summary.timeline.at(-1) ? time(summary.timeline.at(-1)!.start + 10 * 60_000) : ''}</span>
        </div>
      </div>
    </div>
  )
}

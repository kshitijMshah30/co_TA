import { useEffect, useState } from 'react'
import { Bell, CheckCircle2, FlaskConical, LogOut, ShieldAlert, Users, WifiOff } from 'lucide-react'
import { createMockTAClient, sortAlerts, type AlertStatus, type TASnapshot } from '../../services/taClient'
import { CourseSetup } from './CourseSetup'
import { LabSessions } from './LabSessions'
import { BROWSER_COURSE_SETUP, COURSE_STORE } from '../../services/config'
import { useCourseStore } from '../../store/useCourseStore'

const labels = { open: 'Waiting', acknowledged: 'Acknowledged', in_progress: 'In progress', resolved: 'Resolved' }
const tones = {
  safety: 'border-alert/40 bg-alert-soft text-alert',
  elevated: 'border-gold/40 bg-gold-soft text-gold-deep',
  normal: 'border-line bg-paper text-ink-2',
}
const time = (at: number) => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })

type Tab = 'floor' | 'sessions' | 'setup'

export function TAWorkspace({ onExit }: { onExit: () => void }) {
  const [tab, setTab] = useState<Tab>('floor')
  const taEmail = useCourseStore((s) => s.taEmail)
  const [client] = useState(createMockTAClient)
  const [data, setData] = useState<TASnapshot | null>(null)
  const [selected, setSelected] = useState('demo-session-1')
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState('active')
  const [offline, setOffline] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [unread, setUnread] = useState(3)
  const [notes, setNotes] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    void client
      .snapshot()
      .then(setData)
      .catch(() => setError('Could not load the preview.'))
  }, [client])
  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setNotice(''), 6000)
    return () => clearTimeout(timer)
  }, [notice])
  async function update(id: string, version: number, status: AlertStatus) {
    if (offline || busy) return
    setBusy(true)
    setError('')
    try {
      setData(await client.update(id, version, status, notes[id]))
      setNotice(`Request ${labels[status].toLowerCase()}.`)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Update failed.')
    } finally {
      setBusy(false)
    }
  }
  async function simulate() {
    if (offline || busy) return
    setBusy(true)
    try {
      const next = await client.simulate()
      const added = next.alerts.length - (data?.alerts.length ?? 0)
      setData(next)
      setUnread((n) => n + added)
      setNotice(
        added
          ? 'New request: Student 04 at Bench 05 needs a follow-up check.'
          : 'Student 04 already has an open request.',
      )
    } catch {
      setError('Could not simulate a request.')
    } finally {
      setBusy(false)
    }
  }
  async function toggleConnection() {
    if (!offline) {
      setOffline(true)
      return
    }
    try {
      setData(await client.snapshot())
      setOffline(false)
      setNotice('Reconnected to the simulated feed.')
    } catch {
      setError('Reconnection failed. Please try again.')
    }
  }
  if (!data)
    return (
      <main className="p-8" role="status">
        {error || 'Loading TA preview…'}
      </main>
    )
  const active = data.alerts.filter((a) => a.status !== 'resolved')
  const student = data.sessions.find((s) => s.id === selected)!
  const roster = data.sessions.filter((s) =>
    `${s.student} ${s.bench} ${s.step}`.toLowerCase().includes(search.toLowerCase()),
  )
  const alerts = sortAlerts(data.alerts).filter(
    (a) =>
      filter === 'all' ||
      (filter === 'resolved'
        ? a.status === 'resolved'
        : a.status !== 'resolved' && (filter === 'active' || a.severity === filter)),
  )
  return (
    <div className="min-h-dvh">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-line bg-paper-2/90 px-5 py-3">
        <div className="flex items-center gap-3">
          <span className="rounded-lg bg-ink p-2 text-gold">
            <FlaskConical size={22} />
          </span>
          <div>
            <p className="font-display text-xl font-semibold">AI Lab TA</p>
            <p className="eyebrow">Teaching assistant workspace</p>
          </div>
        </div>
        <div className="flex items-center gap-3">
          <span className="rounded-full border border-gold/40 bg-gold-soft px-3 py-1 font-mono text-xs text-gold-deep">
            SYNTHETIC PREVIEW
          </span>
          <span className="text-sm">{taEmail ?? 'Demo TA'}</span>
          <button className="icon-btn" onClick={onExit} aria-label={taEmail ? 'Sign out' : 'Exit TA preview'}>
            <LogOut size={18} />
          </button>
        </div>
      </header>
      <main className="mx-auto max-w-[1600px] space-y-5 p-4 md:p-7">
        <div className="flex gap-1 rounded-lg border border-line bg-paper p-1 w-fit" role="tablist" aria-label="TA workspace">
          {(
            [
              ['floor', 'Lab floor'],
              ['sessions', 'Lab sessions'],
              ['setup', 'Course setup'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              onClick={() => setTab(id)}
              className={`rounded-md px-3 py-1.5 text-sm font-medium ${tab === id ? 'bg-ink text-paper-2' : 'text-ink-2 hover:bg-paper-3'}`}
            >
              {label}
            </button>
          ))}
        </div>
        {tab === 'sessions' ? (
          <LabSessions />
        ) : tab === 'setup' ? (
          COURSE_STORE === 'browser' && !BROWSER_COURSE_SETUP ? (
            <div className="rounded-lg border border-line bg-paper px-5 py-4 text-sm text-ink-2" role="status">
              <p className="font-medium text-ink">Course setup is turned off on this computer.</p>
              <p className="mt-1">
                Courses here are saved in this browser, where anyone could change them. Ask the team for a build with the class server (VITE_COURSE_STORE=server), where only TAs can change courses.
              </p>
            </div>
          ) : (
            <CourseSetup />
          )
        ) : (
          <>
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <p className="eyebrow mb-2">ECE 20007 · Section 001 · Lab 1</p>
                <h1 className="font-display text-3xl md:text-4xl">A clear view of the lab.</h1>
                <p className="mt-2 text-sm text-ink-2">Follow student questions and bring help to the right bench.</p>
              </div>
              <p className="text-xs text-ink-muted">Snapshot updated {time(data.updatedAt)}</p>
            </div>
            <div className="rounded-lg border border-gold/30 bg-gold-soft px-4 py-3 text-sm text-gold-deep">
              All students and conversations below are fictional. Purdue SSO and live student updates are not connected.
              Refreshing resets this preview.
            </div>
            {offline && (
              <div
                role="alert"
                className="flex items-center gap-3 rounded-lg border border-alert/40 bg-alert-soft p-4 text-alert"
              >
                <WifiOff size={20} />
                <div>
                  <strong>Updates disconnected — simulation</strong>
                  <p className="text-sm">
                    Data may be stale. Last snapshot: {time(data.updatedAt)}. Reconnect to handle requests.
                  </p>
                </div>
              </div>
            )}
            <div className="grid gap-3 sm:grid-cols-3">
              {[
                {
                  label: 'Connected students',
                  value: data.sessions.filter((s) => s.activity === 'active').length,
                  icon: Users,
                },
                { label: 'Open interventions', value: active.length, icon: Bell },
                { label: 'Safety checks', value: active.filter((a) => a.severity === 'safety').length, icon: ShieldAlert },
              ].map(({ label, value, icon: Icon }) => (
                <div className="card flex items-center gap-4 p-5" key={label}>
                  <Icon size={22} className={label === 'Safety checks' ? 'text-alert' : 'text-gold-deep'} />
                  <div>
                    <p className="font-display text-3xl">{value}</p>
                    <p className="text-sm text-ink-muted">{label}</p>
                  </div>
                </div>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="eyebrow mr-2">Preview controls</span>
              <button className="chip" disabled={offline || busy} onClick={() => void simulate()}>
                Simulate help request
              </button>
              <button className="chip" disabled={busy} onClick={() => void toggleConnection()}>
                {offline ? 'Reconnect' : 'Simulate disconnect'}
              </button>
            </div>
            <div role="status" aria-live="polite" className="text-sm text-scope-deep">
              {notice}
            </div>
            {error && (
              <p role="alert" className="text-sm text-alert">
                {error}
              </p>
            )}
            <div className="grid items-start gap-5 xl:grid-cols-[1fr_1.15fr]">
              <section className="card overflow-hidden" aria-labelledby="roster-title">
                <div className="border-b border-line p-5">
                  <h2 id="roster-title" className="font-display text-xl">
                    Student progress
                  </h2>
                  <p className="mt-1 text-xs text-ink-muted">
                    Selected steps and reported outcomes; not verified completion.
                  </p>
                  <label className="mt-4 block text-xs font-medium" htmlFor="student-search">
                    Find a student, bench, or step
                  </label>
                  <input
                    id="student-search"
                    className="field field-text mt-1"
                    placeholder="Search this section…"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                  />
                </div>
                <div className="divide-y divide-line">
                  {roster.map((s) => (
                    <button
                      key={s.id}
                      onClick={() => setSelected(s.id)}
                      aria-pressed={selected === s.id}
                      className={`flex w-full items-start justify-between gap-3 border-l-4 p-4 text-left transition-colors hover:bg-gold-soft/50 ${selected === s.id ? 'border-l-gold bg-gold-soft/50' : 'border-l-transparent'}`}
                    >
                      <div>
                        <p className="font-medium">
                          {s.student} <span className="ml-2 font-mono text-xs text-ink-muted">{s.bench}</span>
                        </p>
                        <p className="mt-1 text-sm text-ink-2">{s.step}</p>
                        <p className="mt-1 text-xs text-ink-muted">{s.outcome}</p>
                      </div>
                      <div className="text-right text-xs">
                        <span className={s.activity === 'active' ? 'text-scope-deep' : 'text-ink-muted'}>
                          {s.activity === 'active' ? 'Active' : s.activity === 'offline' ? 'Offline' : 'Not started'}
                        </span>
                        <p className="mt-2 text-ink-muted">{s.lastActivity ? time(s.lastActivity) : 'No activity'}</p>
                      </div>
                    </button>
                  ))}
                  {!roster.length && <p className="p-5 text-sm text-ink-muted">No students match your search.</p>}
                </div>
              </section>
              <section className="card p-5" aria-labelledby="queue-title">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 id="queue-title" className="font-display text-xl">
                    Intervention queue
                  </h2>
                  <button className="chip" onClick={() => setUnread(0)} aria-label={`Mark ${unread} notifications as read`}>
                    <Bell size={14} />
                    {unread} unread
                  </button>
                </div>
                <label htmlFor="alert-filter" className="mt-4 block text-xs font-medium">
                  Show requests
                </label>
                <select id="alert-filter" className="field mt-1" value={filter} onChange={(e) => setFilter(e.target.value)}>
                  <option value="active">Open interventions</option>
                  <option value="all">All requests</option>
                  <option value="safety">Safety checks</option>
                  <option value="elevated">AI escalations</option>
                  <option value="resolved">Resolved</option>
                </select>
                <div className="mt-4 space-y-3">
                  {alerts.map((a) => {
                    const s = data.sessions.find((s) => s.id === a.sessionId)!
                    return (
                      <article
                        key={a.id}
                        className={`rounded-xl border p-4 ${a.status === 'resolved' ? 'border-scope-line bg-scope-soft' : tones[a.severity]}`}
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div>
                            <p className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide">
                              {a.severity === 'safety' && <ShieldAlert size={15} />}
                              {a.severity === 'safety'
                                ? 'Safety · highest priority'
                                : a.severity === 'elevated'
                                  ? 'AI escalation'
                                  : 'Student request'}
                            </p>
                            <h3 className="mt-2 font-medium text-ink">{a.reason}</h3>
                          </div>
                          <span className="text-xs">{labels[a.status]}</span>
                        </div>
                        <button
                          onClick={() => setSelected(s.id)}
                          className="mt-2 text-sm text-ink underline underline-offset-4"
                        >
                          {s.student} · {s.bench}
                        </button>
                        <p className="mt-1 text-xs text-ink-muted">
                          Requested {time(a.createdAt)} · {a.owner ?? 'Unassigned'}
                        </p>
                        {a.status === 'resolved' ? (
                          <p className="mt-3 flex items-start gap-2 text-sm text-scope-deep">
                            <CheckCircle2 size={16} className="shrink-0" />
                            {a.note}
                          </p>
                        ) : (
                          <div className="mt-3 flex flex-wrap gap-2">
                            {a.status === 'open' && (
                              <button
                                className="chip"
                                disabled={offline || busy}
                                onClick={() => void update(a.id, a.version, 'acknowledged')}
                              >
                                Acknowledge
                              </button>
                            )}
                            {a.status !== 'in_progress' && (
                              <button
                                className="chip"
                                disabled={offline || busy}
                                onClick={() => void update(a.id, a.version, 'in_progress')}
                              >
                                Claim & help
                              </button>
                            )}
                            {a.status === 'in_progress' && (
                              <>
                                <label className="w-full text-xs text-ink" htmlFor={`note-${a.id}`}>
                                  Resolution note (required)
                                </label>
                                <textarea
                                  id={`note-${a.id}`}
                                  className="field field-text"
                                  value={notes[a.id] ?? ''}
                                  onChange={(e) => setNotes({ ...notes, [a.id]: e.target.value })}
                                  placeholder="What did you check or help resolve?"
                                />
                                <button
                                  className="chip"
                                  disabled={offline || busy || !notes[a.id]?.trim()}
                                  onClick={() => void update(a.id, a.version, 'resolved')}
                                >
                                  Resolve intervention
                                </button>
                              </>
                            )}
                          </div>
                        )}
                      </article>
                    )
                  })}
                  {!alerts.length && <p className="py-6 text-center text-sm text-ink-muted">No requests in this view.</p>}
                </div>
              </section>
            </div>
            <section className="card p-5 md:p-6" aria-labelledby="conversation-title">
              <div className="flex flex-wrap justify-between gap-3">
                <div>
                  <p className="eyebrow">Submitted prompts · read only</p>
                  <h2 id="conversation-title" className="mt-1 font-display text-2xl">
                    {student.student} <span className="text-ink-muted">/ {student.bench}</span>
                  </h2>
                  <p className="mt-1 text-sm text-ink-2">
                    {student.step} · {student.measurements}
                  </p>
                </div>
                <p className="text-xs text-ink-muted">{student.outcome}</p>
              </div>
              <div className="mt-5 grid gap-3 md:grid-cols-2">
                {student.messages.map((m, i) => (
                  <article
                    key={`${student.id}-${i}`}
                    className={`rounded-xl border p-4 ${m.author === 'student' ? 'border-gold/30 bg-gold-soft/50' : 'border-scope-line bg-scope-soft/50'}`}
                  >
                    <p className="eyebrow">
                      {m.author === 'student' ? 'Student prompt' : 'AI assistant response'} · {time(m.at)}
                    </p>
                    <p className="mt-3 whitespace-pre-wrap text-sm leading-6">{m.text}</p>
                  </article>
                ))}
                {!student.messages.length && (
                  <p className="text-sm text-ink-muted">This student has not submitted a prompt.</p>
                )}
              </div>
            </section>
          </>
        )}
      </main>
    </div>
  )
}

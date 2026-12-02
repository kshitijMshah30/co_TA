/**
 * Student dashboard: what happened across sessions, what the TA is allowed to
 * remember, and shortcuts to the bench tools.
 */
import { CircleCheck, CircleX, CircleDashed, Play, Download, Trash2, MessagesSquare, CircuitBoard, Magnet, Cpu, Pin, History, Sparkles, Library } from 'lucide-react'
import { useShallow } from 'zustand/shallow'
import { useSessionStore, selectStats } from '../store/useSessionStore'
import { useActiveCourse, useTools } from '../courses/useCourse'
import { findModule, findCourse } from '../data/labCatalog'
import { toPriorSessions } from '../lib/contextAssembly'
import { downloadJson } from '../lib/download'
import { PinImageButton } from './PinnedImagePanel'
import type { ArchivedSession } from '../types/api'

function when(ts: number) {
  return new Date(ts).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
}

function pct(n: number | null) {
  return n === null ? '—' : `${Math.round(n * 100)}%`
}

function Outcome({ solved }: { solved: boolean | null }) {
  if (solved === true)
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-scope-line bg-scope-soft px-2 py-0.5 text-[11.5px] font-medium text-scope-deep">
        <CircleCheck size={12} aria-hidden="true" /> Solved
      </span>
    )
  if (solved === false)
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-alert/30 bg-alert-soft px-2 py-0.5 text-[11.5px] font-medium text-alert">
        <CircleX size={12} aria-hidden="true" /> Not yet
      </span>
    )
  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-line bg-paper px-2 py-0.5 text-[11.5px] font-medium text-ink-muted">
      <CircleDashed size={12} aria-hidden="true" /> No outcome
    </span>
  )
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="card flex flex-col gap-1 px-4 py-3">
      <span className="eyebrow">{label}</span>
      <span className="font-display text-[28px] font-medium leading-none text-ink tabular-nums">{value}</span>
      {hint && <span className="text-[12px] text-ink-muted">{hint}</span>}
    </div>
  )
}

export function Dashboard() {
  const stats = useSessionStore(useShallow(selectStats))
  const archive = useSessionStore((s) => s.archive)
  const messages = useSessionStore((s) => s.messages)
  const context = useSessionStore((s) => s.context)
  const feedback = useSessionStore((s) => s.feedback)
  const startedAt = useSessionStore((s) => s.sessionStartedAt)
  const studentId = useSessionStore((s) => s.studentId)
  const setView = useSessionStore((s) => s.setView)
  const resetSession = useSessionStore((s) => s.resetSession)
  const resume = useSessionStore((s) => s.resumeArchived)
  const remove = useSessionStore((s) => s.deleteArchived)
  const clearArchive = useSessionStore((s) => s.clearArchive)
  const exportArchived = useSessionStore((s) => s.exportArchived)
  const includePrior = useSessionStore((s) => s.includePriorContext)
  const setIncludePrior = useSessionStore((s) => s.setIncludePriorContext)
  const pinned = useSessionStore((s) => s.pinnedImage)
  const isStreaming = useSessionStore((s) => s.isStreaming)
  const tools = useTools()

  const course = findCourse(context.courseId)
  const board = useActiveCourse()?.board ?? null
  const mod = findModule(context.courseId, context.labModuleId)
  const currentTurns = messages.filter((m) => m.role === 'student').length
  const opening = messages.find((m) => m.role === 'student')
  const priors = toPriorSessions(archive, context.courseId)
  const sorted = [...archive].sort((a, b) => b.endedAt - a.endedAt)

  const onDelete = (a: ArchivedSession) => {
    if (window.confirm('Delete this session from your history? The TA will no longer see it.')) remove(a.sessionId)
  }
  const onExport = (a: ArchivedSession) => {
    const json = exportArchived(a.sessionId)
    if (json) downloadJson(json, `ai-ta-session-${new Date(a.endedAt).toISOString().slice(0, 10)}-${a.sessionId.slice(-6)}.json`)
  }

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-6 px-4 py-6 md:px-6 md:py-8">
        <header className="anim-rise flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="eyebrow mb-2">Dashboard</p>
            <h1 className="font-display text-[30px] font-medium leading-[1.1] tracking-[-0.01em] text-ink md:text-[36px]">Your bench</h1>
            <p className="mt-2 text-[13.5px] text-ink-2">
              {course?.code} · {mod?.label} · <span className="font-mono text-[12px] text-ink-muted">{studentId.slice(-8)}</span>
            </p>
          </div>
          <button type="button" className="chip" onClick={() => setView('chat')}>
            <MessagesSquare size={14} aria-hidden="true" /> Back to chat
          </button>
        </header>

        <section className="anim-rise-2 grid grid-cols-2 gap-3 md:grid-cols-4" aria-label="Summary">
          <Stat label="Sessions" value={String(stats.sessions)} hint={archive.length ? `${archive.length} finished` : 'including this one'} />
          <Stat label="Solved" value={pct(stats.solvedRate)} hint="of sessions with an outcome" />
          <Stat label="Helpful hints" value={pct(stats.helpfulRate)} hint="of hints you rated" />
          <Stat label="Turns now" value={String(stats.turnsThisSession)} hint="questions this session" />
        </section>

        <div className="grid gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
          <div className="flex flex-col gap-6">
            {/* Current session */}
            <section className="anim-rise-2 card flex flex-col gap-3 p-5" aria-labelledby="current">
              <div className="flex flex-wrap items-center gap-2">
                <h2 id="current" className="font-display text-[17px] font-semibold text-ink">
                  Current session
                </h2>
                <Outcome solved={feedback.solved} />
                <span className="ml-auto font-mono text-[11.5px] text-ink-muted">started {when(startedAt)}</span>
              </div>
              {opening ? (
                <p className="text-[14px] leading-6 text-ink-2">
                  <span className="text-ink-muted">Opened with </span>“{opening.content.length > 180 ? `${opening.content.slice(0, 179)}…` : opening.content}”
                </p>
              ) : (
                <p className="text-[14px] text-ink-2">Nothing asked yet. Describe what you see on the bench and the TA will start with questions.</p>
              )}
              <div className="flex flex-wrap items-center gap-2 text-[12.5px] text-ink-muted">
                <span>{currentTurns} turn{currentTurns === 1 ? '' : 's'}</span>
                {pinned && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="inline-flex items-center gap-1">
                      <Pin size={12} aria-hidden="true" /> {pinned.name}
                    </span>
                  </>
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                <button type="button" className="chip" onClick={() => setView('chat')}>
                  <Play size={14} aria-hidden="true" /> Continue
                </button>
                <button
                  type="button"
                  className="chip"
                  disabled={isStreaming}
                  onClick={() => {
                    if (currentTurns === 0 || window.confirm('Start a new session? This conversation moves to history.')) resetSession()
                  }}
                >
                  <History size={14} aria-hidden="true" /> Finish and start new
                </button>
              </div>
            </section>

            {/* History */}
            <section className="anim-rise-3 flex flex-col gap-3" aria-labelledby="history">
              <div className="flex items-center justify-between">
                <h2 id="history" className="font-display text-[17px] font-semibold text-ink">
                  Previous sessions
                </h2>
                {archive.length > 0 && (
                  <button
                    type="button"
                    className="text-[12.5px] font-medium text-ink-muted hover:text-alert"
                    onClick={() => window.confirm('Delete all previous sessions? This cannot be undone.') && clearArchive()}
                  >
                    Clear all
                  </button>
                )}
              </div>
              {sorted.length === 0 ? (
                <p className="card px-5 py-6 text-center text-[13.5px] text-ink-muted">
                  Finished sessions land here when you press <span className="font-medium text-ink-2">New session</span>. Each one becomes a short memory the TA can use next time.
                </p>
              ) : (
                <ol className="flex flex-col gap-2">
                  {sorted.map((a) => {
                    const lab = findModule(a.context.courseId, a.context.labModuleId)
                    const first = a.messages.find((m) => m.role === 'student')
                    return (
                      <li key={a.sessionId} className="card flex flex-col gap-2 px-4 py-3">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-[13.5px] font-medium text-ink">{lab?.label ?? 'A lab you removed'}</span>
                          <Outcome solved={a.solved} />
                          <span className="ml-auto font-mono text-[11.5px] text-ink-muted">{when(a.endedAt)}</span>
                        </div>
                        {first && <p className="text-[13px] leading-5 text-ink-2">“{first.content.length > 160 ? `${first.content.slice(0, 159)}…` : first.content}”</p>}
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-ink-muted">
                          <span>
                            {a.turns} turn{a.turns === 1 ? '' : 's'}
                          </span>
                          {a.helpfulVotes > 0 && <span>{a.helpfulVotes} helpful</span>}
                          {a.pinnedImageName && (
                            <span className="inline-flex items-center gap-1">
                              <Pin size={11} aria-hidden="true" /> {a.pinnedImageName}
                            </span>
                          )}
                          <div className="ml-auto flex items-center gap-1">
                            <button type="button" className="chip h-7 px-2.5 text-[12px]" onClick={() => resume(a.sessionId)} disabled={isStreaming} title="Reopen this conversation">
                              <Play size={12} aria-hidden="true" /> Resume
                            </button>
                            <button type="button" className="icon-btn h-7 w-7" onClick={() => onExport(a)} aria-label="Export this session as JSON">
                              <Download size={13} aria-hidden="true" />
                            </button>
                            <button type="button" className="icon-btn h-7 w-7 hover:text-alert" onClick={() => onDelete(a)} aria-label="Delete this session">
                              <Trash2 size={13} aria-hidden="true" />
                            </button>
                          </div>
                        </div>
                      </li>
                    )
                  })}
                </ol>
              )}
            </section>
          </div>

          <div className="flex flex-col gap-6">
            {/* Model context */}
            {tools.memory && (
              <section className="anim-rise-2 card flex flex-col gap-3 p-5" aria-labelledby="memory-h">
                <h2 id="memory-h" className="flex items-center gap-2 font-display text-[17px] font-semibold text-ink">
                  <Sparkles size={16} className="text-gold-deep" aria-hidden="true" /> What the TA remembers
                </h2>
                <label className="flex cursor-pointer items-start gap-3">
                  <span className="relative mt-0.5 inline-flex shrink-0">
                    <input type="checkbox" className="peer sr-only" checked={includePrior} onChange={(e) => setIncludePrior(e.target.checked)} />
                    <span className="switch" aria-hidden="true" />
                  </span>
                  <span className="text-[13.5px] leading-5 text-ink-2">
                    Send summaries of my previous {course?.code} sessions with each question
                    <span className="block text-[12px] text-ink-muted">Up to the last three. Nothing is sent when this is off.</span>
                  </span>
                </label>
                {priors.length > 0 ? (
                  <ol className={`flex flex-col gap-2 ${includePrior ? '' : 'opacity-50'}`} aria-label="Summaries the TA will see">
                    {priors.map((p) => (
                      <li key={p.sessionId} className="rounded-lg border border-line bg-paper px-3 py-2 text-[12.5px] leading-5 text-ink-2">
                        {p.summary}
                      </li>
                    ))}
                  </ol>
                ) : (
                  <p className="text-[12.5px] text-ink-muted">No finished sessions for {course?.code} yet.</p>
                )}
              </section>
            )}

            {/* Tools */}
            <section className="anim-rise-3 card flex flex-col gap-3 p-5" aria-labelledby="tools">
              <h2 id="tools" className="font-display text-[17px] font-semibold text-ink">
                Bench tools
              </h2>
              {tools.resistor && (
                <button type="button" className="flex items-center gap-3 rounded-lg border border-line bg-paper px-3 py-2.5 text-left transition-colors hover:border-gold hover:bg-gold-soft" onClick={() => setView('resistor')}>
                  <CircuitBoard size={18} className="shrink-0 text-gold-deep" aria-hidden="true" />
                  <span>
                    <span className="block text-[13.5px] font-medium text-ink">Resistor color code</span>
                    <span className="block text-[12px] text-ink-muted">Bands to ohms, ohms to bands</span>
                  </span>
                </button>
              )}
              {tools.capInductor && (
                <button type="button" className="flex items-center gap-3 rounded-lg border border-line bg-paper px-3 py-2.5 text-left transition-colors hover:border-gold hover:bg-gold-soft" onClick={() => setView('capInductor')}>
                  <Magnet size={18} className="shrink-0 text-gold-deep" aria-hidden="true" />
                  <span>
                    <span className="block text-[13.5px] font-medium text-ink">Capacitor &amp; inductor codes</span>
                    <span className="block text-[12px] text-ink-muted">104 to 100 nF, inductor bands to µH, and back</span>
                  </span>
                </button>
              )}
              {tools.board && (
                <button type="button" className="flex items-center gap-3 rounded-lg border border-line bg-paper px-3 py-2.5 text-left transition-colors hover:border-gold hover:bg-gold-soft" onClick={() => setView('board')}>
                  <Cpu size={18} className="shrink-0 text-gold-deep" aria-hidden="true" />
                  <span>
                    <span className="block text-[13.5px] font-medium text-ink">Microcontroller pinout</span>
                    <span className="block text-[12px] text-ink-muted">{board ? `${board.name}: find a pin, read before wiring` : 'Your TA hasn’t added the board yet'}</span>
                  </span>
                </button>
              )}
              <button type="button" className="flex items-center gap-3 rounded-lg border border-line bg-paper px-3 py-2.5 text-left transition-colors hover:border-gold hover:bg-gold-soft" onClick={() => setView('labs')}>
                <Library size={18} className="shrink-0 text-gold-deep" aria-hidden="true" />
                <span>
                  <span className="block text-[13.5px] font-medium text-ink">Lab library</span>
                  <span className="block text-[12px] text-ink-muted">See your course’s labs and switch</span>
                </span>
              </button>
              {tools.benchPhoto && (
                <div className="flex items-center gap-3 rounded-lg border border-line bg-paper px-3 py-2.5">
                  {pinned ? (
                    <img src={pinned.dataUrl} alt="" className="h-10 w-14 shrink-0 rounded-md border border-line object-cover" />
                  ) : (
                    <Pin size={18} className="shrink-0 text-gold-deep" aria-hidden="true" />
                  )}
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13.5px] font-medium text-ink">{pinned ? pinned.name : 'Pin a bench photo'}</span>
                    <span className="block text-[12px] text-ink-muted">{pinned ? `${pinned.annotations.length} regions marked` : 'Stays on screen, TA can mark it'}</span>
                  </span>
                  <PinImageButton className="chip h-7 px-2.5 text-[12px]" title={pinned ? 'Replace the pinned photo' : 'Pin a photo'}>
                    {pinned ? 'Replace' : 'Pin'}
                  </PinImageButton>
                </div>
              )}
            </section>
          </div>
        </div>
      </div>
    </div>
  )
}

import { useEffect } from 'react'
import { X, Download, RotateCcw, CircleCheck, CircleX, FlaskConical, Check, History, Pin, Hand, FileText } from 'lucide-react'
import { findCourse, findModule, findStation, getStudentCourseIds, getStudentCourses, type LabModule } from '../data/labCatalog'
import { useSessionStore } from '../store/useSessionStore'
import { useAuthStore } from '../store/useAuthStore'
import { JoinCourse } from './JoinCourse'
import { useCatalog, useTools } from '../courses/useCourse'
import { toPriorSessions } from '../lib/contextAssembly'
import { openManualOrExplain } from '../lib/labFiles'
import { PinImageButton } from './PinnedImagePanel'
import { MeasurementsTray } from './MeasurementsTray'
import { LabSpecs, UploadedTag } from './LabSpecs'
import { downloadJson } from '../lib/download'
import { BACKEND_READS_PHOTOS } from '../services/aiClient'

function moduleOption(m: LabModule) {
  return (
    <option key={m.id} value={m.id}>
      {m.label}
    </option>
  )
}

interface Props {
  open: boolean
  collapsed: boolean
  onClose: () => void
}

export function Sidebar({ open, collapsed, onClose }: Props) {
  const context = useSessionStore((s) => s.context)
  const setContext = useSessionStore((s) => s.setContext)
  const feedback = useSessionStore((s) => s.feedback)
  const setSolved = useSessionStore((s) => s.setSolved)
  const notice = useSessionStore((s) => s.feedbackNotice)
  const clearNotice = useSessionStore((s) => s.clearFeedbackNotice)
  const messageCount = useSessionStore((s) => s.messages.length)
  const resetSession = useSessionStore((s) => s.resetSession)
  const exportSession = useSessionStore((s) => s.exportSession)
  const isStreaming = useSessionStore((s) => s.isStreaming)
  const pinned = useSessionStore((s) => s.pinnedImage)
  const unpin = useSessionStore((s) => s.unpinImage)
  const setView = useSessionStore((s) => s.setView)
  const setPinnedPanelOpen = useSessionStore((s) => s.setPinnedPanelOpen)
  const includePrior = useSessionStore((s) => s.includePriorContext)
  const setIncludePrior = useSessionStore((s) => s.setIncludePriorContext)
  const archive = useSessionStore((s) => s.archive)
  const setLabStep = useSessionStore((s) => s.setLabStep)
  const requestTA = useSessionStore((s) => s.requestTA)
  const taRequested = useSessionStore((s) => s.taRequest !== null)
  // The catalog mirrors the TA's course setup; subscribing re-renders when a lab is added or renamed.
  useCatalog()
  const tools = useTools()
  // Re-render when the student joins a course; their courses live in the catalog module.
  useAuthStore((s) => s.user)
  const signedIn = getStudentCourseIds() !== null
  const choices = getStudentCourses()

  const course = findCourse(context.courseId)
  const mod = findModule(context.courseId, context.labModuleId)
  const station = findStation(context.courseId, context.labModuleId, context.stationId)
  const priorCount = toPriorSessions(archive, context.courseId).length
  const builtInLabs = course?.modules.filter((m) => !m.upload) ?? []
  const uploadedLabs = course?.modules.filter((m) => m.upload) ?? []

  // Confirmation fades after a moment so the panel never accumulates stale status.
  useEffect(() => {
    if (!notice) return
    const t = setTimeout(clearNotice, 2600)
    return () => clearTimeout(t)
  }, [notice, clearNotice])

  const download = () => downloadJson(exportSession(), `ai-ta-session-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.json`)

  const reset = () => {
    if (messageCount === 0 || window.confirm('Start a new session? This conversation moves to your dashboard history.')) resetSession()
  }

  return (
    <>
      {/* Mobile scrim */}
      <div
        className={`fixed inset-0 z-30 bg-ink/40 transition-opacity lg:hidden ${open ? 'opacity-100' : 'pointer-events-none opacity-0'}`}
        onClick={onClose}
        aria-hidden="true"
      />
      <aside
        id="sidebar"
        aria-label="Lab context"
        className={`fixed inset-y-0 left-0 z-40 flex w-[320px] max-w-[88vw] flex-col border-r border-line bg-paper-2 transition-[transform,width,border-color] duration-300 lg:static lg:z-auto lg:translate-x-0 ${
          open ? 'translate-x-0' : '-translate-x-full'
        } ${collapsed ? 'lg:w-0 lg:overflow-hidden lg:border-r-0' : 'lg:w-[320px]'}`}
        inert={collapsed && !open ? true : undefined}
      >
        <div className="flex w-[320px] max-w-[88vw] items-center justify-between border-b border-line px-5 py-4 lg:max-w-none">
          <div className="flex items-center gap-2">
            <FlaskConical size={16} className="text-gold-deep" aria-hidden="true" />
            <span className="font-display text-[15px] font-semibold">Lab context</span>
          </div>
          <button type="button" className="icon-btn lg:hidden" onClick={onClose} aria-label="Close sidebar">
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        <div className="flex w-[320px] max-w-[88vw] min-h-0 flex-1 flex-col gap-6 overflow-y-auto px-5 py-5 lg:max-w-none">
          {/* Selectors */}
          <div className="flex flex-col gap-3">
            {signedIn && choices.length <= 1 ? (
              // One course: nothing to switch between yet.
              <div className="flex flex-col gap-1">
                <span className="eyebrow">Course</span>
                <p className="text-[13.5px] text-ink">
                  <span className="font-medium">{course?.code}</span>
                  {course?.title ? <span className="text-ink-2"> · {course.title}</span> : null}
                </p>
              </div>
            ) : (
              <label className="flex flex-col gap-1">
                <span className="eyebrow">Course</span>
                <select className="field" value={context.courseId} onChange={(e) => setContext({ courseId: e.target.value })} disabled={isStreaming}>
                  {choices.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.code}
                      {c.title ? ` · ${c.title}` : ''}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {signedIn && <JoinCourse disabled={isStreaming} />}
            <div className="flex flex-col gap-1">
              <label htmlFor="lab-module" className="eyebrow">
                Lab module
              </label>
              <select id="lab-module" className="field" value={context.labModuleId} onChange={(e) => setContext({ labModuleId: e.target.value })} disabled={isStreaming}>
                {uploadedLabs.length > 0 ? (
                  <>
                    <optgroup label={`${course?.code ?? 'Course'} labs`}>{builtInLabs.map(moduleOption)}</optgroup>
                    <optgroup label="Added by your TA">{uploadedLabs.map(moduleOption)}</optgroup>
                  </>
                ) : (
                  builtInLabs.map(moduleOption)
                )}
              </select>
            </div>
            <label className="flex flex-col gap-1">
              <span className="eyebrow">Current step</span>
              <select className="field" value={context.labStep} onChange={(e) => setLabStep(e.target.value)} disabled={isStreaming} title="Sent as lab_step so the TA searches the right part of the manual">
                <option value="">Not sure (let the TA infer)</option>
                {mod?.steps.map((st, i) => (
                  <option key={st.id} value={st.id}>
                    {i + 1}. {st.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1">
              <span className="eyebrow">Bench station</span>
              <select className="field" value={context.stationId} onChange={(e) => setContext({ stationId: e.target.value })} disabled={isStreaming}>
                {mod?.stations.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label}
                  </option>
                ))}
              </select>
            </label>
            {isStreaming && <p className="text-[12px] text-ink-muted">Context locks while the TA is answering.</p>}
          </div>

          {/* Bench photo */}
          {tools.benchPhoto && (
            <section className="flex flex-col gap-2" aria-labelledby="bench-photo">
              <h2 id="bench-photo" className="eyebrow">
                Bench photo
              </h2>
              {pinned ? (
                <div className="flex items-center gap-3 rounded-lg border border-line bg-paper p-2">
                  <button
                    type="button"
                    className="shrink-0 overflow-hidden rounded-md border border-line"
                    onClick={() => {
                      setView('chat')
                      setPinnedPanelOpen(true)
                      onClose()
                    }}
                    aria-label="Show the pinned photo"
                  >
                    <img src={pinned.dataUrl} alt="" className="h-12 w-16 object-cover" />
                  </button>
                  <div className="min-w-0 flex-1 leading-tight">
                    <p className="truncate text-[13px] font-medium text-ink">{pinned.name}</p>
                    <p className="text-[12px] text-ink-muted">
                      {pinned.annotations.length > 0 ? `${pinned.annotations.length} regions marked` : BACKEND_READS_PHOTOS ? 'Not analyzed yet' : 'Pinned for you'}
                    </p>
                  </div>
                  <button type="button" className="icon-btn h-8 w-8" onClick={unpin} aria-label="Unpin photo" title="Unpin">
                    <X size={15} aria-hidden="true" />
                  </button>
                </div>
              ) : (
                <div className="flex flex-col gap-2">
                  <p className="text-[13px] leading-5 text-ink-2">{BACKEND_READS_PHOTOS ? 'Pin a photo of your breadboard. It stays on screen and the TA can mark parts and things to check.' : 'Pin a photo of your breadboard. It stays on screen so you can check your wiring against it.'}</p>
                  <PinImageButton className="chip w-fit">
                    <Pin size={14} aria-hidden="true" /> Pin a photo
                  </PinImageButton>
                </div>
              )}
            </section>
          )}

          {/* Readings */}
          {tools.measurements && <MeasurementsTray />}

          {/* Memory across sessions */}
          {tools.memory && (
            <section className="flex flex-col gap-2" aria-labelledby="memory">
              <h2 id="memory" className="eyebrow">
                Memory
              </h2>
              <label className="flex cursor-pointer items-start gap-3">
                <span className="relative mt-0.5 inline-flex shrink-0">
                  <input type="checkbox" className="peer sr-only" checked={includePrior} onChange={(e) => setIncludePrior(e.target.checked)} />
                  <span className="switch" aria-hidden="true" />
                </span>
                <span className="text-[13px] leading-5 text-ink-2">
                  Let the TA see my previous sessions
                  <span className="block text-[12px] text-ink-muted">
                    {priorCount > 0
                      ? `${priorCount} summar${priorCount === 1 ? 'y' : 'ies'} from ${course?.code} go with each question.`
                      : `Nothing to share yet for ${course?.code}.`}
                  </span>
                </span>
              </label>
              <button type="button" className="inline-flex w-fit items-center gap-1.5 text-[12.5px] font-medium text-scope-deep hover:underline" onClick={() => { setView('dashboard'); onClose() }}>
                <History size={13} aria-hidden="true" /> Open dashboard
              </button>
            </section>
          )}

          {/* Lab specs */}
          {mod && (
            <LabSpecs
              id="lab-specs"
              mod={mod}
              equipment={station?.equipment ?? []}
              equipmentTitle={`${station?.label ?? 'Bench'} equipment`}
              badge={mod.upload ? <UploadedTag /> : undefined}
            >
              {mod.upload && (
                <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1">
                  {mod.upload.manual && (
                    <button
                      type="button"
                      className="inline-flex items-center gap-1.5 text-[12.5px] font-medium text-scope-deep hover:underline"
                      onClick={() => void openManualOrExplain(mod.id, mod.upload?.manual?.type ?? '')}
                    >
                      <FileText size={13} aria-hidden="true" /> Open manual
                    </button>
                  )}
                </div>
              )}
            </LabSpecs>
          )}
        </div>

        {/* Session feedback + actions */}
        <div className="flex w-[320px] max-w-[88vw] flex-col gap-3 border-t border-line px-5 py-4 lg:max-w-none">
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 flex w-full items-center justify-between">
              <span className="eyebrow">Did this help you solve it?</span>
              <span className="inline-flex items-center gap-1 text-[11.5px] font-medium text-scope-deep" role="status" aria-live="polite">
                {notice && (
                  <>
                    <Check size={12} aria-hidden="true" /> {notice.text}
                  </>
                )}
              </span>
            </legend>
            <div className="grid grid-cols-2 gap-2" role="group">
              <button
                type="button"
                aria-pressed={feedback.solved === true}
                onClick={() => setSolved(feedback.solved === true ? null : true)}
                disabled={messageCount === 0}
                className={`chip justify-center ${feedback.solved === true ? 'border-scope-line bg-scope-soft text-scope-deep' : ''}`}
                title="Records the outcome and the TA wraps up"
              >
                <CircleCheck size={14} aria-hidden="true" /> Yes, solved
              </button>
              <button
                type="button"
                aria-pressed={feedback.solved === false}
                onClick={() => setSolved(feedback.solved === false ? null : false)}
                disabled={messageCount === 0}
                className={`chip justify-center ${feedback.solved === false ? 'border-alert/30 bg-alert-soft text-alert' : ''}`}
                title="Records the outcome and the TA asks what to check next"
              >
                <CircleX size={14} aria-hidden="true" /> Not yet
              </button>
            </div>
          </fieldset>
          <button
            type="button"
            className={`chip justify-center ${taRequested ? 'border-gold bg-gold-soft text-gold-deep' : ''}`}
            onClick={() => requestTA('student')}
            disabled={taRequested}
            title="Flags this session so the lab TA can find your bench and see what you have tried"
          >
            <Hand size={14} aria-hidden="true" /> {taRequested ? 'TA requested' : 'Ask a TA'}
          </button>
          <div className="grid grid-cols-2 gap-2">
            <button type="button" className="chip justify-center" onClick={download} disabled={messageCount === 0}>
              <Download size={14} aria-hidden="true" /> Export JSON
            </button>
            <button type="button" className="chip justify-center" onClick={reset}>
              <RotateCcw size={14} aria-hidden="true" /> New session
            </button>
          </div>
        </div>
      </aside>
    </>
  )
}

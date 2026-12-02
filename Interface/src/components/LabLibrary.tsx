/**
 * Labs view (students): the labs in the student's course, the one in use, and a way to switch.
 * The course's TA adds and edits labs in the TA workspace (Course setup), so there is no upload here.
 */
import { ArrowRight, Check, FileText, MessagesSquare } from 'lucide-react'
import { getStudentCourses, type Course, type LabModule } from '../data/labCatalog'
import { useSessionStore } from '../store/useSessionStore'
import { useCatalog } from '../courses/useCourse'
import { openManualOrExplain } from '../lib/labFiles'
import { UploadedTag } from './LabSpecs'

export function LabLibrary() {
  useCatalog()
  const setView = useSessionStore((s) => s.setView)
  const courses = getStudentCourses()

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-6 px-4 py-6 md:px-6 md:py-8">
        <header className="anim-rise flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="eyebrow mb-2">Labs</p>
            <h1 className="font-display text-[30px] font-medium leading-[1.1] tracking-[-0.01em] text-ink md:text-[36px]">Lab library</h1>
            <p className="mt-2 max-w-xl text-[13.5px] text-ink-2">
              Pick the lab you’re working on so the TA looks at the right manual and steps. Your course’s TA sets up the labs listed here.
            </p>
          </div>
          <button type="button" className="chip" onClick={() => setView('chat')}>
            <MessagesSquare size={14} aria-hidden="true" /> Back to chat
          </button>
        </header>

        <div className="flex flex-col gap-6">
          {courses.map((course) => (
            <section key={course.id} className="anim-rise-2 flex flex-col gap-3" aria-labelledby={`course-${course.id}`}>
              <div className="flex items-baseline justify-between gap-3">
                <h2 id={`course-${course.id}`} className="font-display text-[17px] font-semibold text-ink">
                  {course.code}
                  {course.title ? ` · ${course.title}` : ''}
                </h2>
                <span className="shrink-0 font-mono text-[11.5px] text-ink-muted">
                  {course.modules.length} lab{course.modules.length === 1 ? '' : 's'}
                </span>
              </div>
              <ol className="flex flex-col gap-2">
                {course.modules.map((m) => (
                  <LabCard key={m.id} mod={m} course={course} />
                ))}
              </ol>
            </section>
          ))}
        </div>
      </div>
    </div>
  )
}

function LabCard({ mod, course }: { mod: LabModule; course: Course }) {
  const context = useSessionStore((s) => s.context)
  const setContext = useSessionStore((s) => s.setContext)
  const setView = useSessionStore((s) => s.setView)
  const isStreaming = useSessionStore((s) => s.isStreaming)
  const current = context.courseId === course.id && context.labModuleId === mod.id
  const manual = mod.upload?.manual

  return (
    <li
      className={`card flex flex-col gap-2 px-4 py-3 transition-[border-color,box-shadow] ${current ? 'border-gold shadow-[0_0_0_3px_rgba(184,144,31,0.14),var(--shadow-card)]' : ''}`}
      aria-current={current ? 'true' : undefined}
    >
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-[14px] font-medium text-ink">{mod.label}</h3>
        {current && (
          <span className="inline-flex items-center gap-1 rounded-full border border-gold/40 bg-gold-soft px-2 py-0.5 text-[11.5px] font-medium text-gold-deep">
            <Check size={12} aria-hidden="true" /> Current lab
          </span>
        )}
        {mod.upload && <UploadedTag />}
        <span className="ml-auto font-mono text-[11px] text-ink-muted" title="Sent to the TA backend as lab_id">
          {mod.intelligenceLabId}
        </span>
      </div>
      {mod.summary && <p className="line-clamp-2 text-[13px] leading-5 text-ink-2">{mod.summary}</p>}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[12px] text-ink-muted">
        <span>
          {mod.steps.length} step{mod.steps.length === 1 ? '' : 's'}
        </span>
        <span>{mod.stations.length} benches</span>
        {manual && (
          <button
            type="button"
            className="inline-flex min-w-0 max-w-[220px] items-center gap-1 hover:text-scope-deep hover:underline"
            onClick={() => void openManualOrExplain(mod.id, manual.type)}
            title={`Open ${manual.name}`}
          >
            <FileText size={11} className="shrink-0" aria-hidden="true" /> <span className="truncate">{manual.name}</span>
          </button>
        )}
        <div className="ml-auto flex items-center gap-1">
          {current ? (
            <button type="button" className="chip h-7 px-2.5 text-[12px]" onClick={() => setView('chat')}>
              <MessagesSquare size={12} aria-hidden="true" /> Go to chat
            </button>
          ) : (
            <button
              type="button"
              className="chip h-7 px-2.5 text-[12px]"
              onClick={() => setContext({ courseId: course.id, labModuleId: mod.id })}
              disabled={isStreaming}
              title={isStreaming ? 'Wait for the TA to finish answering' : `Switch the TA to ${mod.label}`}
            >
              <ArrowRight size={12} aria-hidden="true" /> Use this lab
            </button>
          )}
        </div>
      </div>
    </li>
  )
}

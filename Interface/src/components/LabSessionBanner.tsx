/**
 * Tells the student their TA is running a lab session for this course, and that their questions go
 * into the TA's end-of-lab summary without their name (docs/LAB_SESSIONS.md). Offers to switch to
 * the session's lab when they're on another one. Renders nothing when no session is live.
 */
import { useEffect } from 'react'
import { Radio } from 'lucide-react'
import { useSessionStore } from '../store/useSessionStore'
import { useLabSessionStore, watchLabSession } from '../store/useLabSessionStore'
import { findModule } from '../data/labCatalog'
import { useTools } from '../courses/useCourse'

const time = (at: number) => new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })

export function LabSessionBanner() {
  const courseId = useSessionStore((s) => s.context.courseId)
  const labModuleId = useSessionStore((s) => s.context.labModuleId)
  const setContext = useSessionStore((s) => s.setContext)
  const live = useLabSessionStore((s) => (s.live?.courseId === courseId ? s.live : null))
  // Re-renders when the TA renames a lab.
  useTools()

  useEffect(() => watchLabSession(courseId), [courseId])

  if (!live) return null
  const lab = findModule(live.courseId, live.labModuleId)
  const onOtherLab = labModuleId !== live.labModuleId && lab

  return (
    <div role="status" className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-scope-line bg-scope-soft px-4 py-2 text-[13px] text-ink">
      <Radio size={16} className="shrink-0 text-scope-deep" aria-hidden="true" />
      <p className="min-w-0 flex-1">
        <span className="font-medium">Lab session live{lab ? `: ${lab.label}` : ''}</span>
        <span className="text-ink-2"> until {time(live.endsAt)}. Your questions go into your TA’s end-of-lab summary without your name.</span>
      </p>
      {onOtherLab && (
        <button type="button" className="chip h-8 px-2.5 text-[12.5px]" onClick={() => setContext({ labModuleId: live.labModuleId })}>
          Switch to {lab.label}
        </button>
      )}
    </div>
  )
}

import { useSessionStore } from '../store/useSessionStore'
import { findModule, isBuiltInModule, type LabModule } from '../data/labCatalog'
import { useActiveCourse } from '../courses/useCourse'

/**
 * An uploaded lab's own starter questions come first (the AI drafts them from the manual; the TA
 * edits them). The course's starters go with its built-in labs (ECE 20007's are about Labs 1-2).
 * Anything else gets questions built from the lab's own steps.
 */
function startersFor(mod: LabModule | undefined, courseStarters: string[]): string[] {
  if (mod?.starterQuestions?.length) return mod.starterQuestions
  if (courseStarters.length && (!mod || isBuiltInModule(mod) || !mod.upload)) return courseStarters
  if (!mod) return []
  const step = (i: number) => mod.steps[i]?.label.replace(/\s*\([^)]*\)\s*$/, '')
  const first = step(0)
  const second = step(1)
  const concept = mod.keyConcepts[0]
  return [
    first ? `I’m on “${first}” and my reading doesn’t match what I predicted.` : 'My reading doesn’t match what I predicted, and I’m not sure which number to trust.',
    second ? `For “${second}”, which instrument should I use and how do I connect it?` : 'I’m not sure how to connect the instruments for this step.',
    concept ? `How does ${concept} explain what I’m measuring?` : 'Which concept from this lab explains what I’m seeing?',
    'Nothing happens when I power up my circuit. Where should I start?',
  ]
}

export function EmptyState() {
  const context = useSessionStore((s) => s.context)
  const setDraft = useSessionStore((s) => s.setDraft)
  const setView = useSessionStore((s) => s.setView)
  const course = useActiveCourse()
  const mod = findModule(context.courseId, context.labModuleId)

  return (
    <section className="anim-rise flex flex-col gap-8 pt-10 md:pt-16" aria-labelledby="welcome">
      <div className="max-w-xl">
        <p className="eyebrow mb-3">Lab TA · Socratic mode</p>
        <h1 id="welcome" className="font-display text-[34px] font-medium leading-[1.1] tracking-[-0.01em] text-ink md:text-[42px]">
          Stuck at the bench?
          <br />
          <span className="italic text-gold-deep">Let’s find out why together.</span>
        </h1>
        <p className="mt-4 max-w-md text-[15px] text-ink-2">
          I won’t hand over the answer. I’ll ask the questions a good TA would ask, point you at the concept, and let you make
          the next measurement.
        </p>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        {startersFor(mod, course?.starterQuestions ?? []).map((s, i) => (
          <button
            key={s}
            type="button"
            onClick={() => {
              setDraft(s)
              document.getElementById('composer')?.focus()
            }}
            className={`card anim-rise-${Math.min(i + 1, 3)} group flex items-start gap-3 p-4 text-left transition-[border-color,transform] hover:-translate-y-0.5 hover:border-gold`}
          >
            <span className="mt-0.5 font-mono text-[11px] text-ink-muted">0{i + 1}</span>
            <span className="text-[14px] text-ink-2 group-hover:text-ink">{s}</span>
          </button>
        ))}
      </div>

      {mod && (
        <p className="text-[13px] text-ink-muted">
          Currently helping with <span className="font-medium text-ink-2">{mod.label}</span>. Not the right lab?{' '}
          <button type="button" className="font-medium text-scope-deep hover:underline" onClick={() => setView('labs')}>
            Change it
          </button>
          .
        </p>
      )}
    </section>
  )
}

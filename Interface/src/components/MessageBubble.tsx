import { lazy, Suspense, useState } from 'react'
import { ThumbsUp, ThumbsDown, RotateCcw, MessageCircleQuestion, BookOpen, AlertTriangle, Copy, Check, ScanSearch, ShieldAlert, Hand, CircleCheck, Reply, Lightbulb } from 'lucide-react'
import type { ResponseType, StudentMessage, TAMessage } from '../types/api'
import { useSessionStore } from '../store/useSessionStore'
// KaTeX + markdown are the heaviest deps; load them on the first TA reply, not on page load.
const Markdown = lazy(() => import('./Markdown').then((m) => ({ default: m.Markdown })))
import { QUICK_PROMPTS } from '../data/quickPrompts'

const INTENT_LABEL: Record<string, string> = Object.fromEntries(QUICK_PROMPTS.map((p) => [p.intent, p.label]))

/** Flow doc page 08: "Intelligence decides what the response means. Human Interface decides what that looks like." */
const TYPE_LABEL: Record<ResponseType, string> = {
  hint: 'hint',
  clarifying_question: 'needs more info',
  concept_explanation: 'concept',
  safety_warning: 'safety',
  escalate_to_ta: 'ask a TA',
  solved: 'solved',
}

function time(ts: number) {
  return new Date(ts).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
}

export function StudentBubble({ msg }: { msg: StudentMessage }) {
  return (
    <article className="anim-rise flex flex-col items-end gap-1.5" aria-label="You">
      {msg.intent !== 'free' && <span className="eyebrow text-gold-deep">{INTENT_LABEL[msg.intent]}</span>}
      <div className="max-w-[85%] rounded-[var(--radius-card)] rounded-br-md bg-ink px-4 py-3 text-[15px] leading-6 text-paper-2 whitespace-pre-wrap">
        {msg.content}
      </div>
      {msg.attachments && msg.attachments.length > 0 && (
        <ul className="flex flex-wrap justify-end gap-2" aria-label="Attached files">
          {msg.attachments.map((a) => (
            <li key={a.url} className="overflow-hidden rounded-lg border border-line bg-paper-2">
              {a.type === 'image' ? (
                <img src={a.url} alt={a.name} className="h-24 w-24 object-cover" />
              ) : (
                <span className="block px-2 py-1 font-mono text-[11px] text-ink-2">{a.name}</span>
              )}
            </li>
          ))}
        </ul>
      )}
      <time className="font-mono text-[11px] text-ink-muted" dateTime={new Date(msg.createdAt).toISOString()}>
        {time(msg.createdAt)}
      </time>
    </article>
  )
}

export function TABubble({ msg }: { msg: TAMessage }) {
  const vote = useSessionStore((s) => s.vote)
  const retryLast = useSessionStore((s) => s.retryLast)
  const setDraft = useSessionStore((s) => s.setDraft)
  const setActiveAnnotation = useSessionStore((s) => s.setActiveAnnotation)
  const setPinnedPanelOpen = useSessionStore((s) => s.setPinnedPanelOpen)
  const pinnedHasThese = useSessionStore((s) => Boolean(msg.annotations?.length && s.pinnedImage?.annotations[0]?.id === msg.annotations[0].id))
  const isLast = useSessionStore((s) => s.messages[s.messages.length - 1]?.id === msg.id)
  const requestTA = useSessionStore((s) => s.requestTA)
  const taRequested = useSessionStore((s) => s.taRequest !== null)
  const setSolved = useSessionStore((s) => s.setSolved)
  const solvedRecorded = useSessionStore((s) => s.feedback.solved === true)
  const [copied, setCopied] = useState(false)

  const streaming = msg.status === 'streaming'
  const waitingForFirstToken = streaming && msg.hintContent.length === 0
  const type: ResponseType = msg.responseType ?? 'hint'
  const isSafety = type === 'safety_warning' || msg.safetyLevel === 'danger'
  const isQuestion = type === 'clarifying_question'
  const needsTa = Boolean(msg.needsTa) || type === 'escalate_to_ta'
  const stripe = isSafety ? 'bg-alert' : isQuestion ? 'bg-scope' : type === 'concept_explanation' ? 'bg-ink' : 'bg-gold'

  const replyTo = (prefix: string) => {
    setDraft(prefix)
    document.getElementById('composer')?.focus()
  }

  const copy = async () => {
    try {
      await navigator.clipboard.writeText([msg.hintContent, ...msg.socraticQuestions.map((q) => `- ${q}`)].join('\n\n'))
      setCopied(true)
      setTimeout(() => setCopied(false), 1400)
    } catch {
      /* clipboard unavailable; ignore */
    }
  }

  return (
    <article className="anim-rise flex flex-col gap-3" aria-label="Lab TA">
      <header className="flex items-center gap-2">
        <span className="flex h-6 w-6 items-center justify-center rounded-md bg-ink" aria-hidden="true">
          <svg viewBox="0 0 32 32" width="16" height="16">
            <path d="M6 20 L11 20 L13 12 L16 24 L19 16 L21 20 L26 20" fill="none" stroke="#c9a227" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </span>
        <span className="font-display text-[15px] font-semibold text-ink">Lab TA</span>
        <span className={`eyebrow ${isSafety && !streaming ? 'text-alert' : ''}`}>
          {streaming ? 'thinking' : msg.local ? 'session note' : msg.annotations?.length ? 'board read' : TYPE_LABEL[type]}
        </span>
        <time className="ml-auto font-mono text-[11px] text-ink-muted" dateTime={new Date(msg.createdAt).toISOString()}>
          {time(msg.createdAt)}
        </time>
      </header>

      {/* Safety first: a red banner the student cannot miss (flow doc: "prominent red warning") */}
      {msg.status === 'done' && isSafety && (
        <div role="alert" className="flex items-start gap-3 rounded-[var(--radius-card)] border border-alert/40 bg-alert-soft px-4 py-3">
          <ShieldAlert size={20} className="mt-0.5 shrink-0 text-alert" aria-hidden="true" />
          <div className="text-[14px] leading-5">
            <p className="font-semibold text-alert">Stop and power down before you touch anything.</p>
            <p className="text-ink-2">Turn off the supply output, unplug the function generator, then read the note below. A lab TA has been flagged.</p>
          </div>
        </div>
      )}

      {/* Hint container: guidance without the answer */}
      <div className={`card relative overflow-hidden px-5 py-4 ${isSafety && !streaming ? 'border-alert/40' : isQuestion && !streaming ? 'border-scope-line' : ''}`}>
        <span className={`absolute inset-y-0 left-0 w-1 ${stripe}`} aria-hidden="true" />
        {type === 'concept_explanation' && !streaming && (
          <p className="mb-2 flex items-center gap-1.5 font-mono text-[11px] uppercase tracking-[0.14em] text-ink-muted">
            <Lightbulb size={12} aria-hidden="true" /> Concept, not the answer
          </p>
        )}
        {waitingForFirstToken ? (
          <div className="flex flex-col gap-2 py-1" aria-label="The TA is thinking">
            <div className="thinking-bar h-3 w-3/4 rounded" />
            <div className="thinking-bar h-3 w-1/2 rounded" />
          </div>
        ) : msg.status === 'error' ? (
          <div className="flex items-start gap-3 text-[14px]">
            <AlertTriangle size={18} className="mt-0.5 shrink-0 text-alert" aria-hidden="true" />
            <div>
              <p className="font-medium text-ink">The TA didn’t answer.</p>
              <p className="text-ink-2">{msg.error}</p>
            </div>
            {isLast && (
              <button type="button" onClick={() => void retryLast()} className="chip ml-auto">
                <RotateCcw size={14} aria-hidden="true" /> Retry
              </button>
            )}
          </div>
        ) : (
          <div className={`text-[15px] leading-6 text-ink-2 ${streaming ? 'stream-cursor' : ''}`}>
            <Suspense fallback={<p className="whitespace-pre-wrap">{msg.hintContent}</p>}>
              <Markdown>{msg.hintContent}</Markdown>
            </Suspense>
          </div>
        )}
      </div>

      {/* The TA needs one more fact before it can help; make replying the obvious next move */}
      {msg.status === 'done' && isQuestion && isLast && (
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className="chip border-scope-line bg-scope-soft text-scope-deep" onClick={() => replyTo('')} title="Answer in the composer">
            <Reply size={14} aria-hidden="true" /> Answer the TA
          </button>
          <span className="text-[12.5px] text-ink-muted">Add a reading or a photo if you have one.</span>
        </div>
      )}

      {/* The backend wants a human involved */}
      {msg.status === 'done' && needsTa && (
        <div className="flex flex-wrap items-center gap-2 rounded-[var(--radius-card)] border border-gold/50 bg-gold-soft px-4 py-3">
          <Hand size={16} className="text-gold-deep" aria-hidden="true" />
          <span className="text-[13.5px] text-ink-2">{isSafety ? 'This needs a person at the bench.' : msg.outOfScope ? 'This isn’t covered in the lab manual, so a person should help with it.' : 'The TA thinks a person should look at this with you.'}</span>
          <button
            type="button"
            className="chip ml-auto"
            disabled={taRequested}
            onClick={() => requestTA(isSafety ? 'safety' : 'escalated')}
            title="Flags this session so the lab TA can find your bench"
          >
            <Hand size={14} aria-hidden="true" /> {taRequested ? 'TA requested' : 'Ask a TA'}
          </button>
        </div>
      )}

      {/* The backend believes it is fixed; let the student confirm so the eval signal is theirs */}
      {msg.status === 'done' && type === 'solved' && !msg.local && (
        <div className="flex flex-wrap items-center gap-2 rounded-[var(--radius-card)] border border-scope-line bg-scope-soft px-4 py-3">
          <CircleCheck size={16} className="text-scope-deep" aria-hidden="true" />
          <span className="text-[13.5px] text-ink-2">{solvedRecorded ? 'Recorded as solved.' : 'Sounds like it is working. Confirm so this session is recorded as solved?'}</span>
          {!solvedRecorded && (
            <button type="button" className="chip ml-auto border-scope-line bg-paper-2 text-scope-deep" onClick={() => setSolved(true)}>
              <CircleCheck size={14} aria-hidden="true" /> Yes, solved
            </button>
          )}
        </div>
      )}

      {/* Regions the TA marked on the pinned photo */}
      {msg.status === 'done' && msg.annotations && msg.annotations.length > 0 && (
        <section className="anim-rise-2 card px-5 py-4" aria-label="Regions marked on your photo">
          <p className="mb-2 flex items-center gap-1.5 font-display text-[14px] font-semibold text-ink">
            <ScanSearch size={16} className="text-gold-deep" aria-hidden="true" /> Marked on your photo
            {!pinnedHasThese && <span className="eyebrow ml-1">from an earlier photo</span>}
          </p>
          <ol className="flex flex-wrap gap-1.5">
            {msg.annotations.map((a, i) => (
              <li key={a.id}>
                <button
                  type="button"
                  disabled={!pinnedHasThese}
                  onClick={() => {
                    setActiveAnnotation(a.id)
                    setPinnedPanelOpen(true)
                  }}
                  className={`chip h-8 gap-2 px-2.5 text-[12.5px] ${pinnedHasThese ? '' : 'opacity-70'}`}
                  title={a.note ?? a.label}
                >
                  <span className={`font-mono text-[10.5px] ann-${a.kind}`}>{String(i + 1).padStart(2, '0')}</span>
                  {a.label}
                </button>
              </li>
            ))}
          </ol>
        </section>
      )}

      {/* Socratic follow-ups: visually distinct so the student sees these as their next move */}
      {msg.status === 'done' && msg.socraticQuestions.length > 0 && (
        <section
          className="anim-rise-2 rounded-[var(--radius-card)] border border-scope-line bg-scope-soft px-5 py-4"
          aria-label="Questions to answer next"
        >
          <p className="mb-2 flex items-center gap-1.5 font-display text-[14px] font-semibold text-scope-deep">
            <MessageCircleQuestion size={16} aria-hidden="true" /> {isQuestion ? 'Tell the TA' : 'Check yourself before you go on'}
          </p>
          <ol className="flex flex-col gap-2">
            {msg.socraticQuestions.map((q, i) => (
              <li key={q} className="flex gap-3">
                <span className="mt-[3px] font-mono text-[11px] text-scope">{String(i + 1).padStart(2, '0')}</span>
                <button
                  type="button"
                  onClick={() => {
                    setDraft(`Re: "${q}"\n\n`)
                    document.getElementById('composer')?.focus()
                  }}
                  className="rounded text-left text-[14.5px] leading-6 text-ink underline-offset-4 hover:underline"
                  title="Answer this question"
                >
                  {q}
                </button>
              </li>
            ))}
          </ol>
        </section>
      )}

      {msg.status === 'done' && (
        <footer className="anim-rise-3 flex flex-wrap items-center gap-x-3 gap-y-2">
          {msg.citedConcepts.length > 0 && (
            <ul className="flex flex-wrap items-center gap-1.5" aria-label="Concepts referenced">
              <BookOpen size={14} className="text-ink-muted" aria-hidden="true" />
              {msg.citedConcepts.map((c) => (
                <li key={c} className="rounded-md border border-line bg-paper-2 px-2 py-0.5 font-mono text-[11.5px] text-ink-2">
                  {c}
                </li>
              ))}
            </ul>
          )}
          <div className="ml-auto flex items-center gap-1" role="group" aria-label="Was this hint useful?">
            <button
              type="button"
              className={`icon-btn h-8 w-8 ${msg.vote === 'up' ? 'border-scope-line bg-scope-soft text-scope-deep' : ''}`}
              aria-pressed={msg.vote === 'up'}
              aria-label="Helpful"
              onClick={() => vote(msg.id, msg.vote === 'up' ? null : 'up')}
            >
              <ThumbsUp size={15} aria-hidden="true" />
            </button>
            <button
              type="button"
              className={`icon-btn h-8 w-8 ${msg.vote === 'down' ? 'border-alert/30 bg-alert-soft text-alert' : ''}`}
              aria-pressed={msg.vote === 'down'}
              aria-label="Not helpful"
              onClick={() => vote(msg.id, msg.vote === 'down' ? null : 'down')}
            >
              <ThumbsDown size={15} aria-hidden="true" />
            </button>
            <button type="button" className="icon-btn h-8 w-8" aria-label={copied ? 'Copied' : 'Copy hint'} onClick={() => void copy()}>
              {copied ? <Check size={15} aria-hidden="true" /> : <Copy size={15} aria-hidden="true" />}
            </button>
          </div>
        </footer>
      )}
    </article>
  )
}

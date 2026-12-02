/**
 * Shown at the top of the chat once a human TA has been requested, either by the
 * student ("Ask a TA") or by the backend (needs_ta / escalate_to_ta / safety).
 * Gives the TA everything they need to find the bench, and gives the student a
 * one-click summary to hand over. Purely client-side until a TA queue exists.
 */
import { useState } from 'react'
import { Hand, Copy, Check, X, ShieldAlert } from 'lucide-react'
import { useSessionStore } from '../store/useSessionStore'
import { findStation, findStep } from '../data/labCatalog'
import { buildTASummary } from '../lib/taSummary'

export function TARequestBanner() {
  const taRequest = useSessionStore((s) => s.taRequest)
  const clear = useSessionStore((s) => s.clearTARequest)
  const currentContext = useSessionStore((s) => s.context)
  const sessionId = useSessionStore((s) => s.sessionId)
  const [copied, setCopied] = useState(false)
  if (!taRequest) return null
  const context = taRequest.context ?? currentContext

  const station = findStation(context.courseId, context.labModuleId, context.stationId)
  const step = findStep(context.courseId, context.labModuleId, context.labStep)
  const safety = taRequest.reason === 'safety'

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(buildTASummary())
      setCopied(true)
      setTimeout(() => setCopied(false), 1600)
    } catch {
      /* clipboard unavailable */
    }
  }

  return (
    <aside
      role="status"
      aria-live="polite"
      className={`anim-rise sticky top-0 z-10 mx-auto mb-2 flex w-full max-w-3xl items-start gap-3 rounded-[var(--radius-card)] border px-4 py-3 shadow-[var(--shadow-card)] ${
        safety ? 'border-alert/40 bg-alert-soft' : 'border-gold/50 bg-gold-soft'
      }`}
    >
      {safety ? <ShieldAlert size={20} className="mt-0.5 shrink-0 text-alert" aria-hidden="true" /> : <Hand size={20} className="mt-0.5 shrink-0 text-gold-deep" aria-hidden="true" />}
      <div className="min-w-0 flex-1 text-[13.5px] leading-5 text-ink-2">
        <p className="font-medium text-ink">
          {safety ? 'Safety check needed. Keep the power off and contact a lab TA.' : 'Help request saved locally. Raise your hand to contact a lab TA.'}
        </p>
        <p className="mt-1 text-xs">This prototype has not sent a notification to a human TA.</p>
        <p className="mt-0.5 flex flex-wrap gap-x-3 gap-y-0.5 font-mono text-[11.5px] text-ink-muted">
          <span>{station?.label ?? context.stationId}</span>
          {step && <span>step: {step.label}</span>}
          <span>session {sessionId.slice(-8)}</span>
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-1">
        <button type="button" className="chip h-8 px-2.5 text-[12.5px]" onClick={() => void copy()} title="Copy a summary of this session for the TA">
          {copied ? <Check size={13} aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />} {copied ? 'Copied' : 'Copy summary'}
        </button>
        <button type="button" className="icon-btn h-8 w-8" onClick={clear} disabled={safety} aria-label={safety ? 'Safety reminder remains visible' : 'Dismiss local reminder'}>
          <X size={15} aria-hidden="true" />
        </button>
      </div>
    </aside>
  )
}

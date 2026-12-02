import type { QuickIntent } from '../types/api'
import { QUICK_PROMPTS, type QuickPrompt } from '../data/quickPrompts'
import { useSessionStore } from '../store/useSessionStore'
import { useTools } from '../courses/useCourse'
import { BACKEND_READS_PHOTOS } from '../services/aiClient'

interface Props {
  active: QuickIntent
  disabled?: boolean
  onPick: (p: QuickPrompt) => void
}

export function QuickChips({ active, disabled, onPick }: Props) {
  const benchPhoto = useTools().benchPhoto
  const hasPinned = useSessionStore((s) => s.pinnedImage !== null) && benchPhoto
  // "Look at my board" needs a backend that reads photos (Intelligence v0.1 is text only).
  const prompts = QUICK_PROMPTS.filter((p) => !p.requiresPinnedImage || (hasPinned && BACKEND_READS_PHOTOS))
  return (
    <div role="group" aria-label="Guided prompts" className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none] sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0 sm:pb-0">
      {prompts.map((p) => {
        const Icon = p.icon
        const isActive = active === p.intent
        return (
          <button
            key={p.intent}
            type="button"
            disabled={disabled}
            aria-pressed={isActive}
            onClick={() => onPick(p)}
            className={`chip shrink-0 ${isActive ? 'border-gold bg-gold-soft text-gold-deep' : ''}`}
          >
            <Icon size={14} aria-hidden="true" />
            {p.label}
          </button>
        )
      })}
    </div>
  )
}

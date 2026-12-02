import { Bug, Wrench, Lightbulb, ScanSearch } from 'lucide-react'
import type { QuickIntent } from '../types/api'

export interface QuickPrompt {
  intent: QuickIntent
  label: string
  /** Text dropped into the composer so the student only has to add specifics. */
  seed: string
  icon: typeof Bug
  /** Only shown when a bench photo is pinned. */
  requiresPinnedImage?: boolean
}

export const QUICK_PROMPTS: QuickPrompt[] = [
  { intent: 'debug', label: 'Help me debug this error', seed: 'Help me debug this: ', icon: Bug },
  { intent: 'equipment', label: 'Explain this equipment step', seed: 'Explain this equipment step: ', icon: Wrench },
  { intent: 'concept', label: 'What concept applies here?', seed: 'What concept applies here? I am trying to ', icon: Lightbulb },
  { intent: 'analyze', label: 'Look at my board', seed: 'Look at my pinned photo. ', icon: ScanSearch, requiresPinnedImage: true },
]

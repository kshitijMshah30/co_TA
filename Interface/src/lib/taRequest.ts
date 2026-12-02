import type { LabContext } from '../types/api'
export interface LocalTARequest {
  at: number
  reason: string
  context?: LabContext
}
/** Preserve original location and waiting time; never downgrade a safety request. */
export function mergeTARequest(current: LocalTARequest | null, reason: string, context: LabContext): LocalTARequest {
  if (!current) return { at: Date.now(), reason, context: { ...context } }
  return {
    ...current,
    context: current.context ?? { ...context },
    reason: current.reason === 'safety' || reason === 'safety' ? 'safety' : current.reason,
  }
}

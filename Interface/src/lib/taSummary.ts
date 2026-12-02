/** Plain-text hand-off a student can paste or show to the human TA. */
import { useSessionStore } from '../store/useSessionStore'
import { findModule, findStation, findStep } from '../data/labCatalog'
import { entriesToMeasurements } from './measurements'

export function buildTASummary(): string {
  const s = useSessionStore.getState()
  const context = s.taRequest?.context ?? s.context
  const mod = findModule(context.courseId, context.labModuleId)
  const step = findStep(context.courseId, context.labModuleId, context.labStep)
  const station = findStation(context.courseId, context.labModuleId, context.stationId)
  const meas = entriesToMeasurements(s.measurements)
  const student = s.messages.filter((m) => m.role === 'student')
  const lastTA = [...s.messages].reverse().find((m) => m.role === 'ta' && m.status === 'done')
  const lines = [
    `TA request · ${station?.label ?? context.stationId} · ${mod?.label ?? context.labModuleId}${step ? ` · step: ${step.label}` : ''}`,
    `Session ${s.sessionId.slice(-8)} · ${student.length} turn${student.length === 1 ? '' : 's'}${s.taRequest ? ` · reason: ${s.taRequest.reason}` : ''}`,
  ]
  if (student[0]) lines.push(`Opened with: "${student[0].content}"`)
  if (Object.keys(meas).length) lines.push(`Measurements: ${Object.entries(meas).map(([k, v]) => `${k} = ${v}`).join(', ')}`)
  if (lastTA && lastTA.role === 'ta') lines.push(`Last hint: "${lastTA.hintContent.replace(/\s+/g, ' ').slice(0, 200)}"`)
  if (s.pinnedImage) lines.push(`Bench photo pinned: ${s.pinnedImage.name}`)
  return lines.join('\n')
}

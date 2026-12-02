/**
 * Uploaded labs: the editor's draft, the rules it is checked against, the conversion to a
 * catalog `LabModule`, and the shareable lab file (.lab.json) a classmate can upload.
 * Pure, so the rules live in one reviewable, tested place; the form is in components/LabEditor.
 */
import { BENCH_BASE, benchStations, type LabModule, type LabStep, type ManualInfo } from '../data/labCatalog'
import type { ManualOutline } from './labManual'

export interface LabDraft {
  courseId: string
  label: string
  summary: string
  /** One step per line, in procedure order. */
  steps: string
  /** One per line. */
  objectives: string
  /** Comma or newline separated. */
  keyConcepts: string
  /** One per line; every bench gets the same list. */
  equipment: string
  /** One per line: what students see on an empty chat for this lab. Empty = built from the steps. */
  starterQuestions: string
  /** Sent as `lab_id`. Follows the name until the student edits it. */
  intelligenceLabId: string
  /** Steps whose ids must survive an edit or a lab file import (matched by label). */
  knownSteps: LabStep[]
}

export type DraftField = Exclude<keyof LabDraft, 'knownSteps'>
export type DraftErrors = Partial<Record<DraftField, string>>

export const MANUAL_MAX_BYTES = 25 * 1024 * 1024
export const LAB_FILE_MAX_BYTES = 1024 * 1024
export const MAX_STEPS = 40
export const MAX_LAB_STARTERS = 6
export const LAB_FILE_FORMAT = 'ai-lab-ta/lab'
const LAB_ID = /^[a-z][a-z0-9_]{1,63}$/
const STEP_ID = /^[a-z][a-z0-9_]*$/

/** "Lab 3 · Op-Amp Amplifiers" -> "lab_3_op_amp_amplifiers" (or with "-"). */
export function slugify(text: string, sep: '_' | '-' = '_', max = 40): string {
  const flat = text
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, sep)
    .replace(new RegExp(`^\\${sep}+|\\${sep}+$`, 'g'), '')
  if (flat.length <= max) return flat
  const cut = flat.slice(0, max)
  const lastSep = cut.lastIndexOf(sep)
  return (lastSep > max / 2 ? cut.slice(0, lastSep) : cut).replace(new RegExp(`\\${sep}+$`), '')
}

function unique(base: string, taken: Set<string>, joiner = '_'): string {
  if (!taken.has(base)) return base
  for (let n = 2; ; n++) if (!taken.has(`${base}${joiner}${n}`)) return `${base}${joiner}${n}`
}

/** Knowledge-base key for an uploaded lab. `custom_` tells the backend it has no index for it yet. */
export function suggestLabId(label: string, taken: string[] = []): string {
  return unique(`custom_${slugify(label, '_', 40) || 'lab'}`, new Set(taken))
}

/** Catalog id for a new uploaded lab: readable, and stable across later renames. */
export function newLabModuleId(label: string): string {
  const rand = typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID().slice(0, 4) : Math.random().toString(36).slice(2, 6)
  return `upload-${slugify(label, '-', 24) || 'lab'}-${rand}`
}

/** Non-empty lines with list markers ("-", "•", "1.") removed. Section numbers like "10.1" stay. */
export function splitLines(text: string): string[] {
  return text
    .split('\n')
    .map((l) => l.replace(/^\s*(?:[-*•–]|\d{1,2}[.)])\s+/, '').replace(/\s+/g, ' ').trim())
    .filter(Boolean)
}

function dedupe(items: string[]): string[] {
  const seen = new Set<string>()
  return items.filter((i) => {
    const k = i.toLowerCase()
    if (seen.has(k)) return false
    seen.add(k)
    return true
  })
}

export function splitConcepts(text: string): string[] {
  return dedupe(text.split(/[,;\n]/).map((c) => c.replace(/\s+/g, ' ').trim()).filter(Boolean))
}

/** Snake_case step id from its label, ignoring the trailing manual reference like "(§10.1)". */
export function stepIdFor(label: string): string {
  const core = slugify(label.replace(/\s*\([^)]*\)\s*$/, ''), '_', 40) || 'step'
  return /^[a-z]/.test(core) ? core : `step_${core}`
}

/** Steps from the textarea. A label that already had an id keeps it, so `lab_step` stays stable. */
export function toSteps(text: string, known: LabStep[] = []): LabStep[] {
  const byLabel = new Map(known.map((s) => [s.label.toLowerCase(), s.id]))
  const taken = new Set<string>()
  return splitLines(text).map((label) => {
    const kept = byLabel.get(label.toLowerCase())
    const id = kept && !taken.has(kept) ? kept : unique(stepIdFor(label), taken)
    taken.add(id)
    return { id, label }
  })
}

export function emptyDraft(courseId: string): LabDraft {
  return { courseId, label: '', summary: '', steps: '', objectives: '', keyConcepts: '', equipment: BENCH_BASE.join('\n'), starterQuestions: '', intelligenceLabId: '', knownSteps: [] }
}

export function draftFromModule(mod: LabModule, courseId: string): LabDraft {
  return {
    courseId: mod.upload?.courseId ?? courseId,
    label: mod.label,
    summary: mod.summary,
    steps: mod.steps.map((s) => s.label).join('\n'),
    objectives: mod.objectives.join('\n'),
    keyConcepts: mod.keyConcepts.join(', '),
    equipment: (mod.stations[0]?.equipment ?? []).join('\n'),
    starterQuestions: (mod.starterQuestions ?? []).join('\n'),
    intelligenceLabId: mod.intelligenceLabId,
    knownSteps: mod.steps,
  }
}

export function validateDraft(d: LabDraft, opts: { takenLabIds: string[]; courseIds: string[] }): DraftErrors {
  const e: DraftErrors = {}
  if (!opts.courseIds.includes(d.courseId)) e.courseId = 'Pick the course this lab belongs to.'
  const label = d.label.trim()
  if (!label) e.label = 'Give the lab a name, like “Lab 3 · Op-Amp Amplifiers”.'
  else if (label.length > 100) e.label = 'Keep the name under 100 characters.'
  const id = d.intelligenceLabId.trim()
  if (!id) e.intelligenceLabId = 'Enter an id for the TA backend.'
  else if (!LAB_ID.test(id)) e.intelligenceLabId = 'Use lowercase letters, numbers and underscores, starting with a letter.'
  else if (opts.takenLabIds.includes(id)) e.intelligenceLabId = 'Another lab already uses this id.'
  const steps = splitLines(d.steps)
  if (steps.length > MAX_STEPS) e.steps = `Keep it to ${MAX_STEPS} steps or fewer.`
  else if (steps.some((s) => s.length > 120)) e.steps = 'Shorten each step to 120 characters or fewer.'
  const starters = splitLines(d.starterQuestions)
  if (starters.length > MAX_LAB_STARTERS) e.starterQuestions = `Keep it to ${MAX_LAB_STARTERS} starter questions or fewer.`
  else if (starters.some((s) => s.length > 300)) e.starterQuestions = 'Shorten each question to 300 characters or fewer.'
  return e
}

export function moduleFromDraft(d: LabDraft, opts: { id: string; previous?: LabModule; manual?: ManualInfo; now: number }): LabModule {
  return {
    id: opts.id,
    label: d.label.replace(/\s+/g, ' ').trim(),
    intelligenceLabId: d.intelligenceLabId.trim(),
    summary: d.summary.replace(/\s+/g, ' ').trim(),
    objectives: dedupe(splitLines(d.objectives)),
    keyConcepts: splitConcepts(d.keyConcepts),
    steps: toSteps(d.steps, [...(opts.previous?.steps ?? []), ...d.knownSteps]),
    stations: benchStations(dedupe(splitLines(d.equipment))),
    ...(splitLines(d.starterQuestions).length ? { starterQuestions: dedupe(splitLines(d.starterQuestions)) } : {}),
    upload: {
      courseId: d.courseId,
      createdAt: opts.previous?.upload?.createdAt ?? opts.now,
      updatedAt: opts.now,
      ...(opts.manual ? { manual: opts.manual } : {}),
    },
  }
}

/** Fills the fields the manual covers, leaving anything the student already wrote alone. */
export function applyOutline(d: LabDraft, o: ManualOutline, keep: ReadonlySet<DraftField>): { draft: LabDraft; filled: DraftField[] } {
  const next = { ...d }
  const filled: DraftField[] = []
  const put = (field: DraftField, value: string | undefined) => {
    if (!value || keep.has(field)) return
    next[field] = value
    filled.push(field)
  }
  put('label', o.label)
  put('summary', o.summary)
  put('steps', o.steps.length >= 2 ? o.steps.join('\n') : undefined)
  put('objectives', o.objectives.join('\n'))
  put('keyConcepts', o.keyConcepts.join(', '))
  put('equipment', o.equipment.join('\n'))
  put('starterQuestions', o.starterQuestions?.join('\n'))
  return { draft: next, filled }
}

/* ------------------------------------------------------------------
   Lab file: how an uploaded lab travels to a classmate (no manual inside).
------------------------------------------------------------------- */

export interface LabFile {
  format: typeof LAB_FILE_FORMAT
  version: 1
  exportedAt: string
  lab: {
    courseId: string
    label: string
    intelligenceLabId: string
    summary: string
    objectives: string[]
    keyConcepts: string[]
    steps: LabStep[]
    equipment: string[]
    starterQuestions?: string[]
    manualName?: string
  }
}

export function toLabFile(mod: LabModule, courseId: string, now = new Date()): string {
  const file: LabFile = {
    format: LAB_FILE_FORMAT,
    version: 1,
    exportedAt: now.toISOString(),
    lab: {
      courseId: mod.upload?.courseId ?? courseId,
      label: mod.label,
      intelligenceLabId: mod.intelligenceLabId,
      summary: mod.summary,
      objectives: mod.objectives,
      keyConcepts: mod.keyConcepts,
      steps: mod.steps,
      equipment: mod.stations[0]?.equipment ?? [],
      ...(mod.starterQuestions?.length ? { starterQuestions: mod.starterQuestions } : {}),
      ...(mod.upload?.manual ? { manualName: mod.upload.manual.name } : {}),
    },
  }
  return JSON.stringify(file, null, 2)
}

export function labFileName(mod: LabModule): string {
  return `${slugify(mod.label, '-', 48) || 'lab'}.lab.json`
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined)
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.map(str).filter((s): s is string => Boolean(s)) : [])
const isStringArray = (v: unknown): v is string[] => Array.isArray(v) && v.every((s) => typeof s === 'string')

/** Guards what comes back from localStorage, so a hand-edited or half-written entry can't break the catalog. */
export function isUploadedLab(v: unknown): v is LabModule {
  if (!isObj(v) || !isObj(v.upload) || typeof v.upload.courseId !== 'string') return false
  if (![v.id, v.label, v.intelligenceLabId, v.summary].every((s) => typeof s === 'string') || !v.id || !v.label) return false
  if (!isStringArray(v.objectives) || !isStringArray(v.keyConcepts)) return false
  if (v.starterQuestions !== undefined && !isStringArray(v.starterQuestions)) return false
  const steps = Array.isArray(v.steps) && v.steps.every((s) => isObj(s) && typeof s.id === 'string' && typeof s.label === 'string')
  const stations = Array.isArray(v.stations) && v.stations.length > 0 && v.stations.every((s) => isObj(s) && typeof s.id === 'string' && typeof s.label === 'string' && isStringArray(s.equipment))
  return steps && stations
}

/**
 * Reads a lab file back into a draft. Also accepts a bare lab object, including a module
 * copied out of data/labCatalog.ts, so a teammate can paste one in without the wrapper.
 */
export function draftFromLabFile(raw: unknown, opts: { courseIds: string[]; fallbackCourseId: string }): { draft: LabDraft } | { error: string } {
  if (!isObj(raw)) return { error: 'That file isn’t a lab file. Lab files come from “Download lab file” in the Labs view.' }
  const lab = isObj(raw.lab) ? raw.lab : raw
  const label = str(lab.label) ?? str(lab.title) ?? str(lab.name)
  if (!label) return { error: 'This lab file has no lab name in it.' }

  const steps: LabStep[] = (Array.isArray(lab.steps) ? lab.steps : [])
    .map((s): LabStep | null => {
      if (typeof s === 'string') return s.trim() ? { id: stepIdFor(s), label: s.trim() } : null
      if (!isObj(s)) return null
      const stepLabel = str(s.label)
      if (!stepLabel) return null
      const id = str(s.id)
      return { id: id && STEP_ID.test(id) ? id : stepIdFor(stepLabel), label: stepLabel }
    })
    .filter((s): s is LabStep => s !== null)

  const stations = Array.isArray(lab.stations) ? lab.stations : []
  const equipment = strings(lab.equipment).length ? strings(lab.equipment) : isObj(stations[0]) ? strings(stations[0].equipment) : []
  const courseId = str(lab.courseId) ?? str(raw.courseId)
  const labId = str(lab.intelligenceLabId) ?? str(lab.lab_id)

  return {
    draft: {
      courseId: courseId && opts.courseIds.includes(courseId) ? courseId : opts.fallbackCourseId,
      label,
      summary: str(lab.summary) ?? '',
      steps: steps.map((s) => s.label).join('\n'),
      objectives: strings(lab.objectives).join('\n'),
      keyConcepts: strings(lab.keyConcepts).join(', '),
      equipment: equipment.join('\n'),
      starterQuestions: strings(lab.starterQuestions).join('\n'),
      intelligenceLabId: labId && LAB_ID.test(labId) ? labId : '',
      knownSteps: steps,
    },
  }
}

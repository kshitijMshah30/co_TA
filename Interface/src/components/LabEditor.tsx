/**
 * Upload or edit a course lab (TA workspace -> Course setup). Start from the manual (PDF, Word,
 * text or Markdown) and check what it filled in, import a lab file, or type it in. With the class
 * server, the manual is read by AI (lib/labAi.ts): steps, summary, objectives and starter questions;
 * without it, or if that fails, by the rule-based reader (lib/labManual.ts). The preview is
 * the student sidebar's own "This lab" block, so what the TA sees here is what students get.
 * Saving puts the lab in its course for every student in it.
 */
import { useEffect, useEffectEvent, useMemo, useRef, useState, type ReactNode } from 'react'
import { ArrowLeft, Check, ChevronRight, CircleAlert, FileText, Info, LoaderCircle, RefreshCw, Sparkles, Trash2, X } from 'lucide-react'
import { getCourses, type ManualInfo } from '../data/labCatalog'
import { editorKey, uploadedLabs, useLabStore, type EditorSnapshot, type LabEditorTarget, type PendingManual } from '../store/useLabStore'
import { useCatalog } from '../courses/useCourse'
import {
  LAB_FILE_MAX_BYTES,
  MANUAL_MAX_BYTES,
  MAX_LAB_STARTERS,
  applyOutline,
  draftFromLabFile,
  draftFromModule,
  emptyDraft,
  moduleFromDraft,
  newLabModuleId,
  splitConcepts,
  splitLines,
  suggestLabId,
  validateDraft,
  type DraftErrors,
  type DraftField,
  type LabDraft,
} from '../lib/labUpload'
import { outlineFoundContent, outlineFromManual, titleFromFileName, type ManualOutline } from '../lib/labManual'
import { MANUAL_ACCEPT, manualKind, readManualText, type ManualText } from '../lib/manualText'
import { deleteManual, saveManual } from '../lib/labFiles'
import { readLabWithAi } from '../lib/labAi'
import { useCourseStore } from '../store/useCourseStore'
import { AUTH_BASE_URL, COURSE_STORE } from '../services/config'
import { ManualDropZone } from './ManualDropZone'
import { LabSpecs, UploadedTag } from './LabSpecs'

const NO_MANUAL: PendingManual = { file: null, info: null, removed: false, status: 'idle', message: '' }
/** Same invalid treatment as the sign-in form. */
const INVALID = 'aria-[invalid=true]:border-alert aria-[invalid=true]:focus:ring-alert/20'
const CONTENT_FIELDS: DraftField[] = ['label', 'summary', 'steps', 'objectives', 'keyConcepts', 'equipment', 'starterQuestions']
/** Where focus goes when saving finds a problem, in page order. */
const FIELD_IDS: Array<[DraftField, string]> = [
  ['courseId', 'lab-course'],
  ['label', 'lab-name'],
  ['steps', 'lab-steps'],
  ['starterQuestions', 'lab-starters'],
  ['intelligenceLabId', 'lab-kb-id'],
]

function formatBytes(n: number): string {
  return n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`
}

function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`
}

function listJoin(parts: string[]): string {
  return parts.length <= 1 ? (parts[0] ?? '') : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`
}

function kindLabel(info: ManualInfo): string {
  const kind = manualKind(info)
  return kind === 'pdf' ? 'PDF' : kind === 'word' ? 'Word' : kind === 'text' ? 'Text' : (info.name.split('.').pop() ?? 'File').toUpperCase()
}

function describeFill(o: ManualOutline, filled: DraftField[], pages?: number, byAi = false): string {
  const read = `${pages ? `Read ${plural(pages, 'page')}` : 'Read the manual'}${byAi ? ' with AI' : ''}.`
  const parts = filled.map((f) =>
    f === 'label'
      ? 'the name'
      : f === 'summary'
        ? 'a summary'
        : f === 'steps'
          ? plural(o.steps.length, 'step')
          : f === 'objectives'
            ? plural(o.objectives.length, 'objective')
            : f === 'keyConcepts'
              ? plural(o.keyConcepts.length, 'key concept')
              : f === 'starterQuestions'
                ? plural(o.starterQuestions?.length ?? 0, 'starter question')
                : plural(o.equipment.length, 'piece of equipment', 'pieces of equipment'),
  )
  if (!parts.length) {
    return o.label || outlineFoundContent(o)
      ? `${read} The fields it covers already have your text, so nothing changed.`
      : `${read} Couldn’t find a title, sections or numbered steps in it. Fill in the details below; the manual is still saved with the lab.`
  }
  if (!outlineFoundContent(o)) return `${read} No clear sections or numbered steps, so only ${listJoin(parts)} came from it. Add the rest below.`
  return `${read} Filled in ${listJoin(parts)}. Check them below.`
}

export function LabEditor({ target }: { target: LabEditorTarget }) {
  useCatalog()
  const labs = uploadedLabs()
  const saveLab = useLabStore((s) => s.saveLab)
  const removeLab = useLabStore((s) => s.removeLab)
  const closeEditor = useLabStore((s) => s.closeEditor)
  const setJustSaved = useLabStore((s) => s.setJustSaved)
  const courses = getCourses()
  const courseIds = courses.map((c) => c.id)
  const key = editorKey(target)

  const existing = target.mode === 'edit' ? labs.find((l) => l.id === target.labId) : undefined
  const [restored] = useState<EditorSnapshot | null>(() => {
    const stash = useLabStore.getState().stash
    return stash?.key === key ? stash.snapshot : null
  })
  const [initial] = useState<LabDraft>(() => {
    const courseId = target.mode === 'new' ? target.courseId : (existing?.upload?.courseId ?? '')
    return existing ? draftFromModule(existing, courseId) : emptyDraft(courseId)
  })
  const [draft, setDraft] = useState<LabDraft>(() => restored?.draft ?? initial)
  // Fields the student wrote (a manual never overwrites these) and fields the manual filled.
  const [touched, setTouched] = useState<Set<DraftField>>(() => new Set(restored?.touched ?? (existing ? CONTENT_FIELDS.filter((f) => initial[f].trim()) : [])))
  const [fromManual, setFromManual] = useState<Set<DraftField>>(() => new Set(restored?.fromManual ?? []))
  const [labIdEdited, setLabIdEdited] = useState(() => restored?.labIdEdited ?? Boolean(existing))
  const [manual, setManual] = useState<PendingManual>(() => restored?.manual ?? (existing?.upload?.manual ? { ...NO_MANUAL, info: existing.upload.manual } : NO_MANUAL))
  const [submitted, setSubmitted] = useState(false)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState('')
  const [advancedOpen, setAdvancedOpen] = useState(false)
  // Focus moves to the first problem once React has shown its message (and opened "Advanced" if needed).
  const [focusRequest, setFocusRequest] = useState<{ id: string } | null>(null)
  useEffect(() => {
    if (focusRequest) document.getElementById(focusRequest.id)?.focus()
  }, [focusRequest])

  const replaceRef = useRef<HTMLInputElement>(null)
  const readToken = useRef(0)
  const done = useRef(false)
  const latest = useRef<EditorSnapshot>({ draft, touched: [...touched], fromManual: [...fromManual], labIdEdited, manual })
  useEffect(() => {
    latest.current = { draft, touched: [...touched], fromManual: [...fromManual], labIdEdited, manual }
  })

  // Another lab's id can't be reused; this one's own id is fine.
  const takenIds = useMemo(
    () =>
      courses
        .flatMap((c) => c.modules)
        .filter((m) => m.id !== existing?.id)
        .map((m) => m.intelligenceLabId),
    [courses, existing?.id],
  )

  const withDerivedId = (d: LabDraft, edited: boolean): LabDraft => (edited ? d : { ...d, intelligenceLabId: d.label.trim() ? suggestLabId(d.label, takenIds) : '' })

  const change = (field: DraftField, value: string) => {
    setDraft((d) => withDerivedId({ ...d, [field]: value }, labIdEdited))
    setTouched((t) => (t.has(field) ? t : new Set(t).add(field)))
    setFromManual((f) => {
      if (!f.has(field)) return f
      const next = new Set(f)
      next.delete(field)
      return next
    })
  }

  const fill = (outline: ManualOutline): DraftField[] => {
    const now = latest.current
    // What an earlier manual filled (and the student left alone) goes back to where it started,
    // so a replaced manual never leaves its steps behind under the new one's name.
    const cleared = { ...now.draft }
    for (const f of now.fromManual) cleared[f] = initial[f]
    const { draft: next, filled } = applyOutline(cleared, outline, new Set(now.touched))
    setDraft(withDerivedId(next, now.labIdEdited))
    setFromManual(new Set(filled))
    return filled
  }

  const importLabFile = async (file: File) => {
    const fail = (message: string) => setManual((m) => ({ ...m, status: 'error', message }))
    if (file.size > LAB_FILE_MAX_BYTES) return fail('That .json file is too big to be a lab file.')
    let raw: unknown
    try {
      raw = JSON.parse(await file.text())
    } catch {
      return fail('That .json file couldn’t be read. Lab files come from “Download lab file” in the Labs view.')
    }
    const result = draftFromLabFile(raw, { courseIds, fallbackCourseId: latest.current.draft.courseId })
    if ('error' in result) return fail(result.error)
    const d = result.draft
    const keepId = Boolean(d.intelligenceLabId)
    const manualName = (raw as { lab?: { manualName?: unknown } }).lab?.manualName
    setDraft(withDerivedId(d, keepId))
    setLabIdEdited(keepId)
    setTouched(new Set())
    setFromManual(new Set(CONTENT_FIELDS.filter((f) => d[f].trim())))
    if (keepId && takenIds.includes(d.intelligenceLabId)) setAdvancedOpen(true)
    setManual((m) => ({
      ...m,
      status: 'imported',
      message: `Imported “${d.label}” from ${file.name}. Check it over, then save.${typeof manualName === 'string' ? ` Lab files don’t carry the manual (${manualName}); add it here if you have it.` : ''}`,
    }))
  }

  const attach = async (file: File) => {
    const kind = manualKind(file)
    if (kind === 'lab-file') return importLabFile(file)
    if (kind === 'other') return setManual((m) => ({ ...m, status: 'error', message: `${file.name} isn’t a format I can store. Use a PDF, Word, text or Markdown file.` }))
    if (file.size > MANUAL_MAX_BYTES) return setManual((m) => ({ ...m, status: 'error', message: `${file.name} is ${formatBytes(file.size)}. Manuals up to 25 MB fit.` }))

    const token = ++readToken.current
    const base: ManualInfo = { name: file.name, type: file.type || (kind === 'pdf' ? 'application/pdf' : kind === 'text' ? 'text/plain' : ''), size: file.size }
    const useAi = COURSE_STORE === 'server'
    setManual({ file, info: base, removed: false, status: 'reading', message: useAi ? 'Reading the manual with AI…' : 'Reading the manual…' })
    let read: ManualText | null = null
    try {
      read = await readManualText(file)
    } catch {
      read = null
    }
    if (token !== readToken.current) return // a newer file replaced this one while it was being read
    const info: ManualInfo = read?.pages ? { ...base, pages: read.pages } : base

    if (!read?.text.trim()) {
      fill({ label: titleFromFileName(file.name), steps: [], objectives: [], equipment: [], keyConcepts: [] })
      const why = kind === 'pdf' ? 'This PDF has no text layer (it may be a scan)' : kind === 'word' ? 'Older .doc files can’t be read here' : 'I couldn’t read text from it'
      setManual({ file, info, removed: false, status: 'unreadable', message: `${why}. It’s still saved with the lab; fill in the details below.` })
      return
    }
    let outline = outlineFromManual(read.text, file.name)
    let byAi = false
    let aiProblem = ''
    if (useAi) {
      try {
        outline = await readLabWithAi({ fileName: file.name, text: read.text }, { baseUrl: AUTH_BASE_URL, taKey: useCourseStore.getState().taKey })
        byAi = true
      } catch (err) {
        aiProblem = ` (${(err as Error).message.replace(/\.$/, '')}; used the built-in reader instead.)`
      }
      if (token !== readToken.current) return
    }
    const filled = fill(outline)
    setManual({ file, info, removed: false, status: 'read', byAi, message: describeFill(outline, filled, read.pages, byAi) + aiProblem })
  }

  const removeManual = () => {
    readToken.current++
    setManual({ ...NO_MANUAL, removed: Boolean(existing?.upload?.manual) })
  }

  // A file dropped on the library, or one whose read was cut short by leaving the view, is read on arrival.
  const [arrivingFile] = useState<File | null>(() =>
    restored ? (restored.manual.status === 'reading' ? restored.manual.file : null) : target.mode === 'new' ? (target.file ?? null) : null,
  )
  const started = useRef(false)
  const readArrivingFile = useEffectEvent((file: File) => {
    if (started.current) return
    started.current = true
    void attach(file)
  })
  useEffect(() => {
    if (arrivingFile) readArrivingFile(arrivingFile)
  }, [arrivingFile])

  // Leaving for another view parks the work here so coming back picks it up again.
  useEffect(
    () => () => {
      if (!done.current) useLabStore.getState().stashEditor(key, latest.current)
    },
    [key],
  )

  const errors: DraftErrors = validateDraft(draft, { takenLabIds: takenIds, courseIds })
  // An id the student never touched follows the name; asking for one before there is a name only confuses.
  if (!labIdEdited && !draft.label.trim()) delete errors.intelligenceLabId
  const shown: DraftErrors = submitted ? errors : {}
  const reading = manual.status === 'reading'
  const preview = useMemo(() => moduleFromDraft(draft, { id: 'preview', now: 0 }), [draft])
  const stepCount = splitLines(draft.steps).length
  const conceptCount = splitConcepts(draft.keyConcepts).length
  const source = manual.status === 'imported' ? 'from lab file' : manual.byAi ? 'from AI' : 'from manual'
  const starterCount = splitLines(draft.starterQuestions).length

  const tag = (f: DraftField) =>
    fromManual.has(f) ? <span className="rounded bg-gold-soft px-1.5 py-px font-mono text-[10px] uppercase tracking-wide text-gold-deep">{source}</span> : null
  const described = (id: string, f: DraftField, hasHint = true) => ({
    'aria-invalid': shown[f] ? true : undefined,
    'aria-describedby': shown[f] ? `${id}-error` : hasHint ? `${id}-hint` : undefined,
  })

  const isDirty = () => JSON.stringify(draft) !== JSON.stringify(initial) || manual.file !== null || manual.removed

  const leave = () => {
    if (isDirty() && !window.confirm(existing ? 'Discard your changes to this lab?' : 'Discard this lab? Nothing has been saved yet.')) return
    done.current = true
    closeEditor()
  }

  const save = async () => {
    setSubmitted(true)
    const firstBad = FIELD_IDS.find(([f]) => errors[f])
    if (firstBad) {
      if (firstBad[0] === 'intelligenceLabId') setAdvancedOpen(true)
      setFocusRequest({ id: firstBad[1] })
      return
    }
    if (reading || saving) return
    setSaving(true)
    const id = existing?.id ?? newLabModuleId(draft.label)
    let info: ManualInfo | undefined = manual.info ?? undefined
    let warning: string | undefined
    if (manual.file && manual.info) {
      try {
        await saveManual(id, manual.file)
      } catch {
        info = existing?.upload?.manual
        warning = 'This browser wouldn’t store the manual, so the lab was saved without it. Try a smaller file or another browser.'
      }
    } else if (manual.removed) {
      await deleteManual(id).catch(() => {})
      info = undefined
    }
    try {
      await saveLab(moduleFromDraft(draft, { id, previous: existing, manual: info, now: Date.now() }))
    } catch (err) {
      setSaving(false)
      setSaveError((err as Error).message)
      return
    }
    done.current = true
    closeEditor()
    setJustSaved({ id, warning })
  }

  const remove = async () => {
    if (!existing || !window.confirm(`Delete “${existing.label}”? Students in the course stop seeing it. Their past sessions in it stay in their history.`)) return
    try {
      await removeLab(existing.id)
      done.current = true
    } catch (err) {
      setSaveError((err as Error).message)
    }
  }

  if (target.mode === 'edit' && !existing) {
    return (
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-5xl px-4 py-6 md:px-6 md:py-8">
          <p className="card px-5 py-6 text-center text-[13.5px] text-ink-2">
            That lab isn’t in this course anymore.{' '}
            <button
              type="button"
              className="font-medium text-scope-deep hover:underline"
              onClick={() => {
                done.current = true
                closeEditor()
              }}
            >
              Back to course
            </button>
          </p>
        </div>
      </div>
    )
  }

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-6 px-4 py-6 md:px-6 md:py-8">
        <header className="anim-rise flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="eyebrow mb-2">Course setup · {existing ? 'Edit lab' : 'Upload a lab'}</p>
            <h1 className="font-display text-[30px] font-medium leading-[1.1] tracking-[-0.01em] text-ink md:text-[36px]">{existing ? 'Edit lab' : 'Upload a lab'}</h1>
            <p className="mt-2 max-w-xl text-[13.5px] text-ink-2">
              {existing ? 'Changes reach every student in the course, including sessions they resume.' : 'Start from the manual and check what it fills in, or type the lab in yourself. Students in the course see it once you save.'}
            </p>
          </div>
          <button type="button" className="chip" onClick={leave}>
            <ArrowLeft size={14} aria-hidden="true" /> Back to course
          </button>
        </header>

        <div className="grid gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
          <form
            className="anim-rise-2 card flex flex-col gap-5 p-5 md:p-6"
            onSubmit={(e) => {
              e.preventDefault()
              void save()
            }}
            noValidate
            aria-label={existing ? `Edit ${existing.label}` : 'Upload a lab'}
          >
            {/* Manual */}
            <section className="flex flex-col gap-2" aria-labelledby="manual-h">
              <div className="flex items-center gap-2">
                <h2 id="manual-h" className="text-[13px] font-medium text-ink">
                  Lab manual
                </h2>
                <span className="text-[12px] text-ink-muted">optional</span>
              </div>
              {manual.info ? (
                <div className="flex items-center gap-3 rounded-lg border border-line bg-paper p-2.5">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-ink text-paper-2" aria-hidden="true">
                    <FileText size={17} />
                  </span>
                  <div className="min-w-0 flex-1 leading-tight">
                    <p className="truncate text-[13px] font-medium text-ink" title={manual.info.name}>
                      {manual.info.name}
                    </p>
                    <p className="mt-0.5 text-[12px] text-ink-muted">
                      {kindLabel(manual.info)} · {formatBytes(manual.info.size)}
                      {manual.info.pages ? ` · ${plural(manual.info.pages, 'page')}` : ''}
                      {!manual.file ? ' · saved with this lab' : ''}
                    </p>
                  </div>
                  {reading ? (
                    <LoaderCircle size={16} className="mx-2 shrink-0 animate-spin text-gold-deep" aria-label="Reading" />
                  ) : (
                    <button type="button" className="chip h-8 px-2.5 text-[12.5px]" onClick={() => replaceRef.current?.click()}>
                      <RefreshCw size={13} aria-hidden="true" /> Replace
                    </button>
                  )}
                  <button type="button" className="icon-btn h-8 w-8 shrink-0" onClick={removeManual} aria-label={`Remove ${manual.info.name}`} title="Remove">
                    <X size={15} aria-hidden="true" />
                  </button>
                  <input
                    ref={replaceRef}
                    type="file"
                    accept={MANUAL_ACCEPT}
                    hidden
                    onChange={(e) => {
                      const file = e.target.files?.[0]
                      if (file) void attach(file)
                      e.target.value = ''
                    }}
                  />
                </div>
              ) : (
                <ManualDropZone compact onFile={(file) => void attach(file)} />
              )}
              {manual.message && <StatusLine status={manual.status} text={manual.message} />}
            </section>

            <Field id="lab-course" label="Course" error={shown.courseId}>
              <select id="lab-course" className={`field ${INVALID}`} value={draft.courseId} onChange={(e) => change('courseId', e.target.value)} {...described('lab-course', 'courseId', false)}>
                {courses.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.code} · {c.title}
                  </option>
                ))}
              </select>
            </Field>

            <Field id="lab-name" label="Lab name" tag={tag('label')} error={shown.label} hint="Shown in the lab list. Lead with the lab number, like the course labs do.">
              <input
                id="lab-name"
                className={`field field-text ${INVALID}`}
                placeholder="Lab 3 · Thévenin Equivalents"
                value={draft.label}
                onChange={(e) => change('label', e.target.value)}
                maxLength={120}
                autoComplete="off"
                {...described('lab-name', 'label')}
              />
            </Field>

            <Field id="lab-summary" label="Summary" tag={tag('summary')} hint="One or two sentences: what students build and what they measure.">
              <textarea
                id="lab-summary"
                className="field field-text min-h-[68px] max-h-[220px] resize-y leading-6"
                placeholder="Measure a network’s open-circuit voltage and short-circuit current, then check the Thévenin equivalent with a load sweep."
                value={draft.summary}
                onChange={(e) => change('summary', e.target.value)}
                maxLength={600}
                {...described('lab-summary', 'summary')}
              />
            </Field>

            <Field
              id="lab-steps"
              label="Procedure steps"
              tag={tag('steps')}
              aside={stepCount ? plural(stepCount, 'step') : undefined}
              error={shown.steps}
              hint="One per line, in order. Students pick one as “Current step”, which tells the TA where in the manual they are. Ending a line with its section, like (§4.2), helps them find it."
            >
              <textarea
                id="lab-steps"
                className={`field field-text min-h-[148px] max-h-[360px] resize-y leading-6 ${INVALID}`}
                placeholder={'Build the network in Figure 2 (§4.1)\nMeasure the open-circuit voltage (§4.2)\nMeasure the short-circuit current (§4.3)'}
                value={draft.steps}
                onChange={(e) => change('steps', e.target.value)}
                {...described('lab-steps', 'steps')}
              />
            </Field>

            <div className="grid gap-5 md:grid-cols-2">
              <Field id="lab-objectives" label="Objectives" tag={tag('objectives')} hint="One per line.">
                <textarea
                  id="lab-objectives"
                  className="field field-text min-h-[112px] max-h-[300px] resize-y leading-6"
                  placeholder={'Measure V_oc and I_sc\nCompare R_th with the DMM'}
                  value={draft.objectives}
                  onChange={(e) => change('objectives', e.target.value)}
                  {...described('lab-objectives', 'objectives')}
                />
              </Field>
              <Field id="lab-equipment" label="Bench equipment" tag={tag('equipment')} hint="One per line. Every bench gets this list.">
                <textarea
                  id="lab-equipment"
                  className="field field-text min-h-[112px] max-h-[300px] resize-y leading-6"
                  value={draft.equipment}
                  onChange={(e) => change('equipment', e.target.value)}
                  {...described('lab-equipment', 'equipment')}
                />
              </Field>
            </div>

            <Field
              id="lab-starters"
              label="Starter questions"
              tag={tag('starterQuestions')}
              aside={starterCount ? `${starterCount} / ${MAX_LAB_STARTERS}` : undefined}
              error={shown.starterQuestions}
              hint="One per line. Students see these on an empty chat for this lab. Leave empty to build them from the steps."
            >
              <textarea
                id="lab-starters"
                className="field field-text min-h-[96px] max-h-[260px] resize-y leading-6"
                placeholder="My output voltage drops a lot when I attach the load resistor."
                value={draft.starterQuestions}
                onChange={(e) => change('starterQuestions', e.target.value)}
                {...described('lab-starters', 'starterQuestions')}
              />
            </Field>

            <Field id="lab-concepts" label="Key concepts" tag={tag('keyConcepts')} aside={conceptCount ? `${conceptCount}` : undefined} hint="Separate with commas, like: Ohm’s law, KVL, Loading">
              <input
                id="lab-concepts"
                className="field field-text"
                placeholder="Thévenin equivalent, Norton equivalent, Loading"
                value={draft.keyConcepts}
                onChange={(e) => change('keyConcepts', e.target.value)}
                autoComplete="off"
                {...described('lab-concepts', 'keyConcepts')}
              />
            </Field>

            <details
              className="group rounded-lg border border-line bg-paper px-3 py-2.5"
              open={advancedOpen || Boolean(shown.intelligenceLabId)}
              onToggle={(e) => setAdvancedOpen(e.currentTarget.open)}
            >
              <summary className="flex cursor-pointer list-none items-center gap-1.5 text-[13px] font-medium text-ink-2 select-none [&::-webkit-details-marker]:hidden">
                <ChevronRight size={14} className="transition-transform group-open:rotate-90" aria-hidden="true" /> Advanced
                <span className="ml-auto truncate font-mono text-[11.5px] font-normal text-ink-muted">{draft.intelligenceLabId}</span>
              </summary>
              <div className="mt-3">
                <Field
                  id="lab-kb-id"
                  label="Knowledge-base id"
                  error={shown.intelligenceLabId}
                  hint="Sent with every question as lab_id, so the TA backend knows which manual to search. Leave it unless the backend team gives you the id their knowledge base uses."
                >
                  <input
                    id="lab-kb-id"
                    className={`field field-text font-mono text-[13px] ${INVALID}`}
                    value={draft.intelligenceLabId}
                    onChange={(e) => {
                      setLabIdEdited(true)
                      setDraft((d) => ({ ...d, intelligenceLabId: e.target.value.trim().toLowerCase() }))
                    }}
                    spellCheck={false}
                    autoComplete="off"
                    {...described('lab-kb-id', 'intelligenceLabId')}
                  />
                </Field>
              </div>
            </details>

            <div className="flex flex-wrap items-center gap-2 border-t border-line pt-4">
              <button
                type="submit"
                disabled={saving || reading}
                className="inline-flex h-10 items-center justify-center gap-2 rounded-lg bg-ink px-4 text-[14px] font-medium text-paper-2 transition-[background-color,transform] hover:bg-gold-deep active:scale-[0.99] disabled:cursor-wait disabled:opacity-70"
              >
                {saving ? <LoaderCircle size={16} className="animate-spin" aria-hidden="true" /> : <Check size={16} aria-hidden="true" />}
                {existing ? 'Save changes' : 'Save lab'}
              </button>
              <button type="button" className="chip" onClick={leave}>
                Cancel
              </button>
              {reading && <span className="text-[12px] text-ink-muted">Saving waits for the manual to finish reading.</span>}
              {existing && (
                <button type="button" className="ml-auto inline-flex items-center gap-1.5 text-[12.5px] font-medium text-ink-muted hover:text-alert" onClick={() => void remove()}>
                  <Trash2 size={13} aria-hidden="true" /> Delete lab
                </button>
              )}
            </div>
            {saveError && (
              <p role="alert" className="-mt-2 text-[12.5px] text-alert">
                Couldn’t save: {saveError}
              </p>
            )}
            {submitted && Object.keys(errors).length > 0 && (
              <p role="alert" className="-mt-2 text-[12.5px] text-alert">
                Fix the highlighted field{Object.keys(errors).length === 1 ? '' : 's'} to save.
              </p>
            )}
          </form>

          <aside className="anim-rise-3 card flex flex-col gap-5 p-5 lg:sticky lg:top-6 lg:self-start" aria-label="Preview of the lab in the sidebar">
            <div className="flex items-baseline justify-between gap-2">
              <p className="eyebrow">Preview</p>
              <span className="text-[11.5px] text-ink-muted">as it shows in the sidebar</span>
            </div>
            <div className="flex flex-col gap-1">
              <span className="eyebrow">Lab module</span>
              <div className={`field truncate ${preview.label ? '' : 'text-ink-muted'}`}>{preview.label || 'Lab name'}</div>
            </div>
            <div className="flex flex-col gap-1.5">
              <span className="eyebrow">Current step</span>
              {preview.steps.length > 0 ? (
                <ol className="flex flex-col gap-1 text-[13px] leading-5 text-ink-2">
                  {preview.steps.slice(0, 8).map((s, i) => (
                    <li key={s.id} className="flex gap-2">
                      <span className="mt-[2px] w-4 shrink-0 font-mono text-[11px] text-ink-muted">{i + 1}.</span>
                      <span className="min-w-0">{s.label}</span>
                    </li>
                  ))}
                  {preview.steps.length > 8 && <li className="pl-6 text-[12px] text-ink-muted">and {preview.steps.length - 8} more</li>}
                </ol>
              ) : (
                <p className="text-[12.5px] leading-5 text-ink-muted">No steps yet, so students can only pick “Not sure (let the TA infer)”.</p>
              )}
            </div>
            <LabSpecs id="lab-specs-preview" mod={preview} equipment={preview.stations[0]?.equipment ?? []} equipmentTitle="Bench 01 equipment" badge={<UploadedTag />} />
          </aside>
        </div>
      </div>
    </div>
  )
}

function Field({ id, label, tag, aside, hint, error, children }: { id: string; label: string; tag?: ReactNode; aside?: string; hint?: string; error?: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center gap-2">
        <label htmlFor={id} className="text-[13px] font-medium text-ink">
          {label}
        </label>
        {tag}
        {aside && <span className="ml-auto font-mono text-[11px] text-ink-muted">{aside}</span>}
      </div>
      {children}
      {error ? (
        <p id={`${id}-error`} className="text-[12.5px] text-alert">
          {error}
        </p>
      ) : hint ? (
        <p id={`${id}-hint`} className="text-[12px] leading-5 text-ink-muted">
          {hint}
        </p>
      ) : null}
    </div>
  )
}

function StatusLine({ status, text }: { status: PendingManual['status']; text: string }) {
  const tone = status === 'error' ? 'text-alert' : status === 'read' || status === 'imported' ? 'text-scope-deep' : 'text-ink-muted'
  const Icon = status === 'reading' ? LoaderCircle : status === 'error' ? CircleAlert : status === 'unreadable' ? Info : Sparkles
  return (
    <p role="status" aria-live="polite" className={`flex items-start gap-1.5 text-[12.5px] leading-5 ${tone}`}>
      <Icon size={14} className={`mt-[3px] shrink-0 ${status === 'reading' ? 'animate-spin' : ''}`} aria-hidden="true" />
      <span>{text}</span>
    </p>
  )
}

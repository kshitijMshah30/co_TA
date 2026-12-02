/**
 * Course setup -> Microcontroller: which board the course's students see in their Pinout tab.
 * Free ways in: pick a built-in board (boards/builtIn.ts), paste the maker's pin table
 * (boards/pinTable.ts), or type it. Optional, paid: upload the board's pinout for the AI to read
 * (lib/boardAi.ts -> server/board-ai.mjs), only shown when built with VITE_BOARD_AI=true.
 * Pasted, typed and AI boards open the board editor, where the TA checks every pin before saving.
 * See docs/BOARDS.md.
 */
import { useMemo, useRef, useState, type DragEvent, type FormEvent } from 'react'
import { ArrowDown, ArrowUp, ArrowUpDown, Check, CircleAlert, ClipboardPaste, Cpu, FileUp, Loader2, Pencil, Plus, Sparkles, Trash2, Upload, X } from 'lucide-react'
import { useCourseStore } from '../../store/useCourseStore'
import { BUILT_IN_BOARDS } from '../../boards/builtIn'
import { boardError, emptyBoard, newHeader, pinCount, slug, splitFunctions } from '../../boards/board'
import { parsePinTable } from '../../boards/pinTable'
import type { BoardProfile, PinSide } from '../../boards/types'
import type { CourseProfile } from '../../courses/types'
import { BOARD_ACCEPT, boardFileError, boardFileKind, pdfPageCount, readBoardWithAi } from '../../lib/boardAi'
import { AUTH_BASE_URL, BOARD_AI, COURSE_STORE } from '../../services/config'
import { BoardDiagram, BoardLegend } from '../BoardDiagram'

type Notice = { tone: 'ok' | 'error'; text: string } | null

interface Draft {
  board: BoardProfile
  /** Set when the AI filled it in: the file it read and what it says to double-check. */
  ai?: { file: File; problems: string[]; preview: FilePreview }
  /** Opened from "Paste a pin table": start with the paste box open. */
  paste?: boolean
}

/** The uploaded file, ready to show next to the form: an object URL (PDF, picture) or its text. */
interface FilePreview {
  kind: 'pdf' | 'image' | 'text'
  url?: string
  text?: string
}

const SOURCE_LABEL: Record<BoardProfile['source'], string> = { 'built-in': 'Built in', ai: 'Read by AI', typed: 'Typed in' }

/** Saving a board means students should see it, so the tool is turned on with it. */
function withBoard(course: CourseProfile, board: BoardProfile | null): CourseProfile {
  return { ...course, board, tools: board ? { ...course.tools, board: true } : course.tools }
}

export function BoardCard({ course }: { course: CourseProfile }) {
  const saveCourse = useCourseStore((s) => s.saveCourse)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [notice, setNotice] = useState<Notice>(null)
  const [busy, setBusy] = useState(false)
  const [reading, setReading] = useState<string | null>(null)
  const [pick, setPick] = useState(BUILT_IN_BOARDS[0]?.id ?? '')
  const board = course.board
  // AI reading costs money per upload, so it is off unless the build turns it on (VITE_BOARD_AI=true).
  const aiAvailable = BOARD_AI && COURSE_STORE === 'server'

  const save = async (next: BoardProfile | null, ok: string) => {
    setBusy(true)
    try {
      await saveCourse(withBoard(course, next))
      setNotice({ tone: 'ok', text: ok })
      return true
    } catch (err) {
      setNotice({ tone: 'error', text: (err as Error).message })
      return false
    } finally {
      setBusy(false)
    }
  }

  const useBuiltIn = () => {
    const b = BUILT_IN_BOARDS.find((x) => x.id === pick)
    if (!b) return
    if (board && !window.confirm(`Replace ${board.name} with ${b.name}?`)) return
    void save(structuredClone(b), `Saved. Students in ${course.code} see the ${b.name} in their Pinout tab.`)
  }

  const remove = () => {
    if (!board || !window.confirm(`Remove ${board.name} from ${course.code}? Students’ Pinout tab will say no board has been added.`)) return
    void save(null, `Removed. Turn off “Microcontroller pinout” above to hide the tab too.`)
  }

  const upload = async (file: File) => {
    setNotice(null)
    const kind = boardFileKind(file)
    const problem = boardFileError(file, kind === 'pdf' ? await pdfPageCount(file) : undefined)
    if (problem) return setNotice({ tone: 'error', text: problem })
    setReading(file.name)
    try {
      const read = await readBoardWithAi(file, { baseUrl: AUTH_BASE_URL, taKey: useCourseStore.getState().taKey })
      const preview: FilePreview = kind === 'text' ? { kind, text: await file.text() } : { kind: kind === 'pdf' ? 'pdf' : 'image', url: URL.createObjectURL(file) }
      setDraft({ board: read.board, ai: { file, problems: read.problems, preview } })
    } catch (err) {
      setNotice({ tone: 'error', text: `${(err as Error).message} You can still pick a built-in board or type the pins in.` })
    } finally {
      setReading(null)
    }
  }

  const close = () => {
    if (draft?.ai?.preview.url) URL.revokeObjectURL(draft.ai.preview.url)
    setDraft(null)
  }

  if (draft)
    return (
      <BoardEditor
        course={course}
        draft={draft}
        busy={busy}
        onCancel={close}
        onSave={async (b) => {
          if (await save(b, `Saved. Students in ${course.code} see the ${b.name} in their Pinout tab.`)) close()
        }}
      />
    )

  return (
    <section className="card flex flex-col gap-4 p-5" aria-labelledby="board-h">
      <h3 id="board-h" className="flex items-center gap-2 font-display text-xl">
        <Cpu size={18} className="text-gold-deep" aria-hidden="true" /> Microcontroller
      </h3>
      <p className="text-[13px] text-ink-2">
        The board students use in this course. They get a drawn pinout they can search, and its warnings before they wire.
        {!course.tools.board && ' Saving a board turns on the Pinout tab for students.'}
      </p>

      {board ? (
        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-line bg-paper px-4 py-3">
          <div className="min-w-0 flex-1">
            <p className="text-[14px] font-medium text-ink">{board.name}</p>
            <p className="text-[12.5px] text-ink-muted">
              {[board.chip, `${pinCount(board)} pins on ${board.headers.length} header${board.headers.length === 1 ? '' : 's'}`, SOURCE_LABEL[board.source] + (board.sourceFile ? ` from ${board.sourceFile}` : '')]
                .filter(Boolean)
                .join(' · ')}
            </p>
            {!course.tools.board && <p className="mt-1 text-[12px] text-alert">The Pinout tab is off, so students don’t see this board. Turn on “Microcontroller pinout” above.</p>}
          </div>
          <div className="flex items-center gap-1">
            <button type="button" className="chip" onClick={() => setDraft({ board: structuredClone(board) })} disabled={busy}>
              <Pencil size={13} aria-hidden="true" /> Edit pins
            </button>
            <button type="button" className="icon-btn hover:text-alert" onClick={remove} disabled={busy} aria-label={`Remove ${board.name}`} title="Remove board">
              <Trash2 size={15} aria-hidden="true" />
            </button>
          </div>
        </div>
      ) : (
        <p className="rounded-lg border border-dashed border-line-2 bg-paper px-4 py-3 text-[13px] text-ink-muted">No board yet.</p>
      )}

      <div className="grid gap-4 xl:grid-cols-2">
        <div className="flex flex-col gap-2 rounded-lg border border-line p-4">
          <h4 className="text-[13.5px] font-semibold text-ink">Pick a built-in board</h4>
          <p className="text-[12.5px] leading-5 text-ink-2">Already written and checked from the maker’s documentation. Nothing to upload.</p>
          <label htmlFor="builtin-board" className="sr-only">
            Built-in board
          </label>
          <select id="builtin-board" className="field field-text" value={pick} onChange={(e) => setPick(e.target.value)}>
            {BUILT_IN_BOARDS.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
          <button type="button" className="chip w-fit" onClick={useBuiltIn} disabled={busy || !pick || board?.id === pick}>
            <Check size={14} aria-hidden="true" /> {board?.id === pick ? 'In use' : 'Use this board'}
          </button>
        </div>

        <div className="flex flex-col gap-2 rounded-lg border border-line p-4">
          <h4 className="flex items-center gap-1.5 text-[13.5px] font-semibold text-ink">
            <ClipboardPaste size={14} className="text-gold-deep" aria-hidden="true" /> Board not listed? Paste its pin table
          </h4>
          <p className="text-[12.5px] leading-5 text-ink-2">
            Copy the pin table from the board maker’s website or user guide and paste it in. Every row becomes a pin, and you check the drawing before saving.
          </p>
          <button type="button" className="chip w-fit" onClick={() => setDraft({ board: { ...emptyBoard(), headers: [] }, paste: true })} disabled={busy || reading !== null}>
            <ClipboardPaste size={14} aria-hidden="true" /> Paste a pin table
          </button>
          <button type="button" className="inline-flex w-fit items-center gap-1.5 text-[12.5px] font-medium text-scope-deep hover:underline" onClick={() => setDraft({ board: emptyBoard() })} disabled={busy || reading !== null}>
            <Pencil size={13} aria-hidden="true" /> Or type the pins in
          </button>
          {aiAvailable && (
            <div className="mt-2 flex flex-col gap-2 border-t border-line pt-3">
              <p className="flex items-center gap-1.5 text-[12.5px] font-medium text-ink">
                <Sparkles size={13} className="text-gold-deep" aria-hidden="true" /> Or let the AI read a PDF or picture of the pinout
              </p>
              <p className="text-[12px] leading-5 text-ink-muted">Each read is billed to the class server’s Anthropic key.</p>
              {reading ? (
                <p role="status" className="flex items-center gap-2 rounded-lg border border-gold/40 bg-gold-soft px-3 py-3 text-[13px] text-gold-deep">
                  <Loader2 size={15} className="animate-spin" aria-hidden="true" /> Reading {reading}… this can take up to a minute.
                </p>
              ) : (
                <BoardDropZone onFile={(f) => void upload(f)} disabled={busy} />
              )}
            </div>
          )}
        </div>
      </div>
      <NoticeLine notice={notice} />
    </section>
  )
}

function BoardDropZone({ onFile, disabled }: { onFile: (f: File) => void; disabled: boolean }) {
  const ref = useRef<HTMLInputElement>(null)
  const [over, setOver] = useState(false)
  const onDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    setOver(false)
    const f = e.dataTransfer.files?.[0]
    if (f && !disabled) onFile(f)
  }
  return (
    <div
      onDragOver={(e) => {
        e.preventDefault()
        if (!disabled) setOver(true)
      }}
      onDragLeave={() => setOver(false)}
      onDrop={onDrop}
      className={`flex flex-wrap items-center gap-3 rounded-xl border border-dashed px-3 py-3 transition-colors ${over ? 'border-gold bg-gold-soft' : 'border-line-2 bg-paper'}`}
    >
      <FileUp size={18} className="shrink-0 text-gold-deep" aria-hidden="true" />
      <span className="min-w-[10rem] flex-1 text-[12.5px] text-ink-2">{over ? 'Drop it here' : 'Drop the pinout here: PDF, PNG, JPEG or WebP, up to 15 MB'}</span>
      <button type="button" className="chip" onClick={() => ref.current?.click()} disabled={disabled}>
        <Upload size={14} aria-hidden="true" /> Choose a file
      </button>
      <input
        ref={ref}
        type="file"
        accept={BOARD_ACCEPT}
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0]
          e.target.value = ''
          if (f) onFile(f)
        }}
      />
    </div>
  )
}

function NoticeLine({ notice }: { notice: Notice }) {
  if (!notice) return null
  return (
    <p role={notice.tone === 'error' ? 'alert' : 'status'} className={`flex items-start gap-1.5 text-[12.5px] ${notice.tone === 'error' ? 'text-alert' : 'text-scope-deep'}`}>
      {notice.tone === 'error' ? <CircleAlert size={14} className="mt-[2px] shrink-0" aria-hidden="true" /> : <Check size={14} className="mt-[2px] shrink-0" aria-hidden="true" />}
      {notice.text}
    </p>
  )
}

/* ------------------------------------------------------------------
   Board editor: check (or type) every pin, with the uploaded file beside it
------------------------------------------------------------------- */

/** A pin while it is being edited: functions stay as typed text until saving. */
interface EditPin {
  label: string
  functions: string
  note: string
}
interface EditHeader {
  name: string
  side: PinSide
  pins: EditPin[]
}

const SIDE_LABEL: Record<PinSide, string> = { left: 'Left edge', right: 'Right edge', top: 'Top edge', bottom: 'Bottom edge' }
const lines = (s: string) =>
  s
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)

function toEdit(b: BoardProfile): EditHeader[] {
  return b.headers.map((h) => ({ name: h.name, side: h.side, pins: h.pins.map((p) => ({ label: p.label, functions: p.functions.join(', '), note: p.note })) }))
}

function BoardEditor({ course, draft, busy, onCancel, onSave }: { course: CourseProfile; draft: Draft; busy: boolean; onCancel: () => void; onSave: (b: BoardProfile) => Promise<void> }) {
  const start = draft.board
  const [name, setName] = useState(start.name)
  const [chip, setChip] = useState(start.chip)
  const [logic, setLogic] = useState(start.logicVoltage)
  const [usbSide, setUsbSide] = useState<PinSide | ''>(start.usbSide)
  const [datasheet, setDatasheet] = useState(start.datasheetUrl)
  const [warnings, setWarnings] = useState(start.warnings.join('\n'))
  const [facts, setFacts] = useState(start.keyFacts.join('\n'))
  const [headers, setHeaders] = useState<EditHeader[]>(() => toEdit(start))
  const [checked, setChecked] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [dirty, setDirty] = useState(false)
  const ai = draft.ai
  const [pasteOpen, setPasteOpen] = useState(draft.paste === true)

  const board: BoardProfile = useMemo(
    () => ({
      // A built-in board keeps its id until the TA changes it; then it is the course's own board.
      id: start.source === 'built-in' && !dirty ? start.id : slug(name),
      name: name.replace(/\s+/g, ' ').trim(),
      chip: chip.trim(),
      logicVoltage: logic.trim(),
      usbSide,
      warnings: lines(warnings),
      keyFacts: lines(facts),
      headers: headers.map((h) => ({ name: h.name.trim(), side: h.side, pins: h.pins.map((p) => ({ label: p.label.trim(), functions: splitFunctions(p.functions), note: p.note.trim() })) })),
      datasheetUrl: datasheet.trim(),
      // A built-in board the TA edited is their own now.
      source: start.source === 'built-in' && dirty ? 'typed' : start.source,
      sourceFile: start.sourceFile,
    }),
    [start, name, chip, logic, usbSide, warnings, facts, headers, datasheet, dirty],
  )
  // The drawing only shows pins that have a label, so a half-typed row doesn't break it.
  const preview = useMemo(() => ({ ...board, headers: board.headers.map((h) => ({ ...h, pins: h.pins.filter((p) => p.label) })) }), [board])

  const touch = <T,>(set: (v: T) => void) => (v: T) => {
    set(v)
    setDirty(true)
  }
  const editHeaders = (fn: (hs: EditHeader[]) => EditHeader[]) => {
    setHeaders((hs) => fn(structuredClone(hs)))
    setDirty(true)
  }
  const setHeader = (hi: number, patch: Partial<Omit<EditHeader, 'pins'>>) =>
    editHeaders((hs) => {
      hs[hi] = { ...hs[hi], ...patch }
      return hs
    })
  const addPin = (hi: number) =>
    editHeaders((hs) => {
      hs[hi].pins.push({ label: '', functions: '', note: '' })
      return hs
    })
  const removePin = (hi: number, i: number) =>
    editHeaders((hs) => {
      hs[hi].pins.splice(i, 1)
      return hs
    })
  const reverse = (hi: number) =>
    editHeaders((hs) => {
      hs[hi].pins.reverse()
      return hs
    })
  /** Pasted tables become headers; a blank starting header (no labels typed) is replaced, not kept. */
  const addPasted = (pasted: EditHeader[]) =>
    editHeaders((hs) => [...hs.filter((h) => h.pins.some((p) => p.label.trim() || p.functions.trim())), ...pasted])
  const setPin = (hi: number, i: number, patch: Partial<EditPin>) =>
    editHeaders((hs) => {
      hs[hi].pins[i] = { ...hs[hi].pins[i], ...patch }
      return hs
    })
  const movePin = (hi: number, i: number, by: -1 | 1) =>
    editHeaders((hs) => {
      const pins = hs[hi].pins
      const j = i + by
      if (j < 0 || j >= pins.length) return hs
      ;[pins[i], pins[j]] = [pins[j], pins[i]]
      return hs
    })

  const submit = (e: FormEvent) => {
    e.preventDefault()
    const problem = boardError(board)
    if (problem) return setError(problem)
    if (ai && !checked) return setError('Tick the box once you’ve checked every pin against the document.')
    setError(null)
    void onSave(board)
  }

  const cancel = () => {
    if (dirty && !window.confirm('Discard your changes to this board?')) return
    onCancel()
  }

  return (
    <section className="card flex flex-col gap-4 p-5" aria-labelledby="board-edit-h">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="eyebrow mb-1">{course.code} · Microcontroller</p>
          <h3 id="board-edit-h" className="font-display text-xl">
            {ai ? 'Check the board the AI read' : start.name ? `Edit ${start.name}` : draft.paste ? 'Add a board from its pin table' : 'Type in a board'}
          </h3>
        </div>
        <button type="button" className="icon-btn" onClick={cancel} aria-label="Close without saving" title="Close without saving">
          <X size={16} aria-hidden="true" />
        </button>
      </div>

      {ai && (
        <div className="flex flex-col gap-1.5 rounded-lg border border-gold/40 bg-gold-soft px-4 py-3 text-[13px] leading-5 text-gold-deep">
          <p className="flex items-start gap-2 font-medium">
            <Sparkles size={15} className="mt-[2px] shrink-0" aria-hidden="true" /> Filled in by AI from {ai.file.name}. Check every pin against the document before saving: students wire real boards from this.
          </p>
          {ai.problems.length > 0 && (
            <>
              <p>The AI says to double-check:</p>
              <ul className="list-disc pl-5">
                {ai.problems.map((p) => (
                  <li key={p}>{p}</li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}

      <div className={`grid items-start gap-5 ${ai ? '2xl:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]' : ''}`}>
        {ai && <SourcePreview name={ai.file.name} preview={ai.preview} />}

        <form className="flex min-w-0 flex-col gap-5" onSubmit={submit} noValidate>
          <fieldset className="grid gap-3 md:grid-cols-2">
            <legend className="sr-only">Board details</legend>
            <Field id="b-name" label="Board name" value={name} onChange={touch(setName)} placeholder="ESP32-DevKitC V4" />
            <Field id="b-chip" label="Chip or module" value={chip} onChange={touch(setChip)} placeholder="ESP32-WROOM-32" />
            <Field id="b-logic" label="Logic voltage" value={logic} onChange={touch(setLogic)} placeholder="3.3 V. Pins are not 5 V tolerant." />
            <div className="flex flex-col gap-1">
              <label htmlFor="b-usb" className="text-[12px] font-medium text-ink">
                USB connector is on the
              </label>
              <select id="b-usb" className="field field-text" value={usbSide} onChange={(e) => touch(setUsbSide)(e.target.value as PinSide | '')}>
                <option value="">Not shown</option>
                {(Object.keys(SIDE_LABEL) as PinSide[]).map((s) => (
                  <option key={s} value={s}>
                    {SIDE_LABEL[s].toLowerCase()}
                  </option>
                ))}
              </select>
            </div>
            <div className="md:col-span-2">
              <Field id="b-url" label="Datasheet or user guide link (optional)" value={datasheet} onChange={touch(setDatasheet)} placeholder="https://…" />
            </div>
          </fieldset>

          <div className="grid gap-3 md:grid-cols-2">
            <Area id="b-warn" label="Before you wire (one per line)" hint="Shown at the top of the students’ tab." value={warnings} onChange={touch(setWarnings)} />
            <Area id="b-facts" label="Good to know (one per line)" hint="Power options, buttons, current per pin." value={facts} onChange={touch(setFacts)} />
          </div>

          <div className="flex flex-col gap-4">
            <div>
              <h4 className="text-[14px] font-semibold text-ink">Pins</h4>
              <p className="text-[12.5px] leading-5 text-ink-2">
                One header per row of pins. List left and right headers from top to bottom, top and bottom headers from left to right, as seen from above. Separate a pin’s functions with commas.
              </p>
            </div>
            {pasteOpen ? (
              <PastePanel taken={headers.filter((h) => h.pins.some((p) => p.label.trim())).map((h) => h.side)} onAdd={addPasted} onClose={() => setPasteOpen(false)} />
            ) : (
              <button type="button" className="chip w-fit" onClick={() => setPasteOpen(true)}>
                <ClipboardPaste size={14} aria-hidden="true" /> Paste a pin table
              </button>
            )}
            {headers.map((h, hi) => (
              <fieldset key={hi} className="flex flex-col gap-2 rounded-lg border border-line p-3">
                <legend className="px-1 text-[12px] font-medium text-ink-muted">
                  Header {hi + 1} · {h.pins.length} pin{h.pins.length === 1 ? '' : 's'}
                </legend>
                <div className="flex flex-wrap items-end gap-2">
                  <div className="flex min-w-[10rem] flex-1 flex-col gap-1">
                    <label htmlFor={`h-${hi}-name`} className="text-[12px] font-medium text-ink">
                      Name
                    </label>
                    <input id={`h-${hi}-name`} className="field field-text" value={h.name} onChange={(e) => setHeader(hi, { name: e.target.value })} />
                  </div>
                  <div className="flex flex-col gap-1">
                    <label htmlFor={`h-${hi}-side`} className="text-[12px] font-medium text-ink">
                      On the
                    </label>
                    <select id={`h-${hi}-side`} className="field field-text" value={h.side} onChange={(e) => setHeader(hi, { side: e.target.value as PinSide })}>
                      {(Object.keys(SIDE_LABEL) as PinSide[]).map((s) => (
                        <option key={s} value={s}>
                          {SIDE_LABEL[s]}
                        </option>
                      ))}
                    </select>
                  </div>
                  <button
                    type="button"
                    className="chip hover:border-alert hover:text-alert"
                    onClick={() => (h.pins.some((p) => p.label) && !window.confirm(`Remove ${h.name || `header ${hi + 1}`} and its ${h.pins.length} pins?`) ? undefined : editHeaders((hs) => hs.filter((_, j) => j !== hi)))}
                  >
                    <Trash2 size={13} aria-hidden="true" /> Remove header
                  </button>
                  <button type="button" className="chip" onClick={() => reverse(hi)} disabled={h.pins.length < 2} title="For tables that list this header bottom to top, or right to left">
                    <ArrowUpDown size={13} aria-hidden="true" /> Reverse order
                  </button>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[640px] text-[12.5px]">
                    <thead>
                      <tr className="text-left text-ink-muted">
                        <th className="w-8 pb-1 font-medium">#</th>
                        <th className="w-28 pb-1 pr-2 font-medium">Label on board</th>
                        <th className="pb-1 pr-2 font-medium">What it does</th>
                        <th className="pb-1 pr-2 font-medium">Note for students</th>
                        <th className="w-24 pb-1 font-medium">
                          <span className="sr-only">Move or remove</span>
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {h.pins.map((p, i) => (
                        <tr key={i} className="border-t border-line align-top">
                          <td className="py-1 pr-1 pt-2.5 tabular-nums text-ink-muted">{i + 1}</td>
                          <td className="py-1 pr-2">
                            <input className="field field-text w-full font-mono" aria-label={`Header ${hi + 1} pin ${i + 1} label`} value={p.label} onChange={(e) => setPin(hi, i, { label: e.target.value })} placeholder="IO2" />
                          </td>
                          <td className="py-1 pr-2">
                            <input className="field field-text w-full" aria-label={`Header ${hi + 1} pin ${i + 1} functions`} value={p.functions} onChange={(e) => setPin(hi, i, { functions: e.target.value })} placeholder="GPIO2, ADC2_CH2, PWM" />
                          </td>
                          <td className="py-1 pr-2">
                            <input className="field field-text w-full" aria-label={`Header ${hi + 1} pin ${i + 1} note`} value={p.note} onChange={(e) => setPin(hi, i, { note: e.target.value })} placeholder="Optional" />
                          </td>
                          <td className="py-1">
                            <span className="flex items-center gap-0.5 pt-0.5">
                              <button type="button" className="icon-btn h-7 w-7" onClick={() => movePin(hi, i, -1)} disabled={i === 0} aria-label={`Move pin ${i + 1} up`} title="Move up">
                                <ArrowUp size={13} aria-hidden="true" />
                              </button>
                              <button type="button" className="icon-btn h-7 w-7" onClick={() => movePin(hi, i, 1)} disabled={i === h.pins.length - 1} aria-label={`Move pin ${i + 1} down`} title="Move down">
                                <ArrowDown size={13} aria-hidden="true" />
                              </button>
                              <button
                                type="button"
                                className="icon-btn h-7 w-7 hover:text-alert"
                                onClick={() => removePin(hi, i)}
                                aria-label={`Remove pin ${i + 1}`}
                                title="Remove pin"
                              >
                                <Trash2 size={13} aria-hidden="true" />
                              </button>
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <button type="button" className="inline-flex w-fit items-center gap-1.5 text-[12.5px] font-medium text-scope-deep hover:underline" onClick={() => addPin(hi)}>
                  <Plus size={13} aria-hidden="true" /> Add a pin
                </button>
              </fieldset>
            ))}
            <button type="button" className="chip w-fit" onClick={() => editHeaders((hs) => [...hs, { ...newHeader(hs.length), pins: [{ label: '', functions: '', note: '' }] }])}>
              <Plus size={14} aria-hidden="true" /> Add a header
            </button>
          </div>

          <div className="flex flex-col gap-2">
            <h4 className="text-[14px] font-semibold text-ink">Preview</h4>
            <p className="text-[12.5px] text-ink-2">What students see. Compare it with the board in your hand.</p>
            <div className="rounded-[var(--radius-card)] border border-line bg-paper px-2 py-4">
              {preview.headers.some((h) => h.pins.length) ? <BoardDiagram board={preview} maxHeight={560} /> : <p className="px-3 py-6 text-center text-[13px] text-ink-muted">Add a pin to see the drawing.</p>}
            </div>
            <BoardLegend />
          </div>

          <div className="flex flex-col gap-3 border-t border-line pt-4">
            {ai && (
              <label className="flex items-start gap-2 text-[13px] text-ink">
                <input type="checkbox" className="mt-[3px]" checked={checked} onChange={(e) => setChecked(e.target.checked)} />
                <span>I checked every pin’s label, order and functions against the document.</span>
              </label>
            )}
            {error && (
              <p role="alert" className="flex items-start gap-1.5 text-[12.5px] text-alert">
                <CircleAlert size={14} className="mt-[2px] shrink-0" aria-hidden="true" /> {error}
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              <button type="submit" className="chip border-ink bg-ink text-paper-2 hover:bg-ink-2" disabled={busy}>
                <Check size={14} aria-hidden="true" /> Save board
              </button>
              <button type="button" className="chip" onClick={cancel} disabled={busy}>
                Cancel
              </button>
            </div>
          </div>
        </form>
      </div>
    </section>
  )
}

const OPPOSITE: Record<PinSide, PinSide> = { left: 'right', right: 'left', top: 'bottom', bottom: 'top' }

/** Paste a pin table: each table becomes a header; two tables pasted together go on opposite edges. */
function PastePanel({ taken, onAdd, onClose }: { taken: PinSide[]; onAdd: (headers: EditHeader[]) => void; onClose: () => void }) {
  const firstFree = (['left', 'right', 'top', 'bottom'] as PinSide[]).find((s) => !taken.includes(s)) ?? 'left'
  const [text, setText] = useState('')
  const [side, setSide] = useState<PinSide>(firstFree)
  const [name, setName] = useState('')
  const [result, setResult] = useState<{ tone: 'ok' | 'error'; text: string; columns?: string[] } | null>(null)

  const add = () => {
    const read = parsePinTable(text)
    if ('error' in read) return setResult({ tone: 'error', text: read.error })
    const added: EditHeader[] = read.headers.map((h, k) => ({
      name: h.name || (k === 0 && name.trim()) || `${SIDE_LABEL[k % 2 ? OPPOSITE[side] : side].replace(' edge', '')} header`,
      side: k % 2 ? OPPOSITE[side] : side,
      pins: h.pins.map((p) => ({ label: p.label, functions: p.functions.join(', '), note: p.note })),
    }))
    onAdd(added)
    const parts = added.map((h) => `${h.pins.length} pins to ${h.name} (${SIDE_LABEL[h.side].toLowerCase()})`)
    setResult({
      tone: 'ok',
      text: `Added ${parts.join(' and ')}.${read.skipped ? ` Left out ${read.skipped} row${read.skipped === 1 ? '' : 's'} with no pin name.` : ''} Check the order against the board in the preview; use “Reverse order” if a header came out upside down.`,
      columns: read.columns,
    })
    setText('')
    setName('')
    // Next paste defaults to an edge that has no pins yet (J2 on the left, then J3 on the right).
    const used = [...taken, ...added.map((h) => h.side)]
    setSide((['left', 'right', 'top', 'bottom'] as PinSide[]).find((x) => !used.includes(x)) ?? side)
  }

  return (
    <div className="flex flex-col gap-2 rounded-lg border border-scope-line bg-scope-soft/50 p-3">
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="flex items-center gap-1.5 text-[13.5px] font-semibold text-ink">
            <ClipboardPaste size={14} className="text-scope-deep" aria-hidden="true" /> Paste a pin table
          </p>
          <p className="text-[12.5px] leading-5 text-ink-2">
            Select the table on the maker’s page (or in the PDF, Excel or Google Sheets), copy, and paste it here, header row included. Paste one header’s table at a time, or two tables with their names (like “J2” and “J3”) above them.
          </p>
        </div>
        <button type="button" className="icon-btn h-7 w-7 shrink-0" onClick={onClose} aria-label="Close the paste box" title="Close">
          <X size={14} aria-hidden="true" />
        </button>
      </div>
      <label htmlFor="pin-paste" className="sr-only">
        Pin table
      </label>
      <textarea
        id="pin-paste"
        rows={7}
        className="field field-text font-mono text-[12px]"
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder={'No.\tName\tType\tFunction\n1\t3V3\tP\t3.3 V power supply\n2\tEN\tI\tCHIP_PU, Reset\n3\tVP\tI\tGPIO36, ADC1_CH0'}
        spellCheck={false}
      />
      <div className="flex flex-wrap items-end gap-2">
        <div className="flex flex-col gap-1">
          <label htmlFor="paste-side" className="text-[12px] font-medium text-ink">
            Put these pins on the
          </label>
          <select id="paste-side" className="field field-text" value={side} onChange={(e) => setSide(e.target.value as PinSide)}>
            {(Object.keys(SIDE_LABEL) as PinSide[]).map((s) => (
              <option key={s} value={s}>
                {SIDE_LABEL[s].toLowerCase()}
              </option>
            ))}
          </select>
        </div>
        <div className="flex min-w-[9rem] flex-1 flex-col gap-1">
          <label htmlFor="paste-name" className="text-[12px] font-medium text-ink">
            Header name <span className="font-normal text-ink-muted">optional</span>
          </label>
          <input id="paste-name" className="field field-text" value={name} onChange={(e) => setName(e.target.value)} placeholder="J2" />
        </div>
        <button type="button" className="chip border-ink bg-ink text-paper-2 hover:bg-ink-2" onClick={add} disabled={!text.trim()}>
          <Plus size={14} aria-hidden="true" /> Add these pins
        </button>
      </div>
      {result && (
        <div role={result.tone === 'error' ? 'alert' : 'status'} className={`text-[12.5px] leading-5 ${result.tone === 'error' ? 'text-alert' : 'text-scope-deep'}`}>
          <p className="flex items-start gap-1.5">
            {result.tone === 'error' ? <CircleAlert size={14} className="mt-[3px] shrink-0" aria-hidden="true" /> : <Check size={14} className="mt-[3px] shrink-0" aria-hidden="true" />}
            {result.text}
          </p>
          {result.columns && result.columns.length > 0 && <p className="mt-1 pl-5 text-ink-muted">Columns read as: {result.columns.join(' · ')}</p>}
        </div>
      )}
    </div>
  )
}

/** The uploaded file next to the form, so the TA can compare pin by pin. */
function SourcePreview({ name, preview }: { name: string; preview: FilePreview }) {
  return (
    <aside className="flex min-w-0 flex-col gap-2 2xl:sticky 2xl:top-4" aria-label={`Uploaded file: ${name}`}>
      <p className="text-[12px] font-medium text-ink-muted">{name}</p>
      <div className="overflow-hidden rounded-lg border border-line bg-paper">
        {preview.kind === 'pdf' && <iframe src={preview.url} title={`Uploaded pinout: ${name}`} className="h-[70vh] w-full" />}
        {preview.kind === 'image' && <img src={preview.url} alt={`Uploaded pinout: ${name}`} className="max-h-[70vh] w-full object-contain" />}
        {preview.kind === 'text' && <pre className="max-h-[70vh] overflow-auto whitespace-pre-wrap p-3 text-[12px] text-ink-2">{preview.text}</pre>}
      </div>
    </aside>
  )
}

function Field({ id, label, value, onChange, placeholder }: { id: string; label: string; value: string; onChange: (v: string) => void; placeholder?: string }) {
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-[12px] font-medium text-ink">
        {label}
      </label>
      <input id={id} className="field field-text" value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} />
    </div>
  )
}

function Area({ id, label, hint, value, onChange }: { id: string; label: string; hint: string; value: string; onChange: (v: string) => void }) {
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-[12px] font-medium text-ink">
        {label}
      </label>
      <textarea id={id} rows={4} className="field field-text" value={value} onChange={(e) => onChange(e.target.value)} aria-describedby={`${id}-hint`} />
      <p id={`${id}-hint`} className="text-[11.5px] text-ink-muted">
        {hint}
      </p>
    </div>
  )
}

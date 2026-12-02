/**
 * TA workspace -> Course setup: tailor the student app per course. Each course has its own class
 * password (which also decides which course a new student joins), the student tools that are on,
 * starter questions, and its labs, uploaded from their manuals with the lab editor. Tools the
 * uploaded manuals call for are suggested. Profiles: courses/; storage: store/useCourseStore.ts.
 */
import { useRef, useState, type FormEvent, type ReactNode } from 'react'
import { BookOpen, Check, CircleAlert, Download, FileText, KeyRound, Lightbulb, Pencil, Plus, Trash2, Upload, Wrench } from 'lucide-react'
import { findCourse, isBuiltInModule, type LabModule } from '../../data/labCatalog'
import { useCourseStore, getCourseRepository } from '../../store/useCourseStore'
import { editorKey, useLabStore } from '../../store/useLabStore'
import { useCatalog } from '../../courses/useCourse'
import { TOOLS, suggestTools } from '../../courses/tools'
import {
  MAX_STARTERS,
  classPasswordError,
  courseError,
  courseFileName,
  fromCourseFile,
  newCourse,
  toCourseFile,
} from '../../courses/profile'
import type { CourseProfile, ToolId } from '../../courses/types'
import { downloadJson } from '../../lib/download'
import { labFileName, toLabFile } from '../../lib/labUpload'
import { openManualOrExplain } from '../../lib/labFiles'
import { COURSE_STORE } from '../../services/config'
import { LabEditor } from '../LabEditor'
import { ManualDropZone } from '../ManualDropZone'
import { UploadedTag } from '../LabSpecs'
import { BoardCard } from './BoardSetup'

type Notice = { tone: 'ok' | 'error'; text: string } | null

export function CourseSetup() {
  const editor = useLabStore((s) => s.editor)
  const courses = useCourseStore((s) => s.courses)
  const status = useCourseStore((s) => s.status)
  const loadError = useCourseStore((s) => s.error)
  const [selected, setSelected] = useState(() => courses[0]?.id ?? '')
  const course = courses.find((c) => c.id === selected) ?? courses[0]

  if (editor) return <LabEditor key={editorKey(editor)} target={editor} />

  return (
    <div className="grid items-start gap-5 lg:grid-cols-[280px_minmax(0,1fr)]">
      <div className="flex flex-col gap-5">
        {COURSE_STORE === 'server' && <TAKeyCard />}
        <CourseList courses={courses} selected={course?.id ?? ''} onSelect={setSelected} />
        <NewCourseCard onCreated={setSelected} />
      </div>
      <div className="flex min-w-0 flex-col gap-5">
        {status === 'error' && (
          <p role="alert" className="rounded-lg border border-alert/40 bg-alert-soft px-4 py-3 text-sm text-alert">
            Couldn’t load courses from the class server: {loadError} Showing the built-in courses.
          </p>
        )}
        {course ? <CourseEditor key={course.id} course={course} onDeleted={() => setSelected(courses[0]?.id ?? '')} /> : <p className="card p-6 text-sm text-ink-muted">No courses yet. Add one on the left.</p>}
      </div>
    </div>
  )
}

/* ------------------------------------------------------------------
   Left column
------------------------------------------------------------------- */

export function TAKeyCard() {
  const taKey = useCourseStore((s) => s.taKey)
  const setTaKey = useCourseStore((s) => s.setTaKey)
  const taEmail = useCourseStore((s) => s.taEmail)
  if (taEmail)
    return (
      <section className="card flex flex-col gap-1 p-4" aria-labelledby="ta-key-h">
        <h2 id="ta-key-h" className="flex items-center gap-2 text-[13px] font-semibold text-ink">
          <KeyRound size={14} className="text-gold-deep" aria-hidden="true" /> Signed in as TA
        </h2>
        <p className="text-[12px] leading-5 text-ink-muted">{taEmail} (test TA). Your course changes and lab sessions are saved on the class server.</p>
      </section>
    )
  return (
    <section className="card flex flex-col gap-2 p-4" aria-labelledby="ta-key-h">
      <h2 id="ta-key-h" className="flex items-center gap-2 text-[13px] font-semibold text-ink">
        <KeyRound size={14} className="text-gold-deep" aria-hidden="true" /> TA key
      </h2>
      <p className="text-[12px] leading-5 text-ink-muted">The class server only accepts course changes and lab sessions with the key it was started with (TA_KEY). Kept for this tab only.</p>
      <input type="password" className="field field-text" value={taKey} onChange={(e) => setTaKey(e.target.value)} autoComplete="off" aria-label="TA key" />
    </section>
  )
}

function CourseList({ courses, selected, onSelect }: { courses: CourseProfile[]; selected: string; onSelect: (id: string) => void }) {
  return (
    <section className="card overflow-hidden" aria-labelledby="courses-h">
      <h2 id="courses-h" className="border-b border-line px-4 py-3 font-display text-lg">
        Courses
      </h2>
      <ul className="divide-y divide-line">
        {courses.map((c) => (
          <li key={c.id}>
            <button
              type="button"
              onClick={() => onSelect(c.id)}
              aria-pressed={selected === c.id}
              className={`flex w-full flex-col items-start gap-0.5 border-l-4 px-4 py-3 text-left transition-colors hover:bg-gold-soft/50 ${selected === c.id ? 'border-l-gold bg-gold-soft/50' : 'border-l-transparent'}`}
            >
              <span className="font-medium text-ink">{c.code}</span>
              {c.title && <span className="line-clamp-1 text-[12.5px] text-ink-2">{c.title}</span>}
              <span className={`text-[11.5px] ${c.classPasswordSet ? 'text-ink-muted' : 'text-alert'}`}>
                {findCourse(c.id)?.modules.filter((m) => m.intelligenceLabId !== 'general').length ?? 0} labs ·{' '}
                {c.classPasswordSet ? 'class password set' : 'no class password yet'}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}

function NewCourseCard({ onCreated }: { onCreated: (id: string) => void }) {
  const courses = useCourseStore((s) => s.courses)
  const saveCourse = useCourseStore((s) => s.saveCourse)
  const importCourse = useCourseStore((s) => s.importCourse)
  const [code, setCode] = useState('')
  const [title, setTitle] = useState('')
  const [notice, setNotice] = useState<Notice>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  const create = async (e: FormEvent) => {
    e.preventDefault()
    const problem = courseError({ code, title })
    if (problem) return setNotice({ tone: 'error', text: problem })
    try {
      const saved = await saveCourse(newCourse(code, title, courses.map((c) => c.id)))
      setCode('')
      setTitle('')
      setNotice(null)
      onCreated(saved.id)
    } catch (err) {
      setNotice({ tone: 'error', text: (err as Error).message })
    }
  }

  const importFile = async (file: File) => {
    try {
      const parsed = fromCourseFile(JSON.parse(await file.text()))
      if ('error' in parsed) return setNotice({ tone: 'error', text: parsed.error })
      if (courses.some((c) => c.id === parsed.profile.id) && !window.confirm(`Replace ${parsed.profile.code} with the one in ${file.name}?`)) return
      const saved = await importCourse(parsed)
      setNotice({ tone: 'ok', text: `Imported ${saved.code}.` })
      onCreated(saved.id)
    } catch (err) {
      setNotice({ tone: 'error', text: err instanceof SyntaxError ? `${file.name} isn’t a course file.` : (err as Error).message })
    }
  }

  return (
    <section className="card flex flex-col gap-3 p-4" aria-labelledby="new-course-h">
      <h2 id="new-course-h" className="flex items-center gap-2 text-[13px] font-semibold text-ink">
        <Plus size={14} className="text-gold-deep" aria-hidden="true" /> New course
      </h2>
      <form className="flex flex-col gap-2" onSubmit={(e) => void create(e)} noValidate>
        <label className="text-[12px] font-medium text-ink" htmlFor="new-course-code">
          Course code
        </label>
        <input id="new-course-code" className="field field-text" placeholder="ECE 20100" value={code} onChange={(e) => setCode(e.target.value)} />
        <label className="text-[12px] font-medium text-ink" htmlFor="new-course-title">
          Title <span className="font-normal text-ink-muted">optional</span>
        </label>
        <input id="new-course-title" className="field field-text" placeholder="Linear Circuit Analysis I Lab" value={title} onChange={(e) => setTitle(e.target.value)} />
        <button type="submit" className="chip w-fit">
          <Plus size={14} aria-hidden="true" /> Add course
        </button>
      </form>
      <button type="button" className="inline-flex w-fit items-center gap-1.5 text-[12.5px] font-medium text-scope-deep hover:underline" onClick={() => fileRef.current?.click()}>
        <Upload size={13} aria-hidden="true" /> Import a course file
      </button>
      <input
        ref={fileRef}
        type="file"
        accept=".json,application/json"
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        onChange={(e) => {
          const f = e.target.files?.[0]
          e.target.value = ''
          if (f) void importFile(f)
        }}
      />
      <NoticeLine notice={notice} />
    </section>
  )
}

/* ------------------------------------------------------------------
   One course
------------------------------------------------------------------- */

function CourseEditor({ course, onDeleted }: { course: CourseProfile; onDeleted: () => void }) {
  const removeCourse = useCourseStore((s) => s.removeCourse)
  const builtIn = getCourseRepository().isBuiltIn(course.id)

  const download = () => {
    const repo = getCourseRepository()
    downloadJson(toCourseFile({ profile: course, classPasswordSha256: repo.passwordHash(course.id) }), courseFileName(course))
  }

  const remove = async () => {
    if (!window.confirm(`Delete ${course.code}? Its students can’t sign up any more, and existing ones move to the default course. Download the course file first if you may want it back.`)) return
    try {
      await removeCourse(course.id)
      onDeleted()
    } catch (err) {
      window.alert((err as Error).message)
    }
  }

  return (
    <>
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="eyebrow mb-1">Course setup · {course.id}</p>
          <h2 className="font-display text-3xl">{course.code}</h2>
          {course.title && <p className="mt-1 text-sm text-ink-2">{course.title}</p>}
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="chip" onClick={download} title="To share this course, move it to another computer, or commit it to src/courses/shipped/">
            <Download size={14} aria-hidden="true" /> Download course file
          </button>
          {!builtIn && (
            <button type="button" className="chip hover:border-alert hover:text-alert" onClick={() => void remove()}>
              <Trash2 size={14} aria-hidden="true" /> Delete course
            </button>
          )}
        </div>
      </header>
      {COURSE_STORE === 'browser' && (
        <p className="rounded-lg border border-gold/30 bg-gold-soft px-4 py-3 text-[13px] text-gold-deep">
          Courses are saved in this browser. Students on other computers get them once the class server is on (VITE_COURSE_STORE=server), or when the course file is committed to src/courses/shipped/.
        </p>
      )}
      <div className="grid items-start gap-5 xl:grid-cols-2">
        <DetailsCard course={course} />
        <PasswordCard course={course} />
      </div>
      <ToolsCard course={course} />
      <BoardCard course={course} />
      <LabsCard course={course} />
      <StartersCard course={course} />
    </>
  )
}

function Card({ id, icon, title, children }: { id: string; icon: ReactNode; title: string; children: ReactNode }) {
  return (
    <section className="card flex flex-col gap-3 p-5" aria-labelledby={id}>
      <h3 id={id} className="flex items-center gap-2 font-display text-xl">
        {icon} {title}
      </h3>
      {children}
    </section>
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

/** Runs a save and reports how it went, so every card behaves the same. */
function useSave() {
  const [notice, setNotice] = useState<Notice>(null)
  const [busy, setBusy] = useState(false)
  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true)
    try {
      await fn()
      setNotice({ tone: 'ok', text: ok })
    } catch (err) {
      setNotice({ tone: 'error', text: (err as Error).message })
    } finally {
      setBusy(false)
    }
  }
  return { notice, setNotice, busy, run }
}

function DetailsCard({ course }: { course: CourseProfile }) {
  const saveCourse = useCourseStore((s) => s.saveCourse)
  const [code, setCode] = useState(course.code)
  const [title, setTitle] = useState(course.title)
  const { notice, setNotice, busy, run } = useSave()
  const dirty = code !== course.code || title !== course.title

  const submit = (e: FormEvent) => {
    e.preventDefault()
    const problem = courseError({ code, title })
    if (problem) return setNotice({ tone: 'error', text: problem })
    void run(() => saveCourse({ ...course, code: code.replace(/\s+/g, ' ').trim(), title: title.replace(/\s+/g, ' ').trim() }), 'Saved. Students see the new name next time the page loads.')
  }

  return (
    <Card id="details-h" icon={<BookOpen size={18} className="text-gold-deep" aria-hidden="true" />} title="Details">
      <form className="flex flex-col gap-2" onSubmit={submit} noValidate>
        <label className="text-[12px] font-medium text-ink" htmlFor="course-code">
          Course code
        </label>
        <input id="course-code" className="field field-text" value={code} onChange={(e) => setCode(e.target.value)} />
        <label className="text-[12px] font-medium text-ink" htmlFor="course-title">
          Title
        </label>
        <input id="course-title" className="field field-text" value={title} onChange={(e) => setTitle(e.target.value)} />
        <button type="submit" className="chip mt-1 w-fit" disabled={!dirty || busy}>
          Save details
        </button>
      </form>
      <NoticeLine notice={notice} />
    </Card>
  )
}

function PasswordCard({ course }: { course: CourseProfile }) {
  const saveCourse = useCourseStore((s) => s.saveCourse)
  const [password, setPassword] = useState('')
  const { notice, setNotice, busy, run } = useSave()

  const submit = (e: FormEvent) => {
    e.preventDefault()
    const problem = classPasswordError(password)
    if (problem) return setNotice({ tone: 'error', text: problem })
    void run(async () => {
      await saveCourse(course, { classPassword: password })
      setPassword('')
    }, `Saved. Students who sign up with this password join ${course.code}. Accounts that already exist stay in their course.`)
  }

  return (
    <Card id="password-h" icon={<KeyRound size={18} className="text-gold-deep" aria-hidden="true" />} title="Class password">
      <p className="text-[13px] leading-5 text-ink-2">
        {course.classPasswordSet
          ? `Set. Students who sign up with it join ${course.code} and see this course’s version of the app.`
          : 'Not set yet, so students can’t join this course. Pick one and share it with the class.'}{' '}
        Each course needs its own password; it’s only stored as a hash.
      </p>
      <form className="flex flex-col gap-2" onSubmit={submit} noValidate>
        <label className="text-[12px] font-medium text-ink" htmlFor="course-password">
          {course.classPasswordSet ? 'New class password' : 'Class password'}
        </label>
        <input id="course-password" type="text" autoComplete="off" spellCheck={false} className="field field-text" value={password} onChange={(e) => setPassword(e.target.value)} />
        <button type="submit" className="chip mt-1 w-fit" disabled={!password || busy}>
          {course.classPasswordSet ? 'Change password' : 'Set password'}
        </button>
      </form>
      <NoticeLine notice={notice} />
    </Card>
  )
}

function ToolsCard({ course }: { course: CourseProfile }) {
  const saveCourse = useCourseStore((s) => s.saveCourse)
  const { notice, busy, run } = useSave()
  // Built-in labs count too: their text is just as telling as an uploaded manual's.
  useCatalog()
  const labs = findCourse(course.id)?.modules ?? course.labs
  const suggestions = suggestTools(labs, course.tools)

  const set = (id: ToolId, on: boolean) => {
    const label = TOOLS.find((t) => t.id === id)?.label ?? id
    void run(() => saveCourse({ ...course, tools: { ...course.tools, [id]: on } }), `${label} ${on ? 'on' : 'off'} for ${course.code}.`)
  }

  return (
    <Card id="tools-h" icon={<Wrench size={18} className="text-gold-deep" aria-hidden="true" />} title="Student tools">
      <p className="text-[13px] text-ink-2">Turn on what this course’s labs need. Students only see the tools that are on.</p>
      <ul className="grid gap-2 md:grid-cols-2">
        {TOOLS.map((t) => {
          const suggestion = suggestions.find((s) => s.id === t.id)
          return (
            <li key={t.id} className={`rounded-lg border p-3 ${suggestion ? 'border-gold/50 bg-gold-soft/40' : 'border-line bg-paper'}`}>
              <label className="flex cursor-pointer items-start gap-3">
                <span className="relative mt-0.5 inline-flex shrink-0">
                  <input type="checkbox" className="peer sr-only" checked={course.tools[t.id]} disabled={busy} onChange={(e) => set(t.id, e.target.checked)} />
                  <span className="switch" aria-hidden="true" />
                </span>
                <span className="min-w-0">
                  <span className="block text-[13.5px] font-medium text-ink">{t.label}</span>
                  <span className="block text-[12.5px] leading-5 text-ink-2">{t.description}</span>
                </span>
              </label>
              {suggestion && (
                <p className="mt-2 flex items-start gap-1.5 text-[12px] text-gold-deep">
                  <Lightbulb size={13} className="mt-[2px] shrink-0" aria-hidden="true" />
                  <span>
                    Suggested: {suggestion.reason}.{' '}
                    <button type="button" className="font-medium underline-offset-2 hover:underline" disabled={busy} onClick={() => set(t.id, true)}>
                      Turn on
                    </button>
                  </span>
                </p>
              )}
            </li>
          )
        })}
      </ul>
      <NoticeLine notice={notice} />
    </Card>
  )
}

function LabsCard({ course }: { course: CourseProfile }) {
  const openEditor = useLabStore((s) => s.openEditor)
  const justSaved = useLabStore((s) => s.justSaved)
  const setJustSaved = useLabStore((s) => s.setJustSaved)
  const removeLab = useLabStore((s) => s.removeLab)
  useCatalog()
  const builtIns = (findCourse(course.id)?.modules ?? []).filter(isBuiltInModule)
  const saved = justSaved ? course.labs.find((l) => l.id === justSaved.id) : undefined

  const remove = async (lab: LabModule) => {
    if (!window.confirm(`Delete “${lab.label}”? Students in ${course.code} stop seeing it. Their past sessions in it stay in their history.`)) return
    try {
      await removeLab(lab.id)
    } catch (err) {
      window.alert((err as Error).message)
    }
  }

  return (
    <Card id="labs-h" icon={<FileText size={18} className="text-gold-deep" aria-hidden="true" />} title="Labs">
      {saved && (
        <div role="status" className="flex items-start gap-2 rounded-lg border border-scope-line bg-scope-soft px-3 py-2 text-[13px] text-ink-2">
          <Check size={15} className="mt-[2px] shrink-0 text-scope-deep" aria-hidden="true" />
          <span className="flex-1">
            Saved {saved.label}. Students in {course.code} can pick it now.
            {justSaved?.warning && <span className="block text-alert">{justSaved.warning}</span>}
          </span>
          <button type="button" className="text-[12px] text-ink-muted hover:text-ink" onClick={() => setJustSaved(null)}>
            Dismiss
          </button>
        </div>
      )}
      <ol className="flex flex-col gap-2">
        {builtIns.map((m) => (
          <li key={m.id} className="flex flex-wrap items-center gap-2 rounded-lg border border-line bg-paper px-3 py-2.5">
            <span className="text-[13.5px] text-ink">{m.label}</span>
            <span className="rounded-full border border-line px-1.5 py-px font-mono text-[10px] uppercase tracking-wide text-ink-muted">Built in</span>
            <span className="ml-auto font-mono text-[11px] text-ink-muted">{m.steps.length} steps</span>
          </li>
        ))}
        {course.labs.map((m) => (
          <li key={m.id} className="flex flex-wrap items-center gap-2 rounded-lg border border-line bg-paper px-3 py-2.5">
            <span className="text-[13.5px] text-ink">{m.label}</span>
            <UploadedTag />
            <span className="font-mono text-[11px] text-ink-muted">{m.steps.length} steps</span>
            <span className="ml-auto flex items-center gap-1">
              {m.upload?.manual && (
                <button type="button" className="icon-btn h-7 w-7" onClick={() => void openManualOrExplain(m.id, m.upload?.manual?.type ?? '')} aria-label={`Open the manual for ${m.label}`} title="Open manual">
                  <FileText size={13} aria-hidden="true" />
                </button>
              )}
              <button type="button" className="icon-btn h-7 w-7" onClick={() => openEditor({ mode: 'edit', labId: m.id })} aria-label={`Edit ${m.label}`} title="Edit">
                <Pencil size={13} aria-hidden="true" />
              </button>
              <button type="button" className="icon-btn h-7 w-7" onClick={() => downloadJson(toLabFile(m, course.id), labFileName(m))} aria-label={`Download the lab file for ${m.label}`} title="Download lab file">
                <Download size={13} aria-hidden="true" />
              </button>
              <button type="button" className="icon-btn h-7 w-7 hover:text-alert" onClick={() => void remove(m)} aria-label={`Delete ${m.label}`} title="Delete">
                <Trash2 size={13} aria-hidden="true" />
              </button>
            </span>
          </li>
        ))}
        {!builtIns.length && !course.labs.length && <li className="text-[13px] text-ink-muted">No labs yet. Until you add one, students get “General lab help”.</li>}
      </ol>
      <div className="flex flex-col gap-2 border-t border-line pt-3">
        <p className="text-[13px] text-ink-2">Upload a lab: drop in its manual and the name, steps and equipment are filled in for you to check. The tools it calls for are suggested above once it’s saved.</p>
        <ManualDropZone onFile={(file) => openEditor({ mode: 'new', courseId: course.id, file })} />
        <button type="button" className="inline-flex w-fit items-center gap-1.5 text-[12.5px] font-medium text-scope-deep hover:underline" onClick={() => openEditor({ mode: 'new', courseId: course.id })}>
          <Pencil size={13} aria-hidden="true" /> No manual? Type it in
        </button>
      </div>
    </Card>
  )
}

function StartersCard({ course }: { course: CourseProfile }) {
  const saveCourse = useCourseStore((s) => s.saveCourse)
  const [text, setText] = useState(course.starterQuestions.join('\n'))
  const { notice, setNotice, busy, run } = useSave()
  const lines = text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
  const dirty = lines.join('\n') !== course.starterQuestions.join('\n')

  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (lines.length > MAX_STARTERS) return setNotice({ tone: 'error', text: `Keep it to ${MAX_STARTERS} questions.` })
    void run(() => saveCourse({ ...course, starterQuestions: lines }), 'Saved.')
  }

  return (
    <Card id="starters-h" icon={<Lightbulb size={18} className="text-gold-deep" aria-hidden="true" />} title="Starter questions">
      <form className="flex flex-col gap-2" onSubmit={submit} noValidate>
        <label className="text-[13px] text-ink-2" htmlFor="course-starters">
          Shown on an empty chat, one per line (up to {MAX_STARTERS}). Leave empty to build them from each lab’s steps.
        </label>
        <textarea id="course-starters" rows={4} className="field field-text" value={text} onChange={(e) => setText(e.target.value)} />
        <button type="submit" className="chip w-fit" disabled={!dirty || busy}>
          Save starter questions
        </button>
      </form>
      <NoticeLine notice={notice} />
    </Card>
  )
}

/**
 * "Join another course": a signed-in student types another course's class password and that course
 * is added to their account (one account, every course). See docs/COURSES.md.
 */
import { useEffect, useState, type FormEvent } from 'react'
import { LoaderCircle, Plus } from 'lucide-react'
import { useAuthStore } from '../store/useAuthStore'
import { findCourse } from '../data/labCatalog'

export function JoinCourse({ disabled }: { disabled?: boolean }) {
  const joinCourse = useAuthStore((s) => s.joinCourse)
  const [open, setOpen] = useState(false)
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!notice) return
    const t = setTimeout(() => setNotice(''), 4000)
    return () => clearTimeout(t)
  }, [notice])

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      const { courseId, already } = await joinCourse(password)
      const code = findCourse(courseId)?.code ?? courseId
      setNotice(already ? `You’re already in ${code}.` : `Joined ${code}.`)
      setPassword('')
      setOpen(false)
    } catch (err) {
      setError((err as Error).message)
      document.getElementById('join-course-password')?.focus()
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex flex-col gap-1.5">
      {notice && (
        <p className="text-[12px] text-scope-deep" role="status">
          {notice}
        </p>
      )}
      {open ? (
        <form className="flex flex-col gap-1.5" onSubmit={onSubmit} noValidate>
          <label htmlFor="join-course-password" className="text-[12px] text-ink-2">
            Class password for the other course
          </label>
          <div className="flex gap-2">
            <input
              id="join-course-password"
              type="password"
              autoComplete="off"
              className="field field-text min-w-0 flex-1"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? 'join-course-error' : undefined}
              autoFocus
            />
            <button type="submit" className="chip shrink-0" disabled={busy || disabled}>
              {busy ? <LoaderCircle size={13} className="animate-spin" aria-hidden="true" /> : null}
              Join
            </button>
          </div>
          {error && (
            <p id="join-course-error" className="text-[12px] text-alert" role="alert">
              {error}
            </p>
          )}
          <button
            type="button"
            className="w-fit text-[12px] text-ink-muted hover:underline"
            onClick={() => {
              setOpen(false)
              setError('')
              setPassword('')
            }}
          >
            Cancel
          </button>
        </form>
      ) : (
        <button type="button" className="inline-flex w-fit items-center gap-1 text-[12.5px] font-medium text-scope-deep hover:underline" onClick={() => setOpen(true)} disabled={disabled}>
          <Plus size={13} aria-hidden="true" /> Join another course
        </button>
      )}
    </div>
  )
}

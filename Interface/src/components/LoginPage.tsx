/**
 * Sign-in screen. The shell (logo, card, footer) is shared; the inside depends on the provider:
 *   password provider (local or server accounts) -> LocalSignIn: email + password form, create account
 *   redirect provider (Purdue Login)    -> PurdueSignIn: one "Sign in with Purdue" button
 * Neither checks credentials itself; they call the provider from src/auth/.
 * A Student / Teaching assistant switch on top opens the TA side: with the server course store, a TEST
 * TA sign-in (npm run server:test-ta) that lets Course setup save; otherwise the TA preview (synthetic data).
 */
import { useState, type FormEvent, type ReactNode } from 'react'
import { Eye, EyeOff, LoaderCircle, LogIn, UserPlus, ArrowRight } from 'lucide-react'
import { useAuthStore } from '../store/useAuthStore'
import { emailError } from '../lib/auth'
import { newPasswordError, MIN_PASSWORD_LENGTH } from '../lib/accounts'
import { AuthError, getAuthProvider, type PasswordAuthProvider, type RedirectAuthProvider } from '../auth'
import { useCourseStore } from '../store/useCourseStore'
import { COURSE_STORE } from '../services/config'

type Mode = 'signin' | 'create'
type Field = 'email' | 'password' | 'classPassword' | 'newPassword' | 'confirm'
type Errors = Partial<Record<Field, string>>

/** Input ids, also used to move focus to the first field with an error. */
const FIELD_ID: Record<Field, string> = {
  email: 'login-email',
  password: 'login-password',
  classPassword: 'login-class-password',
  newPassword: 'login-new-password',
  confirm: 'login-confirm-password',
}

const FIELD_CLASS = 'field field-text aria-[invalid=true]:border-alert aria-[invalid=true]:focus:ring-alert/20'

function PasswordField(props: {
  id: string
  label: string
  value: string
  onChange: (v: string) => void
  error?: string
  autoComplete: 'current-password' | 'new-password'
  hint?: string
}) {
  const id = props.id
  const [show, setShow] = useState(false)
  const errorId = `${id}-error`
  const hintId = `${id}-hint`
  const describedBy = [props.error ? errorId : null, props.hint ? hintId : null].filter(Boolean).join(' ') || undefined
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-[13px] font-medium text-ink">
        {props.label}
      </label>
      <div className="relative">
        <input
          id={id}
          type={show ? 'text' : 'password'}
          autoComplete={props.autoComplete}
          autoCapitalize="none"
          spellCheck={false}
          className={`${FIELD_CLASS} pr-11`}
          value={props.value}
          onChange={(e) => props.onChange(e.target.value)}
          aria-invalid={props.error ? true : undefined}
          aria-describedby={describedBy}
        />
        <button
          type="button"
          className="icon-btn absolute top-1/2 right-1 h-8 w-8 -translate-y-1/2"
          onClick={() => setShow((v) => !v)}
          aria-label={show ? 'Hide password' : 'Show password'}
          aria-pressed={show}
        >
          {show ? <EyeOff size={16} aria-hidden="true" /> : <Eye size={16} aria-hidden="true" />}
        </button>
      </div>
      {props.hint && !props.error && (
        <p id={hintId} className="text-[12px] text-ink-muted">
          {props.hint}
        </p>
      )}
      {props.error && (
        <p id={errorId} className="text-[12.5px] text-alert" role="alert">
          {props.error}
        </p>
      )}
    </div>
  )
}

type Role = 'student' | 'ta'

export function LoginPage({
  initialRole = 'student',
  onTAPreview,
  onStudentDemo,
  onStudentSignedIn,
}: {
  initialRole?: Role
  /** Opens the TA workspace preview (fictional students). */
  onTAPreview: () => void
  /** Back to the student app without signing in again; only offered when that's allowed. */
  onStudentDemo?: () => void
  onStudentSignedIn?: () => void
}) {
  const provider = getAuthProvider()
  const restoreError = useAuthStore((s) => s.error)
  const [role, setRole] = useState<Role>(initialRole)
  const [mode, setMode] = useState<Mode>('signin')
  const creating = provider.kind === 'password' && mode === 'create'

  const roleSwitch = (
    <div className="mb-6 grid grid-cols-2 gap-2" role="group" aria-label="Choose workspace">
      {(['student', 'ta'] as const).map((value) => (
        <button
          key={value}
          type="button"
          aria-pressed={role === value}
          onClick={() => setRole(value)}
          className={`rounded-lg border px-3 py-2 text-sm font-medium ${role === value ? 'border-ink bg-ink text-paper-2' : 'border-line bg-paper text-ink-2'}`}
        >
          {value === 'student' ? 'Student' : 'Teaching assistant'}
        </button>
      ))}
    </div>
  )

  if (role === 'ta') {
    return (
      <Shell top={roleSwitch} eyebrow="Teaching assistant sign-in" title="Support your lab." footer="Synthetic preview only. No student records or SSH credentials are used.">
        <p className="mt-2 text-[14px] text-ink-2">Review student progress and requests for help, and set up your course: its labs, tools and class password.</p>
        <div className="mt-6 space-y-4">
          <button disabled className="w-full rounded-lg border border-line bg-paper px-4 py-3 text-sm text-ink-muted">
            Purdue SSO · integration pending
          </button>
          {COURSE_STORE === 'server' ? (
            <TASignIn onSignedIn={onTAPreview} />
          ) : (
            <>
              <p className="text-sm text-ink-2">
                TA access will be verified through Purdue SSO and assigned course roles. This preview uses fictional students and does not sign you into Purdue.
              </p>
              <button type="button" onClick={onTAPreview} className={`${SUBMIT_CLASS} w-full`}>
                Open TA preview
              </button>
            </>
          )}
        </div>
      </Shell>
    )
  }

  return (
    <Shell
      top={roleSwitch}
      eyebrow={creating ? 'New student' : 'Student sign-in'}
      title={creating ? 'Create your account' : 'Sign in to the bench'}
      footer={
        provider.kind === 'redirect'
          ? 'You sign in on Purdue’s own login page; this app never sees your Purdue password.'
          : provider.accountsLiveIn === 'server'
            ? 'Your account and chat history are saved on the class server, so you can sign in from any device. This class prototype doesn’t verify your Purdue account.'
            : 'Your account and chat history live only in this browser, under your email. Classmates on the same computer need your password to open them. This class prototype doesn’t verify your Purdue account.'
      }
    >
      {restoreError && (
        <p className="mt-4 rounded-lg border border-alert/40 bg-alert-soft px-3 py-2 text-[13px] text-alert" role="alert">
          {restoreError}
        </p>
      )}
      {provider.kind === 'password' ? (
        <LocalSignIn provider={provider} mode={mode} setMode={setMode} onSignedIn={onStudentSignedIn} />
      ) : (
        <PurdueSignIn provider={provider} />
      )}
      {onStudentDemo && (
        <button type="button" className="chip mt-4" onClick={onStudentDemo}>
          Return to student demo
        </button>
      )}
    </Shell>
  )
}

function Shell({ top, eyebrow, title, footer, children }: { top?: ReactNode; eyebrow: string; title: string; footer: string; children: ReactNode }) {
  return (
    <main className="flex min-h-dvh items-center justify-center px-4 py-10">
      <div className="anim-rise w-full max-w-[400px]">
        <div className="mb-6 flex items-center justify-center gap-2.5">
          <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-ink" aria-hidden="true">
            <svg viewBox="0 0 32 32" width="22" height="22">
              <path d="M6 20 L11 20 L13 12 L16 24 L19 16 L21 20 L26 20" fill="none" stroke="#c9a227" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </span>
          <p className="font-display text-[18px] font-semibold text-ink">AI Lab TA</p>
        </div>
        <section className="card p-6 sm:p-8" aria-labelledby="login-title">
          {top}
          <p className="eyebrow mb-2">{eyebrow}</p>
          <h1 id="login-title" className="font-display text-[28px] font-medium leading-tight tracking-[-0.01em] text-ink">
            {title}
          </h1>
          {children}
        </section>
        <p className="mt-4 px-1 text-center text-[12.5px] leading-5 text-ink-muted">{footer}</p>
      </div>
    </main>
  )
}

const SUBMIT_CLASS =
  'mt-1 inline-flex h-11 items-center justify-center gap-2 rounded-lg bg-ink text-[14px] font-medium text-paper-2 transition-[background-color,transform] hover:bg-gold-deep active:scale-[0.99] disabled:cursor-wait disabled:opacity-80'

/** TEST TA sign-in on the class server. Course setup can then save without the TA key. */
function TASignIn({ onSignedIn }: { onSignedIn: () => void }) {
  const taEmail = useCourseStore((s) => s.taEmail)
  const taSignIn = useCourseStore((s) => s.taSignIn)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [errors, setErrors] = useState<{ email?: string; password?: string }>({})
  const [busy, setBusy] = useState(false)

  if (taEmail)
    return (
      <button type="button" onClick={onSignedIn} className={`${SUBMIT_CLASS} w-full`}>
        <ArrowRight size={16} aria-hidden="true" /> Continue as {taEmail}
      </button>
    )

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setErrors({})
    try {
      await taSignIn(email, password)
      onSignedIn()
    } catch (err) {
      const field = err instanceof AuthError && err.field === 'password' ? 'password' : 'email'
      setErrors({ [field]: (err as Error).message })
      document.getElementById(field === 'password' ? 'ta-password' : 'ta-email')?.focus()
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <form className="flex flex-col gap-4" onSubmit={onSubmit} noValidate>
        <div className="flex flex-col gap-1.5">
          <label htmlFor="ta-email" className="text-[13px] font-medium text-ink">
            TA email
          </label>
          <input
            id="ta-email"
            type="email"
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
            placeholder="name@purdue.edu"
            className={FIELD_CLASS}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            aria-invalid={errors.email ? true : undefined}
            aria-describedby={errors.email ? 'ta-email-error' : undefined}
          />
          {errors.email && (
            <p id="ta-email-error" className="text-[12.5px] text-alert" role="alert">
              {errors.email}
            </p>
          )}
        </div>
        <PasswordField id="ta-password" label="Password" value={password} onChange={setPassword} error={errors.password} autoComplete="current-password" />
        <button type="submit" disabled={busy} className={SUBMIT_CLASS}>
          {busy ? <LoaderCircle size={16} className="animate-spin" aria-hidden="true" /> : <LogIn size={16} aria-hidden="true" />}
          {busy ? 'Signing in…' : 'Sign in as TA'}
        </button>
      </form>
      <p className="text-[12px] text-ink-muted">Test TA sign-in. Only works when the class server runs with npm run server:test-ta. Real TAs will sign in through Purdue SSO.</p>
    </>
  )
}

/** Purdue Login: the server does the real work; this just sends the student there. */
function PurdueSignIn({ provider }: { provider: RedirectAuthProvider }) {
  const [leaving, setLeaving] = useState(false)
  return (
    <>
      <p className="mt-2 text-[14px] text-ink-2">Use your Purdue career account. You’ll come straight back here afterwards.</p>
      <button
        type="button"
        className={`${SUBMIT_CLASS} mt-6 w-full`}
        disabled={leaving}
        onClick={() => {
          setLeaving(true)
          provider.beginSignIn()
        }}
      >
        {leaving ? <LoaderCircle size={16} className="animate-spin" aria-hidden="true" /> : <ArrowRight size={16} aria-hidden="true" />}
        {leaving ? 'Opening Purdue Login…' : 'Sign in with Purdue'}
      </button>
    </>
  )
}

/** Local accounts: email + password, and a create-account form. */
function LocalSignIn({
  provider,
  mode,
  setMode,
  onSignedIn,
}: {
  provider: PasswordAuthProvider
  mode: Mode
  setMode: (m: Mode) => void
  onSignedIn?: () => void
}) {
  const completeSignIn = useAuthStore((s) => s.completeSignIn)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [classPassword, setClassPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [errors, setErrors] = useState<Errors>({})
  const [busy, setBusy] = useState(false)
  const creating = mode === 'create'

  const switchMode = (next: Mode) => {
    setMode(next)
    setErrors({})
    setPassword('')
    setClassPassword('')
    setNewPassword('')
    setConfirm('')
  }

  /** Shows the errors and focuses the first field that has one. */
  const fail = (errs: Errors, order: Field[]) => {
    setErrors(errs)
    const first = order.find((f) => errs[f])
    if (first) document.getElementById(FIELD_ID[first])?.focus()
  }

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault()
    const order: Field[] = creating ? ['email', 'classPassword', 'newPassword', 'confirm'] : ['email', 'password']

    // Quick checks before any slow hashing; the provider repeats the real ones.
    const errs: Errors = {}
    const emailMsg = emailError(email)
    if (emailMsg) errs.email = emailMsg
    if (creating) {
      if (!classPassword) errs.classPassword = 'Enter the class password.'
      const pwMsg = newPasswordError(newPassword, confirm)
      if (pwMsg) errs[pwMsg.includes('match') ? 'confirm' : 'newPassword'] = pwMsg
    } else if (!password) {
      errs.password = 'Enter your password.'
    }
    if (Object.keys(errs).length) return fail(errs, order)

    setBusy(true)
    try {
      const user = creating
        ? await provider.createAccount({ email, classPassword, password: newPassword })
        : await provider.signIn(email, password)
      completeSignIn(user)
      onSignedIn?.()
    } catch (err) {
      const field = err instanceof AuthError ? err.field : 'general'
      const target: Field = field === 'password' ? (creating ? 'newPassword' : 'password') : field === 'general' ? 'email' : field
      fail({ [target]: (err as Error).message }, order)
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <p className="mt-2 text-[14px] text-ink-2">
        {creating ? 'You need the class password once, to sign up. After that you use your own password.' : 'Use your Purdue email and your own password.'}
      </p>

      <form className="mt-6 flex flex-col gap-4" onSubmit={onSubmit} noValidate>
        <div className="flex flex-col gap-1.5">
          <label htmlFor={FIELD_ID.email} className="text-[13px] font-medium text-ink">
            Purdue email
          </label>
          <input
            id={FIELD_ID.email}
            name="email"
            type="email"
            inputMode="email"
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
            placeholder="name@purdue.edu"
            className={FIELD_CLASS}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            aria-invalid={errors.email ? true : undefined}
            aria-describedby={errors.email ? 'login-email-error' : undefined}
            autoFocus
          />
          {errors.email && (
            <p id="login-email-error" className="text-[12.5px] text-alert" role="alert">
              {errors.email}
            </p>
          )}
        </div>

        {creating ? (
          <>
            <PasswordField id={FIELD_ID.classPassword} label="Class password" value={classPassword} onChange={setClassPassword} error={errors.classPassword} autoComplete="current-password" hint="Your TA gives this to the class. It also puts you in the right course." />
            <PasswordField id={FIELD_ID.newPassword} label="Choose your password" value={newPassword} onChange={setNewPassword} error={errors.newPassword} autoComplete="new-password" hint={`At least ${MIN_PASSWORD_LENGTH} characters. Not your Purdue password.`} />
            <PasswordField id={FIELD_ID.confirm} label="Type it again" value={confirm} onChange={setConfirm} error={errors.confirm} autoComplete="new-password" />
          </>
        ) : (
          <PasswordField id={FIELD_ID.password} label="Your password" value={password} onChange={setPassword} error={errors.password} autoComplete="current-password" />
        )}

        <button type="submit" disabled={busy} className={SUBMIT_CLASS}>
          {busy ? <LoaderCircle size={16} className="animate-spin" aria-hidden="true" /> : creating ? <UserPlus size={16} aria-hidden="true" /> : <LogIn size={16} aria-hidden="true" />}
          {busy ? 'Checking…' : creating ? 'Create account' : 'Sign in'}
        </button>
      </form>

      <p className="mt-5 text-center text-[13px] text-ink-2">
        {creating ? 'Already have an account? ' : 'First time here? '}
        <button type="button" className="font-medium text-scope-deep underline-offset-4 hover:underline" onClick={() => switchMode(creating ? 'signin' : 'create')}>
          {creating ? 'Sign in' : 'Create an account'}
        </button>
      </p>
    </>
  )
}

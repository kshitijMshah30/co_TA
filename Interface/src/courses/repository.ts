/**
 * Where course profiles live, behind one interface (like auth/ and lib/history.ts):
 *
 *   browser  localStorage on this computer, seeded with the built-in courses. A TA's changes reach
 *            students on the same browser only; use a course file to move a course elsewhere.
 *   server   the student server's database (docs/SERVER.md): every student on every device sees the
 *            TA's changes, and the server, not the browser, matches class passwords to courses.
 *
 *   GET    {base}/api/courses              200 [profile]          (no password hashes)
 *   PUT    {base}/api/courses/:id          {profile, classPassword?}  X-TA-Key header -> 200 profile
 *   DELETE {base}/api/courses/:id          X-TA-Key header -> 204
 */
import { builtInCourses, DEFAULT_COURSE_ID, sha256Hex, toProfile, type StoredCourse } from './profile'
import { isUploadedLab } from '../lib/labUpload'
import type { LabModule } from '../data/labCatalog'
import type { CourseProfile } from './types'

export interface CourseRepository {
  readonly kind: 'browser' | 'server'
  /** Courses as of the last load, for a first paint before `list()` answers. */
  cached(): CourseProfile[]
  list(): Promise<CourseProfile[]>
  /** Saves the profile. A `classPassword` replaces the course's class password. */
  save(profile: CourseProfile, opts?: { classPassword?: string }): Promise<CourseProfile>
  /** Adds or replaces a course from a course file, keeping the file's password hash. */
  importCourse(course: StoredCourse): Promise<CourseProfile>
  remove(id: string): Promise<void>
  /** The course a class password opens, or null. Browser only: the server checks passwords itself. */
  courseForClassPassword(password: string): Promise<string | null>
  /** The password hash, for a course file. Null when unset or when the server keeps it. */
  passwordHash(id: string): string | null
  /** Built-in courses come back when deleted, so the setup screen doesn't offer to. */
  isBuiltIn(id: string): boolean
}

export class CourseStoreError extends Error {
  readonly field: 'classPassword' | 'taKey' | 'general'
  constructor(message: string, field: CourseStoreError['field'] = 'general') {
    super(message)
    this.name = 'CourseStoreError'
    this.field = field
  }
}

/** removeItem/key/length are only needed to bring over labs saved before courses existed. */
type Backing = Pick<Storage, 'getItem' | 'setItem'> & Partial<Pick<Storage, 'removeItem' | 'key' | 'length'>>

export const COURSES_KEY = 'ai-ta-courses-v1'
/** Where labs students uploaded themselves were kept before courses (one list per browser, or "<key>:<email>"). */
export const LEGACY_LABS_KEY = 'ai-ta-labs-v1'

/** Labs left under the old per-student keys, and those keys. */
function legacyLabs(b: Backing): { keys: string[]; labs: LabModule[] } {
  const keys: string[] = []
  const labs: LabModule[] = []
  if (typeof b.key !== 'function' || typeof b.length !== 'number') return { keys, labs }
  for (let i = 0; i < b.length; i++) {
    const k = b.key(i)
    if (k === LEGACY_LABS_KEY || k?.startsWith(`${LEGACY_LABS_KEY}:`)) keys.push(k)
  }
  for (const k of keys) {
    try {
      const raw = (JSON.parse(b.getItem(k) ?? 'null') as { state?: { labs?: unknown } } | null)?.state?.labs
      if (Array.isArray(raw)) for (const l of raw) if (isUploadedLab(l) && !labs.some((x) => x.id === l.id)) labs.push(l)
    } catch {
      /* unreadable: leave it */
    }
  }
  return { keys, labs }
}

export function browserCourses(backing: () => Backing | undefined = () => (typeof localStorage === 'undefined' ? undefined : localStorage)): CourseRepository {
  const builtIns = builtInCourses()
  const builtInIds = new Set(builtIns.map((c) => c.profile.id))

  /** Saved courses by id; a saved built-in replaces the shipped one. */
  const readSaved = (): Record<string, StoredCourse> => {
    try {
      const raw = JSON.parse(backing()?.getItem(COURSES_KEY) ?? '{}') as Record<string, { profile?: unknown; classPasswordSha256?: unknown }>
      const out: Record<string, StoredCourse> = {}
      for (const [id, rec] of Object.entries(raw && typeof raw === 'object' ? raw : {})) {
        const profile = toProfile(rec?.profile)
        if (profile && profile.id === id) out[id] = { profile, classPasswordSha256: typeof rec.classPasswordSha256 === 'string' ? rec.classPasswordSha256 : null }
      }
      return out
    } catch {
      return {}
    }
  }

  const all = (): StoredCourse[] => {
    const saved = readSaved()
    const merged = [...builtIns.map((c) => saved[c.profile.id] ?? c), ...Object.values(saved).filter((c) => !builtInIds.has(c.profile.id))]
    return merged.map((c) => ({ ...c, profile: { ...c.profile, classPasswordSet: c.classPasswordSha256 !== null } }))
  }

  const write = (next: Record<string, StoredCourse>) => {
    const b = backing()
    if (!b) throw new CourseStoreError('This browser is blocking site storage, so the course can’t be saved.')
    b.setItem(COURSES_KEY, JSON.stringify(next))
  }

  const put = (course: StoredCourse): CourseProfile => {
    if (course.classPasswordSha256) {
      const clash = all().find((c) => c.profile.id !== course.profile.id && c.classPasswordSha256 === course.classPasswordSha256)
      if (clash) throw new CourseStoreError(`${clash.profile.code} already uses this class password. Pick a different one, so each password opens one course.`, 'classPassword')
    }
    const saved = readSaved()
    const profile = { ...course.profile, classPasswordSet: course.classPasswordSha256 !== null, updatedAt: Date.now() }
    write({ ...saved, [profile.id]: { profile, classPasswordSha256: course.classPasswordSha256 } })
    return profile
  }

  // Labs students uploaded before courses existed (PR #3) move into the course they were tagged with
  // (the default course if that one is gone), once, so an upgrade doesn't make them vanish. In browser
  // mode everyone on this computer then sees them, like any lab a TA adds.
  try {
    const b = backing()
    const legacy = b ? legacyLabs(b) : { keys: [], labs: [] }
    if (b && legacy.keys.length) {
      for (const l of legacy.labs) {
        const courses = all()
        const target = courses.find((c) => c.profile.id === l.upload?.courseId) ?? courses.find((c) => c.profile.id === DEFAULT_COURSE_ID)
        if (target && !courses.some((c) => c.profile.labs.some((x) => x.id === l.id)))
          put({ ...target, profile: { ...target.profile, labs: [...target.profile.labs, l] } })
      }
      for (const k of legacy.keys) b.removeItem?.(k)
    }
  } catch {
    /* storage blocked or full: the old labs stay where they were and are tried again next load */
  }

  return {
    kind: 'browser',
    cached: () => all().map((c) => c.profile),
    list: async () => all().map((c) => c.profile),

    async save(profile, opts = {}) {
      const current = all().find((c) => c.profile.id === profile.id)
      const hash = opts.classPassword ? await sha256Hex(opts.classPassword) : (current?.classPasswordSha256 ?? null)
      return put({ profile, classPasswordSha256: hash })
    },

    importCourse: async (course) => put(course),

    async remove(id) {
      if (builtInIds.has(id)) throw new CourseStoreError('Built-in courses can’t be deleted. Turn off what you don’t need instead.')
      const saved = readSaved()
      delete saved[id]
      write(saved)
    },

    async courseForClassPassword(password) {
      const hash = await sha256Hex(password)
      return all().find((c) => c.classPasswordSha256 === hash)?.profile.id ?? null
    },

    passwordHash: (id) => all().find((c) => c.profile.id === id)?.classPasswordSha256 ?? null,
    isBuiltIn: (id) => builtInIds.has(id),
  }
}

export interface ServerCoursesOptions {
  baseUrl?: string
  fetchImpl?: typeof fetch
  /** The TA key the server was started with (TA_KEY); needed to change courses. */
  taKey?: () => string
}

export function serverCourses(options: ServerCoursesOptions = {}): CourseRepository {
  const base = (options.baseUrl ?? '').replace(/\/$/, '')
  const doFetch = options.fetchImpl ?? ((...args: Parameters<typeof fetch>) => fetch(...args))
  const taKey = options.taKey ?? (() => '')
  // Until the server answers, show the built-in courses so the app has something to render.
  let last: CourseProfile[] = builtInCourses().map((c) => c.profile)

  async function call(method: string, path: string, body?: object): Promise<unknown> {
    let res: Response
    try {
      res = await doFetch(`${base}${path}`, {
        method,
        credentials: 'include',
        headers: { Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}), ...(method !== 'GET' ? { 'X-TA-Key': taKey() } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      })
    } catch {
      throw new CourseStoreError('Can’t reach the class server. Is it running (npm run server)?')
    }
    const data = (await res.json().catch(() => null)) as { error?: string; field?: string } | null
    if (!res.ok) {
      const field = data?.field === 'classPassword' || data?.field === 'taKey' ? data.field : 'general'
      throw new CourseStoreError(data?.error ?? `The class server responded ${res.status}.`, field)
    }
    return data
  }

  const parse = (raw: unknown): CourseProfile => {
    const p = toProfile(raw)
    if (!p) throw new CourseStoreError('The class server sent a course this app can’t read.')
    return p
  }

  const remember = (p: CourseProfile) => {
    last = [...last.filter((c) => c.id !== p.id), p]
    return p
  }

  return {
    kind: 'server',
    cached: () => last,

    async list() {
      const data = await call('GET', '/api/courses')
      last = (Array.isArray(data) ? data : []).map(toProfile).filter((p): p is CourseProfile => p !== null)
      return last
    },

    save: async (profile, opts = {}) => remember(parse(await call('PUT', `/api/courses/${encodeURIComponent(profile.id)}`, { profile, ...(opts.classPassword ? { classPassword: opts.classPassword } : {}) }))),

    importCourse: async (course) =>
      remember(parse(await call('PUT', `/api/courses/${encodeURIComponent(course.profile.id)}`, { profile: course.profile, ...(course.classPasswordSha256 ? { classPasswordSha256: course.classPasswordSha256 } : {}) }))),

    async remove(id) {
      await call('DELETE', `/api/courses/${encodeURIComponent(id)}`)
      last = last.filter((c) => c.id !== id)
    },

    courseForClassPassword: async () => null,
    passwordHash: () => null,
    isBuiltIn: (id) => id === DEFAULT_COURSE_ID,
  }
}

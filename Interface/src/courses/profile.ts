/**
 * Course profiles as data: the built-in ones, the checks every stored or imported profile goes
 * through, and the course file (.course.json) a TA downloads to share a course or ship it with
 * the app (drop it in src/courses/shipped/). Pure, so it is unit-tested.
 */
import { CLASS_PASSWORD_SHA256 } from '../lib/auth'
export { sha256Hex } from '../lib/auth'
import { isUploadedLab, slugify } from '../lib/labUpload'
import { ALL_TOOLS_ON, NEW_COURSE_TOOLS, withAllTools } from './tools'
import { toBoard } from '../boards/board'
import type { CourseProfile } from './types'

/** Students whose account has no course (made before courses existed, or Purdue Login) land here. */
export const DEFAULT_COURSE_ID = 'ece20007'

export const COURSE_FILE_FORMAT = 'ai-lab-ta/course'
const COURSE_ID = /^[a-z][a-z0-9-]{1,47}$/
const SHA256_HEX = /^[0-9a-f]{64}$/
export const MAX_STARTERS = 6

/** A profile plus the hash of its class password; the hash never leaves the course store. */
export interface StoredCourse {
  profile: CourseProfile
  classPasswordSha256: string | null
}

export const ECE20007: StoredCourse = {
  profile: {
    id: DEFAULT_COURSE_ID,
    code: 'ECE 20007',
    title: 'Electrical Engineering Fundamentals I Lab',
    // ECE 20007 has no microcontroller; its TA can add one in Course setup.
    tools: { ...ALL_TOOLS_ON, board: false },
    starterQuestions: [
      'The DMM reads 0 mA when I try to measure the current through the 1 kΩ resistor.',
      'The supply lights CC and drops below 5 V when I attach the 220 Ω resistor.',
      'My 2.5 V divider drops a lot when I attach the 4.7 kΩ load.',
      'The relay never clicks, even when I cover the LDR.',
    ],
    labs: [],
    board: null,
    classPasswordSet: true,
    updatedAt: 0,
  },
  classPasswordSha256: CLASS_PASSWORD_SHA256,
}

/** "ECE 20100" -> "ece20100", unique among `taken`. */
export function courseIdFor(code: string, taken: string[] = []): string {
  const base = slugify(code, '-', 40).replace(/-(?=\d)/g, '') || 'course'
  const id = /^[a-z]/.test(base) ? base : `c-${base}`
  if (!taken.includes(id)) return id
  for (let n = 2; ; n++) if (!taken.includes(`${id}-${n}`)) return `${id}-${n}`
}

export function newCourse(code: string, title: string, taken: string[], now = Date.now()): CourseProfile {
  return {
    id: courseIdFor(code, taken),
    code: code.replace(/\s+/g, ' ').trim(),
    title: title.replace(/\s+/g, ' ').trim(),
    tools: { ...NEW_COURSE_TOOLS },
    starterQuestions: [],
    labs: [],
    board: null,
    classPasswordSet: false,
    updatedAt: now,
  }
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const text = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '')

/**
 * Turns anything (localStorage, the server, a course file) into a valid profile, or null.
 * Bad labs are dropped instead of failing the whole course; each lab is re-tagged with this course.
 */
export function toProfile(raw: unknown): CourseProfile | null {
  if (!isObj(raw)) return null
  const id = typeof raw.id === 'string' ? raw.id : ''
  const code = text(raw.code, 40)
  if (!COURSE_ID.test(id) || !code) return null
  const labs = (Array.isArray(raw.labs) ? raw.labs : []).filter(isUploadedLab).map((l) => (l.upload ? { ...l, upload: { ...l.upload, courseId: id } } : l))
  const starters = Array.isArray(raw.starterQuestions) ? raw.starterQuestions.map((s) => text(s, 300)).filter(Boolean).slice(0, MAX_STARTERS) : []
  return {
    id,
    code,
    title: text(raw.title, 120),
    tools: withAllTools(isObj(raw.tools) ? raw.tools : undefined),
    starterQuestions: starters,
    labs,
    board: toBoard(raw.board),
    classPasswordSet: raw.classPasswordSet === true,
    updatedAt: Number(raw.updatedAt) || 0,
  }
}

/** A student-facing problem with the course details, or null. */
export function courseError(p: Pick<CourseProfile, 'code' | 'title'>): string | null {
  if (!p.code.trim()) return 'Give the course a code, like “ECE 20100”.'
  if (p.code.trim().length > 40) return 'Keep the course code under 40 characters.'
  if (p.title.trim().length > 120) return 'Keep the title under 120 characters.'
  return null
}

export const MIN_CLASS_PASSWORD = 6

export function classPasswordError(password: string): string | null {
  if (password.length < MIN_CLASS_PASSWORD) return `Use at least ${MIN_CLASS_PASSWORD} characters, so students can’t guess it.`
  return null
}

/* ------------------------------------------------------------------
   Course file: how a course travels to another TA, browser, or the repo.
------------------------------------------------------------------- */

export interface CourseFile {
  format: typeof COURSE_FILE_FORMAT
  version: 1
  exportedAt: string
  course: Omit<CourseProfile, 'classPasswordSet' | 'updatedAt'>
  /** Included so a shipped course keeps its class password; the password itself is never in the file. */
  classPasswordSha256?: string
}

export function toCourseFile(c: StoredCourse, now = new Date()): string {
  const { classPasswordSet: _set, updatedAt: _at, ...course } = c.profile
  const file: CourseFile = {
    format: COURSE_FILE_FORMAT,
    version: 1,
    exportedAt: now.toISOString(),
    course,
    ...(c.classPasswordSha256 ? { classPasswordSha256: c.classPasswordSha256 } : {}),
  }
  return JSON.stringify(file, null, 2)
}

export function courseFileName(p: CourseProfile): string {
  return `${p.id}.course.json`
}

export function fromCourseFile(raw: unknown): StoredCourse | { error: string } {
  if (!isObj(raw) || raw.format !== COURSE_FILE_FORMAT || !isObj(raw.course)) {
    return { error: 'That isn’t a course file. Course files come from “Download course file” in Course setup.' }
  }
  const hash = typeof raw.classPasswordSha256 === 'string' && SHA256_HEX.test(raw.classPasswordSha256) ? raw.classPasswordSha256 : null
  const profile = toProfile({ ...raw.course, classPasswordSet: hash !== null })
  if (!profile) return { error: 'This course file is missing the course id or code.' }
  return { profile, classPasswordSha256: hash }
}

/** Course files committed under src/courses/shipped/ (built into the app, editable by TAs afterwards). */
function shippedCourses(): StoredCourse[] {
  const files = import.meta.glob<unknown>('./shipped/*.course.json', { eager: true, import: 'default' })
  return Object.values(files)
    .map(fromCourseFile)
    .filter((c): c is StoredCourse => 'profile' in c)
}

/** What a fresh install knows: ECE 20007, plus any shipped course files (a shipped ece20007 replaces the built-in one). */
export function builtInCourses(): StoredCourse[] {
  const shipped = shippedCourses()
  return [...(shipped.some((c) => c.profile.id === ECE20007.profile.id) ? [] : [ECE20007]), ...shipped]
}

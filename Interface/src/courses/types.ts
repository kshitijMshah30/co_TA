/**
 * A course profile is everything a TA can tailor for one course: its name, which student tools
 * are on, the starter questions, and the labs the TA uploaded. The class password picks the
 * profile: students who sign up with a course's password see that course's version of the app.
 * See docs/COURSES.md.
 */
import type { LabModule } from '../data/labCatalog'
import type { BoardProfile } from '../boards/types'

/** Student-facing features a TA can turn on or off per course (registry: courses/tools.ts). */
export type ToolId = 'benchPhoto' | 'measurements' | 'resistor' | 'capInductor' | 'board' | 'memory'

export type ToolSettings = Record<ToolId, boolean>

export interface CourseProfile {
  /** Stable key: travels in the session context and is stored on each student's account. */
  id: string
  /** "ECE 20007" */
  code: string
  /** "Electrical Engineering Fundamentals I Lab" */
  title: string
  tools: ToolSettings
  /** Shown on an empty chat. Empty = built from the current lab's steps. */
  starterQuestions: string[]
  /** Labs the TA uploaded (Logan's lab editor). Built-in labs from data/labCatalog.ts come first. */
  labs: LabModule[]
  /** The course's microcontroller board for the Microcontroller tab (boards/types.ts), or null for none. */
  board: BoardProfile | null
  /** Read-only, filled in by the course store: whether students can join with a class password yet. */
  classPasswordSet: boolean
  updatedAt: number
}

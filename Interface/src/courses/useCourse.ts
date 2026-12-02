/**
 * React hooks for the student side: the course the student is in and what its TA turned on.
 * Components gate their features with `useTools()` instead of knowing about courses.
 */
import { useCourseStore, findProfile, toolsFor } from '../store/useCourseStore'
import { useSessionStore } from '../store/useSessionStore'
import type { CourseProfile, ToolSettings } from './types'

/** Re-renders when any course changes, for components that read the lab catalog directly. */
export function useCatalog(): void {
  useCourseStore((s) => s.courses)
}

export function useActiveCourse(): CourseProfile | undefined {
  const courseId = useSessionStore((s) => s.context.courseId)
  useCatalog()
  return findProfile(courseId)
}

export function useTools(): ToolSettings {
  const courseId = useSessionStore((s) => s.context.courseId)
  useCatalog()
  return toolsFor(courseId)
}

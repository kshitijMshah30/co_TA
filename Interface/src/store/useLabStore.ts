/**
 * The lab editor's working state (TA workspace -> Course setup). The labs themselves belong to
 * their course profile (store/useCourseStore.ts), so a TA's upload reaches every student in that
 * course; `saveLab` / `removeLab` write through to it. Manuals stay in IndexedDB (lib/labFiles.ts).
 */
import { create } from 'zustand'
import type { ManualInfo, LabModule } from '../data/labCatalog'
import type { DraftField, LabDraft } from '../lib/labUpload'
import { deleteManual } from '../lib/labFiles'
import { useCourseStore } from './useCourseStore'

/** The library, or the editor for a new lab (maybe started from a dropped file) or an uploaded one. */
export type LabEditorTarget = { mode: 'new'; courseId: string; file?: File } | { mode: 'edit'; labId: string }

export interface PendingManual {
  /** Chosen in this editor visit; written to IndexedDB only when the lab is saved. */
  file: File | null
  info: ManualInfo | null
  /** The saved manual should be deleted on save. */
  removed: boolean
  status: 'idle' | 'reading' | 'read' | 'unreadable' | 'imported' | 'error'
  message: string
  /** The fields were filled by the AI reader (server/lab-ai.mjs), not the rule-based one. */
  byAi?: boolean
}

/** The editor's working state, parked while the student looks at another view. */
export interface EditorSnapshot {
  draft: LabDraft
  touched: DraftField[]
  fromManual: DraftField[]
  labIdEdited: boolean
  manual: PendingManual
}

interface LabState {
  editor: LabEditorTarget | null
  stash: { key: string; snapshot: EditorSnapshot } | null
  /** The lab saved last, so the course's lab list can point at it. */
  justSaved: { id: string; warning?: string } | null

  saveLab: (lab: LabModule) => Promise<void>
  removeLab: (id: string) => Promise<void>
  openEditor: (target: LabEditorTarget) => void
  closeEditor: () => void
  stashEditor: (key: string, snapshot: EditorSnapshot) => void
  setJustSaved: (saved: LabState['justSaved']) => void
}

export function editorKey(target: LabEditorTarget): string {
  return target.mode === 'edit' ? `edit:${target.labId}` : `new:${target.courseId}`
}

/** Every lab a TA uploaded, across courses. */
export function uploadedLabs(): LabModule[] {
  return useCourseStore.getState().courses.flatMap((c) => c.labs)
}

export const useLabStore = create<LabState>()((set) => ({
  editor: null,
  stash: null,
  justSaved: null,

  saveLab: (lab) => useCourseStore.getState().saveLab(lab),

  removeLab: async (id) => {
    await useCourseStore.getState().removeLab(id)
    void deleteManual(id).catch(() => {})
    set((s) => {
      const editing = s.editor?.mode === 'edit' && s.editor.labId === id
      return {
        editor: editing ? null : s.editor,
        stash: editing ? null : s.stash,
        justSaved: s.justSaved?.id === id ? null : s.justSaved,
      }
    })
  },

  openEditor: (target) => set((s) => ({ editor: target, justSaved: null, stash: s.stash?.key === editorKey(target) && !(target.mode === 'new' && target.file) ? s.stash : null })),
  closeEditor: () => set({ editor: null, stash: null }),
  stashEditor: (key, snapshot) => set({ stash: { key, snapshot } }),
  setJustSaved: (justSaved) => set({ justSaved }),
}))

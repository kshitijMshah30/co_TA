import type { PendingAttachment } from '../store/useSessionStore'
import { uid } from './id'

export const ACCEPT = 'image/*,video/*'
export const MAX_FILES = 4

export function acceptFiles(files: FileList | File[], add: (a: PendingAttachment) => void, existing: number) {
  const list = Array.from(files).filter((f) => f.type.startsWith('image/') || f.type.startsWith('video/'))
  for (const file of list.slice(0, Math.max(0, MAX_FILES - existing))) {
    add({
      id: uid('att'),
      type: file.type.startsWith('video/') ? 'video' : 'image',
      name: file.name,
      url: URL.createObjectURL(file),
      size: file.size,
    })
  }
}

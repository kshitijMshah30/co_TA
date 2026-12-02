/**
 * Media upload stub for the future circuit-inspection workflow.
 * Files are previewed locally (object URLs) and their names travel in the
 * payload; nothing is uploaded yet. Swap `addAttachment` for an upload call
 * when the Inference team exposes a media endpoint.
 */
import { useRef } from 'react'
import { Paperclip, X, ImageIcon, Film, Pin } from 'lucide-react'
import { fileToPinnedImage } from '../lib/imageTools'
import { useSessionStore } from '../store/useSessionStore'
import { ACCEPT, MAX_FILES, acceptFiles } from '../lib/attachments'

export function AttachButton({ disabled }: { disabled?: boolean }) {
  const inputRef = useRef<HTMLInputElement>(null)
  const add = useSessionStore((s) => s.addAttachment)
  const count = useSessionStore((s) => s.pendingAttachments.length)
  const full = count >= MAX_FILES

  return (
    <>
      <button
        type="button"
        className="icon-btn"
        title={full ? `Up to ${MAX_FILES} files` : 'Attach a photo or video of your circuit (preview only)'}
        aria-label="Attach a photo or video of your circuit"
        disabled={disabled || full}
        onClick={() => inputRef.current?.click()}
      >
        <Paperclip size={18} aria-hidden="true" />
      </button>
      <input
        ref={inputRef}
        type="file"
        accept={ACCEPT}
        multiple
        hidden
        onChange={(e) => {
          if (e.target.files) acceptFiles(e.target.files, add, count)
          e.target.value = ''
        }}
      />
    </>
  )
}

export function AttachmentTray() {
  const items = useSessionStore((s) => s.pendingAttachments)
  const remove = useSessionStore((s) => s.removeAttachment)
  const pinImage = useSessionStore((s) => s.pinImage)
  if (items.length === 0) return null

  // Promote a previewed image to the persistent bench photo.
  const pin = async (id: string, url: string, name: string) => {
    try {
      const blob = await fetch(url).then((r) => r.blob())
      pinImage(await fileToPinnedImage(new File([blob], name, { type: blob.type || 'image/jpeg' })))
      remove(id)
    } catch {
      /* leave the attachment in place */
    }
  }
  return (
    <ul className="flex flex-wrap gap-2" aria-label="Pending attachments">
      {items.map((a) => (
        <li key={a.id} className="group relative flex items-center gap-2 rounded-lg border border-line bg-paper-3 py-1 pl-1 pr-2 text-[12.5px]">
          {a.type === 'image' ? (
            <img src={a.url} alt="" className="h-9 w-9 rounded-md object-cover" />
          ) : (
            <span className="flex h-9 w-9 items-center justify-center rounded-md bg-ink text-paper-2">
              <Film size={16} aria-hidden="true" />
            </span>
          )}
          <span className="max-w-[140px] truncate text-ink-2">{a.name}</span>
          <span className="eyebrow !text-[10px]">{a.type === 'image' ? 'img' : 'vid'}</span>
          {a.type === 'image' && (
            <button
              type="button"
              className="ml-1 rounded p-0.5 text-ink-muted hover:bg-paper-2 hover:text-gold-deep"
              aria-label={`Pin ${a.name} as the bench photo`}
              title="Pin as bench photo"
              onClick={() => void pin(a.id, a.url, a.name)}
            >
              <Pin size={14} aria-hidden="true" />
            </button>
          )}
          <button
            type="button"
            className="ml-1 rounded p-0.5 text-ink-muted hover:bg-paper-2 hover:text-alert"
            aria-label={`Remove ${a.name}`}
            onClick={() => remove(a.id)}
          >
            <X size={14} aria-hidden="true" />
          </button>
        </li>
      ))}
      <li className="flex items-center gap-1 self-center text-[12px] text-ink-muted">
        <ImageIcon size={13} aria-hidden="true" /> Sent with this message only. Pin one to keep it on screen.
      </li>
    </ul>
  )
}

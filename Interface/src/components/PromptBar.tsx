import { useEffect, useRef, useState, type KeyboardEvent, type DragEvent } from 'react'
import { SendHorizontal, Square, CornerDownLeft, Pin } from 'lucide-react'
import { useSessionStore } from '../store/useSessionStore'
import { QuickChips } from './QuickChips'
import type { QuickPrompt } from '../data/quickPrompts'
import { AttachButton, AttachmentTray } from './AttachmentStub'
import { PinImageButton } from './PinnedImagePanel'
import { acceptFiles } from '../lib/attachments'
import type { QuickIntent } from '../types/api'
import { useTools } from '../courses/useCourse'
import { BACKEND_READS_PHOTOS } from '../services/aiClient'

const MAX_LEN = 2000

export function PromptBar() {
  const draft = useSessionStore((s) => s.draft)
  const setDraft = useSessionStore((s) => s.setDraft)
  const sendQuery = useSessionStore((s) => s.sendQuery)
  const stopStreaming = useSessionStore((s) => s.stopStreaming)
  const isStreaming = useSessionStore((s) => s.isStreaming)
  const addAttachment = useSessionStore((s) => s.addAttachment)
  const attachmentCount = useSessionStore((s) => s.pendingAttachments.length)
  const benchPhoto = useTools().benchPhoto
  const hasPinned = useSessionStore((s) => s.pinnedImage !== null) && benchPhoto

  const [intent, setIntent] = useState<QuickIntent>('free')
  const [dragging, setDragging] = useState(false)
  const textareaRef = useRef<HTMLTextAreaElement>(null)

  const canSend = draft.trim().length > 0 && !isStreaming

  useEffect(() => {
    // Return focus to the composer once the TA finishes so the student can keep going.
    if (!isStreaming) textareaRef.current?.focus()
  }, [isStreaming])

  const submit = () => {
    if (!canSend) return
    void sendQuery(draft, intent)
    setIntent('free')
  }

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault()
      submit()
    }
    if (e.key === 'Escape' && isStreaming) stopStreaming()
  }

  const pickChip = (p: QuickPrompt) => {
    setIntent((cur) => (cur === p.intent ? 'free' : p.intent))
    if (!draft.trim()) setDraft(p.seed)
    textareaRef.current?.focus()
  }

  const onDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    setDragging(false)
    if (e.dataTransfer.files?.length) acceptFiles(e.dataTransfer.files, addAttachment, attachmentCount)
  }

  return (
    <div className="sticky bottom-0 z-10 bg-gradient-to-t from-paper via-paper to-transparent pb-4 pt-6">
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-3 px-4">
        <QuickChips active={intent} disabled={isStreaming} onPick={pickChip} />

        <div
          onDragOver={(e) => {
            e.preventDefault()
            setDragging(true)
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={onDrop}
          className={`card flex flex-col gap-2 p-2 transition-[border-color,box-shadow] ${dragging ? 'drop-active border-gold' : 'focus-within:border-gold'}`}
        >
          <AttachmentTray />
          <div className="flex items-end gap-1">
            <AttachButton disabled={isStreaming} />
            {benchPhoto && !hasPinned && (
              <PinImageButton className="icon-btn">
                <Pin size={18} aria-hidden="true" />
              </PinImageButton>
            )}
            <label htmlFor="composer" className="sr-only">
              Ask the lab TA
            </label>
            <textarea
              id="composer"
              ref={textareaRef}
              value={draft}
              maxLength={MAX_LEN}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={onKeyDown}
              rows={1}
              placeholder="Describe what you see on the bench. What did you expect, and what happened instead?"
              className="max-h-48 min-h-[42px] flex-1 resize-none bg-transparent px-2 py-2.5 text-[15px] leading-6 placeholder:text-ink-muted focus:outline-none"
              aria-describedby="composer-hint"
            />
            {isStreaming ? (
              <button
                type="button"
                onClick={stopStreaming}
                className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-line bg-paper-2 px-3 text-[13px] font-medium text-ink-2 hover:border-alert hover:text-alert"
                aria-label="Stop the TA response"
              >
                <Square size={14} aria-hidden="true" /> Stop
              </button>
            ) : (
              <button
                type="button"
                onClick={submit}
                disabled={!canSend}
                className="inline-flex h-10 w-10 items-center justify-center rounded-lg bg-ink text-paper-2 transition-[background-color,transform] hover:bg-gold-deep active:scale-95 disabled:cursor-not-allowed disabled:bg-line disabled:text-ink-muted"
                aria-label="Send"
              >
                <SendHorizontal size={18} aria-hidden="true" />
              </button>
            )}
          </div>
        </div>

        <p id="composer-hint" className="flex flex-wrap items-center gap-x-3 gap-y-1 px-1 text-[12px] text-ink-muted">
          <span className="inline-flex items-center gap-1">
            <CornerDownLeft size={12} aria-hidden="true" /> Enter to send, Shift+Enter for a new line
          </span>
          <span aria-hidden="true">·</span>
          <span>Esc stops a response</span>
          {benchPhoto && (
            <>
              <span aria-hidden="true">·</span>
              <span>{hasPinned ? (BACKEND_READS_PHOTOS ? 'Your pinned photo goes with every question' : 'Your pinned photo stays on screen (the TA can’t see photos yet)') : 'Pin a photo of your board and it stays on screen'}</span>
            </>
          )}
          <span className="ml-auto font-mono tabular-nums" aria-live="polite">
            {draft.length > MAX_LEN * 0.8 ? `${draft.length}/${MAX_LEN}` : ''}
          </span>
        </p>
      </div>
    </div>
  )
}

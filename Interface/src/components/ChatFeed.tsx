import { useEffect, useRef, useState } from 'react'
import { ArrowDown } from 'lucide-react'
import { useSessionStore } from '../store/useSessionStore'
import { StudentBubble, TABubble } from './MessageBubble'
import { EmptyState } from './EmptyState'
import { TARequestBanner } from './TARequestBanner'

export function ChatFeed() {
  const messages = useSessionStore((s) => s.messages)
  const isStreaming = useSessionStore((s) => s.isStreaming)
  const scrollerRef = useRef<HTMLDivElement>(null)
  const [pinned, setPinned] = useState(true)

  // A new turn always snaps to the bottom; streaming updates follow only while
  // the student is already there, so reading back up is never hijacked.
  const [seenCount, setSeenCount] = useState(messages.length)
  if (messages.length !== seenCount) {
    setSeenCount(messages.length)
    setPinned(true)
  }

  useEffect(() => {
    const el = scrollerRef.current
    if (!el || !pinned) return
    el.scrollTo({ top: el.scrollHeight })
  }, [messages, pinned])

  const onScroll = () => {
    const el = scrollerRef.current
    if (!el) return
    setPinned(el.scrollHeight - el.scrollTop - el.clientHeight < 48)
  }

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div
        ref={scrollerRef}
        onScroll={onScroll}
        className="min-h-0 flex-1 overflow-y-auto"
        role="log"
        aria-live="polite"
        aria-busy={isStreaming}
        aria-label="Conversation with the lab TA"
      >
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 pb-2 pt-6">
          <TARequestBanner />
          {messages.length === 0 ? (
            <EmptyState />
          ) : (
            messages.map((m) => (m.role === 'student' ? <StudentBubble key={m.id} msg={m} /> : <TABubble key={m.id} msg={m} />))
          )}
        </div>
      </div>

      {!pinned && messages.length > 0 && (
        <button
          type="button"
          onClick={() => {
            setPinned(true)
            scrollerRef.current?.scrollTo({ top: scrollerRef.current.scrollHeight, behavior: 'smooth' })
          }}
          className="anim-rise absolute bottom-3 left-1/2 inline-flex -translate-x-1/2 items-center gap-1.5 rounded-full border border-line bg-paper-2 px-3 py-1.5 text-[12.5px] font-medium text-ink-2 shadow-[var(--shadow-pop)] hover:text-ink"
        >
          <ArrowDown size={14} aria-hidden="true" /> Jump to latest
        </button>
      )}
    </div>
  )
}

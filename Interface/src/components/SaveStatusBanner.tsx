/**
 * Tells the student when their chats stopped saving to the student server (lib/history.ts).
 * Renders nothing while saving works, and always with browser history.
 */
import { CloudOff } from 'lucide-react'
import { useAuthStore } from '../store/useAuthStore'
import { useSessionStore } from '../store/useSessionStore'

const MESSAGES = {
  offline: 'Can’t reach the class server. Your latest messages aren’t saved yet; retrying automatically.',
  'load-failed': 'Couldn’t load your saved chats, so this chat isn’t being saved.',
  expired: 'Your sign-in expired, so new messages aren’t being saved. Sign in again to keep saving.',
} as const

export function SaveStatusBanner() {
  const saveStatus = useAuthStore((s) => s.saveStatus)
  const signOut = useAuthStore((s) => s.signOut)
  if (saveStatus === 'ok') return null

  return (
    <div role="alert" className="flex items-center gap-3 border-b border-alert/40 bg-alert-soft px-4 py-2 text-[13px] text-ink">
      <CloudOff size={16} className="shrink-0 text-alert" aria-hidden="true" />
      <p className="min-w-0 flex-1">{MESSAGES[saveStatus]}</p>
      {saveStatus === 'load-failed' && (
        <button type="button" className="chip h-8 px-2.5 text-[12.5px]" onClick={() => void useSessionStore.persist.rehydrate()}>
          Try again
        </button>
      )}
      {saveStatus === 'expired' && (
        <button type="button" className="chip h-8 px-2.5 text-[12.5px]" onClick={() => void signOut()}>
          Sign in again
        </button>
      )}
    </div>
  )
}

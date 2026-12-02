/**
 * The pinned bench photo. Stays on screen beside (xl) or above (smaller) the chat
 * while the student works, and carries the regions the TA marks on it.
 */
import { useRef, useState, type ReactNode } from 'react'
import { ScanSearch, PinOff, ChevronDown, ChevronUp, ImagePlus, Loader2 } from 'lucide-react'
import { useSessionStore } from '../store/useSessionStore'
import { fileToPinnedImage } from '../lib/imageTools'
import { BACKEND_READS_PHOTOS, USE_MOCK } from '../services/aiClient'
import type { ImageAnnotation } from '../types/api'

const KIND_LABEL: Record<ImageAnnotation['kind'], string> = { part: 'Part', issue: 'Look here', check: 'Measure' }

/** File picker that pins an image. Reused by the composer, sidebar and dashboard. */
export function PinImageButton({ className = 'icon-btn', children, title = 'Pin a photo of your board so it stays on screen' }: { className?: string; children: ReactNode; title?: string }) {
  const inputRef = useRef<HTMLInputElement>(null)
  const pinImage = useSessionStore((s) => s.pinImage)
  const setView = useSessionStore((s) => s.setView)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const onFile = async (file: File | undefined) => {
    if (!file || !file.type.startsWith('image/')) return
    setBusy(true)
    setError(null)
    try {
      pinImage(await fileToPinnedImage(file))
      setView('chat')
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <button type="button" className={className} title={title} aria-label={typeof children === 'string' ? children : title} disabled={busy} onClick={() => inputRef.current?.click()}>
        {busy ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : children}
      </button>
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        hidden
        onChange={(e) => {
          void onFile(e.target.files?.[0])
          e.target.value = ''
        }}
      />
      {error && (
        <span role="alert" className="text-[12px] text-alert">
          {error}
        </span>
      )}
    </>
  )
}

export function PinnedImagePanel() {
  const pinned = useSessionStore((s) => s.pinnedImage)
  const open = useSessionStore((s) => s.pinnedPanelOpen)
  const setOpen = useSessionStore((s) => s.setPinnedPanelOpen)
  const activeId = useSessionStore((s) => s.activeAnnotationId)
  const setActive = useSessionStore((s) => s.setActiveAnnotation)
  const unpin = useSessionStore((s) => s.unpinImage)
  const analyze = useSessionStore((s) => s.analyzePinnedImage)
  const isStreaming = useSessionStore((s) => s.isStreaming)
  const setDraft = useSessionStore((s) => s.setDraft)
  if (!pinned) return null

  const annotations = pinned.annotations
  const active = annotations.find((a) => a.id === activeId) ?? null

  const askAbout = (a: ImageAnnotation) => {
    setActive(a.id)
    setDraft(`About the "${a.label}" region on my photo: `)
    document.getElementById('composer')?.focus()
  }

  return (
    <aside
      className="order-first flex shrink-0 flex-col border-b border-line bg-paper-2/70 [--pin-h:22dvh] xl:order-none xl:w-[380px] xl:border-b-0 xl:border-l xl:[--pin-h:38dvh]"
      aria-label="Pinned bench photo"
    >
      <header className="flex items-center gap-2 px-4 py-2.5">
        <span className="eyebrow">Bench photo</span>
        <span className="truncate text-[12.5px] text-ink-2" title={pinned.name}>
          {pinned.name}
        </span>
        {annotations.length > 0 && <span className="rounded-full bg-gold-soft px-2 py-0.5 font-mono text-[10.5px] text-gold-deep">{annotations.length} regions</span>}
        <div className="ml-auto flex items-center gap-1">
          <button type="button" className="icon-btn h-8 w-8" onClick={unpin} aria-label="Unpin photo" title="Unpin">
            <PinOff size={15} aria-hidden="true" />
          </button>
          <button type="button" className="icon-btn h-8 w-8" onClick={() => setOpen(!open)} aria-expanded={open} aria-controls="pinned-body" aria-label={open ? 'Collapse photo' : 'Expand photo'}>
            {open ? <ChevronUp size={16} aria-hidden="true" /> : <ChevronDown size={16} aria-hidden="true" />}
          </button>
        </div>
      </header>

      {open && (
        <div id="pinned-body" className="flex min-h-0 flex-col gap-3 px-4 pb-4 xl:flex-1 xl:overflow-y-auto">
          <div className="relative mx-auto overflow-hidden rounded-[var(--radius-card)] border border-line bg-ink shadow-[var(--shadow-card)]"
            style={{ aspectRatio: `${pinned.width} / ${pinned.height}`, width: `min(100%, calc(var(--pin-h) * ${pinned.width} / ${pinned.height}))` }}
          >
            <img src={pinned.dataUrl} alt={`Pinned bench photo ${pinned.name}`} className="absolute inset-0 h-full w-full object-contain" />
            {annotations.map((a, i) => {
              const isActive = a.id === activeId
              return (
                <button
                  key={a.id}
                  type="button"
                  onClick={() => askAbout(a)}
                  onMouseEnter={() => setActive(a.id)}
                  onFocus={() => setActive(a.id)}
                  aria-label={`${KIND_LABEL[a.kind]}: ${a.label}. Ask about this region`}
                  className={`hotspot hotspot-${a.kind} ${isActive ? 'is-active' : ''}`}
                  style={{ left: `${a.box.x * 100}%`, top: `${a.box.y * 100}%`, width: `${a.box.w * 100}%`, height: `${a.box.h * 100}%` }}
                >
                  <span className="hotspot-tag">{String(i + 1).padStart(2, '0')}</span>
                </button>
              )
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Intelligence v0.1 is text only: no button that can't work. The photo stays pinned for the student. */}
            {BACKEND_READS_PHOTOS && (
              <button type="button" className="chip" onClick={() => void analyze()} disabled={isStreaming} title="Ask the TA to identify parts and things to check on this photo">
                <ScanSearch size={14} aria-hidden="true" /> {annotations.length > 0 ? 'Analyze again' : 'Analyze board'}
              </button>
            )}
            <PinImageButton className="chip" title="Replace the pinned photo">
              <ImagePlus size={14} aria-hidden="true" /> Replace
            </PinImageButton>
            {USE_MOCK && annotations.length > 0 && (
              <span className="text-[11.5px] text-ink-muted" title="The mock engine finds rail stripes and the busiest area from pixels; the live model will mark real components.">
                mock vision
              </span>
            )}
          </div>

          {annotations.length > 0 ? (
            <ol className="flex flex-col gap-1.5" aria-label="Marked regions">
              {annotations.map((a, i) => {
                const isActive = a.id === activeId
                return (
                  <li key={a.id}>
                    <button
                      type="button"
                      onClick={() => askAbout(a)}
                      onMouseEnter={() => setActive(a.id)}
                      onFocus={() => setActive(a.id)}
                      className={`flex w-full items-start gap-2.5 rounded-lg border px-3 py-2 text-left transition-colors ${
                        isActive ? 'border-gold bg-gold-soft' : 'border-line bg-paper-2 hover:border-line-2'
                      }`}
                    >
                      <span className={`mt-[3px] font-mono text-[11px] ann-${a.kind}`}>{String(i + 1).padStart(2, '0')}</span>
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-2 text-[13.5px] font-medium text-ink">
                          {a.label}
                          <span className={`rounded px-1.5 py-px font-mono text-[10px] uppercase tracking-wide ann-badge-${a.kind}`}>{KIND_LABEL[a.kind]}</span>
                        </span>
                        {a.note && <span className="mt-0.5 block text-[12.5px] leading-5 text-ink-2">{a.note}</span>}
                      </span>
                    </button>
                  </li>
                )
              })}
            </ol>
          ) : (
            <p className="text-[12.5px] leading-5 text-ink-muted">
              {BACKEND_READS_PHOTOS ? (
                <>
                  The photo goes with every question you ask. Press <span className="font-medium text-ink-2">Analyze board</span> and the TA will mark parts and the first things to measure.
                </>
              ) : (
                'The photo stays here for you to check against. The TA can’t see photos yet, so describe what you see when you ask.'
              )}
            </p>
          )}
          {active && <p className="sr-only" aria-live="polite">{`${KIND_LABEL[active.kind]}: ${active.label}`}</p>}
        </div>
      )}
    </aside>
  )
}

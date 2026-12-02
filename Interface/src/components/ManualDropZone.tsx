/** Drop target + file picker for a lab manual or a lab file. Used by the library and the editor. */
import { useRef, useState, type DragEvent } from 'react'
import { FileUp, Upload } from 'lucide-react'
import { MANUAL_ACCEPT } from '../lib/manualText'

interface Props {
  onFile: (file: File) => void
  /** Smaller, single-row version for inside the editor form. */
  compact?: boolean
  disabled?: boolean
}

export function ManualDropZone({ onFile, compact = false, disabled = false }: Props) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [dragging, setDragging] = useState(false)

  const onDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    setDragging(false)
    const file = e.dataTransfer.files?.[0]
    if (file && !disabled) onFile(file)
  }

  const pick = (
    <>
      <button type="button" className="chip" onClick={() => inputRef.current?.click()} disabled={disabled}>
        <Upload size={14} aria-hidden="true" /> Choose a file
      </button>
      <input
        ref={inputRef}
        type="file"
        accept={MANUAL_ACCEPT}
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0]
          if (file) onFile(file)
          e.target.value = ''
        }}
      />
    </>
  )

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault()
        if (!disabled) setDragging(true)
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={onDrop}
      className={`rounded-xl border border-dashed transition-colors ${dragging ? 'drop-active border-gold bg-gold-soft' : 'border-line-2 bg-paper'} ${
        compact ? 'flex flex-wrap items-center gap-3 px-3 py-3' : 'flex flex-col items-center gap-2 px-4 py-6 text-center'
      }`}
    >
      <span className={`flex shrink-0 items-center justify-center rounded-full border border-line bg-paper-2 ${compact ? 'h-9 w-9' : 'h-11 w-11'}`} aria-hidden="true">
        <FileUp size={compact ? 16 : 19} className="text-gold-deep" />
      </span>
      <div className={compact ? 'min-w-[11rem] flex-1 leading-tight' : ''}>
        <p className="text-[13.5px] font-medium text-ink">{dragging ? 'Drop it here' : 'Drop the lab manual here'}</p>
        <p className={`text-[12px] text-ink-muted ${compact ? 'mt-0.5' : 'mt-1'}`}>PDF, Word, text or Markdown, up to 25 MB. A lab file (.json) works too.</p>
      </div>
      {compact ? pick : <div className="mt-1">{pick}</div>}
    </div>
  )
}

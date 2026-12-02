/**
 * "This lab": summary, objectives, key concepts and bench equipment. Shared by the sidebar and
 * the lab editor's preview, so what a student fills in looks exactly like what they'll get.
 */
import type { ReactNode } from 'react'
import type { LabModule } from '../data/labCatalog'

interface Props {
  id: string
  mod: LabModule
  equipment: string[]
  equipmentTitle: string
  /** Beside the "This lab" heading (e.g. an "Uploaded" tag). */
  badge?: ReactNode
  /** Under the summary (e.g. open manual / edit). */
  children?: ReactNode
}

export function LabSpecs({ id, mod, equipment, equipmentTitle, badge, children }: Props) {
  return (
    <section className="flex flex-col gap-4" aria-labelledby={id}>
      <div>
        <div className="mb-1 flex items-center gap-2">
          <h2 id={id} className="eyebrow">
            This lab
          </h2>
          {badge}
        </div>
        {mod.summary ? <p className="text-[13.5px] leading-5 text-ink-2">{mod.summary}</p> : <p className="text-[13px] leading-5 text-ink-muted">No summary yet.</p>}
        {children}
      </div>
      {mod.objectives.length > 0 && (
        <div>
          <h3 className="eyebrow mb-1.5">Objectives</h3>
          <ol className="flex flex-col gap-1.5 text-[13.5px] leading-5 text-ink-2">
            {mod.objectives.map((o, i) => (
              <li key={`${i}-${o}`} className="flex gap-2">
                <span className="font-mono text-[11px] text-ink-muted">{i + 1}</span>
                <span>{o}</span>
              </li>
            ))}
          </ol>
        </div>
      )}
      {mod.keyConcepts.length > 0 && (
        <div>
          <h3 className="eyebrow mb-1.5">Key concepts</h3>
          <ul className="flex flex-wrap gap-1.5">
            {mod.keyConcepts.map((k) => (
              <li key={k} className="rounded-md bg-paper-3 px-2 py-0.5 text-[12.5px] text-ink-2">
                {k}
              </li>
            ))}
          </ul>
        </div>
      )}
      {equipment.length > 0 && (
        <div>
          <h3 className="eyebrow mb-1.5">{equipmentTitle}</h3>
          <ul className="flex flex-col gap-1 text-[13px] leading-5 text-ink-2">
            {equipment.map((e, i) => (
              <li key={`${i}-${e}`} className="flex gap-2">
                <span className="mt-[9px] h-1 w-1 shrink-0 rounded-full bg-gold" aria-hidden="true" />
                {e}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  )
}

/** Small mono tag used for "Uploaded" next to headings and in lists. */
export function UploadedTag() {
  return <span className="rounded-full border border-line bg-paper px-1.5 py-px font-mono text-[10px] uppercase tracking-wide text-ink-muted">Uploaded</span>
}

/**
 * Readings the student has taken, sent as `measurements` with every turn
 * (flow doc page 02: `"measurements": { "current": "0 mA" }`). Numbers typed
 * into the question itself are parsed automatically; this tray is for values
 * the student wants to label explicitly and keep on the record for the session.
 */
import { Plus, X, Gauge } from 'lucide-react'
import { useSessionStore } from '../store/useSessionStore'
import { MEASUREMENT_KEY_SUGGESTIONS } from '../lib/measurements'

export function MeasurementsTray() {
  const entries = useSessionStore((s) => s.measurements)
  const add = useSessionStore((s) => s.addMeasurement)
  const update = useSessionStore((s) => s.updateMeasurement)
  const remove = useSessionStore((s) => s.removeMeasurement)
  const isStreaming = useSessionStore((s) => s.isStreaming)
  const filled = entries.filter((e) => e.key.trim() && e.value.trim()).length

  return (
    <section className="flex flex-col gap-2" aria-labelledby="measurements-h">
      <div className="flex items-center justify-between">
        <h2 id="measurements-h" className="eyebrow flex items-center gap-1.5">
          <Gauge size={12} aria-hidden="true" /> Measurements
        </h2>
        {filled > 0 && <span className="font-mono text-[10.5px] text-ink-muted">{filled} sent with each question</span>}
      </div>
      <datalist id="measurement-keys">
        {MEASUREMENT_KEY_SUGGESTIONS.map((k) => (
          <option key={k} value={k} />
        ))}
      </datalist>
      {entries.length === 0 ? (
        <p className="text-[12.5px] leading-5 text-ink-2">Log what the meter says. The TA reasons from real readings, not guesses.</p>
      ) : (
        <ul className="flex flex-col gap-1.5" aria-label="Logged readings">
          {entries.map((e, i) => (
            <li key={e.id} className="flex items-center gap-1.5">
              <label className="sr-only" htmlFor={`meas-key-${e.id}`}>
                Reading {i + 1} name
              </label>
              <input
                id={`meas-key-${e.id}`}
                list="measurement-keys"
                className="field field-text min-w-0 flex-[1.1] px-2 py-1.5 font-mono text-[12.5px]"
                placeholder="current"
                value={e.key}
                disabled={isStreaming}
                onChange={(ev) => update(e.id, { key: ev.target.value })}
                autoComplete="off"
                spellCheck={false}
              />
              <label className="sr-only" htmlFor={`meas-val-${e.id}`}>
                Reading {i + 1} value
              </label>
              <input
                id={`meas-val-${e.id}`}
                className="field field-text min-w-0 flex-1 px-2 py-1.5 font-mono text-[12.5px]"
                placeholder="0 mA"
                value={e.value}
                disabled={isStreaming}
                onChange={(ev) => update(e.id, { value: ev.target.value })}
                onKeyDown={(ev) => {
                  if (ev.key === 'Enter' && e.key.trim() && e.value.trim()) {
                    ev.preventDefault()
                    add()
                  }
                }}
                autoComplete="off"
                spellCheck={false}
              />
              <button type="button" className="icon-btn h-8 w-8 shrink-0" onClick={() => remove(e.id)} aria-label={`Remove reading ${e.key || i + 1}`} disabled={isStreaming}>
                <X size={14} aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <button type="button" className="chip w-fit" onClick={() => add()} disabled={isStreaming}>
        <Plus size={14} aria-hidden="true" /> Add a reading
      </button>
    </section>
  )
}

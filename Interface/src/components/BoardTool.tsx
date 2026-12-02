/**
 * Microcontroller tab: the course's board (picked or uploaded by its TA in Course setup), drawn
 * from its pin data, with "Before you wire" warnings, search and function filters, and the details
 * of the pin the student clicks. Rules for search and filters: boards/board.ts.
 */
import { useMemo, useState } from 'react'
import { AlertTriangle, ArrowRight, Cpu, ExternalLink, Info, MessagesSquare, Search, X } from 'lucide-react'
import { useSessionStore } from '../store/useSessionStore'
import { useActiveCourse } from '../courses/useCourse'
import { groupsOf, matchPins, pinKey } from '../boards/board'
import type { BoardProfile } from '../boards/types'
import { BoardDiagram, BoardLegend } from './BoardDiagram'

export function BoardTool() {
  const course = useActiveCourse()
  const setView = useSessionStore((s) => s.setView)
  const board = course?.board ?? null

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 py-6 md:px-6 md:py-8">
        <header className="anim-rise flex flex-wrap items-end justify-between gap-4">
          <div className="min-w-0">
            <p className="eyebrow mb-2">Bench tool{course ? ` · ${course.code}` : ''}</p>
            <h1 className="font-display text-[30px] font-medium leading-[1.1] tracking-[-0.01em] text-ink md:text-[36px]">{board?.name ?? 'Microcontroller pinout'}</h1>
            {board && (
              <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13.5px] text-ink-2">
                {board.chip && <span>{board.chip}</span>}
                {board.logicVoltage && (
                  <span className="inline-flex items-center gap-1 rounded-full border border-gold/40 bg-gold-soft px-2.5 py-0.5 text-[12.5px] font-medium text-gold-deep">{board.logicVoltage}</span>
                )}
              </p>
            )}
          </div>
          <button type="button" className="chip" onClick={() => setView('chat')}>
            <MessagesSquare size={14} aria-hidden="true" /> Back to chat
          </button>
        </header>
        {board ? (
          <BoardView key={board.id + board.name} board={board} />
        ) : (
          <section className="card flex flex-col items-start gap-2 p-6">
            <Cpu size={22} className="text-gold-deep" aria-hidden="true" />
            <h2 className="font-display text-xl">No board yet</h2>
            <p className="max-w-xl text-[13.5px] leading-5 text-ink-2">
              Your TA hasn’t added the microcontroller for {course?.code ?? 'this course'} yet. Until then, ask in the chat and include the board’s name.
            </p>
          </section>
        )}
      </div>
    </div>
  )
}

function BoardView({ board }: { board: BoardProfile }) {
  const setDraft = useSessionStore((s) => s.setDraft)
  const setView = useSessionStore((s) => s.setView)
  const [query, setQuery] = useState('')
  const [group, setGroup] = useState<string | null>(null)
  const [selected, setSelected] = useState<string | null>(null)
  const groups = useMemo(() => groupsOf(board), [board])
  const matches = useMemo(() => matchPins(board, query, group), [board, query, group])

  const find = (key: string | null) => {
    if (!key) return null
    const [h, i] = key.split(':').map(Number)
    const header = board.headers[h]
    const pin = header?.pins[i]
    return pin ? { header, pin, index: i } : null
  }
  const sel = find(selected)

  const onQuery = (q: string) => {
    setQuery(q)
    // One match: show its details straight away.
    const m = matchPins(board, q, group)
    if (m?.size === 1) setSelected([...m][0])
  }

  const askTA = () => {
    if (!sel) return
    const what = sel.pin.functions.slice(0, 3).join(', ')
    setDraft(`On my ${board.name}, I’m using pin ${sel.pin.label}${what ? ` (${what})` : ''}. `)
    setView('chat')
    requestAnimationFrame(() => document.getElementById('composer')?.focus())
  }

  const matchText = matches === null ? '' : matches.size === 0 ? 'No pins match.' : matches.size === 1 ? '1 pin matches.' : `${matches.size} pins match.`

  return (
    <>
      {board.warnings.length > 0 && (
        <section className="anim-rise-2 card relative overflow-hidden p-5" aria-labelledby="wire-h">
          <span className="absolute inset-y-0 left-0 w-1 bg-alert" aria-hidden="true" />
          <h2 id="wire-h" className="mb-2 flex items-center gap-2 font-display text-[17px] font-semibold text-ink">
            <AlertTriangle size={17} className="text-alert" aria-hidden="true" /> Before you wire
          </h2>
          <ul className="flex list-disc flex-col gap-1.5 pl-5 text-[13.5px] leading-5 text-ink-2">
            {board.warnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        </section>
      )}

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <section className="anim-rise-2 card flex flex-col gap-4 p-5" aria-labelledby="pinout-h">
          <h2 id="pinout-h" className="sr-only">
            Pinout
          </h2>
          <div className="flex flex-col gap-2">
            <label htmlFor="pin-search" className="text-[12.5px] font-medium text-ink">
              Find a pin
            </label>
            <div className="relative">
              <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-muted" aria-hidden="true" />
              <input
                id="pin-search"
                className="field field-text w-full pl-9 pr-9"
                placeholder="GPIO2, ADC, SDA, PWM, 5V…"
                value={query}
                onChange={(e) => onQuery(e.target.value)}
                aria-describedby="pin-search-count"
                autoComplete="off"
                spellCheck={false}
              />
              {query && (
                <button type="button" className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-ink-muted hover:text-ink" onClick={() => onQuery('')} aria-label="Clear search">
                  <X size={14} aria-hidden="true" />
                </button>
              )}
            </div>
            {groups.length > 0 && (
              <div role="group" aria-label="Show pins that can do" className="flex flex-wrap gap-1.5">
                {groups.map((g) => {
                  const on = group === g.id
                  return (
                    <button
                      key={g.id}
                      type="button"
                      aria-pressed={on}
                      onClick={() => setGroup(on ? null : g.id)}
                      className={`h-7 rounded-full border px-2.5 text-[12px] font-medium transition-colors ${on ? 'border-scope bg-scope text-paper-2' : 'border-line bg-paper text-ink-2 hover:border-line-2 hover:text-ink'}`}
                    >
                      {g.label}
                    </button>
                  )
                })}
              </div>
            )}
            <p id="pin-search-count" className="min-h-[1.25rem] text-[12px] text-ink-muted" aria-live="polite">
              {matchText}
            </p>
          </div>
          <div className="rounded-[var(--radius-card)] border border-line bg-paper px-2 py-4">
            <BoardDiagram board={board} highlight={matches} selected={selected} onSelect={(k) => setSelected(k === selected ? null : k)} />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <BoardLegend />
            <p className="text-[12px] text-ink-muted">Click a pin for details.</p>
          </div>
        </section>

        <div className="flex flex-col gap-6">
          <section className="anim-rise-2 card relative overflow-hidden p-5" aria-labelledby="pin-h" aria-live="polite">
            <span className="absolute inset-y-0 left-0 w-1 bg-gold" aria-hidden="true" />
            <h2 id="pin-h" className="eyebrow mb-2">
              Selected pin
            </h2>
            {sel ? (
              <>
                <p className="font-mono text-[34px] font-semibold leading-none text-ink">{sel.pin.label}</p>
                <p className="mt-1.5 text-[12.5px] text-ink-muted">
                  {sel.header.name} · pin {sel.index + 1} of {sel.header.pins.length}
                </p>
                {sel.pin.functions.length > 0 && (
                  <ul className="mt-3 flex flex-wrap gap-1.5" aria-label="What this pin can do">
                    {sel.pin.functions.map((f) => (
                      <li key={f} className="rounded-md border border-line bg-paper px-2 py-0.5 font-mono text-[12px] text-ink-2">
                        {f}
                      </li>
                    ))}
                  </ul>
                )}
                {sel.pin.note && (
                  <p className="mt-3 flex items-start gap-2 rounded-lg border border-gold/40 bg-gold-soft px-3 py-2 text-[12.5px] leading-5 text-gold-deep">
                    <AlertTriangle size={14} className="mt-[3px] shrink-0" aria-hidden="true" />
                    {sel.pin.note}
                  </p>
                )}
                <button type="button" className="chip mt-4" onClick={askTA}>
                  Ask the TA about this pin <ArrowRight size={14} aria-hidden="true" />
                </button>
              </>
            ) : (
              <p className="text-[13px] text-ink-2">Click a pin in the drawing or the table, or search for one.</p>
            )}
          </section>

          {(board.keyFacts.length > 0 || board.datasheetUrl) && (
            <section className="anim-rise-3 card flex flex-col gap-2 p-5" aria-labelledby="facts-h">
              <h2 id="facts-h" className="flex items-center gap-2 font-display text-[17px] font-semibold text-ink">
                <Info size={16} className="text-scope-deep" aria-hidden="true" /> Good to know
              </h2>
              {board.keyFacts.length > 0 && (
                <ul className="flex list-disc flex-col gap-1.5 pl-5 text-[13px] leading-5 text-ink-2">
                  {board.keyFacts.map((f) => (
                    <li key={f}>{f}</li>
                  ))}
                </ul>
              )}
              {board.datasheetUrl && (
                <a href={board.datasheetUrl} target="_blank" rel="noopener noreferrer" className="mt-1 inline-flex w-fit items-center gap-1.5 text-[13px] font-medium text-scope-deep hover:underline">
                  Official datasheet / user guide <ExternalLink size={13} aria-hidden="true" />
                </a>
              )}
            </section>
          )}
        </div>
      </div>

      <section className="anim-rise-3 card p-5" aria-labelledby="pins-h">
        <h2 id="pins-h" className="mb-3 font-display text-[17px] font-semibold text-ink">
          All pins
        </h2>
        <div className="grid gap-5 xl:grid-cols-2">
          {board.headers.map((h, hi) => (
            <div key={hi} className="min-w-0">
              <h3 className="eyebrow mb-1.5">
                {h.name} · {h.side} edge
              </h3>
              <div className="overflow-x-auto">
                <table className="w-full text-[12.5px]">
                  <thead>
                    <tr className="text-left text-ink-muted">
                      <th className="w-8 pb-1.5 pr-2 font-medium">#</th>
                      <th className="pb-1.5 pr-2 font-medium">Pin</th>
                      <th className="pb-1.5 font-medium">What it does</th>
                    </tr>
                  </thead>
                  <tbody className="text-ink-2">
                    {h.pins.map((p, i) => {
                      const key = pinKey(hi, i)
                      const lit = matches ? matches.has(key) : false
                      const isSel = selected === key
                      return (
                        <tr key={key} className={`border-t border-line ${isSel ? 'bg-gold-soft' : lit ? 'bg-scope-soft' : ''} ${matches && !lit && !isSel ? 'opacity-50' : ''}`}>
                          <td className="py-1 pr-2 tabular-nums text-ink-muted">{i + 1}</td>
                          <td className="py-1 pr-2">
                            <button
                              type="button"
                              className="font-mono font-semibold text-ink underline-offset-2 hover:underline"
                              aria-pressed={isSel}
                              onClick={() => setSelected(isSel ? null : key)}
                            >
                              {p.label}
                            </button>
                          </td>
                          <td className="py-1">
                            {p.functions.join(', ')}
                            {p.note && <span className="block text-[11.5px] text-gold-deep">{p.note}</span>}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          ))}
        </div>
      </section>
    </>
  )
}

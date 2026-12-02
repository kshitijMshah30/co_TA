/**
 * Resistor color code tab. Pick band colors and read the value, or type a value
 * and read the bands. Everything numeric lives in lib/resistor.ts.
 */
import { useMemo, useState } from 'react'
import { MessagesSquare, ArrowRight } from 'lucide-react'
import { useSessionStore } from '../store/useSessionStore'
import {
  SWATCH,
  allowedColors,
  bandRoles,
  decode,
  describeBands,
  encode,
  formatOhms,
  parseOhms,
  type BandColor,
  type BandCount,
  type BandRole,
} from '../lib/resistor'

const ROLE_LABEL: Record<BandRole, string> = { digit: 'digit', multiplier: 'Multiplier', tolerance: 'Tolerance', tempco: 'Temp. coefficient' }
const ORDINAL = ['1st', '2nd', '3rd']

const DEFAULTS: Record<BandCount, BandColor[]> = {
  4: ['yellow', 'violet', 'red', 'gold'],
  5: ['yellow', 'violet', 'black', 'brown', 'brown'],
  6: ['yellow', 'violet', 'black', 'brown', 'brown', 'brown'],
}

/** Band x positions across the body, as fractions of body width. */
const BAND_X: Record<BandCount, number[]> = {
  4: [0.2, 0.33, 0.46, 0.76],
  5: [0.16, 0.27, 0.38, 0.49, 0.78],
  6: [0.14, 0.24, 0.34, 0.44, 0.54, 0.8],
}

function ResistorGraphic({ bands, count }: { bands: BandColor[]; count: BandCount }) {
  const W = 420, H = 120
  const bodyX = 80, bodyW = 260, bodyY = 32, bodyH = 56
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full max-w-[460px]" role="img" aria-label={`Resistor with bands ${describeBands(bands)}`}>
      <defs>
        <linearGradient id="lead" x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor="#d9dee5" />
          <stop offset="0.5" stopColor="#9aa3ae" />
          <stop offset="1" stopColor="#d9dee5" />
        </linearGradient>
        <linearGradient id="body" x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor="#e9d6b5" />
          <stop offset="0.45" stopColor="#d5bb92" />
          <stop offset="1" stopColor="#b4986e" />
        </linearGradient>
        <linearGradient id="gloss" x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor="#ffffff" stopOpacity="0.45" />
          <stop offset="0.5" stopColor="#ffffff" stopOpacity="0" />
          <stop offset="1" stopColor="#000000" stopOpacity="0.18" />
        </linearGradient>
      </defs>
      <rect x="0" y={H / 2 - 3} width={W} height="6" rx="3" fill="url(#lead)" />
      <rect x={bodyX} y={bodyY} width={bodyW} height={bodyH} rx="22" fill="url(#body)" />
      {/* end caps a touch fatter, like a real axial part */}
      <ellipse cx={bodyX + 22} cy={H / 2} rx="24" ry={bodyH / 2 + 2} fill="url(#body)" />
      <ellipse cx={bodyX + bodyW - 22} cy={H / 2} rx="24" ry={bodyH / 2 + 2} fill="url(#body)" />
      {BAND_X[count].map((fx, i) => {
        const c = bands[i]
        const x = bodyX + fx * bodyW
        const none = c === 'none' || !c
        return (
          <g key={i}>
            <rect x={x - 7} y={bodyY - 2} width="14" height={bodyH + 4} rx="3" fill={none ? 'transparent' : SWATCH[c]} stroke={none ? '#8a8f96' : 'rgba(0,0,0,0.25)'} strokeDasharray={none ? '3 3' : undefined} />
            {c === 'white' && <rect x={x - 7} y={bodyY - 2} width="14" height={bodyH + 4} rx="3" fill="none" stroke="rgba(0,0,0,0.3)" />}
          </g>
        )
      })}
      <rect x={bodyX - 4} y={bodyY - 2} width={bodyW + 8} height={bodyH + 4} rx="26" fill="url(#gloss)" />
    </svg>
  )
}

export function ResistorTool() {
  const [count, setCount] = useState<BandCount>(4)
  const [bands, setBands] = useState<BandColor[]>(DEFAULTS[4])
  const [typed, setTyped] = useState('')
  const [typedError, setTypedError] = useState<string | null>(null)
  const setDraft = useSessionStore((s) => s.setDraft)
  const setView = useSessionStore((s) => s.setView)

  const roles = bandRoles(count)
  const decoded = useMemo(() => decode(bands, count), [bands, count])

  const changeCount = (next: BandCount) => {
    // Keep the value, re-express it with the new number of bands.
    const tol = bands[roles.indexOf('tolerance')] ?? 'gold'
    const tc = bands[roles.indexOf('tempco')] ?? 'brown'
    const re = decoded ? encode(decoded.ohms, next, tol, tc) : null
    setBands(re ?? DEFAULTS[next])
    setCount(next)
  }

  const setBand = (i: number, c: BandColor) => setBands((b) => b.map((x, j) => (j === i ? c : x)))

  const onTyped = (v: string) => {
    setTyped(v)
    if (!v.trim()) {
      setTypedError(null)
      return
    }
    const ohms = parseOhms(v)
    if (ohms === null || ohms === 0) {
      setTypedError('Try 220, 4.7k, 4k7, 1M or 0.47')
      return
    }
    const tol = bands[roles.indexOf('tolerance')] ?? 'gold'
    const tc = bands[roles.indexOf('tempco')] ?? 'brown'
    const re = encode(ohms, count, tol, tc)
    if (!re) {
      setTypedError('Out of range for a color code')
      return
    }
    setTypedError(null)
    setBands(re)
  }

  const askTA = () => {
    if (!decoded) return
    setDraft(`I have a ${formatOhms(decoded.ohms)} ±${decoded.tolerancePct}% resistor (${describeBands(bands)}). `)
    setView('chat')
    requestAnimationFrame(() => document.getElementById('composer')?.focus())
  }

  const valueText = decoded ? formatOhms(decoded.ohms) : '—'

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-6 px-4 py-6 md:px-6 md:py-8">
        <header className="anim-rise flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="eyebrow mb-2">Bench tool</p>
            <h1 className="font-display text-[30px] font-medium leading-[1.1] tracking-[-0.01em] text-ink md:text-[36px]">Resistor color code</h1>
            <p className="mt-2 max-w-xl text-[13.5px] leading-5 text-ink-2">
              Read the bands from the end with the group of bands closest to it; the tolerance band sits apart. Pick colors below or type a value.
            </p>
          </div>
          <button type="button" className="chip" onClick={() => setView('chat')}>
            <MessagesSquare size={14} aria-hidden="true" /> Back to chat
          </button>
        </header>

        <div className="grid gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
          {/* Left: the part + band pickers */}
          <section className="anim-rise-2 card flex flex-col gap-5 p-5" aria-labelledby="bands-h">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 id="bands-h" className="font-display text-[17px] font-semibold text-ink">
                Bands
              </h2>
              <div role="radiogroup" aria-label="Number of bands" className="flex items-center rounded-full border border-line bg-paper p-0.5">
                {([4, 5, 6] as BandCount[]).map((n) => (
                  <button
                    key={n}
                    type="button"
                    role="radio"
                    aria-checked={count === n}
                    onClick={() => changeCount(n)}
                    className={`h-8 rounded-full px-3 text-[13px] font-medium transition-colors ${count === n ? 'bg-ink text-paper-2' : 'text-ink-2 hover:text-ink'}`}
                  >
                    {n}-band
                  </button>
                ))}
              </div>
            </div>

            <div className="rounded-[var(--radius-card)] border border-line bg-paper px-4 py-5">
              <ResistorGraphic bands={bands} count={count} />
            </div>

            <div className="flex flex-col gap-4">
              {roles.map((role, i) => {
                const digitIndex = roles.slice(0, i).filter((r) => r === 'digit').length
                const label = role === 'digit' ? `${ORDINAL[digitIndex]} ${ROLE_LABEL.digit}` : ROLE_LABEL[role]
                const options = allowedColors(role)
                return (
                  <div key={i} className="flex flex-col gap-1.5">
                    <div className="flex items-baseline justify-between">
                      <span className="eyebrow">
                        Band {i + 1} · {label}
                      </span>
                      <span className="text-[12.5px] capitalize text-ink-2">{bands[i] === 'none' ? 'no band' : bands[i]}</span>
                    </div>
                    <div role="radiogroup" aria-label={`${label} color`} className="flex flex-wrap gap-1.5">
                      {options.map((c) => {
                        const selected = bands[i] === c
                        return (
                          <button
                            key={c}
                            type="button"
                            role="radio"
                            aria-checked={selected}
                            aria-label={c === 'none' ? 'no band' : c}
                            title={c === 'none' ? 'no band (±20%)' : c}
                            onClick={() => setBand(i, c)}
                            className={`swatch ${selected ? 'is-selected' : ''} ${c === 'none' ? 'swatch-none' : ''}`}
                            style={{ background: SWATCH[c] }}
                          />
                        )
                      })}
                    </div>
                  </div>
                )
              })}
            </div>
          </section>

          {/* Right: result + reverse lookup */}
          <div className="flex flex-col gap-6">
            <section className="anim-rise-2 card relative overflow-hidden p-5" aria-labelledby="value-h" aria-live="polite">
              <span className="absolute inset-y-0 left-0 w-1 bg-gold" aria-hidden="true" />
              <h2 id="value-h" className="eyebrow mb-2">
                Reads as
              </h2>
              <p className="font-display text-[44px] font-medium leading-none tracking-[-0.02em] text-ink tabular-nums">{valueText}</p>
              {decoded ? (
                <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-2 text-[13.5px]">
                  <dt className="text-ink-muted">Tolerance</dt>
                  <dd className="text-ink-2 tabular-nums">±{decoded.tolerancePct}%</dd>
                  <dt className="text-ink-muted">Actual range</dt>
                  <dd className="text-ink-2 tabular-nums">
                    {formatOhms(decoded.min)} to {formatOhms(decoded.max)}
                  </dd>
                  {decoded.tempcoPpm !== null && (
                    <>
                      <dt className="text-ink-muted">Temp. coefficient</dt>
                      <dd className="text-ink-2 tabular-nums">{decoded.tempcoPpm} ppm/K</dd>
                    </>
                  )}
                  <dt className="text-ink-muted">Bands</dt>
                  <dd className="capitalize text-ink-2">{describeBands(bands)}</dd>
                </dl>
              ) : (
                <p className="mt-3 text-[13px] text-alert">That combination is not a valid code. Check the multiplier and tolerance bands.</p>
              )}
              {decoded?.nearestStandard && (
                <p className="mt-3 rounded-lg border border-gold/40 bg-gold-soft px-3 py-2 text-[12.5px] leading-5 text-gold-deep">
                  Not a standard {decoded.nearestStandard.series} value. The nearest one in the drawer is {formatOhms(decoded.nearestStandard.value)}; double-check the bands.
                </p>
              )}
              <button type="button" className="chip mt-4" onClick={askTA} disabled={!decoded}>
                Ask the TA about this resistor <ArrowRight size={14} aria-hidden="true" />
              </button>
            </section>

            <section className="anim-rise-3 card flex flex-col gap-2 p-5" aria-labelledby="reverse-h">
              <h2 id="reverse-h" className="font-display text-[17px] font-semibold text-ink">
                Have a value, need the bands?
              </h2>
              <label htmlFor="ohms-in" className="text-[13px] text-ink-2">
                Type a resistance and the bands above update.
              </label>
              <input
                id="ohms-in"
                className="field field-text"
                inputMode="decimal"
                placeholder="4.7k, 4k7, 220, 1M, 0.47"
                value={typed}
                onChange={(e) => onTyped(e.target.value)}
                aria-invalid={typedError ? true : undefined}
                aria-describedby="ohms-err"
              />
              <p id="ohms-err" className={`text-[12px] ${typedError ? 'text-alert' : 'text-ink-muted'}`}>
                {typedError ?? 'Tolerance and temperature bands stay as chosen.'}
              </p>
            </section>

            <section className="anim-rise-3 card p-5" aria-labelledby="ref-h">
              <h2 id="ref-h" className="eyebrow mb-3">
                Reference
              </h2>
              <div className="overflow-x-auto">
                <table className="w-full text-[12.5px]">
                  <thead>
                    <tr className="text-left text-ink-muted">
                      <th className="pb-1.5 pr-2 font-medium">Color</th>
                      <th className="pb-1.5 pr-2 font-medium">Digit</th>
                      <th className="pb-1.5 pr-2 font-medium">Multiplier</th>
                      <th className="pb-1.5 font-medium">Tolerance</th>
                    </tr>
                  </thead>
                  <tbody className="text-ink-2">
                    {REFERENCE.map((r) => (
                      <tr key={r.color} className="border-t border-line">
                        <td className="py-1 pr-2">
                          <span className="inline-flex items-center gap-2 capitalize">
                            <span className="inline-block h-3 w-3 rounded-sm border border-black/20" style={{ background: SWATCH[r.color] }} aria-hidden="true" />
                            {r.color}
                          </span>
                        </td>
                        <td className="py-1 pr-2 tabular-nums">{r.digit}</td>
                        <td className="py-1 pr-2 tabular-nums">{r.mult}</td>
                        <td className="py-1 tabular-nums">{r.tol}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          </div>
        </div>
      </div>
    </div>
  )
}

const REFERENCE: Array<{ color: BandColor; digit: string; mult: string; tol: string }> = [
  { color: 'black', digit: '0', mult: '×1', tol: '' },
  { color: 'brown', digit: '1', mult: '×10', tol: '±1%' },
  { color: 'red', digit: '2', mult: '×100', tol: '±2%' },
  { color: 'orange', digit: '3', mult: '×1k', tol: '' },
  { color: 'yellow', digit: '4', mult: '×10k', tol: '' },
  { color: 'green', digit: '5', mult: '×100k', tol: '±0.5%' },
  { color: 'blue', digit: '6', mult: '×1M', tol: '±0.25%' },
  { color: 'violet', digit: '7', mult: '×10M', tol: '±0.1%' },
  { color: 'gray', digit: '8', mult: '×100M', tol: '±0.05%' },
  { color: 'white', digit: '9', mult: '×1G', tol: '' },
  { color: 'gold', digit: '', mult: '×0.1', tol: '±5%' },
  { color: 'silver', digit: '', mult: '×0.01', tol: '±10%' },
]

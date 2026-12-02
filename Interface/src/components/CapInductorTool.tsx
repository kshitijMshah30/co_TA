/**
 * Capacitor & inductor codes tab. Read a capacitor's printed code, or an inductor's color bands or
 * printed code, and get the value; or type a value and get the code. Everything numeric lives in
 * lib/capacitor.ts, lib/inductor.ts and lib/passiveCodes.ts. Styled like ResistorTool.
 */
import { useMemo, useState, type ReactNode } from 'react'
import { MessagesSquare, ArrowRight } from 'lucide-react'
import { CAP_TOLERANCE, CAP_VOLTAGE, capCodeFor, type CapReading, capInAllUnits, describeCapTolerance, formatCap, parseCapCode } from '../lib/capacitor'
import { DIGIT_COLORS, IND_MULT, IND_TOL, bandsFor, formatInd, indCodeFor, parseIndCode, readBands, type BandColor, type IndReading } from '../lib/inductor'
import { fmt, isStandard, nearestStandard, parseValue } from '../lib/passiveCodes'
import { SWATCH } from '../lib/resistor'

const cap1 = (s: string) => s[0].toUpperCase() + s.slice(1)

type Part = 'capacitor' | 'inductor'
type IndMode = 'bands' | 'code'

export interface CapInductorToolProps {
  /** Hand-off to the chat, like "Ask the TA about this resistor". */
  onAskTA?: (prompt: string) => void
  onBack?: () => void
  /** Which part opens first. */
  initialPart?: Part
}

/** Pill radio group, the same control as ResistorTool's 4/5/6-band picker. */
function Segmented<T extends string>({ label, options, value, onChange }: { label: string; options: Array<{ id: T; label: string }>; value: T; onChange: (v: T) => void }) {
  return (
    <div role="radiogroup" aria-label={label} className="flex w-fit items-center rounded-full border border-line bg-paper p-0.5">
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          role="radio"
          aria-checked={value === o.id}
          onClick={() => onChange(o.id)}
          className={`h-8 rounded-full px-3 text-[13px] font-medium transition-colors ${value === o.id ? 'bg-ink text-paper-2' : 'text-ink-2 hover:text-ink'}`}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

export function CapInductorTool({ onAskTA, onBack, initialPart = 'capacitor' }: CapInductorToolProps) {
  const [part, setPart] = useState<Part>(initialPart)

  // capacitor state
  const [capCode, setCapCode] = useState('104K')
  const [capValueInput, setCapValueInput] = useState('')

  // inductor state
  const [indMode, setIndMode] = useState<IndMode>('bands')
  const [bands, setBands] = useState<[BandColor, BandColor, BandColor, BandColor]>(['yellow', 'violet', 'black', 'gold'])
  const [indCode, setIndCode] = useState('101')
  const [indValueInput, setIndValueInput] = useState('')

  const capParse = useMemo(() => parseCapCode(capCode), [capCode])
  const indReading = useMemo(() => {
    if (indMode === 'bands') {
      const r = readBands(...bands)
      return r ? { ok: true as const, reading: r } : { ok: false as const, error: 'Those bands do not make a value.' }
    }
    return parseIndCode(indCode)
  }, [indMode, bands, indCode])

  function onCapValue(text: string) {
    setCapValueInput(text)
    const farads = parseValue(text, 'F', 1e-12)
    if (farads == null) return
    const c = capCodeFor(farads * 1e12)
    if (!c) return
    const tol = capParse.ok ? (capParse.reading.toleranceLetter ?? '') : ''
    const volt = capParse.ok ? (capParse.reading.voltageCode ?? '') : ''
    setCapCode(`${volt}${c.code}${tol}`)
  }

  function onIndValue(text: string) {
    setIndValueInput(text)
    const henries = parseValue(text, 'H', 1e-6)
    if (henries == null) return
    const uH = henries * 1e6
    if (indMode === 'bands') {
      const b = bandsFor(uH)
      if (b) setBands([b.bands[0], b.bands[1], b.bands[2], bands[3]])
    } else {
      const c = indCodeFor(uH)
      const tol = /[FGJKM]$/i.exec(indCode.trim())?.[0].toUpperCase() ?? ''
      if (c) setIndCode(c.code + tol)
    }
  }

  const capValueHint = (() => {
    if (!capValueInput.trim()) return 'Tolerance and voltage letters stay as typed.'
    const f = parseValue(capValueInput, 'F', 1e-12)
    if (f == null) return 'Type a value like 100n, 0.1u, 4n7 or 47p.'
    const c = capCodeFor(f * 1e12)
    if (!c) return 'Above 99 µF there is no code: electrolytics print the value in µF.'
    return c.exact ? `Code ${c.code}.` : `No exact code. Nearest is ${c.code}.`
  })()

  const indValueHint = (() => {
    if (!indValueInput.trim()) return 'Type a value like 47u, 4u7, 1m or 100.'
    const h = parseValue(indValueInput, 'H', 1e-6)
    if (h == null) return 'Type a value like 47u, 4u7, 1m or 100.'
    const uH = h * 1e6
    if (indMode === 'bands') {
      const b = bandsFor(uH)
      if (!b) return 'Out of range for color bands (0.1 µH to 990 mH).'
      return b.exact ? `Bands ${b.bands.map(cap1).join(', ')}.` : `No exact bands. Nearest is ${b.bands.map(cap1).join(', ')}.`
    }
    const c = indCodeFor(uH)
    if (!c) return 'Too large for a 3-digit code.'
    return c.exact ? `Code ${c.code}.` : `No exact code. Nearest is ${c.code}.`
  })()

  const wantsBands = part === 'inductor' && indMode === 'bands'
  const valueError = part === 'capacitor' ? !capParse.ok : !indReading.ok

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-6 px-4 py-6 md:px-6 md:py-8">
        <header className="anim-rise flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="eyebrow mb-2">Bench tool</p>
            <h1 className="font-display text-[30px] font-medium leading-[1.1] tracking-[-0.01em] text-ink md:text-[36px]">Capacitor &amp; inductor codes</h1>
            <p className="mt-2 max-w-xl text-[13.5px] leading-5 text-ink-2">
              {part === 'capacitor'
                ? 'Ceramic and film capacitors print a code in picofarads: two digits, then the number of zeros. A letter after it is the tolerance; a digit and letter in front is the voltage.'
                : 'Inductors use the resistor color code or a printed 3-digit code, but the value is in microhenries, not ohms.'}
            </p>
          </div>
          {onBack && (
            <button type="button" className="chip" onClick={onBack}>
              <MessagesSquare size={14} aria-hidden="true" /> Back to chat
            </button>
          )}
        </header>

        <div className="grid gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
          {/* Left: the part + its marking */}
          <section className="anim-rise-2 card flex flex-col gap-5 p-5" aria-labelledby="ci-marking-h">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 id="ci-marking-h" className="font-display text-[17px] font-semibold text-ink">
                {wantsBands ? 'Bands' : 'Printed code'}
              </h2>
              <Segmented
                label="Part"
                options={[
                  { id: 'capacitor', label: 'Capacitor' },
                  { id: 'inductor', label: 'Inductor' },
                ]}
                value={part}
                onChange={setPart}
              />
            </div>

            {part === 'inductor' && (
              <Segmented
                label="Marking"
                options={[
                  { id: 'bands', label: 'Color bands' },
                  { id: 'code', label: 'Printed code' },
                ]}
                value={indMode}
                onChange={setIndMode}
              />
            )}

            <div className="flex justify-center rounded-[var(--radius-card)] border border-line bg-paper px-4 py-5">
              {part === 'capacitor' ? <CapDrawing code={capCode.trim().toUpperCase()} /> : <IndDrawing bands={indMode === 'bands' ? bands : null} code={indMode === 'code' ? indCode.trim().toUpperCase() : ''} />}
            </div>

            {part === 'capacitor' ? (
              <CodeInput
                id="ci-capcode"
                label="Code on the capacitor"
                value={capCode}
                placeholder="104, 104K, 2A104J, 4R7"
                presets={['104', '103', '102', '222', '473K', '471', '2A104J', '4R7']}
                onChange={(c) => {
                  setCapCode(c)
                  setCapValueInput('')
                }}
              />
            ) : indMode === 'bands' ? (
              <div className="flex flex-col gap-4">
                <BandRow label="Band 1 · 1st digit" colors={DIGIT_COLORS.slice(1)} value={bands[0]} onPick={(c) => setBands([c, bands[1], bands[2], bands[3]])} />
                <BandRow label="Band 2 · 2nd digit" colors={DIGIT_COLORS} value={bands[1]} onPick={(c) => setBands([bands[0], c, bands[2], bands[3]])} />
                <BandRow label="Band 3 · multiplier" colors={Object.keys(IND_MULT) as BandColor[]} value={bands[2]} onPick={(c) => setBands([bands[0], bands[1], c, bands[3]])} />
                <BandRow label="Band 4 · tolerance" colors={Object.keys(IND_TOL) as BandColor[]} value={bands[3]} onPick={(c) => setBands([bands[0], bands[1], bands[2], c])} />
                <p className="text-[12px] leading-5 text-ink-muted">Some military inductors start with a wide silver band. It only marks the part as an inductor: skip it and read the bands after it.</p>
              </div>
            ) : (
              <div className="flex flex-col gap-2">
                <CodeInput
                  id="ci-indcode"
                  label="Code on the inductor"
                  value={indCode}
                  placeholder="101, 470K, 4R7"
                  presets={['101', '102', '470', '221', '4R7', 'R47']}
                  onChange={(c) => {
                    setIndCode(c)
                    setIndValueInput('')
                  }}
                />
                <p className="text-[12px] leading-5 text-ink-muted">If the part shows a unit, like 100 mH, that is the value: no decoding needed.</p>
              </div>
            )}

            {valueError && (
              <p className="text-[13px] text-alert" role="alert">
                {part === 'capacitor' ? !capParse.ok && capParse.error : !indReading.ok && indReading.error}
              </p>
            )}
          </section>

          {/* Right: result + reverse lookup + reference */}
          <div className="flex flex-col gap-6">
            {part === 'capacitor' ? (
              capParse.ok ? (
                <CapResult r={capParse.reading} code={capCode.trim().toUpperCase()} onAskTA={onAskTA} />
              ) : (
                <EmptyResult />
              )
            ) : indReading.ok ? (
              <IndResult r={indReading.reading} bands={indMode === 'bands' ? bands : null} code={indMode === 'code' ? indCode.trim().toUpperCase() : ''} onAskTA={onAskTA} />
            ) : (
              <EmptyResult />
            )}

            <section className="anim-rise-3 card flex flex-col gap-2 p-5" aria-labelledby="ci-reverse-h">
              <h2 id="ci-reverse-h" className="font-display text-[17px] font-semibold text-ink">
                Have a value, need the {wantsBands ? 'bands' : 'code'}?
              </h2>
              <label htmlFor="ci-value-in" className="text-[13px] text-ink-2">
                Type {part === 'capacitor' ? 'a capacitance' : 'an inductance'} and the {wantsBands ? 'bands' : 'code'} above update.
              </label>
              {part === 'capacitor' ? (
                <input id="ci-value-in" className="field field-text" placeholder="100n, 0.1u, 4n7, 47p" value={capValueInput} onChange={(e) => onCapValue(e.target.value)} aria-describedby="ci-value-hint" />
              ) : (
                <input id="ci-value-in" className="field field-text" placeholder="47u, 4u7, 1m, 100" value={indValueInput} onChange={(e) => onIndValue(e.target.value)} aria-describedby="ci-value-hint" />
              )}
              <p id="ci-value-hint" className="text-[12px] text-ink-muted">
                {part === 'capacitor' ? capValueHint : indValueHint}
              </p>
            </section>

            {part === 'capacitor' ? <CapReference /> : <IndReference />}
          </div>
        </div>
      </div>
    </div>
  )
}

function CodeInput({ id, label, value, placeholder, presets, onChange }: { id: string; label: string; value: string; placeholder: string; presets: string[]; onChange: (code: string) => void }) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-[13px] text-ink-2">
        {label}
      </label>
      <input id={id} className="field field-text font-mono text-[18px] uppercase tracking-[0.06em]" value={value} spellCheck={false} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
      <div className="mt-1.5 flex flex-wrap gap-1.5">
        {presets.map((c) => (
          <button key={c} type="button" className="chip font-mono" onClick={() => onChange(c)}>
            {c}
          </button>
        ))}
      </div>
    </div>
  )
}

function BandRow({ label, colors, value, onPick }: { label: string; colors: BandColor[]; value: BandColor; onPick: (c: BandColor) => void }) {
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-baseline justify-between">
        <span className="eyebrow">{label}</span>
        <span className="text-[12.5px] capitalize text-ink-2">{value === 'none' ? 'no band' : value}</span>
      </div>
      <div role="radiogroup" aria-label={`${label} color`} className="flex flex-wrap gap-1.5">
        {colors.map((c) => {
          const selected = value === c
          return (
            <button
              key={c}
              type="button"
              role="radio"
              aria-checked={selected}
              aria-label={c === 'none' ? 'no band' : c}
              title={c === 'none' ? 'no band (±20%)' : c}
              onClick={() => onPick(c)}
              className={`swatch ${selected ? 'is-selected' : ''} ${c === 'none' ? 'swatch-none' : ''}`}
              style={{ background: SWATCH[c] }}
            />
          )
        })}
      </div>
    </div>
  )
}

/** The "Reads as" card, with ResistorTool's gold edge. */
function ResultCard({ value, children }: { value: string; children: ReactNode }) {
  return (
    <section className="anim-rise-2 card relative overflow-hidden p-5" aria-labelledby="ci-value-h" aria-live="polite">
      <span className="absolute inset-y-0 left-0 w-1 bg-gold" aria-hidden="true" />
      <h2 id="ci-value-h" className="eyebrow mb-2">
        Reads as
      </h2>
      <p className="font-display text-[44px] font-medium leading-none tracking-[-0.02em] text-ink tabular-nums">{value}</p>
      {children}
    </section>
  )
}

function Rows({ rows }: { rows: Array<[string, string] | false | undefined> }) {
  return (
    <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-2 text-[13.5px]">
      {rows.map(
        (r) =>
          r && (
            <div key={r[0]} className="contents">
              <dt className="text-ink-muted">{r[0]}</dt>
              <dd className="text-ink-2 tabular-nums">{r[1]}</dd>
            </div>
          ),
      )}
    </dl>
  )
}

function EmptyResult() {
  return (
    <ResultCard value="—">
      <p className="mt-3 text-[13px] text-ink-muted">Fix the code on the left to see the value.</p>
    </ResultCard>
  )
}

function AskButton({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" className="chip mt-4" onClick={onClick}>
      {children} <ArrowRight size={14} aria-hidden="true" />
    </button>
  )
}

function CapResult({ r, code, onAskTA }: { r: CapReading; code: string; onAskTA?: (p: string) => void }) {
  const std = nearestStandard(r.pF)
  return (
    <ResultCard value={fmtCap(r.pF)}>
      <Rows
        rows={[
          ['Same value', capInAllUnits(r.pF)],
          ['How', r.explain],
          ['Tolerance', r.tolerance ? `${describeCapTolerance(r.tolerance)} (${r.toleranceLetter})` : 'Not marked'],
          r.range && ['Actual range', `${fmtCap(r.range[0])} to ${fmtCap(r.range[1])}`],
          ['Voltage rating', r.volts ? `${r.volts} V (${r.voltageCode})` : 'Not in the code; check the body'],
          ['Standard value', isStandard(r.pF) ? 'Yes (E12)' : `Not E12; nearest is ${fmtCap(std)}`],
        ]}
      />
      {onAskTA && (
        <AskButton onClick={() => onAskTA(`I have a capacitor marked ${code} that I read as ${fmtCap(r.pF)}${r.tolerance ? ` ${describeCapTolerance(r.tolerance)}` : ''}${r.volts ? `, rated ${r.volts} V` : ''}. `)}>
          Ask the TA about this capacitor
        </AskButton>
      )}
    </ResultCard>
  )
}

function fmtCap(pF: number) {
  const f = formatCap(pF)
  return `${f.value} ${f.unit}`
}
function fmtInd(uH: number) {
  const f = formatInd(uH)
  return `${f.value} ${f.unit}`
}

function IndResult({ r, bands, code, onAskTA }: { r: IndReading; bands: BandColor[] | null; code: string; onAskTA?: (p: string) => void }) {
  const marking = bands
    ? bands
        .filter((b) => b !== 'none')
        .map(cap1)
        .join(', ')
    : code
  return (
    <ResultCard value={fmtInd(r.uH)}>
      <Rows
        rows={[
          ['How', r.explain],
          ['Tolerance', r.tolerancePct !== undefined ? `±${r.tolerancePct}%` : 'Not marked'],
          r.range && ['Actual range', `${fmtInd(r.range[0])} to ${fmtInd(r.range[1])}`],
          [bands ? 'Bands' : 'Code', marking],
          ['Standard value', isStandard(r.uH) ? 'Yes (E12)' : `Not E12; nearest is ${fmtInd(nearestStandard(r.uH))}`],
        ]}
      />
      {onAskTA && (
        <AskButton onClick={() => onAskTA(`I have an inductor marked ${marking} that I read as ${fmtInd(r.uH)}${r.tolerancePct !== undefined ? ` ±${r.tolerancePct}%` : ''}. `)}>
          Ask the TA about this inductor
        </AskButton>
      )}
    </ResultCard>
  )
}

/** ResistorTool's reference table, with any number of columns. */
function RefTable({ head, rows }: { head: string[]; rows: Array<Array<ReactNode>> }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-[12.5px]">
        <thead>
          <tr className="text-left text-ink-muted">
            {head.map((h, i) => (
              <th key={i} className={`pb-1.5 font-medium ${i < head.length - 1 ? 'pr-2' : ''}`}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="text-ink-2">
          {rows.map((r, i) => (
            <tr key={i} className="border-t border-line">
              {r.map((c, j) => (
                <td key={j} className={`py-1 tabular-nums ${j < r.length - 1 ? 'pr-2' : ''}`}>
                  {c}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function CapReference() {
  return (
    <section className="anim-rise-3 card flex flex-col gap-4 p-5" aria-labelledby="ci-ref-h">
      <h2 id="ci-ref-h" className="eyebrow">
        Reference
      </h2>
      <div className="grid grid-cols-2 gap-4">
        <RefTable
          head={['Code', 'Value']}
          rows={['101', '471', '102', '222', '103', '473', '104', '474', '105'].map((c) => {
            const r = parseCapCode(c)
            return [c, r.ok ? fmtCap(r.reading.pF) : '']
          })}
        />
        <RefTable head={['Letter', 'Tolerance']} rows={Object.entries(CAP_TOLERANCE).map(([k, t]) => [k, describeCapTolerance(t)])} />
      </div>
      <RefTable
        head={['Voltage code', 'Rating', 'Voltage code', 'Rating']}
        rows={pairs(['0J', '1A', '1C', '1E', '1V', '1H', '1J', '2A', '2D', '2E', '2G', '2J']).map(([a, b]) => [a, `${CAP_VOLTAGE[a]} V`, b ?? '', b ? `${CAP_VOLTAGE[b]} V` : ''])}
      />
      <p className="text-[12px] leading-5 text-ink-muted">Third digit 8 means ×0.01 and 9 means ×0.1. Electrolytic capacitors skip the code and print the value in µF, the voltage, and a stripe on the negative lead.</p>
    </section>
  )
}

function IndReference() {
  return (
    <section className="anim-rise-3 card flex flex-col gap-3 p-5" aria-labelledby="ci-ref-h">
      <h2 id="ci-ref-h" className="eyebrow">
        Reference
      </h2>
      <RefTable
        head={['Color', 'Digit', 'Multiplier', 'Tolerance']}
        rows={[
          ...([...DIGIT_COLORS, 'gold', 'silver'] as BandColor[]).map((c) => {
            const d = DIGIT_COLORS.indexOf(c)
            const m = IND_MULT[c]
            const t = IND_TOL[c]
            return [
              <span key="color" className="inline-flex items-center gap-2 capitalize">
                <span className="inline-block h-3 w-3 rounded-sm border border-black/20" style={{ background: SWATCH[c] }} aria-hidden="true" />
                {c}
              </span>,
              d >= 0 ? d : '',
              m !== undefined ? `×${fmt(m)} µH` : '',
              t !== undefined ? `±${t}%` : '',
            ]
          }),
          ['No band', '', '', '±20%'],
        ]}
      />
      <p className="text-[12px] leading-5 text-ink-muted">Printed codes work the same way in µH: 101 = 10 × 10¹ = 100 µH. R is the decimal point: 4R7 = 4.7 µH.</p>
    </section>
  )
}

function pairs<T>(xs: T[]): [T, T | undefined][] {
  const half = Math.ceil(xs.length / 2)
  return xs.slice(0, half).map((x, i) => [x, xs[half + i]])
}

// Part drawings. Lead and print colors are the part's own, not theme colors.
const LEAD = { stroke: '#a9aeb6', strokeWidth: 4, strokeLinecap: 'round' } as const
const PRINT = { className: 'font-mono', fontSize: 30, fontWeight: 600, fill: '#3a2410', letterSpacing: '.04em' } as const

function CapDrawing({ code }: { code: string }) {
  return (
    <svg viewBox="0 0 400 170" className="h-auto w-full max-w-[460px]" role="img" aria-label={`Ceramic capacitor marked ${code}`}>
      <line x1="178" y1="120" x2="172" y2="168" {...LEAD} />
      <line x1="222" y1="120" x2="228" y2="168" {...LEAD} />
      <ellipse cx="200" cy="72" rx="78" ry="62" fill="#d9893a" />
      <ellipse cx="196" cy="66" rx="70" ry="54" fill="#e59a4b" />
      <text x="200" y="84" textAnchor="middle" {...PRINT}>
        {code.slice(0, 7) || '—'}
      </text>
    </svg>
  )
}

function IndDrawing({ bands, code }: { bands: BandColor[] | null; code: string }) {
  const xs = [150, 182, 214, 262]
  return (
    <svg viewBox="0 0 400 120" className="h-auto w-full max-w-[460px]" role="img" aria-label={bands ? 'Inductor with color bands' : `Inductor marked ${code}`}>
      <line x1="10" y1="60" x2="390" y2="60" {...LEAD} />
      <rect x="110" y="28" width="180" height="64" rx="30" fill="#9cc4a3" />
      <rect x="116" y="32" width="168" height="26" rx="13" fill="#b4d6b9" opacity="0.7" />
      {bands ? (
        bands.map((b, i) => b !== 'none' && <rect key={i} x={xs[i]} y="28" width="16" height="64" fill={SWATCH[b]} />)
      ) : (
        <text x="200" y="70" textAnchor="middle" {...PRINT}>
          {code.slice(0, 6) || '—'}
        </text>
      )}
    </svg>
  )
}

/**
 * Resistor color code, both directions (bands -> value, value -> bands).
 * Pure functions; the UI in components/ResistorTool.tsx is a thin skin over these.
 * Reference: IEC 60062.
 */

export type BandColor =
  | 'black'
  | 'brown'
  | 'red'
  | 'orange'
  | 'yellow'
  | 'green'
  | 'blue'
  | 'violet'
  | 'gray'
  | 'white'
  | 'gold'
  | 'silver'
  | 'none'

export type BandCount = 4 | 5 | 6

export const SWATCH: Record<BandColor, string> = {
  black: '#1b1b1b',
  brown: '#6b3e1e',
  red: '#c8281e',
  orange: '#e8731a',
  yellow: '#f2c51d',
  green: '#2c8a3c',
  blue: '#2451b8',
  violet: '#7a3fb0',
  gray: '#8a8f96',
  white: '#f4f4f2',
  gold: '#c9a227',
  silver: '#b8bcc2',
  none: 'transparent',
}

const DIGIT: Partial<Record<BandColor, number>> = {
  black: 0, brown: 1, red: 2, orange: 3, yellow: 4, green: 5, blue: 6, violet: 7, gray: 8, white: 9,
}
const MULTIPLIER: Partial<Record<BandColor, number>> = {
  black: 1, brown: 10, red: 100, orange: 1e3, yellow: 1e4, green: 1e5, blue: 1e6, violet: 1e7, gray: 1e8, white: 1e9, gold: 0.1, silver: 0.01,
}
const TOLERANCE: Partial<Record<BandColor, number>> = {
  brown: 1, red: 2, green: 0.5, blue: 0.25, violet: 0.1, gray: 0.05, gold: 5, silver: 10, none: 20,
}
/** ppm/K, sixth band only. */
const TEMPCO: Partial<Record<BandColor, number>> = {
  black: 250, brown: 100, red: 50, orange: 15, yellow: 25, green: 20, blue: 10, violet: 5, gray: 1,
}

export const DIGIT_COLORS = Object.keys(DIGIT) as BandColor[]
export const MULTIPLIER_COLORS = Object.keys(MULTIPLIER) as BandColor[]
export const TOLERANCE_COLORS = Object.keys(TOLERANCE) as BandColor[]
export const TEMPCO_COLORS = Object.keys(TEMPCO) as BandColor[]

export type BandRole = 'digit' | 'multiplier' | 'tolerance' | 'tempco'

/** Which colors each band position accepts, for a given band count. */
export function bandRoles(count: BandCount): BandRole[] {
  const digits: BandRole[] = count === 4 ? ['digit', 'digit'] : ['digit', 'digit', 'digit']
  const tail: BandRole[] = count === 6 ? ['multiplier', 'tolerance', 'tempco'] : ['multiplier', 'tolerance']
  return [...digits, ...tail]
}

export function allowedColors(role: BandRole): BandColor[] {
  switch (role) {
    case 'digit':
      return DIGIT_COLORS
    case 'multiplier':
      return MULTIPLIER_COLORS
    case 'tolerance':
      return TOLERANCE_COLORS
    case 'tempco':
      return TEMPCO_COLORS
  }
}

export interface Decoded {
  ohms: number
  tolerancePct: number
  tempcoPpm: number | null
  min: number
  max: number
  /** Nearest standard value in the series implied by the tolerance, or null if this value is on it. */
  nearestStandard: { series: 'E12' | 'E24' | 'E96'; value: number } | null
}

export function decode(bands: BandColor[], count: BandCount): Decoded | null {
  const roles = bandRoles(count)
  if (bands.length < roles.length) return null
  let mantissa = 0
  let multiplier = 1
  let tolerancePct = 20
  let tempcoPpm: number | null = null
  for (let i = 0; i < roles.length; i++) {
    const c = bands[i]
    switch (roles[i]) {
      case 'digit': {
        const d = DIGIT[c]
        if (d === undefined) return null
        mantissa = mantissa * 10 + d
        break
      }
      case 'multiplier': {
        const m = MULTIPLIER[c]
        if (m === undefined) return null
        multiplier = m
        break
      }
      case 'tolerance': {
        const t = TOLERANCE[c]
        if (t === undefined) return null
        tolerancePct = t
        break
      }
      case 'tempco': {
        const k = TEMPCO[c]
        if (k === undefined) return null
        tempcoPpm = k
        break
      }
    }
  }
  const ohms = roundSig(mantissa * multiplier, 6)
  const series: 'E12' | 'E24' | 'E96' = tolerancePct >= 10 ? 'E12' : tolerancePct >= 5 ? 'E24' : 'E96'
  const nearest = nearestInSeries(ohms, series)
  return {
    ohms,
    tolerancePct,
    tempcoPpm,
    min: roundSig(ohms * (1 - tolerancePct / 100), 5),
    max: roundSig(ohms * (1 + tolerancePct / 100), 5),
    nearestStandard: Math.abs(nearest - ohms) / ohms > 1e-6 ? { series, value: nearest } : null,
  }
}

/** Format ohms with an SI prefix: 4700 -> "4.7 kΩ". */
export function formatOhms(ohms: number, digits = 3): string {
  if (!Number.isFinite(ohms)) return '—'
  const abs = Math.abs(ohms)
  const [div, unit] = abs >= 1e9 ? [1e9, 'GΩ'] : abs >= 1e6 ? [1e6, 'MΩ'] : abs >= 1e3 ? [1e3, 'kΩ'] : [1, 'Ω']
  const n = ohms / div
  const s = Number(n.toPrecision(digits)).toString()
  return `${s} ${unit}`
}

/**
 * Parse "4.7k", "4k7", "220", "1M", "0.47", "2.2 kΩ", "1R5" into ohms.
 * Returns null on garbage.
 */
export function parseOhms(input: string): number | null {
  const s = input.trim().toLowerCase().replace(/ω|ohms?|\s+/g, '')
  if (!s) return null
  // R-notation / k-notation with the letter as the decimal point: 4k7, 1r5, 2m2
  const infix = s.match(/^(\d+)([rkm])(\d+)$/)
  if (infix) {
    const mult = infix[2] === 'r' ? 1 : infix[2] === 'k' ? 1e3 : 1e6
    return Number(`${infix[1]}.${infix[3]}`) * mult
  }
  const m = s.match(/^(\d*\.?\d+)([rkmg]?)$/)
  if (!m) return null
  const mult = { '': 1, r: 1, k: 1e3, m: 1e6, g: 1e9 }[m[2]] ?? 1
  const v = Number(m[1]) * mult
  return Number.isFinite(v) && v >= 0 ? v : null
}

/**
 * Value -> bands. Picks the digit/multiplier pair that represents the value with the
 * required number of significant digits. Tolerance and tempco are passed through.
 */
export function encode(ohms: number, count: BandCount, tolerance: BandColor = 'gold', tempco: BandColor = 'brown'): BandColor[] | null {
  if (!(ohms > 0) || !Number.isFinite(ohms)) return null
  const sig = count === 4 ? 2 : 3
  // Find exponent e such that mantissa = ohms / 10^e is an integer with `sig` digits.
  let e = Math.floor(Math.log10(ohms)) - (sig - 1)
  let mantissa = Math.round(ohms / 10 ** e)
  if (mantissa >= 10 ** sig) {
    e += 1
    mantissa = Math.round(ohms / 10 ** e)
  }
  const multColor = (Object.entries(MULTIPLIER) as Array<[BandColor, number]>).find(([, v]) => Math.abs(Math.log10(v) - e) < 1e-9)?.[0]
  if (!multColor) return null
  const digits = String(mantissa).padStart(sig, '0').split('').map((d) => DIGIT_COLORS[Number(d)])
  const tail: BandColor[] = count === 6 ? [multColor, tolerance, tempco] : [multColor, tolerance]
  return [...digits, ...tail]
}

const E_SERIES: Record<'E12' | 'E24' | 'E96', number[]> = {
  E12: [1.0, 1.2, 1.5, 1.8, 2.2, 2.7, 3.3, 3.9, 4.7, 5.6, 6.8, 8.2],
  E24: [1.0, 1.1, 1.2, 1.3, 1.5, 1.6, 1.8, 2.0, 2.2, 2.4, 2.7, 3.0, 3.3, 3.6, 3.9, 4.3, 4.7, 5.1, 5.6, 6.2, 6.8, 7.5, 8.2, 9.1],
  E96: Array.from({ length: 96 }, (_, i) => Number((10 ** (i / 96)).toFixed(2))),
}

export function nearestInSeries(ohms: number, series: 'E12' | 'E24' | 'E96'): number {
  if (!(ohms > 0)) return ohms
  const e = Math.floor(Math.log10(ohms))
  const base = 10 ** e
  const candidates = [...E_SERIES[series].map((v) => v * base), 10 * base]
  return roundSig(candidates.reduce((best, v) => (Math.abs(v - ohms) < Math.abs(best - ohms) ? v : best), candidates[0]), 4)
}

function roundSig(n: number, sig: number): number {
  if (n === 0) return 0
  const p = Math.ceil(Math.log10(Math.abs(n)))
  const f = 10 ** (sig - p)
  return Math.round(n * f) / f
}

/** Human-readable band list: "yellow · violet · red · gold". */
export function describeBands(bands: BandColor[]): string {
  return bands.map((b) => (b === 'none' ? 'no band' : b)).join(' · ')
}

// Inductor markings: 4-band color code (resistor digits, value in µH) and the
// printed 3-digit / R code (101 = 100 µH, 4R7 = 4.7 µH), both in µH.

import { fmt, round, twoDigits } from './passiveCodes'

export type BandColor =
  | 'black' | 'brown' | 'red' | 'orange' | 'yellow' | 'green' | 'blue'
  | 'violet' | 'gray' | 'white' | 'gold' | 'silver' | 'none'

export const DIGIT_COLORS: BandColor[] = [
  'black', 'brown', 'red', 'orange', 'yellow', 'green', 'blue', 'violet', 'gray', 'white',
]

/** Multiplier band, value in µH. Inductors rarely go past orange. */
export const IND_MULT: Partial<Record<BandColor, number>> = {
  black: 1, brown: 10, red: 100, orange: 1e3, yellow: 1e4, gold: 0.1, silver: 0.01,
}

/** Tolerance band, ±%. 'none' means no fourth band. */
export const IND_TOL: Partial<Record<BandColor, number>> = {
  brown: 1, red: 2, gold: 5, silver: 10, black: 20, none: 20,
}

export const IND_TOL_LETTER: Record<string, number> = { F: 1, G: 2, J: 5, K: 10, M: 20 }

export interface IndReading {
  uH: number
  tolerancePct?: number
  range?: [number, number]
  explain: string
}

export function readBands(b1: BandColor, b2: BandColor, mult: BandColor, tol: BandColor): IndReading | null {
  const d1 = DIGIT_COLORS.indexOf(b1)
  const d2 = DIGIT_COLORS.indexOf(b2)
  const m = IND_MULT[mult]
  const t = IND_TOL[tol]
  if (d1 < 0 || d2 < 0 || m === undefined) return null
  const uH = round((d1 * 10 + d2) * m)
  if (!(uH > 0)) return null
  return {
    uH,
    tolerancePct: t,
    range: t !== undefined ? rangeOf(uH, t) : undefined,
    explain: `${d1}${d2} × ${m} µH`,
  }
}

export type IndParse = { ok: true; reading: IndReading } | { ok: false; error: string }

export function parseIndCode(raw: string): IndParse {
  let s = raw.trim().toUpperCase().replace(/\s+/g, '')
  if (!s) return { ok: false, error: 'Type the code printed on the inductor, like 101 or 4R7.' }
  let tolerancePct: number | undefined
  const last = s.slice(-1)
  if (IND_TOL_LETTER[last] !== undefined && s.length > 1) {
    tolerancePct = IND_TOL_LETTER[last]
    s = s.slice(0, -1)
  }
  let uH: number
  let explain: string
  if (/^\d{3}$/.test(s)) {
    const exp = Number(s[2])
    if (exp > 6) return { ok: false, error: `The third digit ${s[2]} is too large for an inductor code. Check the marking.` }
    uH = round(Number(s.slice(0, 2)) * Math.pow(10, exp))
    explain = `${s.slice(0, 2)} × ${Math.pow(10, exp)} µH`
  } else if (/^\d*R\d+$/.test(s)) {
    uH = round(parseFloat(s.replace('R', '.')))
    explain = `R is the decimal point: ${fmt(uH)} µH`
  } else {
    return {
      ok: false,
      error: 'That is not a code this tool reads. Try three digits (101), R for the decimal point (4R7) and an optional tolerance letter (101K). If the part shows a value with a unit, like 100 mH, that is the value.',
    }
  }
  if (!(uH > 0)) return { ok: false, error: 'A value of 0 is not an inductor code.' }
  return {
    ok: true,
    reading: { uH, tolerancePct, range: tolerancePct !== undefined ? rangeOf(uH, tolerancePct) : undefined, explain },
  }
}

function rangeOf(v: number, pct: number): [number, number] {
  return [round(v * (1 - pct / 100)), round(v * (1 + pct / 100))]
}

/** µH -> 3 color bands (digit, digit, multiplier). Null when out of range. */
export function bandsFor(uH: number): { bands: [BandColor, BandColor, BandColor]; exact: boolean } | null {
  const t = twoDigits(uH)
  if (!t) return null
  const multByExp: Record<number, BandColor> = { [-2]: 'silver', [-1]: 'gold', 0: 'black', 1: 'brown', 2: 'red', 3: 'orange', 4: 'yellow' }
  // values under 1 µH cannot have a zero first digit in this code
  if (t.d1 === 0) return null
  const m = multByExp[t.exp]
  if (!m) return null
  return { bands: [DIGIT_COLORS[t.d1], DIGIT_COLORS[t.d2], m], exact: t.exact }
}

/** µH -> printed code. Under 10 µH uses R (4R7). */
export function indCodeFor(uH: number): { code: string; exact: boolean } | null {
  if (!(uH > 0)) return null
  if (uH < 10) {
    const two = Number(uH.toPrecision(2))
    let code = String(two).includes('.') ? String(two).replace('.', 'R') : `${two}R0`
    if (code.startsWith('0R')) code = code.slice(1); // 0.47 -> R47
    return { code, exact: Math.abs(two - uH) < 1e-9 }
  }
  const t = twoDigits(uH)
  if (!t || t.exp > 6) return null
  return { code: `${t.d1}${t.d2}${t.exp}`, exact: t.exact }
}

export function formatInd(uH: number): { value: string; unit: string } {
  if (uH < 1) return { value: fmt(uH * 1e3), unit: 'nH' }
  if (uH < 1000) return { value: fmt(uH), unit: 'µH' }
  return { value: fmt(uH / 1e3), unit: 'mH' }
}

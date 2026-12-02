// Capacitor marking codes (EIA): 3-digit value code in pF, R as the decimal
// point, tolerance letter, optional voltage code (film caps print e.g. 2A104J).

import { fmt, round, twoDigits } from './passiveCodes'

export type CapTolerance =
  | { kind: 'percent'; plus: number; minus: number }
  | { kind: 'absolute'; pF: number }

export const CAP_TOLERANCE: Record<string, CapTolerance> = {
  B: { kind: 'absolute', pF: 0.1 },
  C: { kind: 'absolute', pF: 0.25 },
  D: { kind: 'absolute', pF: 0.5 },
  F: { kind: 'percent', plus: 1, minus: 1 },
  G: { kind: 'percent', plus: 2, minus: 2 },
  J: { kind: 'percent', plus: 5, minus: 5 },
  K: { kind: 'percent', plus: 10, minus: 10 },
  M: { kind: 'percent', plus: 20, minus: 20 },
  Z: { kind: 'percent', plus: 80, minus: 20 },
}

/** EIA voltage codes. */
export const CAP_VOLTAGE: Record<string, number> = {
  '0G': 4, '0J': 6.3, '1A': 10, '1C': 16, '1D': 20, '1E': 25, '1V': 35,
  '1H': 50, '1J': 63, '1K': 80, '2A': 100, '2B': 125, '2C': 160, '2D': 200,
  '2E': 250, '2F': 315, '2V': 350, '2G': 400, '2W': 450, '2H': 500, '2J': 630,
  '3A': 1000,
}

/** Third digit -> multiplier. 7 is unused; 8 and 9 mean x0.01 and x0.1. */
const CAP_MULT: Record<string, number> = {
  '0': 1, '1': 10, '2': 100, '3': 1e3, '4': 1e4, '5': 1e5, '6': 1e6,
  '8': 0.01, '9': 0.1,
}

export interface CapReading {
  pF: number
  /** How the value part was read, for the explanation line. */
  explain: string
  toleranceLetter?: string
  tolerance?: CapTolerance
  voltageCode?: string
  volts?: number
  /** [min, max] in pF when a tolerance is known. */
  range?: [number, number]
}

export type CapParse = { ok: true; reading: CapReading } | { ok: false; error: string }

export function parseCapCode(raw: string): CapParse {
  let s = raw.trim().toUpperCase().replace(/\s+/g, '')
  if (!s) return { ok: false, error: 'Type the code printed on the capacitor, like 104 or 2A104J.' }

  let voltageCode: string | undefined
  const v = /^([0-3][A-Z])(.+)$/.exec(s)
  if (v && CAP_VOLTAGE[v[1]] !== undefined) {
    voltageCode = v[1]
    s = v[2]
  }

  let toleranceLetter: string | undefined
  const last = s.slice(-1)
  if (CAP_TOLERANCE[last] && s.length > 1) {
    toleranceLetter = last
    s = s.slice(0, -1)
  }

  let pF: number
  let explain: string
  if (/^\d{3}$/.test(s)) {
    const mult = CAP_MULT[s[2]]
    if (mult === undefined) {
      return { ok: false, error: `The third digit ${s[2]} is not used as a multiplier. Check the code.` }
    }
    pF = round(Number(s.slice(0, 2)) * mult)
    explain = `${s.slice(0, 2)} × ${mult < 1 ? mult : fmtMult(mult)} pF`
  } else if (/^\d{1,2}$/.test(s)) {
    pF = Number(s)
    if (pF === 0) return { ok: false, error: 'A value of 0 is not a capacitor code.' }
    explain = `${s} pF, written out directly`
  } else if (/^\d*R\d+$/.test(s)) {
    pF = round(parseFloat(s.replace('R', '.')))
    if (!(pF > 0)) return { ok: false, error: 'A value of 0 is not a capacitor code.' }
    explain = `R is the decimal point: ${fmt(pF)} pF`
  } else {
    return {
      ok: false,
      error: 'That is not a code this tool reads. Try three digits (104), R for the decimal point (4R7), an optional tolerance letter (104K) and an optional voltage code in front (2A104J).',
    }
  }

  const tolerance = toleranceLetter ? CAP_TOLERANCE[toleranceLetter] : undefined
  return {
    ok: true,
    reading: {
      pF,
      explain,
      toleranceLetter,
      tolerance,
      voltageCode,
      volts: voltageCode ? CAP_VOLTAGE[voltageCode] : undefined,
      range: tolerance ? capRange(pF, tolerance) : undefined,
    },
  }
}

function fmtMult(m: number): string {
  return m === 1 ? '1' : `10${superscript(Math.log10(m))}`
}
function superscript(n: number): string {
  return String(n).replace(/\d/g, (d) => '⁰¹²³⁴⁵⁶⁷⁸⁹'[Number(d)])
}

export function capRange(pF: number, t: CapTolerance): [number, number] {
  if (t.kind === 'absolute') return [round(Math.max(0, pF - t.pF)), round(pF + t.pF)]
  return [round(pF * (1 - t.minus / 100)), round(pF * (1 + t.plus / 100))]
}

export function describeCapTolerance(t: CapTolerance): string {
  if (t.kind === 'absolute') return `±${t.pF} pF`
  return t.plus === t.minus ? `±${t.plus}%` : `+${t.plus}% / −${t.minus}%`
}

/**
 * Value in pF -> printed code. Under 10 pF uses R (4R7); otherwise three digits.
 * Returns null above 99 µF, which no 3-digit code covers (those are printed in µF).
 */
export function capCodeFor(pF: number): { code: string; exact: boolean } | null {
  if (!(pF > 0)) return null
  if (pF < 10) {
    const two = Number(pF.toPrecision(2))
    const code = String(two).includes('.') ? String(two).replace('.', 'R') : `${two}R0`
    return { code: code.startsWith('R') ? `0${code}` : code, exact: Math.abs(two - pF) < 1e-9 }
  }
  const t = twoDigits(pF)
  if (!t || t.exp > 6) return null
  return { code: `${t.d1}${t.d2}${t.exp}`, exact: t.exact }
}

/** Best unit for reading: pF under 1 nF, nF under 1 µF, else µF. */
export function formatCap(pF: number): { value: string; unit: string } {
  if (pF < 1000) return { value: fmt(pF), unit: 'pF' }
  if (pF < 1e6) return { value: fmt(pF / 1e3), unit: 'nF' }
  return { value: fmt(pF / 1e6), unit: 'µF' }
}

/** The same value in pF, nF and µF, as students meet all three. */
export function capInAllUnits(pF: number): string {
  return `${fmt(pF)} pF = ${fmt(pF / 1e3)} nF = ${fmt(pF / 1e6)} µF`
}

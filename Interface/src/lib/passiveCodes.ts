// Shared helpers for the capacitor and inductor code tools.

export const E6 = [10, 15, 22, 33, 47, 68]
export const E12 = [10, 12, 15, 18, 22, 27, 33, 39, 47, 56, 68, 82]

/** Nearest value in an E-series, compared on a log scale. */
export function nearestStandard(value: number, series: number[] = E12): number {
  if (!(value > 0)) return NaN
  const decade = Math.pow(10, Math.floor(Math.log10(value)) - 1)
  const candidates = [...series.map((v) => v * decade), series[0] * decade * 10]
  let best = candidates[0]
  for (const c of candidates) {
    if (Math.abs(Math.log(c / value)) < Math.abs(Math.log(best / value))) best = c
  }
  return round(best)
}

export function isStandard(value: number, series: number[] = E12): boolean {
  return Math.abs(nearestStandard(value, series) - value) / value < 1e-6
}

/** Trim floating-point noise (0.1 + 0.2 style). */
export function round(n: number): number {
  return Number(n.toPrecision(12))
}

/** Format a number with up to 3 significant digits, no trailing zeros. */
export function fmt(n: number): string {
  return String(Number(n.toPrecision(3)))
}

const PREFIX: Record<string, number> = {
  p: 1e-12, n: 1e-9, u: 1e-6, µ: 1e-6, μ: 1e-6, m: 1e-3,
}

/**
 * Parse a typed value like '100n', '0.1uF', '4n7', '47 pF', '1.5mH', '10µ'.
 * `unit` is the base letter (F or H). Returns the value in base units, or null.
 * A bare number with no prefix or unit is treated as `bareScale` (e.g. pF for caps).
 */
export function parseValue(input: string, unit: 'F' | 'H', bareScale: number): number | null {
  let s = input.trim().replace(/\s+/g, '').replace(/,/g, '.')
  if (!s) return null
  const hadUnit = new RegExp(unit + '$', 'i').test(s)
  s = s.replace(new RegExp(unit + '$', 'i'), '')
  // 4n7 / 2u2 style: prefix letter used as the decimal point
  const mid = /^(\d+)([pnuµμm])(\d+)$/i.exec(s)
  if (mid) {
    const p = PREFIX[mid[2].toLowerCase()] ?? PREFIX[mid[2]]
    return round(parseFloat(`${mid[1]}.${mid[3]}`) * p)
  }
  const m = /^(\d*\.?\d+)([pnuµμm]?)$/i.exec(s)
  if (!m) return null
  const num = parseFloat(m[1])
  if (!(num > 0)) return null
  // 'm' is milli, never mega, for F and H
  // '1H' or '2F' with no prefix is in henries / farads; only a bare number uses bareScale
  const p = m[2] ? PREFIX[m[2]] ?? PREFIX[m[2].toLowerCase()] : hadUnit ? 1 : bareScale
  return round(num * p)
}

/**
 * Split a value (in code units, e.g. pF or µH) into two significant digits and a
 * power-of-ten exponent. `exact` is false when the value needed rounding.
 */
export function twoDigits(v: number): { d1: number; d2: number; exp: number; exact: boolean } | null {
  if (!(v > 0)) return null
  let exp = Math.floor(Math.log10(v)) - 1
  let sig = Math.round(v / Math.pow(10, exp))
  if (sig >= 100) { sig = Math.round(sig / 10); exp += 1; }
  const exact = Math.abs(round(sig * Math.pow(10, exp)) - v) / v < 1e-9
  return { d1: Math.floor(sig / 10), d2: sig % 10, exp, exact }
}

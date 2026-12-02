/**
 * Measurements: readings the student reports, in the free-form
 * `{ "current": "0 mA" }` shape the Intelligence contract expects.
 *
 * Two sources merge into one object per turn:
 *   1. the measurements tray in the sidebar (typed by the student, kept for the session)
 *   2. numbers with units parsed out of the question text ("reads 0 mA", "2.9 V across R2")
 * Typed values win on key collision because the student chose the label.
 * Pure functions, so the eval team can unit-test them.
 */
import type { Measurements } from '../types/api'

export interface MeasurementEntry {
  id: string
  key: string
  value: string
}

/** Unit -> canonical key. Longest suffixes first so "mA" does not match as "A". */
const UNIT_KEYS: Array<[RegExp, string]> = [
  [/^(k|m|u|µ|n|p|)?ohms?$/i, 'resistance'],
  [/^(k|m|u|µ)?Ω$/i, 'resistance'],
  [/^(m|u|µ|k)?v(olts?)?(pp|p-p|rms|dc|ac)?$/i, 'voltage'],
  [/^(m|u|µ|n|k)?a(mps?)?$/i, 'current'],
  [/^(k|m|g)?hz$/i, 'frequency'],
  [/^(m|u|µ|n|p)?f(arads?)?$/i, 'capacitance'],
  [/^(m|u|µ|n)?h(enr(y|ies))?$/i, 'inductance'],
  [/^(m|u|µ|n)?s(ec(onds?)?)?$/i, 'time'],
  [/^(m|k)?w(atts?)?$/i, 'power'],
  [/^(°|deg)?c$/i, 'temperature'],
]

/** Matches "0 mA", "2.9V", "4.7 kΩ", "-12 V", "1.5kHz", "10 nF". */
const NUMBER_WITH_UNIT = /(?<![\w.])(-?\d+(?:\.\d+)?)\s?(k|m|u|µ|n|p|g)?(ohms?|Ω|v(?:olts?)?(?:pp|p-p|rms|dc|ac)?|a(?:mps?)?|hz|f(?:arads?)?|h(?:enr(?:y|ies))?|s(?:ec(?:onds?)?)?|w(?:atts?)?|°c|deg\s?c)(?![\w])/gi

function keyFor(unit: string): string | null {
  for (const [re, key] of UNIT_KEYS) if (re.test(unit)) return key
  return null
}

/** Normalize the display value: "2.9v" -> "2.9 V", "0ma" -> "0 mA", "4.7k ohm" -> "4.7 kΩ". */
function pretty(num: string, prefix: string, unit: string): string {
  const u = unit.toLowerCase()
  const base = u.startsWith('ohm') || u === 'ω' ? 'Ω'
    : u.startsWith('v') ? 'V' + (u.endsWith('pp') || u.endsWith('p-p') ? 'pp' : u.endsWith('rms') ? 'rms' : u.endsWith('dc') ? 'dc' : u.endsWith('ac') ? 'ac' : '')
    : u.startsWith('a') ? 'A'
    : u === 'hz' ? 'Hz'
    : u.startsWith('f') ? 'F'
    : u.startsWith('h') ? 'H'
    : u.startsWith('s') ? 's'
    : u.startsWith('w') ? 'W'
    : '°C'
  const p = prefix === 'u' ? 'µ' : prefix === 'g' ? 'G' : prefix
  return `${num} ${p}${base}`
}

/**
 * Pull `{ key: "value unit" }` pairs out of prose. When the same quantity appears
 * twice the later one is suffixed ("voltage", "voltage_2") so nothing is lost.
 */
export function parseMeasurements(text: string): Measurements {
  const out: Measurements = {}
  const counts: Record<string, number> = {}
  for (const m of text.matchAll(NUMBER_WITH_UNIT)) {
    const [, num, prefix = '', unit] = m
    // "10x probe" or "1x" are attenuation settings, not measurements; the regex
    // cannot see them, but a lone "s" after a digit ("5 s") is real time so keep it.
    const key = keyFor(prefix + unit) ?? keyFor(unit)
    if (!key) continue
    counts[key] = (counts[key] ?? 0) + 1
    const k = counts[key] === 1 ? key : `${key}_${counts[key]}`
    out[k] = pretty(num, prefix, unit)
  }
  return out
}

/** Sidebar entries -> contract object. Blank keys or values are dropped. */
export function entriesToMeasurements(entries: MeasurementEntry[]): Measurements {
  const out: Measurements = {}
  for (const e of entries) {
    const key = e.key.trim().toLowerCase().replace(/\s+/g, '_')
    const value = e.value.trim()
    if (key && value) out[key] = value
  }
  return out
}

/** Typed entries win; parsed values fill in what the student did not label. */
export function mergeMeasurements(typed: Measurements, parsed: Measurements): Measurements | undefined {
  const merged = { ...parsed, ...typed }
  return Object.keys(merged).length ? merged : undefined
}

/** Suggested keys for the tray's datalist; the student can type anything. */
export const MEASUREMENT_KEY_SUGGESTIONS = ['voltage', 'current', 'resistance', 'frequency', 'v_in', 'v_out', 'supply', 'ripple', 'gain', 'time_constant']

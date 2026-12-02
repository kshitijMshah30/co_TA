/**
 * Board rules, kept pure so they are unit-tested (boards/__tests__): checking a board that comes
 * from storage, a course file or the AI (toBoard), what the TA must fix before saving (boardError),
 * and the student tab's search and function filters (matchPins, groupsOf).
 */
import type { BoardHeader, BoardPin, BoardProfile, PinSide } from './types'

export const MAX_HEADERS = 8
export const MAX_PINS_PER_HEADER = 60
export const MAX_FUNCTIONS = 12
export const MAX_LIST = 12
const SIDES: PinSide[] = ['left', 'right', 'top', 'bottom']

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const text = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '')
const textList = (v: unknown, maxItems: number, maxChars: number) =>
  [...new Set((Array.isArray(v) ? v : []).map((s) => text(s, maxChars)).filter(Boolean))].slice(0, maxItems)
const side = (v: unknown): PinSide | '' => (SIDES.includes(v as PinSide) ? (v as PinSide) : '')

/** Only plain web links: a datasheet link must never run script when a student clicks it. */
export function safeUrl(v: unknown): string {
  const s = text(v, 500)
  try {
    const u = new URL(s)
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : ''
  } catch {
    return ''
  }
}

export function slug(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48) || 'board'
  )
}

function toPin(raw: unknown): BoardPin | null {
  if (!isObj(raw)) return null
  const label = text(raw.label, 24)
  if (!label) return null
  return { label, functions: textList(raw.functions, MAX_FUNCTIONS, 32), note: text(raw.note, 200) }
}

function toHeader(raw: unknown): (Omit<BoardHeader, 'side'> & { side: PinSide | '' }) | null {
  if (!isObj(raw)) return null
  const pins = (Array.isArray(raw.pins) ? raw.pins : []).map(toPin).filter((p): p is BoardPin => p !== null).slice(0, MAX_PINS_PER_HEADER)
  if (!pins.length) return null
  return { name: text(raw.name, 40), side: side(raw.side), pins }
}

/**
 * Turns anything (a stored course, a course file, the AI's answer) into a valid board, or null.
 * Pins without a label and headers without pins are dropped instead of failing the whole board.
 */
export function toBoard(raw: unknown): BoardProfile | null {
  if (!isObj(raw)) return null
  const name = text(raw.name, 80)
  const headers = (Array.isArray(raw.headers) ? raw.headers : [])
    .map(toHeader)
    .filter((h) => h !== null)
    .slice(0, MAX_HEADERS)
    // Headers without a usable side alternate left/right, the usual dev-board layout.
    .map((h, i): BoardHeader => ({ ...h, name: h.name || `Header ${i + 1}`, side: h.side || (i % 2 ? 'right' : 'left') }))
  if (!name || !headers.length) return null
  const source = raw.source === 'built-in' || raw.source === 'ai' ? raw.source : 'typed'
  return {
    id: text(raw.id, 48) || slug(name),
    name,
    chip: text(raw.chip, 80),
    logicVoltage: text(raw.logicVoltage, 80),
    usbSide: side(raw.usbSide),
    warnings: textList(raw.warnings, MAX_LIST, 240),
    keyFacts: textList(raw.keyFacts, MAX_LIST, 240),
    headers,
    datasheetUrl: safeUrl(raw.datasheetUrl),
    source,
    sourceFile: source === 'ai' ? text(raw.sourceFile, 120) : '',
  }
}

export function emptyBoard(): BoardProfile {
  return {
    id: '',
    name: '',
    chip: '',
    logicVoltage: '',
    usbSide: '',
    warnings: [],
    keyFacts: [],
    headers: [newHeader(0), newHeader(1)],
    datasheetUrl: '',
    source: 'typed',
    sourceFile: '',
  }
}

export function newHeader(i: number): BoardHeader {
  return { name: i % 2 ? 'Right header' : 'Left header', side: i % 2 ? 'right' : 'left', pins: [{ label: '', functions: [], note: '' }] }
}

export function pinCount(b: BoardProfile): number {
  return b.headers.reduce((n, h) => n + h.pins.length, 0)
}

/** What the TA must fix before the board can be saved, or null. */
export function boardError(b: BoardProfile): string | null {
  if (!b.name.trim()) return 'Give the board a name, like “ESP32-DevKitC V4”.'
  if (!b.headers.length) return 'Add at least one header.'
  if (b.headers.length > MAX_HEADERS) return `Keep it to ${MAX_HEADERS} headers.`
  for (const h of b.headers) {
    if (!h.pins.length) return `${h.name || 'A header'} has no pins. Add its pins or remove it.`
    if (h.pins.length > MAX_PINS_PER_HEADER) return `${h.name || 'A header'} has more than ${MAX_PINS_PER_HEADER} pins.`
    const blank = h.pins.findIndex((p) => !p.label.trim())
    if (blank >= 0) return `Pin ${blank + 1} on ${h.name || 'a header'} needs a label (what’s printed on the board).`
  }
  if (b.datasheetUrl.trim() && !safeUrl(b.datasheetUrl)) return 'The datasheet link must start with https:// or http://.'
  return null
}

/* ------------------------------------------------------------------
   Student tab: function filters and search
------------------------------------------------------------------- */

export interface PinGroup {
  id: string
  label: string
  test: RegExp
}

/** Filter buttons on the student tab; a board only shows the ones its pins have. */
export const PIN_GROUPS: PinGroup[] = [
  { id: 'power', label: 'Power', test: /^(?:3v3|3\.3 ?v|5 ?v|vin|vcc|vbus|vsys|ioref|vdd|v\+)$|power supply|power/i },
  { id: 'gnd', label: 'Ground', test: /^(?:gnd|ground|vss)$/i },
  { id: 'adc', label: 'Analog in (ADC)', test: /\badc|^a\d+$|analog in/i },
  { id: 'dac', label: 'Analog out (DAC)', test: /\bdac/i },
  { id: 'pwm', label: 'PWM', test: /pwm/i },
  { id: 'i2c', label: 'I2C', test: /i2c|\bsda\b|\bscl\b/i },
  { id: 'spi', label: 'SPI', test: /spi|mosi|miso|\bsck\b|\bcopi\b|\bcipo\b/i },
  { id: 'uart', label: 'UART / serial', test: /uart|u\dtxd|u\drxd|^tx\d?$|^rx\d?$|serial/i },
  { id: 'touch', label: 'Touch', test: /touch/i },
  { id: 'interrupt', label: 'Interrupt', test: /interrupt|\bint\d/i },
]

const pinTexts = (p: BoardPin) => [p.label, ...p.functions]

export function pinInGroup(p: BoardPin, g: PinGroup): boolean {
  return pinTexts(p).some((t) => g.test.test(t))
}

/** The filter groups at least one pin on this board belongs to, in PIN_GROUPS order. */
export function groupsOf(b: BoardProfile): PinGroup[] {
  return PIN_GROUPS.filter((g) => b.headers.some((h) => h.pins.some((p) => pinInGroup(p, g))))
}

/** "h:i": header index and pin index, how the tab keys a pin. */
export const pinKey = (h: number, i: number) => `${h}:${i}`

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '')

/**
 * Pins matching the search box and the chosen filter. An exact name wins: "GPIO2" lights up
 * GPIO2 only, not GPIO21–27. Otherwise any label, function or note containing the text matches.
 * Returns null when there is nothing to filter by (every pin shows normally).
 */
export function matchPins(b: BoardProfile, query: string, groupId: string | null): Set<string> | null {
  const q = norm(query)
  const group = PIN_GROUPS.find((g) => g.id === groupId) ?? null
  if (!q && !group) return null
  const all: Array<{ key: string; pin: BoardPin }> = b.headers.flatMap((h, hi) => h.pins.map((pin, i) => ({ key: pinKey(hi, i), pin })))
  const inGroup = group ? all.filter(({ pin }) => pinInGroup(pin, group)) : all
  if (!q) return new Set(inGroup.map((x) => x.key))
  const exact = inGroup.filter(({ pin }) => pinTexts(pin).some((t) => norm(t) === q))
  if (exact.length) return new Set(exact.map((x) => x.key))
  const loose = inGroup.filter(({ pin }) => [...pinTexts(pin), ...(q.length >= 3 ? [pin.note] : [])].some((t) => norm(t).includes(q)))
  return new Set(loose.map((x) => x.key))
}

/** "GPIO2, ADC2_CH2, Touch2" -> list, for the TA's pin table. */
export function splitFunctions(s: string): string[] {
  return s
    .split(/[,;\n]/)
    .map((x) => x.trim())
    .filter(Boolean)
}

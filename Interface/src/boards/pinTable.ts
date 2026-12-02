/**
 * Turns a pin table the TA copied (from the board maker's web page, a PDF, Excel or Google Sheets)
 * into pins, with no AI and no cost. Pure, so it is unit-tested (boards/__tests__/pinTable.test.ts).
 *
 * Handles:
 *   - tab-separated rows (what copying a web or spreadsheet table gives), Markdown tables (| a | b |),
 *     CSV with a header row, and columns lined up with 2+ spaces (what copying from a PDF often gives)
 *   - a header row, when there is one, to tell which column is the pin's name, number, type,
 *     functions or note ("No. | Name | Type | Function", "Pin | Label | Description", …)
 *   - a one-cell caption line above a table's header row ("J2", "Header J3"): each table becomes a header
 *   - a Type column like Espressif's (P = power, G = ground, I = input only)
 *   - footnote marks like "[2]" or a trailing "*"
 */
import type { BoardPin } from './types'

export interface PastedHeader {
  /** From a caption line ("J2"), or '' when the paste had none. */
  name: string
  pins: BoardPin[]
}

export interface PinTableRead {
  headers: PastedHeader[]
  /** How the columns were read, for the TA: ["Name → label", "Function → what it does"]. */
  columns: string[]
  /** Rows that had no pin name and were left out. */
  skipped: number
}

type Role = 'number' | 'label' | 'type' | 'functions' | 'note' | 'ignore'

const ROLE_WORDS: Array<[Role, RegExp]> = [
  ['number', /^(?:no\.?|#|nr\.?|pin ?(?:no\.?|#|number|num)|number|pos(?:ition)?)$/],
  ['label', /^(?:name|pin ?name|label|board label|silkscreen|pin|signal|pin label|header pin)$/],
  ['type', /^(?:type|i\/o|io|direction|dir)$/],
  ['functions', /^(?:functions?|description|alt(?:ernate)? ?functions?|features?|usage|use|peripherals?|gpio|arduino|mode|capabilities)$/],
  ['note', /^(?:notes?|comments?|remarks?|warnings?|caution)$/],
]

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9#./ ]/g, '').replace(/\s+/g, ' ').trim()
const roleOf = (cell: string): Role | null => ROLE_WORDS.find(([, re]) => re.test(norm(cell)))?.[0] ?? null
/** Footnote marks and stray symbols copied with the table. */
const tidy = (s: string) => s.replace(/\[\d+\]|\(\d+\)$|\*+$/g, '').replace(/\s+/g, ' ').trim()

const isNumber = (s: string) => /^\d{1,3}[a-z]?$/i.test(s.trim())

/** CSV split that respects quotes ("GPIO36, ADC1_CH0" stays one cell). */
function splitCsv(line: string): string[] {
  const out: string[] = []
  let cur = ''
  let q = false
  for (let i = 0; i < line.length; i++) {
    const c = line[i]
    if (c === '"') {
      if (q && line[i + 1] === '"') {
        cur += '"'
        i++
      } else q = !q
    } else if (c === ',' && !q) {
      out.push(cur)
      cur = ''
    } else cur += c
  }
  out.push(cur)
  return out
}

/** Rows of cells, using whichever separator the paste is in. */
function toRows(lines: string[]): string[][] {
  if (lines.some((l) => l.includes('\t'))) return lines.map((l) => l.split('\t'))
  const piped = lines.filter((l) => l.trim().startsWith('|') || (l.match(/\|/g)?.length ?? 0) >= 2)
  if (piped.length >= Math.ceil(lines.length / 2))
    return lines
      .filter((l) => !/^[\s|:+-]+$/.test(l)) // Markdown separator row |---|---|
      .map((l) => l.trim().replace(/^\|/, '').replace(/\|$/, '').split('|'))
  // CSV only with a header row we recognize, because function lists contain commas too.
  const csvHead = splitCsv(lines[0])
  if (csvHead.length >= 2 && csvHead.filter((c) => roleOf(c)).length >= 2) return lines.map(splitCsv)
  const spaced = lines.map((l) => l.trim().split(/\s{2,}/))
  if (spaced.some((r) => r.length >= 2)) return spaced
  // Single spaces only ("IO2 GPIO2, ADC2_CH2"): the first word is the pin (after a pin number, if any).
  return lines.map((l) => {
    const t = l.trim().split(/\s+/)
    if (t.length === 1) return t
    return isNumber(t[0]) && t.length > 2 ? [t[0], t[1], t.slice(2).join(' ')] : [t[0], t.slice(1).join(' ')]
  })
}

/** Espressif-style type letters: P power, G ground, I input only. */
function fromType(type: string, pin: BoardPin): BoardPin {
  const t = type.trim().toUpperCase()
  const fns = pin.functions.join(' ').toLowerCase()
  if (t === 'G' && !/gnd|ground/.test(fns) && !/^gnd$/i.test(pin.label)) return { ...pin, functions: [...pin.functions, 'Ground'] }
  if (t === 'P' && !/power|supply|\bv\b/.test(fns)) return { ...pin, functions: [...pin.functions, 'Power'] }
  // Only a GPIO marked I is worth a note (EN or RESET are inputs too, and that's expected).
  if (t === 'I' && !pin.note && /gpio/.test(fns)) return { ...pin, note: 'Input only.' }
  return pin
}

export function parsePinTable(text: string): PinTableRead | { error: string } {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.replace(/\s+$/, ''))
    .filter((l) => l.trim())
  if (!lines.length) return { error: 'Paste the pin table first.' }
  const rows = toRows(lines).map((r) => r.map(tidy))
  const width = (r: string[]) => r.filter(Boolean).length

  // The header row: the first row where 2+ cells name a known column.
  const headIdx = rows.findIndex((r) => r.filter((c) => roleOf(c)).length >= 2)
  let roles: Role[]
  const columns: string[] = []
  if (headIdx >= 0) {
    roles = rows[headIdx].map((c) => roleOf(c) ?? 'functions')
    // "Pin | Name": the number column is "Pin" when a separate name column exists.
    if (roles.filter((r) => r === 'label').length > 1) {
      const first = roles.indexOf('label')
      if (rows.slice(headIdx + 1).every((r) => !r[first] || isNumber(r[first]))) roles[first] = 'number'
      else roles = roles.map((r, i) => (r === 'label' && i !== first ? 'functions' : r))
    }
    if (!roles.includes('label')) {
      // No name column: the first text column that isn't a number or type is the name.
      const i = roles.findIndex((r) => r === 'functions')
      if (i >= 0) roles[i] = 'label'
    }
    rows[headIdx].forEach((c, i) => {
      if (!c) return
      const say = { number: 'pin number (ignored)', label: 'label on board', type: 'type', functions: 'what it does', note: 'note', ignore: 'ignored' }[roles[i]]
      columns.push(`${c} → ${say}`)
    })
  } else {
    // No header row: a first column of numbers is the pin number, then the name, then everything else.
    const data = rows.filter((r) => width(r) >= 2)
    const numbered = data.length > 0 && data.filter((r) => isNumber(r[0])).length >= data.length * 0.6
    roles = numbered ? ['number', 'label'] : ['label']
    columns.push(numbered ? 'Column 1 → pin number (ignored)' : 'Column 1 → label on board', ...(numbered ? ['Column 2 → label on board'] : []), 'Other columns → what it does')
  }
  const roleAt = (i: number): Role => roles[i] ?? 'functions'

  const headers: PastedHeader[] = []
  let current: PastedHeader | null = null
  let skipped = 0
  rows.forEach((r, ri) => {
    if (ri === headIdx) return
    // A repeated header row (two tables pasted together) is skipped.
    if (headIdx >= 0 && r.filter((c) => roleOf(c)).length >= 2) return
    // A one-cell line right before a table's header row is that table's caption: "J2", "Header J3 (right)".
    const next = rows[ri + 1]
    const beforeHeaderRow = headIdx >= 0 && (ri < headIdx || (next !== undefined && next.filter((c) => roleOf(c)).length >= 2))
    if (width(r) === 1 && beforeHeaderRow && !isNumber(r.find(Boolean) ?? '') && (r.find(Boolean)?.length ?? 0) <= 40) {
      current = { name: r.find(Boolean)!, pins: [] }
      headers.push(current)
      return
    }
    let label = ''
    let type = ''
    const fns: string[] = []
    const notes: string[] = []
    r.forEach((cell, i) => {
      if (!cell) return
      const role = roleAt(i)
      if (role === 'label' && !label) label = cell
      else if (role === 'type') type = cell
      else if (role === 'note') notes.push(cell)
      else if (role === 'functions' || role === 'label') fns.push(...cell.split(/\s*[,;]\s*/))
    })
    if (!label) {
      skipped++
      return
    }
    let pin: BoardPin = { label: label.slice(0, 24), functions: [...new Set(fns.map((f) => f.trim()).filter(Boolean))], note: notes.join(' ') }
    if (type) pin = fromType(type, pin)
    if (!current) {
      current = { name: '', pins: [] }
      headers.push(current)
    }
    current.pins.push(pin)
  })
  const kept = headers.filter((h) => h.pins.length)
  if (!kept.length)
    return { error: 'Couldn’t find any pins in that. Copy the whole table, including its header row (like “Name | Function”), with one pin per line.' }
  return { headers: kept, columns, skipped }
}

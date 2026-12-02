/**
 * Best-effort outline of a lab manual from its plain text: title, procedure steps, objectives,
 * equipment, a short summary and the concepts it leans on. Used to pre-fill the upload form.
 *
 * Conservative on purpose: a field is only filled when the manual clearly has it (a section
 * heading, numbered steps), and the student checks everything before saving. Pure, so the
 * heuristics are unit-tested against manual-shaped text (lib/__tests__/labManual.test.ts).
 */

export interface ManualOutline {
  label?: string
  summary?: string
  /** Step labels in manual order, ending with their reference: "Set the supply to 5 V (§3.2)". */
  steps: string[]
  objectives: string[]
  equipment: string[]
  keyConcepts: string[]
  /** Only from the AI reader (server/lab-ai.mjs); the rule-based reader can't write questions. */
  starterQuestions?: string[]
}

interface Line {
  text: string
  /** Markdown or Word heading level; 0 for body text. */
  heading: number
  /** Starts with a list marker: •, -, *, a), 1., 1) */
  listed: boolean
}

type SectionKind = 'objectives' | 'equipment' | 'summary' | 'procedure' | 'other' | 'end'

const LIST_MARK = /^(?:[•●◦▪▫■□‣∙*–—-]|o(?=\s)|\(?[a-z]\)|\(?\d{1,2}[.)])\s+/
const SECTIONS: Array<[SectionKind, RegExp]> = [
  ['objectives', /^(?:learning |lab |course )?(?:objectives?|goals?|outcomes?)$/i],
  [
    'equipment',
    /^(?:required |lab |list of )?(?:equipment|materials?|parts(?: list)?|components|apparatus|supplies|hardware|tools)(?:(?: and | ?& ?)(?:equipment|materials?|parts|components|supplies|tools))?(?: required| needed| used)?$/i,
  ],
  ['summary', /^(?:introduction|overview|abstract|summary|purpose|description|motivation)$/i],
  ['procedure', /^(?:(?:lab(?:oratory)?|experimental|in-?lab|measurement) )?(?:procedures?|experiments?|steps|instructions|tasks?|exercises?|lab ?work|measurements?)$/i],
  ['other', /^(?:background|theory|background (?:and|&) theory|safety(?: notes| precautions)?|notes|pre-?lab(?: preparation)?|preparation|equations?)$/i],
  ['end', /^(?:(?:lab )?report|questions|post-?lab(?: questions)?|conclusions?|references|appendi(?:x|ces)(?: [a-z])?|grading|rubric|deliverables|submission|data sheets?|acknowledg(?:e)?ments?)$/i],
]

/* ------------------------------------------------------------------
   Lines
------------------------------------------------------------------- */

function toLines(text: string): Line[] {
  const raw = text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((l) => l.replace(/[\s ]+/g, ' ').trim())
  const counts = new Map<string, number>()
  for (const l of raw) if (l) counts.set(l, (counts.get(l) ?? 0) + 1)
  const seen = new Set<string>()
  const lines: Line[] = []
  for (const l of raw) {
    if (!l) continue
    // Page furniture: bare page numbers, and running headers/footers (3+ copies) after the first.
    if (/^(?:page\s*)?\d{1,3}(?:\s*(?:of|\/)\s*\d{1,3})?$/i.test(l)) continue
    if (seen.has(l) && (counts.get(l) ?? 0) >= 3 && l.length <= 90 && !LIST_MARK.test(l)) continue
    seen.add(l)
    const h = l.match(/^(#{1,6})\s+(.*)$/)
    const body = (h ? h[2] : l)
      .replace(/\*\*|__/g, '')
      .replace(/\s*\.{3,}\s*\d*\s*$/, '') // table-of-contents dot leaders and page numbers
      .trim()
    if (!body) continue
    lines.push({ text: body, heading: h ? h[1].length : 0, listed: LIST_MARK.test(body) })
  }
  return lines
}

/** A top-level section heading ("2 Objectives", "EQUIPMENT", "Procedure:"), or null. Subsections like "4.1" never are. */
function sectionOf(line: Line): { kind: SectionKind; rest: string } | null {
  if (/^\d{1,2}\.\d/.test(line.text) || /^[•●◦▪▫■□‣∙*–—-]\s/.test(line.text)) return null
  const t = line.text.replace(/^(?:(?:section|part)\s+)?(?:\d{1,2}|[IVX]{1,4})[.)]?\s+/i, '')
  const inline = t.match(/^([A-Za-z][A-Za-z &-]{2,40}?)\s*:\s*(\S.*)$/)
  const head = (inline ? inline[1] : t).replace(/[:.]\s*$/, '').trim()
  if (!head || head.split(' ').length > 6) return null
  for (const [kind, re] of SECTIONS) if (re.test(head)) return { kind, rest: inline ? inline[2] : '' }
  return null
}

/** The number a heading starts with ("4 Procedure" -> 4), or null. */
function leadingNumber(text: string): number | null {
  const m = text.match(/^(?:(?:section|part)\s+)?(\d{1,2})[.)]?\s/i)
  return m ? Number(m[1]) : null
}

/**
 * A title-like line numbered at the top level ("10 Measuring DC voltage"). Numbered list items
 * look the same, so callers only treat it as a new section when its number moves past the current one.
 */
function topLevelNumber(l: Line): number | null {
  const m = l.text.match(/^(\d{1,2})[.)]?\s+([A-Z].*)$/)
  return m && m[2].split(' ').length <= 8 && !/[.;]$/.test(m[2]) ? Number(m[1]) : null
}

/** Lines under a section heading, up to the next section. */
function sectionBody(lines: Line[], start: number): Line[] {
  const head = lines[start]
  const headNum = leadingNumber(head.text)
  const out: Line[] = []
  const inline = sectionOf(head)?.rest
  if (inline) out.push({ text: inline, heading: 0, listed: LIST_MARK.test(inline) })
  for (let i = start + 1; i < lines.length && out.length < 60; i++) {
    const l = lines[i]
    if (sectionOf(l)) break
    if (l.heading && (!head.heading || l.heading <= head.heading)) break
    const top = topLevelNumber(l)
    if (top !== null && headNum !== null && top > headNum) break
    out.push(l)
  }
  return out
}

/** Every heading of a kind; a table of contents lists them once before the real section. */
function sectionStarts(lines: Line[], kind: SectionKind): number[] {
  return lines.flatMap((l, i) => (sectionOf(l)?.kind === kind ? [i] : []))
}

/* ------------------------------------------------------------------
   Items (objectives, equipment)
------------------------------------------------------------------- */

/** Collapses whitespace and shortens at a word. List items lose trailing punctuation; prose keeps it. */
function clip(text: string, max: number, prose = false): string {
  const t = text.replace(/\s+/g, ' ').replace(prose ? /\s+$/ : /[\s.;,:]+$/, '').trim()
  if (t.length <= max) return t
  const cut = t.slice(0, max)
  const sp = cut.lastIndexOf(' ')
  return `${cut.slice(0, sp > max * 0.6 ? sp : max).replace(/[\s,;:]+$/, '')}…`
}

function sentences(text: string): string[] {
  return text
    .replace(/\s+/g, ' ')
    .split(/(?<=[.;!?])\s+(?=[A-Z(])/)
    .map((s) => s.trim())
    .filter(Boolean)
}

function itemsFrom(body: Line[], max: number, maxLen: number): string[] {
  const items: string[] = []
  if (body.some((l) => l.listed)) {
    let started = false
    for (const l of body) {
      if (l.listed) {
        items.push(l.text.replace(LIST_MARK, ''))
        started = true
      } else if (started) {
        // A wrapped line continues the item; a new sentence after a finished item ends the list.
        const prev = items[items.length - 1]
        if (/[.;:!?]$/.test(prev) && !/^[a-z(]/.test(l.text)) break
        items[items.length - 1] = `${prev} ${l.text}`
      }
    }
  } else {
    const avg = body.reduce((n, l) => n + l.text.length, 0) / Math.max(1, body.length)
    items.push(...(avg <= 48 ? body.map((l) => l.text) : sentences(body.map((l) => l.text).join(' '))))
  }
  const seen = new Set<string>()
  return items
    .map((i) => clip(i, maxLen))
    .filter((i) => i.length >= 3 && !seen.has(i.toLowerCase()) && seen.add(i.toLowerCase()))
    .slice(0, max)
}

function listSection(lines: Line[], kind: SectionKind, max: number, maxLen: number): string[] {
  for (const at of sectionStarts(lines, kind)) {
    const items = itemsFrom(sectionBody(lines, at), max, maxLen)
    if (items.length) return items
  }
  return []
}

/* ------------------------------------------------------------------
   Steps
------------------------------------------------------------------- */

const NUMBERED = /^(\d{1,2}(?:\.\d{1,2}){0,2})[.)]?\s+(\S.*)$/
const STEP_WORD = /^(step|part|task|exercise)\s+(\d{1,2}|[A-H])\s*[:.)–—-]\s*(\S.*)$/i
// "5 V across R1" is a sentence fragment, not section 5.
const UNIT_START = /^(?:[kKMmµu]?(?:V|A|Ω|Hz|F|H|W|s)\b|(?:ohms?|volts?|amps?|mA|kΩ|MΩ|%|°))/

interface Candidate {
  ref: string
  depth: number
  text: string
  kind: 'numbered' | 'word' | 'heading' | 'listed'
}

/** `plainSteps`: a "1. 2. 3." list under a Procedure heading, so the numbers are steps, not manual sections. */
function stepLabel(c: Candidate, plainSteps: boolean): string {
  const text = clip(c.text, 64)
  if (c.kind === 'numbered') return `${text} (${plainSteps ? `step ${c.ref}` : `§${c.ref}`})`
  if (c.kind === 'word') return `${text} (${c.ref})`
  return text
}

function stepsFrom(lines: Line[]): string[] {
  const numbered: Candidate[] = []
  const words: Candidate[] = []
  const headings: Candidate[] = []
  const listed: Candidate[] = []
  let current: SectionKind | null = null
  let sectionNum: number | null = null
  let sawProcedure = false

  for (const l of lines) {
    const sec = sectionOf(l)
    if (sec) {
      current = sec.kind
      sectionNum = leadingNumber(l.text)
      if (sec.kind === 'procedure') sawProcedure = true
      continue
    }
    // A topic section named after what you measure ("10 Measuring DC voltage") holds steps too.
    const top = topLevelNumber(l)
    if (top !== null && sectionNum !== null && top > sectionNum) {
      current = null
      sectionNum = top
    } else if (l.heading && l.heading <= 2) {
      current = null
    }
    if (current && current !== 'procedure') continue
    const n = l.text.match(NUMBERED)
    if (n && /^[A-Z("“]/.test(n[2]) && !UNIT_START.test(n[2]) && Number(n[1].split('.')[0]) <= 40) {
      numbered.push({ ref: n[1], depth: n[1].split('.').length, text: n[2], kind: 'numbered' })
      continue
    }
    const w = l.text.match(STEP_WORD)
    if (w) {
      words.push({ ref: `${w[1].toLowerCase()} ${w[2]}`, depth: 1, text: w[3], kind: 'word' })
      continue
    }
    if (l.heading) headings.push({ ref: '', depth: l.heading, text: l.text, kind: 'heading' })
    else if (l.listed && current === 'procedure') listed.push({ ref: '', depth: 1, text: l.text.replace(LIST_MARK, ''), kind: 'listed' })
  }

  // The same heading often appears twice (table of contents, then the body): keep the first.
  const byRef = new Map<string, Candidate>()
  for (const c of numbered) if (!byRef.has(c.ref)) byRef.set(c.ref, c)
  const unique = [...byRef.values()]

  let picked: Candidate[] = []
  let plainSteps = false
  const deep = unique.filter((c) => c.depth === 2)
  if (deep.length >= 2) {
    // Subsections (10.1, 10.2, ...) are the steps, plus any later top-level section without them (a bonus part).
    const firstDeep = unique.indexOf(deep[0])
    picked = unique.filter((c, i) => c.depth === 2 || (c.depth === 1 && i > firstDeep && !unique.some((d) => d.depth === 2 && d.ref.startsWith(`${c.ref}.`))))
  } else if (unique.filter((c) => c.depth === 1).length >= 2) {
    picked = unique.filter((c) => c.depth === 1)
    plainSteps = sawProcedure
  } else if (words.length >= 2) {
    picked = words
  } else if (headings.length >= 2) {
    const level = Math.max(...headings.map((h) => h.depth))
    picked = headings.filter((h) => h.depth === level)
  } else if (listed.length >= 2) {
    picked = listed
  }
  const seen = new Set<string>()
  return picked
    .map((c) => stepLabel(c, plainSteps))
    .filter((s) => !seen.has(s.toLowerCase()) && seen.add(s.toLowerCase()))
    .slice(0, 24)
}

/* ------------------------------------------------------------------
   Title
------------------------------------------------------------------- */

const LAB_WORD = /^(.{0,24}?)\b(?:lab(?:oratory)?|experiment|exercise|activity)\s*(?:#|no\.?\s*|number\s*)?(\d{1,2}[a-z]?)\b\s*[:.\-–—·|,]?\s*(.*)$/i
/** What may precede "Lab 3" on a title line: a course code or capitalized words, never prose ("In this lab 2 ..."). */
const TITLE_PREFIX = /^(?:[A-Z0-9][\w.&]*[\s:–—·|,.-]*)*$/
const COURSE_CODE = /\b[A-Z]{2,4}\s?\d{3,5}[A-Z]?\b/g
const SMALL_WORDS = new Set(['a', 'an', 'and', 'as', 'at', 'by', 'for', 'in', 'of', 'on', 'or', 'the', 'to', 'vs', 'with'])
const ACRONYMS = new Set(['ac', 'dc', 'rc', 'rl', 'lc', 'rlc', 'led', 'leds', 'ldr', 'kvl', 'kcl', 'bjt', 'fet', 'mosfet', 'cmos', 'ttl', 'dmm', 'psu', 'adc', 'dac', 'pwm', 'rms', 'ic', 'i-v', 'emf'])

function titleCase(text: string): string {
  return text
    .toLowerCase()
    .split(' ')
    .map((w, i) => (ACRONYMS.has(w) ? w.toUpperCase() : i > 0 && SMALL_WORDS.has(w) ? w : w.charAt(0).toUpperCase() + w.slice(1)))
    .join(' ')
}

function cleanTitle(raw: string): string {
  let t = raw.replace(COURSE_CODE, ' ').replace(/\s+/g, ' ').replace(/^[\s:.\-–—·|,]+|[\s:.\-–—·|,]+$/g, '').trim()
  if (/[a-z]/i.test(t) && t === t.toUpperCase() && t.replace(/[^A-Z]/g, '').length >= 4) t = titleCase(t)
  return t.length > 70 ? clip(t, 70) : t
}

function looksLikeTitle(text: string): boolean {
  return text.length >= 3 && text.length <= 70 && /[a-z]/i.test(text) && !/[.;]$/.test(text) && text.split(' ').length <= 10 && !NUMBERED.test(text)
}

function labTitleFrom(text: string, next?: string): string | undefined {
  if (text.length > 90) return undefined
  const m = text.match(LAB_WORD)
  if (!m || !TITLE_PREFIX.test(m[1])) return undefined
  const rest = m[3].trim()
  // "Lab 2 resistors are used." reads as a sentence, so the line is prose, not a title.
  if (rest && (/\b(?:is|are|was|will|you|we|this)\b/i.test(rest) || /[.;]$/.test(rest))) return undefined
  let name = cleanTitle(rest)
  if (!name && next && looksLikeTitle(next) && !sectionOf({ text: next, heading: 0, listed: false })) name = cleanTitle(next)
  return name ? `Lab ${m[2]} · ${name}` : `Lab ${m[2]}`
}

/** "ECE20007_Lab3_OpAmps_rev2.pdf" -> "Lab 3 · Op Amps" */
export function titleFromFileName(fileName: string): string | undefined {
  const tokens = fileName
    .replace(/\.[a-z0-9]{1,5}$/i, '')
    .split(/[\s_+]+|(?<=[a-z0-9])-(?=[a-z0-9])/i)
    .filter((t) => t && !/^(?:rev\.?\d*|v\d+(?:\.\d+)*|r\d+|final|draft|copy|manual|handout|instructions?|spring|fall|summer|winter|sp|fa|su|f\d{2}|s\d{2}|\d{4}(?:-\d{2}){0,2}|\d{6,8})$/i.test(t))
    .map((t) => t.replace(/^[A-Z]{2,4}\d{3,5}[A-Z]?$/i, ''))
    .filter(Boolean)
  let spaced = tokens
    .join(' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/([a-zA-Z])(\d)/g, '$1 $2')
    .replace(/\s+/g, ' ')
    .trim()
  if (spaced.length < 3) return undefined
  if (spaced === spaced.toLowerCase()) spaced = titleCase(spaced)
  return labTitleFrom(spaced) ?? cleanTitle(spaced)
}

function titleFrom(lines: Line[], fileName: string): string | undefined {
  for (let i = 0; i < Math.min(lines.length, 40); i++) {
    const t = labTitleFrom(lines[i].text, lines[i + 1]?.text)
    if (t) return t
  }
  return titleFromFileName(fileName) ?? lines.slice(0, 5).find((l) => looksLikeTitle(l.text) && !sectionOf(l))?.text
}

/* ------------------------------------------------------------------
   Summary and concepts
------------------------------------------------------------------- */

/** The first sentences of some prose, up to about 260 characters, or undefined if it is too short to summarize. */
function leadSentences(body: Line[]): string | undefined {
  let out = ''
  for (const s of sentences(body.map((l) => l.text).join(' '))) {
    if (out && out.length + s.length > 260) break
    out = out ? `${out} ${s}` : s
  }
  return out.length >= 40 ? clip(out, 300, true) : undefined
}

function summaryFrom(lines: Line[]): string | undefined {
  for (const at of sectionStarts(lines, 'summary')) {
    const found = leadSentences(sectionBody(lines, at).filter((l) => !l.listed))
    if (found) return found
  }
  // No "Introduction"/"Overview" heading: use the prose under the title, before the first section.
  // Only in a manual that has sections, so unstructured notes still leave the summary empty.
  const firstSection = lines.findIndex((l, i) => i > 0 && (sectionOf(l) !== null || l.heading > 0))
  if (firstSection < 0) return undefined
  return leadSentences(lines.slice(0, firstSection).filter((l) => !l.heading && !l.listed && !looksLikeTitle(l.text) && /[.!?]$/.test(l.text)))
}

/** Concepts an ECE fundamentals manual typically leans on, with how often one must appear to count. */
const CONCEPTS: Array<[string, RegExp, number]> = [
  ["Ohm's law", /ohm[’']?s law/gi, 1],
  ['KVL', /\bKVL\b|kirchhoff[’']?s voltage law/gi, 1],
  ['KCL', /\bKCL\b|kirchhoff[’']?s current law/gi, 1],
  ['Voltage divider', /voltage divider/gi, 1],
  ['Current divider', /current divider/gi, 1],
  ['Thevenin equivalent', /th[eé]venin/gi, 1],
  ['Norton equivalent', /\bnorton\b/gi, 1],
  ['Superposition', /superposition/gi, 1],
  ['Maximum power transfer', /maximum power transfer/gi, 1],
  ['Series vs. parallel', /\bseries\b|\bparallel\b/gi, 3],
  ['Loading', /loading effect|\bloading\b/gi, 2],
  ['Current limiting', /current limit/gi, 1],
  ['Resistor tolerance', /tolerance/gi, 2],
  ['Percent error', /percent(?:age)? error|% ?error/gi, 1],
  ['Power P = I·V', /power dissipat|\bP\s*=\s*(?:I\s*[·*]?\s*V|V\s*[·*]?\s*I|I\^?2)/gi, 1],
  ['RC time constant', /time constant|\bRC circuit/gi, 1],
  ['Capacitors', /capacitor|capacitance/gi, 2],
  ['Inductors', /inductor|inductance/gi, 2],
  ['Op-amp feedback', /op[- ]?amps?\b|operational amplifier/gi, 1],
  ['Diodes', /\bdiodes?\b/gi, 2],
  ['Transistors', /transistor|\bBJT\b|MOSFET/gi, 2],
  ['Frequency response', /frequency response|bode plot|cutoff frequency/gi, 1],
  ['Filters', /low[- ]pass|high[- ]pass|band[- ]pass/gi, 1],
  ['Resonance', /resonan/gi, 1],
  ['Impedance', /impedance/gi, 2],
  ['Phasors', /phasor/gi, 1],
  ['RMS values', /\bRMS\b/gi, 2],
  ['Oscilloscope measurement', /oscilloscope/gi, 2],
  ['Function generator', /function generator/gi, 2],
  ['Logic gates', /logic gates?|\bNAND\b|\bNOR\b/gi, 1],
]

function conceptsFrom(text: string): string[] {
  return CONCEPTS.map(([name, re, min], order) => ({ name, order, n: text.match(re)?.length ?? 0, min }))
    .filter((c) => c.n >= c.min)
    .sort((a, b) => b.n - a.n || a.order - b.order)
    .slice(0, 6)
    .map((c) => c.name)
}

/* ------------------------------------------------------------------
   Entry point
------------------------------------------------------------------- */

export function outlineFromManual(text: string, fileName: string): ManualOutline {
  const lines = toLines(text)
  return {
    label: titleFrom(lines, fileName),
    summary: summaryFrom(lines),
    steps: stepsFrom(lines),
    objectives: listSection(lines, 'objectives', 6, 160),
    equipment: listSection(lines, 'equipment', 12, 80),
    keyConcepts: conceptsFrom(text),
  }
}

/** True when the outline found more than a name to go on. */
export function outlineFoundContent(o: ManualOutline): boolean {
  return Boolean(o.summary) || o.steps.length >= 2 || o.objectives.length > 0 || o.equipment.length > 0
}

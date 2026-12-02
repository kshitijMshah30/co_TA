/**
 * The student tools a TA can switch on per course, and suggestions read from the course's labs:
 * a manual that mentions resistor values suggests the resistor tool, one built on a breadboard
 * suggests the bench photo, and so on. Pure, so the rules are tested in courses/__tests__.
 */
import type { LabModule } from '../data/labCatalog'
import type { ToolId, ToolSettings } from './types'

export interface ToolInfo {
  id: ToolId
  label: string
  /** What the student gets, in the TA's words. */
  description: string
  /** Lab text that makes this tool worth suggesting. */
  hints: RegExp
}

export const TOOLS: ToolInfo[] = [
  {
    id: 'benchPhoto',
    label: 'Bench photo',
    description: 'Students pin a photo of their board; the TA marks parts and things to check. Adds the “Look at my board” prompt.',
    hints: /breadboard|protoboard|wiring|wire up|circuit board|\bpcb\b|solder|jumper/i,
  },
  {
    id: 'measurements',
    label: 'Measurements tray',
    description: 'Students log readings (5.02 V, 0 mA, …) that go with every question, so the TA reasons from their numbers.',
    hints: /multimeter|\bdmm\b|oscilloscope|voltmeter|ammeter|\bmeasur|\breading/i,
  },
  {
    id: 'resistor',
    label: 'Resistor color codes',
    description: 'A tab that turns color bands into ohms and back.',
    hints: /resistor|color code|colour code|\d\s?k?Ω|\bohms?\b|potentiometer/i,
  },
  {
    id: 'capInductor',
    label: 'Capacitor & inductor codes',
    description: 'A tab that reads capacitor codes (104 = 100 nF) and inductor bands or codes, and turns a value back into its code.',
    hints: /capacitor|inductor|\bcoil\b|\bchoke\b|\d\s?[pnuµμ]F\b|\d\s?[nuµμm]H\b|\bRC\b|\bRL\b|\bRLC\b/i,
  },
  {
    id: 'board',
    label: 'Microcontroller pinout',
    description: 'A tab with this course’s board: a pinout students can search, and what to know before wiring. Pick or upload the board below.',
    hints: /esp32|esp8266|stm32|nucleo|arduino|raspberry pi pico|\bpico\b|microcontroller|\bmcu\b|\bgpio\b|dev ?board|teensy|atmega|\bpic\d/i,
  },
  {
    id: 'memory',
    label: 'Memory across sessions',
    description: 'Students can let the TA see short summaries of their earlier sessions in this course.',
    // Useful in any course; never suggested from a manual.
    hints: /$^/,
  },
]

export const ALL_TOOLS_ON: ToolSettings = { benchPhoto: true, measurements: true, resistor: true, capInductor: true, board: true, memory: true }

/** A new course starts with the tools that make sense anywhere; the TA adds the rest. */
export const NEW_COURSE_TOOLS: ToolSettings = { benchPhoto: false, measurements: true, resistor: false, capInductor: false, board: false, memory: true }

export interface ToolSuggestion {
  id: ToolId
  /** "Lab 1 · Ohm’s Law mentions “220 Ω and 1 kΩ resistors”" */
  reason: string
}

/** Every piece of lab text a manual can fill in, labelled for the reason line. */
function labText(lab: LabModule): string[] {
  return [lab.label, lab.summary, ...lab.objectives, ...lab.keyConcepts, ...lab.steps.map((s) => s.label), ...(lab.stations[0]?.equipment ?? [])]
}

const clip = (s: string, max = 60) => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s)

/** Tools the labs call for that are still off, each with the first line that called for it. */
export function suggestTools(labs: LabModule[], current: ToolSettings): ToolSuggestion[] {
  const out: ToolSuggestion[] = []
  for (const tool of TOOLS) {
    if (current[tool.id]) continue
    for (const lab of labs) {
      const hit = labText(lab).find((t) => tool.hints.test(t))
      if (hit) {
        out.push({ id: tool.id, reason: `${clip(lab.label, 40)} mentions “${clip(hit)}”` })
        break
      }
    }
  }
  return out
}

/** Fills in tools a stored profile is missing (it was saved before the tool existed) with the new-course default. */
export function withAllTools(partial: Partial<Record<string, unknown>> | undefined): ToolSettings {
  const out = { ...NEW_COURSE_TOOLS }
  for (const t of TOOLS) {
    const v = partial?.[t.id]
    if (typeof v === 'boolean') out[t.id] = v
  }
  return out
}

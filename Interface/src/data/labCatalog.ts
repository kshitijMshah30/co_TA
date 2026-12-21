/**
 * Lab catalog for the prototype ("one lab + one student"), built from the ECE 20007 manuals.
 * The Intelligence team will eventually serve this from their vector DB; the shape is kept
 * deliberately flat so it can be swapped for a fetch without UI changes.
 *
 * TAs add courses and upload labs (TA workspace -> Course setup). Those live in
 * store/useCourseStore.ts, which keeps this module in sync through `setCourseProfiles`, so every
 * lookup below sees built-in and uploaded labs alike. See docs/COURSES.md.
 */
import type { CourseProfile } from '../courses/types'

export interface Station {
  id: string
  label: string
  equipment: string[]
}

/** One procedure step. `id` is what travels as `lab_step`; keep it stable once the Intelligence team indexes on it. */
export interface LabStep {
  id: string
  label: string
}

export interface LabModule {
  id: string
  label: string
  /** Knowledge-base key on the Intelligence side ("lab_1" style, per their flow doc). */
  intelligenceLabId: string
  summary: string
  objectives: string[]
  keyConcepts: string[]
  /** Procedure steps the student can point at; sent as `lab_step` when chosen. */
  steps: LabStep[]
  stations: Station[]
  /** Uploaded labs: questions offered on an empty chat (the AI suggests them from the manual; the TA edits them). */
  starterQuestions?: string[]
  /** Only on labs a TA uploaded; labs that ship with the app leave it out. */
  upload?: LabUpload
}

/** The manual a student attached to an uploaded lab. The file itself is in IndexedDB (lib/labFiles.ts). */
export interface ManualInfo {
  name: string
  type: string
  size: number
  pages?: number
}

export interface LabUpload {
  courseId: string
  createdAt: number
  updatedAt: number
  manual?: ManualInfo
}

export interface Course {
  id: string
  code: string
  title: string
  modules: LabModule[]
}

/**
 * Bench hardware as the manuals describe it. Instrument models are left generic on purpose:
 * the manuals only say "lab-grade DC power supply" and "DMM", and guessing a model would make
 * the TA give button-level advice for the wrong front panel.
 */
export const BENCH_BASE = ['Multi-output DC power supply (current limit)', 'Digital multimeter (DMM)', 'Breadboard + jumper kit']

/** Benches 01-04, each with the same equipment. */
export function benchStations(equipment: string[]): Station[] {
  return ['01', '02', '03', '04'].map((n) => ({ id: `bench-${n}`, label: `Bench ${n}`, equipment: [...equipment] }))
}

function benches(kit: string[]): Station[] {
  return benchStations([...BENCH_BASE, ...kit])
}

/**
 * Transcribed from the ECE 20007 manuals (Ben Manning; Lab 1 rev. 2026-06-15, Lab 2 rev. 2024-08-12).
 * Step labels end with the manual section so a student can match them to the page in front of them.
 */
export const COURSES: Course[] = [
  {
    id: 'ece20007',
    code: 'ECE 20007',
    title: 'Electrical Engineering Fundamentals I Lab',
    modules: [
      {
        id: 'lab01-ohms-law',
        intelligenceLabId: 'lab_1',
        label: 'Lab 1 · Ohm’s Law and Basic Measurement Equipment',
        summary:
          'Check the DMM against the DC supply, use the supply’s current limit, and verify Ohm’s law by sweeping a 1 kΩ resistor from 0 to 5 V and fitting the I-V curve.',
        objectives: [
          'Compare set and measured supply voltages and quantify the DMM’s error',
          'Combine supply outputs for 35 V and set a precise 5.125 V',
          'Predict and observe the supply’s current limit with a 220 Ω load',
          'Plot an I-V curve for a 1 kΩ resistor and compare the fit, the DMM, and the tolerance band',
        ],
        keyConcepts: ["Ohm's law", 'Ammeter in series, voltmeter in parallel', 'Current limiting', 'Percent error', 'Resistor tolerance', 'Power P = I·V'],
        steps: [
          { id: 'dc_voltage_accuracy', label: 'Set vs. measured DC voltage (§10.1)' },
          { id: 'combine_outputs_35v', label: 'Get 35 V out of the supply (§10.2)' },
          { id: 'precise_5v125', label: 'Set 5.125 V, supply vs. DMM (§10.3–10.4)' },
          { id: 'current_limit_220', label: '5 V, 15 mA limit, 220 Ω load (§10.5–10.7)' },
          { id: 'min_load_resistance', label: 'Minimum resistance for the limit (§10.8)' },
          { id: 'ohms_law_sweep', label: 'Sweep 0–5 V across 1 kΩ (§11.1–11.3)' },
          { id: 'iv_curve_fit', label: 'Plot the I-V curve and fit a line (§11.4)' },
          { id: 'resistance_tolerance', label: 'DMM resistance vs. tolerance band (§11.5–11.6)' },
          { id: 'bonus_rheostat', label: 'Bonus: potentiometer as a rheostat (§12)' },
          { id: 'bonus_pot_divider', label: 'Bonus: potentiometer as a divider (§13)' },
        ],
        stations: benches(['220 Ω and 1 kΩ resistors', '10 kΩ potentiometer', 'Lamp']),
      },
      {
        id: 'lab02-kirchhoff-dividers',
        intelligenceLabId: 'lab_2',
        label: 'Lab 2 · Kirchhoff’s Laws and Voltage Dividers',
        summary:
          'Use a 10 kΩ potentiometer as a voltage divider, measure how loads pull its output down, then build an LDR divider that drives a relay like a street light.',
        objectives: [
          'Set a potentiometer divider to 3.3 V, 1.5 V and 2.5 V from a 5 V supply',
          'Measure loading on the 2.5 V divider from 100 kΩ down to a short',
          'Choose a resistor pair for an LDR so the divider crosses 3.3 V in the dark',
          'Drive the relay board from the divider and find its turn-on and turn-off voltages',
        ],
        keyConcepts: ['KCL', 'KVL', 'Voltage divider', 'Loading', 'Short-circuit current', 'Light dependent resistor', 'Relay'],
        steps: [
          { id: 'prelab_pot_divider', label: 'Prelab: potentiometer divider math (§7)' },
          { id: 'prelab_ldr_placement', label: 'Prelab: LDR as R1 or R2? (§8)' },
          { id: 'check_supply_pot', label: 'Check 5 V supply and pot resistance (§9.1–9.2)' },
          { id: 'set_divider_outputs', label: 'Set 3.3 / 1.5 / 2.5 V outputs (§9.3)' },
          { id: 'divider_loading', label: 'Load the 2.5 V divider (§9.4)' },
          { id: 'ldr_resistance', label: 'Measure LDR dark / normal / bright (§10.1)' },
          { id: 'ldr_divider', label: 'Build and test the LDR divider (§10.2–10.4)' },
          { id: 'relay_test', label: 'Test the relay board (§11.1)' },
          { id: 'relay_streetlight', label: 'Build the street-light circuit (§11.2–11.3)' },
          { id: 'relay_thresholds', label: 'Relay turn-on / turn-off voltages (§11.4)' },
          { id: 'bonus_control_circuit', label: 'Bonus: your own divider control circuit (§12)' },
        ],
        stations: benches(['10 kΩ potentiometer', 'Load resistors (100 kΩ, 4.7 kΩ, 10 Ω)', 'Light dependent resistor (LDR)', 'Relay breakout board', 'Lamp']),
      },
      {
        // The Intelligence team's guardrail pilot: the only lab whose manual chunks are tagged
        // (graded questions are hint-only; see Intelligence/README.md).
        id: 'lab05-rc-debounce',
        intelligenceLabId: 'lab_5',
        label: 'Lab 5 · Capacitors, RC Circuits and De-bouncing a Switch',
        summary:
          'Pick R and C for a target charge time, watch an RC circuit charge on the oscilloscope, compare the capacitor and resistor voltages, then de-bounce a push-button switch.',
        objectives: [
          'Choose R and C so the circuit charges in a given time, and simulate it',
          'Set up the oscilloscope to capture a slow RC charging curve',
          'Measure the charging curve with cursors and compare capacitor and resistor voltages',
          'Explain switch bounce and how an RC circuit with a pull-up or pull-down removes it',
        ],
        keyConcepts: ['Time constant τ = RC', 'Capacitor charging', 'About 5τ to charge', 'Oscilloscope roll mode and cursors', 'Switch bounce', 'Pull-up / pull-down resistor'],
        steps: [
          { id: 'prelab_rc_values', label: 'Pre-lab: choose R and C for the charge time (§9.1)' },
          { id: 'prelab_rc_simulation', label: 'Pre-lab: simulate the RC circuit (§9.2)' },
          { id: 'prelab_scope', label: 'Pre-lab: oscilloscope logistics (§10)' },
          { id: 'inlab_setup', label: 'In-lab: set up the supply and RC circuit (§11.1–11.3)' },
          { id: 'inlab_measure', label: 'In-lab: cursor measurements and your data (§11.4–11.7)' },
          { id: 'inlab_bonus_math', label: 'Bonus: oscilloscope math mode (§11.8)' },
          { id: 'debounce_switch', label: 'Lab task: de-bouncing a switch (§12)' },
        ],
        stations: benches(['Oscilloscope', 'Resistors and capacitors', 'Push-button switch']),
      },
    ],
  },
]

export const DEFAULT_CONTEXT = {
  courseId: COURSES[0].id,
  labModuleId: COURSES[0].modules[0].id,
  stationId: COURSES[0].modules[0].stations[0].id,
  labStep: '',
}

const BUILT_IN_MODULES = new Map(COURSES.map((c) => [c.id, c.modules]))

export function isBuiltInModule(mod: LabModule): boolean {
  return [...BUILT_IN_MODULES.values()].some((mods) => mods.includes(mod))
}

/** A course with no labs yet still needs something to pick, so students can ask general questions. */
export function generalModule(courseId: string): LabModule {
  return {
    id: `${courseId}-general`,
    label: 'General lab help',
    intelligenceLabId: 'general',
    summary: '',
    objectives: [],
    keyConcepts: [],
    steps: [],
    stations: benchStations([]),
  }
}

/** Every course profile, each with its built-in labs first and then the ones its TA uploaded. */
let catalog: Course[] = COURSES

export function setCourseProfiles(profiles: CourseProfile[]) {
  const next = profiles.map((p): Course => {
    const modules = [...(BUILT_IN_MODULES.get(p.id) ?? []), ...p.labs]
    return { id: p.id, code: p.code, title: p.title, modules: modules.length ? modules : [generalModule(p.id)] }
  })
  catalog = next.length ? next : COURSES
}

/**
 * The signed-in student's courses (each joined with a class password), in the order they joined.
 * While set, contexts resolve into one of them. null = nobody signed in (the demo shows every course).
 */
let studentCourseIds: string[] | null = null

export function setStudentCourses(courseIds: string[] | null) {
  studentCourseIds = courseIds
}

/** The courses the signed-in student joined, or null when nobody is signed in. */
export function getStudentCourseIds(): string[] | null {
  return studentCourseIds
}

/** Every course (TA side, and the demo with sign-in off). */
export function getCourses(): Course[] {
  return catalog
}

/**
 * The courses a student may pick: the ones they joined once signed in. Joined courses a TA has
 * since deleted drop out; with none left (or none joined, e.g. a first Purdue sign-in) the student
 * gets the default course, the first one.
 */
export function getStudentCourses(): Course[] {
  if (!studentCourseIds) return catalog
  const own = studentCourseIds.map((id) => catalog.find((c) => c.id === id)).filter((c): c is Course => c !== undefined)
  return own.length ? own : catalog.slice(0, 1)
}

export function findCourse(courseId: string): Course | undefined {
  return catalog.find((c) => c.id === courseId)
}

export function findModule(courseId: string, labModuleId: string): LabModule | undefined {
  return findCourse(courseId)?.modules.find((m) => m.id === labModuleId)
}

export function findStep(courseId: string, labModuleId: string, stepId: string): LabStep | undefined {
  return findModule(courseId, labModuleId)?.steps.find((s) => s.id === stepId)
}

export function findStation(courseId: string, labModuleId: string, stationId: string): Station | undefined {
  return findModule(courseId, labModuleId)?.stations.find((s) => s.id === stationId)
}

/**
 * Repair a context that may point at labs that no longer exist (e.g. restored from localStorage
 * after the catalog changed). Keeps every part that is still valid and falls back per level.
 */
export function resolveContext(ctx: Partial<typeof DEFAULT_CONTEXT>): typeof DEFAULT_CONTEXT {
  const allowed = getStudentCourses()
  const course = allowed.find((c) => c.id === ctx.courseId) ?? allowed[0] ?? catalog[0]
  const mod = course.modules.find((m) => m.id === ctx.labModuleId) ?? course.modules[0]
  const station = mod.stations.find((s) => s.id === ctx.stationId) ?? mod.stations[0]
  const labStep = mod.steps.some((s) => s.id === ctx.labStep) ? (ctx.labStep as string) : ''
  return { courseId: course.id, labModuleId: mod.id, stationId: station.id, labStep }
}

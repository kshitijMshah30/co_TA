/**
 * The end-of-lab summary a TA gets from a lab session: how many students asked, the questions the
 * class asked most (similar wordings grouped together), which steps they got stuck on, safety
 * warnings and hand-offs to a person, and when the room was busiest. Pure, so it is tested in
 * sessions/__tests__ and runs the same on stored or server sessions.
 */
import { closedAt, type LabSession, type SessionEvent } from './types'

export interface QuestionGroup {
  /** The wording that best stands for the group (the one most like the others). */
  label: string
  /** Times it was asked. */
  count: number
  /** Different students who asked it. */
  students: number
  /** Up to three other wordings, so the TA sees how students phrased it. */
  examples: string[]
  /** Step most of these were asked on, or ''. */
  labStep: string
  /** At least one of these got a safety warning. */
  safety: boolean
}

export interface StepCount {
  /** '' = the student hadn't picked a step. */
  labStep: string
  label: string
  count: number
}

export interface TimeBucket {
  start: number
  count: number
}

export interface SessionSummary {
  participants: number
  questions: number
  /** Questions asked on a different lab than the session's (students who picked the wrong lab, or ran ahead). */
  otherLabQuestions: number
  topQuestions: QuestionGroup[]
  steps: StepCount[]
  safetyWarnings: number
  /** Turns where the AI said a person should step in. */
  handoffs: number
  /** Each student's latest answer to "did this help you solve it?". */
  solved: number
  notSolved: number
  timeline: TimeBucket[]
  busiest: TimeBucket | null
  firstQuestionAt: number | null
  lastQuestionAt: number | null
}

export interface SummaryOptions {
  /** Step id -> label for the session's lab. */
  stepLabel?: (labStep: string) => string | undefined
  /** Step ids in procedure order, so the step list reads like the manual. */
  stepOrder?: string[]
  maxGroups?: number
  bucketMinutes?: number
  now?: number
}

const STOPWORDS = new Set(
  `a an and are as at be been but by can could do does doing did for from get got had has have how i i'm im if in into is it its it's just
  me my no not of on or our should so some than that the their them then there these they this to too up us was we were what when where
  which while who why will with would you your yes ok okay please help hi hey still also any keep anyone know think`.split(/\s+/),
)

/** Lowercase words with stopwords and common endings dropped; numbers and units stay ("0 mA" matters). */
export function questionTokens(text: string): Set<string> {
  const out = new Set<string>()
  for (const raw of text.toLowerCase().replace(/[’']/g, "'").split(/[^a-z0-9.'µΩ]+/)) {
    const w = raw.replace(/^'+|'+$/g, '').replace(/\.+$/, '')
    if (!w || STOPWORDS.has(w)) continue
    out.add(w.length > 4 ? w.replace(/(ing|ed|es|s)$/, '') : w)
  }
  return out
}

function similarity(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0
  let shared = 0
  for (const t of a) if (b.has(t)) shared++
  const jaccard = shared / (a.size + b.size - shared)
  // A short question inside a longer one ("dmm reads 0 mA" in "the DMM reads 0 mA on the 1k resistor").
  const overlap = Math.min(a.size, b.size) >= 3 ? shared / Math.min(a.size, b.size) : 0
  return Math.max(jaccard, overlap * 0.8)
}

const SAME_QUESTION = 0.45

interface Asked {
  text: string
  tokens: Set<string>
  participant: string
  labStep: string
  safety: boolean
}

/** Greedy grouping: each question joins the group whose first wording it is most like, if close enough. */
export function groupQuestions(asked: Asked[], max = 8): QuestionGroup[] {
  const groups: Asked[][] = []
  for (const q of asked) {
    let best: Asked[] | null = null
    let bestScore = 0
    for (const g of groups) {
      const score = q.text.toLowerCase().trim() === g[0].text.toLowerCase().trim() ? 1 : similarity(q.tokens, g[0].tokens)
      if (score > bestScore) {
        best = g
        bestScore = score
      }
    }
    if (best && bestScore >= SAME_QUESTION) best.push(q)
    else groups.push([q])
  }

  const mostCommon = (xs: string[]) => {
    const n = new Map<string, number>()
    for (const x of xs) n.set(x, (n.get(x) ?? 0) + 1)
    return [...n.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? ''
  }

  return groups
    .map((g): QuestionGroup => {
      // The wording most like all the others; ties go to the shorter one. Only the first 50 are
      // compared, so a question asked a thousand times doesn't cost a million comparisons.
      const sample = g.slice(0, 50)
      const scores = new Map(sample.map((q) => [q, sample.reduce((sum, o) => sum + (o === q ? 0 : similarity(q.tokens, o.tokens)), 0)]))
      const label = [...sample].sort((a, b) => scores.get(b)! - scores.get(a)! || a.text.length - b.text.length)[0]
      const seen = new Set([label.text.toLowerCase().trim()])
      const examples: string[] = []
      for (const q of g) {
        const k = q.text.toLowerCase().trim()
        if (seen.has(k) || examples.length >= 3) continue
        seen.add(k)
        examples.push(q.text)
      }
      return {
        label: label.text,
        count: g.length,
        students: new Set(g.map((q) => q.participant)).size,
        examples,
        labStep: mostCommon(g.map((q) => q.labStep).filter(Boolean)),
        safety: g.some((q) => q.safety),
      }
    })
    .sort((a, b) => b.count - a.count || b.students - a.students)
    .slice(0, max)
}

export function summarizeSession(session: LabSession, events: SessionEvent[], options: SummaryOptions = {}): SessionSummary {
  const { stepLabel = () => undefined, stepOrder = [], maxGroups = 8, bucketMinutes = 10, now = Date.now() } = options
  const sorted = [...events].sort((a, b) => a.at - b.at)
  const questions = sorted.filter((e) => e.kind === 'question' && e.question?.trim())
  const onLab = questions.filter((e) => e.labModuleId === session.labModuleId)

  const asked: Asked[] = onLab.map((e) => ({
    text: e.question!.trim(),
    tokens: questionTokens(e.question!),
    participant: e.participant,
    labStep: e.labStep,
    safety: e.responseType === 'safety_warning' || e.safetyLevel === 'danger',
  }))

  // Steps in manual order, then any the summary doesn't know (a renamed lab), then "no step picked".
  const perStep = new Map<string, number>()
  for (const e of onLab) perStep.set(e.labStep, (perStep.get(e.labStep) ?? 0) + 1)
  const stepIds = [...stepOrder.filter((s) => perStep.has(s)), ...[...perStep.keys()].filter((s) => s && !stepOrder.includes(s))]
  if (perStep.has('')) stepIds.push('')
  const steps = stepIds.map((id) => ({ labStep: id, label: id ? (stepLabel(id) ?? id) : 'No step picked', count: perStep.get(id) ?? 0 }))

  // Each student's last answer counts once.
  const lastAnswer = new Map<string, 'solved' | 'not_solved'>()
  for (const e of sorted) if (e.kind === 'solved' || e.kind === 'not_solved') lastAnswer.set(e.participant, e.kind)
  const answers = [...lastAnswer.values()]

  // Buckets from the start to the end; while live, only up to now (and at least one bucket).
  const size = bucketMinutes * 60_000
  const over = session.endedAt !== null || now >= session.endsAt
  const lastAt = over ? closedAt(session) : Math.min(closedAt(session), Math.max(now, session.startedAt + size))
  const end = Math.max(lastAt, (questions.at(-1)?.at ?? 0) + 1)
  const timeline: TimeBucket[] = []
  for (let t = session.startedAt; t < end; t += size) timeline.push({ start: t, count: 0 })
  for (const e of questions) {
    const i = Math.floor((e.at - session.startedAt) / size)
    if (timeline[i]) timeline[i].count++
  }
  const busiest = timeline.reduce<TimeBucket | null>((best, b) => (b.count > 0 && (!best || b.count > best.count) ? b : best), null)

  return {
    participants: new Set(sorted.map((e) => e.participant)).size,
    questions: questions.length,
    otherLabQuestions: questions.length - onLab.length,
    topQuestions: groupQuestions(asked, maxGroups),
    steps,
    safetyWarnings: questions.filter((e) => e.responseType === 'safety_warning' || e.safetyLevel === 'danger').length,
    handoffs: questions.filter((e) => e.needsTa || e.responseType === 'escalate_to_ta').length,
    solved: answers.filter((a) => a === 'solved').length,
    notSolved: answers.filter((a) => a === 'not_solved').length,
    timeline,
    busiest,
    firstQuestionAt: questions[0]?.at ?? null,
    lastQuestionAt: questions.at(-1)?.at ?? null,
  }
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

/**
 * A student's question made safe to paste into Discord or Slack: mentions (@everyone, <@123>) can't
 * ping anyone and markdown characters show as typed.
 */
export function pasteSafe(text: string): string {
  return text
    .replace(/\s+/g, ' ')
    .replace(/@/g, '@\u200b')
    .replace(/([\\`*_~|>#[\]])/g, '\\$1')
}

/** Plain-text version for "Copy summary" (pasting into Discord, an email, or the course notes). */
export function summaryText(title: string, session: LabSession, s: SessionSummary, stepLabel: (id: string) => string = (id) => id): string {
  const time = (at: number) => new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  const lines = [
    `${title}: lab session ${new Date(session.startedAt).toLocaleDateString()} ${time(session.startedAt)}-${time(closedAt(session))}`,
    `${plural(s.questions, 'question')} from ${plural(s.participants, 'student')}. Safety warnings: ${s.safetyWarnings}. Hand-offs to a TA: ${s.handoffs}.`,
    '',
    'Most asked:',
    ...s.topQuestions.map((g, i) => `${i + 1}. ${pasteSafe(g.label)} (${g.count}x, ${plural(g.students, 'student')}${g.labStep ? `, ${stepLabel(g.labStep)}` : ''})`),
    '',
    'Questions by step:',
    ...s.steps.map((st) => `- ${st.label}: ${st.count}`),
  ]
  if (s.solved + s.notSolved) lines.push('', `Students who said it was solved: ${s.solved} of ${s.solved + s.notSolved}.`)
  if (s.otherLabQuestions) lines.push(`${plural(s.otherLabQuestions, 'question')} asked with a different lab picked ${s.otherLabQuestions === 1 ? 'is' : 'are'} not in the lists above.`)
  return lines.join('\n')
}

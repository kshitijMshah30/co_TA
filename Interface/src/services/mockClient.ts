/**
 * Mock Socratic engine.
 *
 * Behaviour (per PRD §3):
 *  - 600 ms simulated latency before the first token
 *  - hintContent streamed in word-sized chunks with jitter
 *  - every outgoing StudentQueryPayload logged to the console for eval inspection
 *
 * The content library is intentionally small and hand-written. It classifies
 * the query by intent (debug / equipment / concept) and by a few keyword
 * families so the demo feels responsive to what the student typed, without
 * pretending to be a model.
 */
import type { AIResponsePayload, ImageAnnotation, ResponseType, SafetyLevel, StudentQueryPayload } from '../types/api'
import type { AIClient, StreamHandlers } from './aiClient'
import { findModule } from '../data/labCatalog'
import { uid } from '../lib/id'
import { inspectBreadboard } from '../lib/imageTools'

const FIRST_TOKEN_LATENCY_MS = 600
const CHUNK_DELAY_MS: [number, number] = [18, 55]

interface MockResponse {
  hint: string
  questions: string[]
  concepts: string[]
  annotations?: ImageAnnotation[]
  /** Mirrors the Intelligence `response_type`; defaults to 'hint'. */
  type?: ResponseType
  safety?: SafetyLevel
  needsTa?: boolean
}

type Matcher = { test: RegExp; respond: (q: string, moduleLabel: string) => MockResponse }

const LIBRARY: Matcher[] = [
  {
    test: /\b(it works|works now|fixed it|now i see|now it shows|got it working|solved|that was it|figured it out)/i,
    respond: () => ({
      hint: `Nice. Before you move on, lock in *why* it worked. The fix is only useful next week if you can explain what was actually wrong and what symptom pointed to it.

Write one sentence in your lab notebook: "The symptom was ___, the cause was ___, and I knew because ___." Then mark whether this session helped in the sidebar so the TA team can learn from it.`,
      questions: [
        'What single measurement would have found this in under a minute if you had taken it first?',
        'Could the same symptom have had a different cause? What would you check to tell them apart?',
        'What is the next step in the procedure, and what do you predict you will measure?',
      ],
      concepts: ['Root cause vs. symptom', 'Predict then measure'],
      type: 'solved',
    }),
  },
  {
    // Guardrail (flow doc page 07): a request for the final answer gets the hint ladder, not the answer.
    test: /\b(just (tell|give) me|what('?s| is) the answer|give me the answer|tell me where|tell me what to (connect|wire)|what should (it|the reading) be|correct value)/i,
    respond: (_q, m) => ({
      hint: `I am not going to hand over the answer for ${m}, and that is deliberate: the point of the lab is that you can find it with the instruments in front of you. What I will do is make the next check small enough that it takes a minute.

Tell me what you have measured so far, and I will point at the one thing to measure next.`,
      questions: [
        'What does the lab procedure say you should observe at this step?',
        'What is the last reading you actually took, and where were the probes?',
        'If you had to guess, which single connection would you check first, and why?',
      ],
      concepts: ['Hint ladder', 'Predict then measure'],
      type: 'hint',
    }),
  },
  {
    test: /\b(short|smoke|hot|burn|smell|spark)/i,
    respond: () => ({
      hint: `Stop and power down the supply first. Heat or smell almost always means current is flowing somewhere it shouldn't. Before touching anything, trace the path from the **+** rail to ground with your finger on the schematic, not the board, and look for any branch that has no resistance in it.

A breadboard's power rails are sometimes split in the middle. A jumper that lands on the wrong half can turn a "connected" rail into an open one, and a jumper that bridges rails can turn it into a short.`,
      questions: [
        'Which component got warm first, and what is directly connected to each of its legs?',
        'If you set the supply current limit to 50 mA and turn it back on, does the supply hit the limit immediately?',
        'Which single wire could you pull to break the loop you think is shorted?',
      ],
      concepts: ['Current limiting', 'Power rail continuity', 'Short circuit'],
      type: 'safety_warning',
      safety: 'danger',
      needsTa: true,
    }),
  },
  {
    // Lab 2: the relay board runs off the divider output (manual §11).
    test: /\b(relay|click(s|ing)?|coil|street ?light)/i,
    respond: () => ({
      hint: `Split this into two circuits, because the relay board already does. The board has its own **Vcc/GND** that powers the coil, and the **In** pin only *signals* it. Your divider only has to put about **3.3 V** on In; it never has to drive the coil.

So test them separately. With Vcc and GND on the supply, touch a 5 V wire to **In**: you should hear the click and see the board LED. If that works, the relay is fine and the question becomes what voltage your divider actually delivers to In, in the dark and in the light.`,
      questions: [
        'When you touch 5 V directly to In, does the relay click and the LED light?',
        'What voltage do you measure across R2 with the LDR covered, and with it uncovered?',
        'Is the LDR in the R1 or the R2 position, and which way does its resistance move when it gets dark?',
      ],
      concepts: ['Voltage divider', 'Relay trigger voltage', 'Isolated control input'],
    }),
  },
  {
    // Lab 1 bonus / Lab 2: potentiometer dividers, loading, and the LDR divider.
    test: /\b(divider|potentiometer|pot|wiper|rheostat|loading|load resistor|r ?load|ldr|light.dependent|photoresistor|v ?out)\b/i,
    respond: () => ({
      hint: `Start from the unloaded divider: $V_{out} = V_{in}\\,\\frac{R_2}{R_1 + R_2}$. That formula quietly assumes *no current leaves* at $V_{out}$. The moment you attach anything there, it sits **in parallel with R2**, and the bottom half of the divider becomes $R_2 \\parallel R_{load}$, which is always smaller than R2 alone.

So compare the load to R2 before you measure. Much bigger than R2 and $V_{out}$ barely moves. Close to R2 and it drops noticeably. Much smaller and $V_{out}$ collapses toward zero while the supply current climbs.`,
      questions: [
        'What are R1 and R2 on your potentiometer right now? Did you measure them with the circuit unpowered?',
        'What is R2 in parallel with your load, and what V_out does that predict?',
        'Did the total current from the supply go up or down when you attached the load? Does that match your prelab?',
      ],
      concepts: ['Voltage divider', 'Loading', 'Parallel resistance', 'Short-circuit current'],
    }),
  },
  {
    test: /\b(scope|oscilloscope|trigger|waveform|trace|flat ?line|no signal|probe|attenuation|10x|1x|channel|timebase|div(ision)?)/i,
    respond: () => ({
      hint: `A flat or frozen trace on the scope is usually one of three things: the trigger level is outside the signal, the timebase is far too slow or fast for the signal, or the probe isn't grounded where you think it is.

Start by pressing **Auto Scale** once to get *anything* on screen, then take control back: set the trigger source to the channel you are actually probing, and drag the trigger level into the middle of the waveform.

Check the probe too. A **10×** probe with the channel set to **1×** shows a signal ten times smaller than reality.`,
      questions: [
        'Where is the ground clip of your probe attached right now?',
        'What does the channel menu say the probe attenuation is, and what is printed on the probe itself?',
        'If you expect a 1 kHz signal, how many microseconds per division would put about two periods on screen?',
      ],
      concepts: ['Trigger level and source', 'Timebase', 'Probe attenuation', 'Ground reference'],
    }),
  },
  {
    test: /\b(multimeter|dmm|fluke|reading|measure|measuring|ohm|resistance|current|amps?|ma\b)/i,
    respond: () => ({
      hint: `Remember that a DMM is two different instruments depending on the dial. For **voltage** it sits *across* the element like a parallel branch and should barely disturb the circuit. For **current** it goes *in series* and becomes part of the loop, which means you must break the circuit to insert it.

If the current reading is zero or the meter beeps, check that the red lead is in the **mA** or **A** jack and not the **V/Ω** jack. If the resistance reading is drifting, make sure the circuit is unpowered and that your fingers aren't across the component.`,
      questions: [
        'Is the meter currently in parallel with the element or in series with it?',
        'Which jack is the red lead plugged into, and what does that jack measure?',
        'What reading would you expect here from your pre-lab calculation, and how far off is the meter?',
      ],
      concepts: ['Series vs. parallel measurement', 'Meter loading', 'Fused current jack'],
    }),
  },
  {
    test: /\b(supply|psu|power|volt(age)?|rail|vcc|vdd|dual)/i,
    respond: () => ({
      hint: `Most supply issues come down to output not being enabled, current limit set too low, or ground not shared. On the bench supplies the output button is separate from the power switch, and each channel has its own enable.

For a dual-rail circuit (like an op-amp), the **common** of the supply must connect to your circuit ground, and the two channels must be wired so one is above common and one is below it.`,
      questions: [
        'What do the supply display and the DMM each say the rail voltage is, and do they agree?',
        'Is the "CC" (constant current) indicator lit on any channel?',
        'Trace the ground: where does the supply common physically connect to the breadboard?',
      ],
      concepts: ['Output enable', 'Constant-current limiting', 'Shared ground reference'],
    }),
  },
  {
    test: /\b(op-?amp|741|gain|saturat|clip|rail)/i,
    respond: () => ({
      hint: `An op-amp output that sits at one rail and refuses to move usually means the feedback loop is not actually closed, or the input polarity is swapped so the feedback is positive.

Find the feedback resistor on the board and follow each leg with your finger. One end must land on the **output** pin and the other on the **inverting (−)** input. If the feedback goes to the non-inverting input instead, the amplifier becomes a comparator.`,
      questions: [
        'Which pin number is the inverting input on your chip, and what is physically connected to it?',
        'With no input signal, what voltage do you measure at the output, and at each input pin?',
        'What gain does your resistor ratio predict, and what input amplitude would push that output past the rail?',
      ],
      concepts: ['Negative feedback', 'Virtual short', 'Rail saturation', 'Pin-out'],
    }),
  },
  {
    test: /\b(rc|capacitor|time constant|tau|charg|discharg|exponential)/i,
    respond: () => ({
      hint: `The time constant is a property of the circuit, not the input. Whatever square wave you drive it with, the voltage across the capacitor always follows $v(t) = V_0\\,(1 - e^{-t/RC})$ on the rising edge.

To read τ off the scope, find the point where the curve reaches about **63%** of its final value. If the square wave period is shorter than roughly $5\\tau$, the capacitor never fully charges and your "final value" is wrong.`,
      questions: [
        'What are R and C in your circuit, and what does that predict for τ in microseconds?',
        'How many time constants fit in one half-period of your square wave?',
        'Is the scope probe across the capacitor or across the resistor? What would the other one look like?',
      ],
      concepts: ['Time constant τ = RC', 'Exponential charging', '63% rule'],
    }),
  },
  {
    test: /\b(kvl|kcl|kirchhoff|loop|node|series|parallel|equivalent)/i,
    respond: () => ({
      hint: `Before touching the circuit, try to predict the number you are about to measure. Pick one loop and write the sum of the voltage rises and drops around it. If two resistors share *both* ends they are in parallel; if they share exactly one end and nothing else touches that node, they are in series.

Measured values that are consistently a few percent off predicted are usually resistor tolerance. Values that are wildly off usually mean the topology on the board is not the topology on paper.`,
      questions: [
        'How many distinct nodes are on your breadboard right now? Count the rows that are electrically joined.',
        'For the loop you are measuring, what does KVL predict the voltage across the unknown element should be?',
        'Which two resistors do you think are in parallel, and do they actually share both nodes on the board?',
      ],
      concepts: ['KVL', 'KCL', 'Series vs. parallel', 'Resistor tolerance'],
    }),
  },
]

const FALLBACK: Record<'debug' | 'equipment' | 'concept' | 'free', (moduleLabel: string) => MockResponse> = {
  debug: (m) => ({
    hint: `Let's narrow this down instead of guessing. For a ${m} circuit, the fastest way to find a fault is to split the circuit in half and measure at the boundary: if the value there matches your prediction, the problem is downstream; if not, it's upstream.

Write down what you expected and what you measured at one node before moving on.`,
    questions: [
      'At which node does the measured value first disagree with your prediction?',
      'What did you change most recently before it stopped working?',
      'Can you reproduce the failure with a simpler version of the circuit?',
    ],
    concepts: ['Divide-and-conquer debugging', 'Predict then measure'],
  }),
  equipment: (m) => ({
    hint: `Every instrument on the bench has a "which mode am I in?" question before a "why is the reading wrong?" question. Look at the display header on the instrument and read out exactly what mode, range, and channel it reports before adjusting anything for ${m}.`,
    questions: [
      'What mode does the instrument display say it is in right now?',
      'Is the reading you are seeing in the range you expected, or off by a factor of 10 or 1000?',
      'Which step of the lab procedure are you on, and what does it say the instrument should show?',
    ],
    concepts: ['Instrument modes and ranges', 'Reading the procedure'],
  }),
  concept: (m) => ({
    type: 'concept_explanation',
    hint: `Good question to pause on. For ${m}, try to state the principle in one sentence without any numbers, then ask yourself which quantity in your circuit that sentence is talking about. If you can point at the physical component the concept lives in, you have it.`,
    questions: [
      'Which quantity does the concept relate, and which of those can you directly measure on the bench?',
      'What would change on your scope or meter if that concept were false?',
      'Can you explain it to the person at the next bench in two sentences?',
    ],
    concepts: ['Conceptual model', 'Connect theory to measurement'],
  }),
  free: (m) => ({
    hint: `I can't hand you the answer, but I can help you get there. Tell me one thing: what have you measured so far in ${m}, and what did you expect to see instead?`,
    questions: [
      'What have you already tried?',
      'What is the very next measurement you could take to rule something out?',
    ],
    concepts: [],
    type: 'clarifying_question',
  }),
}

function classifyIntent(query: string): keyof typeof FALLBACK {
  if (/\b(debug|error|wrong|not working|doesn'?t work|broken|fix|fail)/i.test(query)) return 'debug'
  if (/\b(equipment|instrument|how do i (use|set|turn)|step|procedure|button|knob)/i.test(query)) return 'equipment'
  if (/\b(concept|why|explain|what is|what does|mean|theory|principle|apply)/i.test(query)) return 'concept'
  return 'free'
}

/** Used when the student answers the Socratic questions and we already gave the topic hint. */
const FOLLOW_UP = (moduleLabel: string): MockResponse => ({
  hint: `Good, that's real information to work with. You've just ruled something out, which is exactly how ${moduleLabel} debugging should go.

Take the thing you just told me and turn it into a single change: fix that one setting or connection, leave everything else alone, and take the same measurement again. If it moves, you found it. If it doesn't, you've eliminated a cause for free.`,
  questions: [
    'What is the one change you will make before the next measurement?',
    'What reading would tell you that change fixed it, and what reading would tell you it did not?',
    'If it is still wrong afterwards, which of the earlier questions have you not answered yet?',
  ],
  concepts: ['One variable at a time', 'Predict then measure'],
})

/**
 * Pinned-image analysis. The mock cannot see components, but it does look at the
 * photo: rail stripes and the densest wiring cell come from real pixel heuristics,
 * the rest are the standard breadboard checks a TA would walk through.
 */
async function analyzeBoard(payload: StudentQueryPayload, moduleLabel: string): Promise<MockResponse> {
  const url = payload.pinnedImage?.url ?? ''
  let inspection = await inspectBreadboard(url).catch(() => null)
  if (!inspection) inspection = { topRail: null, bottomRail: null, busiest: { x: 0.375, y: 0.33, w: 0.25, h: 0.33 }, railsDetected: false }

  const annotations: ImageAnnotation[] = []
  const top = inspection.topRail ?? { y: 0.04, h: 0.1 }
  const bottom = inspection.bottomRail ?? { y: 0.86, h: 0.1 }
  const detected = inspection.railsDetected
  annotations.push({
    id: uid('ann'),
    label: detected ? 'Power rail (top)' : 'Power rail (top, assumed)',
    kind: 'part',
    box: { x: 0.02, y: top.y, w: 0.96, h: top.h },
    note: 'Red and blue stripes. Many boards split this rail at the midpoint; a jumper landing on the wrong half sees an open rail.',
  })
  annotations.push({
    id: uid('ann'),
    label: detected ? 'Power rail (bottom)' : 'Power rail (bottom, assumed)',
    kind: 'part',
    box: { x: 0.02, y: bottom.y, w: 0.96, h: bottom.h },
    note: 'If your supply lands here but the circuit draws from the top rail, confirm the two rails are actually bridged.',
  })
  const midY = (top.y + top.h + bottom.y) / 2
  annotations.push({
    id: uid('ann'),
    label: 'Center channel',
    kind: 'part',
    box: { x: 0.02, y: midY - 0.035, w: 0.96, h: 0.07 },
    note: 'DIP chips straddle this gap. Legs on opposite sides are on different 5-hole rows and are not connected to each other.',
  })
  annotations.push({
    id: uid('ann'),
    label: 'Densest wiring',
    kind: 'issue',
    box: inspection.busiest,
    note: 'Most edges in the photo are here. Crowded rows are where a lead lands one hole off and shares a row it should not.',
  })
  annotations.push({
    id: uid('ann'),
    label: 'Rail midpoint continuity',
    kind: 'check',
    box: { x: 0.44, y: top.y, w: 0.12, h: top.h },
    note: 'Put the DMM in continuity mode across the left and right halves of the rail. A beep means it is one rail; silence means two.',
  })

  return {
    hint: `Here is what I can pick out on your ${moduleLabel} board. I marked ${annotations.length} regions on the pinned photo; click any of them to ask about that spot.

${detected ? 'I can see the **red/blue rail stripes**, so the power rails are where I marked them.' : 'I could not confidently find the rail stripes, so the rail boxes are where they usually sit. Tell me if they are somewhere else.'} The **center channel** is where any DIP chip should straddle. The **densest wiring** cell is the first place I would re-check hole by hole, because that is where a lead most often lands one row off.

I will not tell you what is wrong from a photo alone. What I can do is turn each region into one measurement, and the DMM will tell us.`,
    questions: [
      'Does the top rail read the supply voltage on both the left and right halves of the board?',
      'Pick the chip or component in the densest area: which row does each of its legs sit in, and does any row hold a leg it should not?',
      'Where does the ground from your supply physically enter the board, and is every ground in the circuit tied back to that same rail?',
    ],
    concepts: ['Breadboard topology', 'Rail continuity', 'Center channel isolation'],
    annotations,
  }
}

/** First turn of a session: acknowledge what the student was doing last time. */
function priorSessionPrefix(payload: StudentQueryPayload): string {
  const prior = payload.priorSessions?.[0]
  if (!prior || payload.history.length > 0) return ''
  const lab = findModule(payload.courseId, prior.labModuleId)?.label.replace(/^Lab \d+ · /, '') ?? 'your last lab'
  const outcome = prior.solved === true ? 'you marked it solved' : prior.solved === false ? 'you had not solved it yet' : 'you did not record an outcome'
  const opening = prior.summary.match(/opened with "([^"]+)"/)?.[1]
  return `Welcome back. Last time on **${lab}** ${outcome}${opening ? ` after starting with "${opening}"` : ''}. I will keep that in mind.\n\n`
}

function pickResponse(payload: StudentQueryPayload): MockResponse {
  const module = findModule(payload.courseId, payload.labModuleId)
  const moduleLabel = module?.label.replace(/^Lab \d+ · /, '') ?? 'this lab'

  // Match on the query first, then fall back to the student's previous turn so a short
  // reply like "the ground clip is on the rail" stays on the scope topic.
  const lastStudent = [...payload.history].reverse().find((h) => h.role === 'student')?.content ?? ''
  const matcher =
    LIBRARY.find((m) => m.test.test(payload.query)) ?? LIBRARY.find((m) => m.test.test(lastStudent))
  const candidate = matcher ? matcher.respond(payload.query, moduleLabel) : FALLBACK[classifyIntent(payload.query)](moduleLabel)

  // Never repeat a hint the student has already seen this session; move them forward instead.
  const head = candidate.hint.slice(0, 60)
  const alreadyGiven = payload.history.some((h) => h.role === 'ta' && h.content.startsWith(head))
  if (!alreadyGiven) return candidate

  // Guardrail (flow doc page 07): unresolved after repeated follow-ups escalates to a human TA.
  const followUps = payload.history.filter((h) => h.role === 'ta' && h.content.startsWith(FOLLOW_UP(moduleLabel).hint.slice(0, 40))).length
  return followUps >= 2 ? ESCALATE(moduleLabel) : FOLLOW_UP(moduleLabel)
}

/** After several rounds without progress the right move is a human at the bench. */
const ESCALATE = (moduleLabel: string): MockResponse => ({
  hint: `We have been around this loop a few times without the reading moving, and at that point the fastest fix is a person looking at the board with you. I have flagged this session for the lab TA; raise your hand or use the **Ask a TA** button and they will see your bench, the lab step, and what we have tried.

While you wait, leave the circuit exactly as it is so they can see the same symptom, and write down the last three readings you took for ${moduleLabel}.`,
  questions: ['What are the last three readings you took, in order, with the probe positions?'],
  concepts: ['Know when to escalate'],
  type: 'escalate_to_ta',
  needsTa: true,
})

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new DOMException('Aborted', 'AbortError'))
    const t = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = () => {
      clearTimeout(t)
      reject(new DOMException('Aborted', 'AbortError'))
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

/** Split into word-ish chunks, preserving whitespace and markdown tokens. */
function chunkify(text: string): string[] {
  return text.match(/\S+\s*|\s+/g) ?? [text]
}

export class MockAIClient implements AIClient {
  readonly mode = 'mock' as const

  async ask(payload: StudentQueryPayload, { onChunk, signal }: StreamHandlers): Promise<AIResponsePayload> {
    console.groupCollapsed(
      `%c[aiClient:mock] outgoing StudentQueryPayload  course=${payload.courseId} lab=${payload.labModuleId} history=${payload.history.length}`,
      'color:#c9a227;font-weight:600',
    )
    console.log(JSON.stringify(payload, null, 2))
    console.groupEnd()

    const moduleLabel = findModule(payload.courseId, payload.labModuleId)?.label.replace(/^Lab \d+ · /, '') ?? 'this lab'
    const base = payload.analysisRequest && payload.pinnedImage ? await analyzeBoard(payload, moduleLabel) : pickResponse(payload)
    const chosen: MockResponse = { ...base, hint: priorSessionPrefix(payload) + base.hint }
    await sleep(FIRST_TOKEN_LATENCY_MS, signal)

    for (const chunk of chunkify(chosen.hint)) {
      onChunk(chunk)
      const [lo, hi] = CHUNK_DELAY_MS
      await sleep(lo + Math.random() * (hi - lo), signal)
    }

    const type = chosen.type ?? 'hint'
    const response: AIResponsePayload = {
      responseId: uid('resp'),
      hintContent: chosen.hint,
      socraticQuestions: chosen.questions,
      citedConcepts: chosen.concepts,
      responseType: type,
      safetyLevel: chosen.safety ?? (type === 'safety_warning' ? 'danger' : 'normal'),
      needsTa: chosen.needsTa ?? type === 'escalate_to_ta',
      solved: type === 'solved',
      ...(chosen.annotations ? { annotations: chosen.annotations } : {}),
    }
    console.log('%c[aiClient:mock] AIResponsePayload', 'color:#0e7c5b;font-weight:600', response)
    return response
  }
}

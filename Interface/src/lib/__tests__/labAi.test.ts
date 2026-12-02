/**
 * Reading lab manuals with AI: the server-side extractor (server/lab-ai.mjs) against a fake Claude
 * client, and the TA-only endpoint over real HTTP with a stand-in extractor (no network, no key).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { AddressInfo } from 'node:net'
import { createStudentServer } from '../../../server/student-server.mjs'
import { createLabExtractor, LAB_AI_MODEL, tidyOutline } from '../../../server/lab-ai.mjs'
import { readLabWithAi } from '../labAi'
import { applyOutline, emptyDraft, moduleFromDraft, toLabFile, draftFromLabFile, draftFromModule, validateDraft } from '../labUpload'

const outline = {
  label: 'Lab 3 · Op-Amp Amplifiers',
  summary: 'Build inverting and non-inverting amplifiers and measure their gain.',
  steps: ['Build the inverting amplifier (§3.1)', 'Measure the gain at 1 kHz (§3.2)'],
  objectives: ['Predict op-amp gain from resistor ratios'],
  equipment: ['Dual DC supply', 'Function generator', 'Oscilloscope'],
  keyConcepts: ['virtual short', 'closed-loop gain'],
  starterQuestions: ['My output is stuck at +12 V no matter what the input does.', 'The gain I measure is about half of what I predicted.'],
}

/** Just enough of the SDK client for createLabExtractor. */
function fakeClient(reply: { stop_reason: string; text?: string }) {
  const calls: Record<string, unknown>[] = []
  return {
    calls,
    client: {
      beta: {
        messages: {
          create: async (params: Record<string, unknown>) => {
            calls.push(params)
            return { stop_reason: reply.stop_reason, content: reply.text === undefined ? [] : [{ type: 'text', text: reply.text }] }
          },
        },
      },
    },
  }
}

describe('AI lab reader (server/lab-ai.mjs)', () => {
  it('asks Claude for a structured outline and keeps it within the editor’s limits', async () => {
    const long = 'x'.repeat(200)
    const { client, calls } = fakeClient({ stop_reason: 'end_turn', text: JSON.stringify({ ...outline, steps: [...outline.steps, long], starterQuestions: ['a', 'b', 'c', 'd', 'e', 'a'] }) })
    const read = await createLabExtractor({ client: client as never })({ fileName: 'lab3.pdf', text: 'PROCEDURE 1. Build…' })
    expect(read.label).toBe(outline.label)
    expect(read.steps[2].length).toBeLessThanOrEqual(120)
    expect(read.starterQuestions).toEqual(['a', 'b', 'c', 'd'])
    const params = calls[0] as { model: string; output_config: { format: { type: string } }; fallbacks: string; messages: { content: string }[] }
    expect(params.model).toBe(LAB_AI_MODEL)
    expect(params.output_config.format.type).toBe('json_schema')
    expect(params.fallbacks).toBe('default')
    expect(params.messages[0].content).toContain('<manual file="lab3.pdf">')
  })

  it('reports a refusal or a cut-off answer instead of filling in junk', async () => {
    await expect(createLabExtractor({ client: fakeClient({ stop_reason: 'refusal' }).client as never })({ fileName: 'm', text: 't' })).rejects.toMatchObject({ status: 422 })
    await expect(createLabExtractor({ client: fakeClient({ stop_reason: 'max_tokens', text: '{"label":' }).client as never })({ fileName: 'm', text: 't' })).rejects.toMatchObject({ status: 502 })
  })

  it('tidies whitespace, duplicates and empty fields', () => {
    expect(tidyOutline({ label: '  ', steps: [' Wire  it ', 'Wire it', ''], starterQuestions: null })).toMatchObject({ label: undefined, steps: ['Wire it'], starterQuestions: [] })
  })
})

describe('POST /api/labs/extract', () => {
  const TA_KEY = 'ta-key-for-tests'
  let server: ReturnType<typeof createStudentServer>
  let base = ''
  const seen: { fileName: string; text: string }[] = []

  beforeAll(async () => {
    server = createStudentServer({
      dbPath: ':memory:',
      taKey: TA_KEY,
      quiet: true,
      extractLab: async (input) => {
        seen.push(input)
        return outline
      },
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  })
  afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())))

  it('reads a manual for a TA', async () => {
    const read = await readLabWithAi({ fileName: 'lab3.pdf', text: 'The manual text' }, { baseUrl: base, taKey: TA_KEY })
    expect(read).toEqual(outline)
    expect(seen.at(-1)).toEqual({ fileName: 'lab3.pdf', text: 'The manual text' })
  })

  it('is TA-only, so students can’t spend the class’s AI budget', async () => {
    await expect(readLabWithAi({ fileName: 'x', text: 'y' }, { baseUrl: base })).rejects.toThrow(/TA key/)
  })

  it('explains when the server has no Anthropic key', async () => {
    const bare = createStudentServer({
      dbPath: ':memory:',
      taKey: TA_KEY,
      quiet: true,
      extractLab: createLabExtractor({ client: { beta: { messages: { create: async () => Promise.reject(new Error('Could not resolve authentication method.')) } } } as never }),
    })
    await new Promise<void>((resolve) => bare.listen(0, '127.0.0.1', resolve))
    const url = `http://127.0.0.1:${(bare.address() as AddressInfo).port}`
    await expect(readLabWithAi({ fileName: 'x', text: 'y' }, { baseUrl: url, taKey: TA_KEY })).rejects.toThrow(/ANTHROPIC_API_KEY/)
    await new Promise<void>((resolve) => bare.close(() => resolve()))
  })
})

describe('starter questions on uploaded labs', () => {
  it('fill from the AI outline, save with the lab, and travel in lab files', () => {
    const { draft, filled } = applyOutline(emptyDraft('ece20007'), outline, new Set())
    expect(filled).toContain('starterQuestions')
    const mod = moduleFromDraft({ ...draft, intelligenceLabId: 'custom_lab_3' }, { id: 'upload-lab-3', now: 1 })
    expect(mod.starterQuestions).toEqual(outline.starterQuestions)
    expect(draftFromModule(mod, 'ece20007').starterQuestions).toBe(outline.starterQuestions.join('\n'))
    const back = draftFromLabFile(JSON.parse(toLabFile(mod, 'ece20007')), { courseIds: ['ece20007'], fallbackCourseId: 'ece20007' })
    expect('draft' in back && back.draft.starterQuestions).toBe(outline.starterQuestions.join('\n'))
  })

  it('leave them out when the TA clears them, and cap how many there are', () => {
    const mod = moduleFromDraft({ ...emptyDraft('ece20007'), label: 'Lab', intelligenceLabId: 'custom_lab' }, { id: 'u', now: 1 })
    expect(mod.starterQuestions).toBeUndefined()
    const tooMany = { ...emptyDraft('ece20007'), label: 'Lab', intelligenceLabId: 'custom_lab', starterQuestions: 'a\nb\nc\nd\ne\nf\ng' }
    expect(validateDraft(tooMany, { takenLabIds: [], courseIds: ['ece20007'] }).starterQuestions).toMatch(/6/)
  })
})

/**
 * Asks the student server to read an uploaded manual with AI (server/lab-ai.mjs):
 *
 *   POST {base}/api/labs/extract  {fileName, text}  X-TA-Key or TA cookie
 *   -> 200 ManualOutline (with starterQuestions), or {error} (501 = no Anthropic key on the server)
 *
 * The lab editor falls back to the rule-based reader (lib/labManual.ts) whenever this fails.
 */
import type { ManualOutline } from './labManual'

export interface LabAiOptions {
  baseUrl?: string
  taKey?: string
  fetchImpl?: typeof fetch
}

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((s): s is string => typeof s === 'string' && s.trim() !== '') : [])
const text = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined)

export async function readLabWithAi(input: { fileName: string; text: string }, options: LabAiOptions = {}): Promise<ManualOutline> {
  const base = (options.baseUrl ?? '').replace(/\/$/, '')
  const doFetch = options.fetchImpl ?? ((...args: Parameters<typeof fetch>) => fetch(...args))
  let res: Response
  try {
    res = await doFetch(`${base}/api/labs/extract`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...(options.taKey ? { 'X-TA-Key': options.taKey } : {}) },
      body: JSON.stringify(input),
    })
  } catch {
    throw new Error('Couldn’t reach the class server for AI reading.')
  }
  const data = (await res.json().catch(() => null)) as Record<string, unknown> | null
  if (!res.ok) throw new Error(typeof data?.error === 'string' ? data.error : `AI reading failed (${res.status}).`)
  return {
    label: text(data?.label),
    summary: text(data?.summary),
    steps: strings(data?.steps),
    objectives: strings(data?.objectives),
    equipment: strings(data?.equipment),
    keyConcepts: strings(data?.keyConcepts),
    starterQuestions: strings(data?.starterQuestions),
  }
}

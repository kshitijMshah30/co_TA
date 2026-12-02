import type { LabOutline } from './student-server.mjs'
export const LAB_AI_MODEL: string
export class LabAiError extends Error {
  constructor(message: string, status?: number)
  status: number
}
export function tidyOutline(raw: unknown): LabOutline
/** `client` is an Anthropic SDK client (or a test stand-in); the default reads credentials from the environment. */
export function createLabExtractor(deps?: { client?: unknown }): (input: { fileName: string; text: string }) => Promise<LabOutline>

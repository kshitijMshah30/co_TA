import type { BoardReadInput, BoardReply } from './student-server.mjs'
export const BOARD_AI_MODEL: string
export const BOARD_MEDIA_TYPES: string[]
export function tidyBoardReply(raw: unknown, fileName?: string): BoardReply
/** `client` is an Anthropic SDK client (or a test stand-in); the default reads credentials from the environment. */
export function createBoardExtractor(deps?: { client?: unknown }): (input: BoardReadInput) => Promise<BoardReply>

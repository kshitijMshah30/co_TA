import type { Server } from 'node:http'
export interface StudentServerOptions {
  dbPath?: string
  passwordAccounts?: boolean
  testSso?: boolean
  cookieSecure?: boolean
  classPasswordSha256?: string
  sessionDays?: number
  allowedReturn?: string[]
  quiet?: boolean
  trustProxy?: boolean
  /** Secret TAs send as X-TA-Key to change courses; unset = courses are read-only. */
  taKey?: string
  /** TEST TA sign-in (TEST_TA_ACCOUNT) on /auth/ta/*; its cookie can change courses like the TA key. */
  testTa?: boolean
  /** Reads a lab manual's text into an outline; defaults to Claude (server/lab-ai.mjs). */
  extractLab?: (input: { fileName: string; text: string }) => Promise<LabOutline>
  /** Reads an uploaded board pinout into a board; defaults to Claude (server/board-ai.mjs). */
  extractBoard?: (input: BoardReadInput) => Promise<BoardReply>
  /** AI lab-manual reads allowed per hour across the server (LAB_AI_MAX_PER_HOUR, default 20); 0 = off. */
  labAiPerHour?: number
  /** AI pinout reading on /api/boards/extract (BOARD_AI=1); off by default. */
  boardAi?: boolean
  /** AI pinout reads allowed per hour, counted apart from manuals (BOARD_AI_MAX_PER_HOUR, default 5). */
  boardAiPerHour?: number
  /** Longest manual text, in characters, sent to the AI (LAB_AI_MAX_CHARS, default 200000). */
  labAiMaxChars?: number
  /** Intelligence API origin for the /api/ai-ta relay (INTELLIGENCE_URL); empty = not connected (501). */
  intelligenceUrl?: string
  /** Service token sent to Intelligence as a Bearer header (INTELLIGENCE_TOKEN). */
  intelligenceToken?: string
  /** Questions one student can relay per minute (ASK_MAX_PER_MINUTE, default 20); 0 = no limit. */
  askPerMinute?: number
  /** How long to wait for Intelligence (ASK_TIMEOUT_MS, default 60000). */
  askTimeoutMs?: number
  /** Stand-in for fetch when calling Intelligence (tests). */
  fetchImpl?: typeof fetch
}
export interface LabOutline { label?: string; summary?: string; steps: string[]; objectives: string[]; equipment: string[]; keyConcepts: string[]; starterQuestions: string[] }
/** A board pinout to read: a PDF or picture as base64 `data`, or plain `text`. */
export interface BoardReadInput { fileName: string; mediaType: string; data?: string; text?: string }
/** The board as the AI read it (same shape as src/boards/types.ts) plus what the TA should double-check. */
export interface BoardReply { board: Record<string, unknown> & { headers: Array<{ name: string; side: string; pins: Array<{ label: string; functions: string[]; note: string }> }> }; problems: string[] }
export const TEST_TA_ACCOUNT: { email: string; password: string }
export interface ChatRow { session_id: string; lab_module_id: string | null; started_at: number | null; ended_at: number | null; solved: number | null; turns: number }
export function createStudentServer(options?: StudentServerOptions): Server & { db: { listChatSessions(studentId: string): ChatRow[] } }
export function extractChats(stateJson: string): unknown[] | null
/** Rough page count of a base64 PDF (misses pages inside compressed object streams). */
export function pdfPagesInBase64(data: string): number

/**
 * Asks the student server to read an uploaded board pinout with AI (server/board-ai.mjs):
 *
 *   POST {base}/api/boards/extract  {fileName, mediaType, data (base64)} or {fileName, mediaType: 'text/plain', text}
 *        X-TA-Key or TA cookie  -> 200 {board, problems}, or {error} (501 = no Anthropic key on the server)
 *
 * The file goes to the server as it is: PDFs and pictures are read by Claude directly, so tables
 * and pinout diagrams survive (copying text out of a PDF scrambles them).
 */
import { toBoard } from '../boards/board'
import type { BoardProfile } from '../boards/types'

/** The server takes about 20 MB of base64; pinout pages are far smaller. */
export const MAX_BOARD_FILE_BYTES = 15 * 1024 * 1024
/** Claude takes pictures up to 5 MB; the server refuses bigger ones (server/student-server.mjs). */
export const MAX_BOARD_IMAGE_BYTES = 5 * 1024 * 1024
/** Claude reads PDFs of up to 100 pages; a board's pinout is a few. */
export const MAX_BOARD_PDF_PAGES = 100

export const BOARD_ACCEPT = '.pdf,.png,.jpg,.jpeg,.webp,.gif,.txt,application/pdf,image/png,image/jpeg,image/webp,image/gif,text/plain'

export type BoardFileKind = 'pdf' | 'image' | 'text' | 'other'

const IMAGE_TYPES: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif' }

/** The media type the server expects, from the file's type or, failing that, its extension. */
export function boardMediaType(file: { name: string; type: string }): string | null {
  const ext = file.name.toLowerCase().split('.').pop() ?? ''
  if (file.type === 'application/pdf' || ext === 'pdf') return 'application/pdf'
  if (Object.values(IMAGE_TYPES).includes(file.type)) return file.type
  if (IMAGE_TYPES[ext]) return IMAGE_TYPES[ext]
  if (file.type === 'text/plain' || ext === 'txt') return 'text/plain'
  return null
}

export function boardFileKind(file: { name: string; type: string }): BoardFileKind {
  const t = boardMediaType(file)
  if (t === 'application/pdf') return 'pdf'
  if (t?.startsWith('image/')) return 'image'
  if (t === 'text/plain') return 'text'
  return 'other'
}

/** A student-facing problem with the file before anything is sent, or null. */
export function boardFileError(file: { name: string; type: string; size: number }, pdfPages?: number): string | null {
  if (!boardMediaType(file)) return 'Upload a PDF, a picture of the pinout (PNG, JPEG, WebP) or a text file.'
  if (file.size > MAX_BOARD_FILE_BYTES) return 'That file is over 15 MB. Upload only the board’s pinout pages, or a screenshot of the pinout diagram.'
  if (boardFileKind(file) === 'image' && file.size > MAX_BOARD_IMAGE_BYTES) return 'Pictures can be up to 5 MB. Crop to the pinout, or save it as a smaller JPEG.'
  if (pdfPages !== undefined && pdfPages > MAX_BOARD_PDF_PAGES)
    return `That PDF has ${pdfPages} pages; the AI reads up to ${MAX_BOARD_PDF_PAGES}. Upload only the pinout pages (print those pages to a new PDF), or a screenshot of the pinout diagram.`
  return null
}

/** Pages in a PDF, using the pdf.js the lab editor already loads. Undefined if it can't be read. */
export async function pdfPageCount(file: File): Promise<number | undefined> {
  try {
    const [pdfjs, worker] = await Promise.all([import('pdfjs-dist/legacy/build/pdf.mjs'), import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url')])
    pdfjs.GlobalWorkerOptions.workerSrc = worker.default
    const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()), disableFontFace: true, verbosity: 0 })
    const n = (await task.promise).numPages
    await task.destroy()
    return n
  } catch {
    return undefined
  }
}

export function toBase64(bytes: Uint8Array): string {
  let s = ''
  const CHUNK = 0x8000
  for (let i = 0; i < bytes.length; i += CHUNK) s += String.fromCharCode(...bytes.subarray(i, i + CHUNK))
  return btoa(s)
}

export interface BoardAiOptions {
  baseUrl?: string
  taKey?: string
  fetchImpl?: typeof fetch
}

export interface BoardRead {
  board: BoardProfile
  /** What the AI says the TA should double-check. */
  problems: string[]
}

export async function readBoardWithAi(file: File, options: BoardAiOptions = {}): Promise<BoardRead> {
  const mediaType = boardMediaType(file)
  if (!mediaType) throw new Error('Upload a PDF, a picture of the pinout or a text file.')
  const body =
    mediaType === 'text/plain'
      ? { fileName: file.name, mediaType, text: await file.text() }
      : { fileName: file.name, mediaType, data: toBase64(new Uint8Array(await file.arrayBuffer())) }
  const base = (options.baseUrl ?? '').replace(/\/$/, '')
  const doFetch = options.fetchImpl ?? ((...args: Parameters<typeof fetch>) => fetch(...args))
  let res: Response
  try {
    res = await doFetch(`${base}/api/boards/extract`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...(options.taKey ? { 'X-TA-Key': options.taKey } : {}) },
      body: JSON.stringify(body),
    })
  } catch {
    throw new Error('Couldn’t reach the class server for AI reading.')
  }
  const data = (await res.json().catch(() => null)) as Record<string, unknown> | null
  if (!res.ok) throw new Error(typeof data?.error === 'string' ? data.error : `AI reading failed (${res.status}).`)
  const raw = (data?.board ?? {}) as Record<string, unknown>
  // No name read? The file name is a fair start; the TA sees and fixes it in the form.
  const name = typeof raw.name === 'string' && raw.name.trim() ? raw.name : file.name.replace(/\.[^.]+$/, '')
  const board = toBoard({ ...raw, name, source: 'ai', sourceFile: file.name })
  if (!board) throw new Error('The AI couldn’t find the board’s name or any pins in this file. Try the board’s pinout page or a picture of its pinout diagram.')
  const problems = Array.isArray(data?.problems) ? data.problems.filter((p): p is string => typeof p === 'string' && p.trim() !== '') : []
  return { board, problems }
}

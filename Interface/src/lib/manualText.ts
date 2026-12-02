/**
 * Plain text out of an uploaded lab manual, read entirely in the browser (nothing is uploaded).
 * PDF goes through pdf.js, loaded on first use so it costs nothing until someone drops one in;
 * Word .docx through lib/docxText.ts; text and Markdown as they are.
 */
import { readDocxText } from './docxText'

export type ManualKind = 'pdf' | 'word' | 'text' | 'lab-file' | 'other'

export const MANUAL_ACCEPT =
  '.pdf,.docx,.doc,.txt,.md,.markdown,.json,application/pdf,text/plain,text/markdown,application/json,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document'

/** pdf.js is fast, but a 200-page reader would stall the form; manuals put the procedure early. */
const MAX_PDF_PAGES = 60

export function manualKind(file: { name: string; type: string }): ManualKind {
  const name = file.name.toLowerCase()
  if (name.endsWith('.json') || file.type === 'application/json') return 'lab-file'
  if (name.endsWith('.pdf') || file.type === 'application/pdf') return 'pdf'
  if (/\.docx?$/.test(name) || file.type === 'application/msword' || file.type.includes('wordprocessingml')) return 'word'
  if (/\.(?:txt|md|markdown)$/.test(name) || file.type.startsWith('text/')) return 'text'
  return 'other'
}

export interface ManualText {
  text: string
  pages?: number
}

/** The manual's text, or null when the format has none to give (old .doc, scanned PDF). */
export async function readManualText(file: File): Promise<ManualText | null> {
  const kind = manualKind(file)
  if (kind === 'text') return { text: await file.text() }
  if (kind === 'word') {
    const text = file.name.toLowerCase().endsWith('.docx') ? await readDocxText(await file.arrayBuffer()) : null
    return text?.trim() ? { text } : null
  }
  if (kind === 'pdf') {
    const read = await readPdf(file)
    return read.text.trim() ? read : { text: '', pages: read.pages }
  }
  return null
}

async function readPdf(file: File): Promise<ManualText> {
  const [pdfjs, worker] = await Promise.all([import('pdfjs-dist/legacy/build/pdf.mjs'), import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url')])
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default
  const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()), disableFontFace: true, verbosity: 0 })
  const doc = await task.promise
  try {
    const lines: string[] = []
    const pages = Math.min(doc.numPages, MAX_PDF_PAGES)
    for (let n = 1; n <= pages; n++) {
      const page = await doc.getPage(n)
      const content = await page.getTextContent()
      let line = ''
      let lastY: number | null = null
      let lastEnd = 0
      for (const item of content.items) {
        if (!('str' in item)) continue
        const [, , , d, x, y] = item.transform as number[]
        if (lastY !== null && Math.abs(y - lastY) > Math.max(2, Math.abs(d) * 0.5)) {
          lines.push(line)
          line = ''
        } else if (line && x - lastEnd > Math.abs(d) * 0.15 && !line.endsWith(' ') && !item.str.startsWith(' ')) {
          line += ' ' // words pdf.js hands over as separate pieces with a gap between them
        }
        line += item.str
        lastY = y
        lastEnd = x + item.width
        if (item.hasEOL) {
          lines.push(line)
          line = ''
          lastY = null
        }
      }
      if (line) lines.push(line)
      lines.push('')
      page.cleanup()
    }
    return { text: lines.join('\n'), pages: doc.numPages }
  } finally {
    void task.destroy()
  }
}

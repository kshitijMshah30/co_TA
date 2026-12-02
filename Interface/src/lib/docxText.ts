/**
 * Plain text from a Word .docx without a library: a .docx is a zip, and the body is
 * word/document.xml. Headings come out as "#"/"##" and list items as "•" so the manual
 * outline (lib/labManual.ts) can find sections and steps the same way it does in Markdown.
 */

const EOCD = 0x06054b50
const CENTRAL = 0x02014b50

/** One file out of a zip archive (stored or deflated), or null when it isn't there. */
export async function unzipEntry(zip: Uint8Array<ArrayBuffer>, name: string): Promise<Uint8Array | null> {
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength)
  let eocd = -1
  for (let i = zip.length - 22; i >= Math.max(0, zip.length - 22 - 0xffff); i--) {
    if (view.getUint32(i, true) === EOCD) {
      eocd = i
      break
    }
  }
  if (eocd < 0) return null
  const entries = view.getUint16(eocd + 10, true)
  const decoder = new TextDecoder()
  let p = view.getUint32(eocd + 16, true)
  for (let n = 0; n < entries && p + 46 <= zip.length; n++) {
    if (view.getUint32(p, true) !== CENTRAL) return null
    const method = view.getUint16(p + 10, true)
    const size = view.getUint32(p + 20, true)
    const nameLen = view.getUint16(p + 28, true)
    const extraLen = view.getUint16(p + 30, true)
    const commentLen = view.getUint16(p + 32, true)
    const local = view.getUint32(p + 42, true)
    if (decoder.decode(zip.subarray(p + 46, p + 46 + nameLen)) === name) {
      const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true)
      const data = zip.subarray(start, start + size)
      if (method === 0) return data
      if (method !== 8) return null
      const inflated = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))
      return new Uint8Array(await new Response(inflated).arrayBuffer())
    }
    p += 46 + nameLen + extraLen + commentLen
  }
  return null
}

function decodeXml(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_, e: string) => {
    if (e[0] === '#') return String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1)))
    return ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" } as Record<string, string>)[e.toLowerCase()]
  })
}

/** word/document.xml -> one line per paragraph. */
export function docxXmlToText(xml: string): string {
  const out: string[] = []
  for (const para of xml.match(/<w:p[\s>][\s\S]*?<\/w:p>/g) ?? []) {
    const text = (para.match(/<w:t(?:\s[^>]*)?>[^<]*<\/w:t>|<w:tab\/>|<w:br\/>/g) ?? [])
      .map((run) => (run === '<w:tab/>' ? '\t' : run === '<w:br/>' ? ' ' : decodeXml(run.replace(/<[^>]+>/g, ''))))
      .join('')
      .trim()
    if (!text) continue
    const style = para.match(/<w:pStyle w:val="([^"]+)"/)?.[1] ?? ''
    const level = /^title$/i.test(style) ? 1 : Number(style.match(/^heading\s*(\d)$/i)?.[1] ?? 0)
    if (level) out.push(`${'#'.repeat(Math.min(level, 6))} ${text}`)
    else out.push(/<w:numPr>/.test(para) ? `• ${text}` : text)
  }
  return out.join('\n')
}

export async function readDocxText(data: ArrayBuffer): Promise<string | null> {
  const xml = await unzipEntry(new Uint8Array(data), 'word/document.xml')
  return xml ? docxXmlToText(new TextDecoder().decode(xml)) : null
}

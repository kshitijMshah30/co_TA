import { deflateRawSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { docxXmlToText, readDocxText, unzipEntry } from '../docxText'

/** Minimal zip writer (local headers + central directory) so the reader is tested on real bytes. */
function zip(files: Record<string, { data: Uint8Array; deflate?: boolean }>): ArrayBuffer {
  const enc = new TextEncoder()
  const locals: Uint8Array[] = []
  const centrals: Uint8Array[] = []
  let offset = 0
  for (const [name, { data, deflate }] of Object.entries(files)) {
    const body = deflate ? new Uint8Array(deflateRawSync(data)) : data
    const n = enc.encode(name)
    const local = new Uint8Array(30 + n.length + body.length)
    const lv = new DataView(local.buffer)
    lv.setUint32(0, 0x04034b50, true)
    lv.setUint16(8, deflate ? 8 : 0, true)
    lv.setUint32(18, body.length, true)
    lv.setUint32(22, data.length, true)
    lv.setUint16(26, n.length, true)
    local.set(n, 30)
    local.set(body, 30 + n.length)
    const central = new Uint8Array(46 + n.length)
    const cv = new DataView(central.buffer)
    cv.setUint32(0, 0x02014b50, true)
    cv.setUint16(10, deflate ? 8 : 0, true)
    cv.setUint32(20, body.length, true)
    cv.setUint32(24, data.length, true)
    cv.setUint16(28, n.length, true)
    cv.setUint32(42, offset, true)
    central.set(n, 46)
    locals.push(local)
    centrals.push(central)
    offset += local.length
  }
  const cdSize = centrals.reduce((s, c) => s + c.length, 0)
  const eocd = new Uint8Array(22)
  const ev = new DataView(eocd.buffer)
  ev.setUint32(0, 0x06054b50, true)
  ev.setUint16(8, centrals.length, true)
  ev.setUint16(10, centrals.length, true)
  ev.setUint32(12, cdSize, true)
  ev.setUint32(16, offset, true)
  const parts = [...locals, ...centrals, eocd]
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0))
  let at = 0
  for (const p of parts) {
    out.set(p, at)
    at += p.length
  }
  return out.buffer
}

const XML = `<?xml version="1.0"?><w:document xmlns:w="x"><w:body>
<w:p><w:pPr><w:pStyle w:val="Title"/></w:pPr><w:r><w:t>Lab 6: Diodes &amp; Rectifiers</w:t></w:r></w:p>
<w:p><w:pPr><w:pStyle w:val="Heading2"/></w:pPr><w:r><w:t>Equipment</w:t></w:r></w:p>
<w:p><w:pPr><w:numPr><w:ilvl w:val="0"/></w:numPr></w:pPr><w:r><w:t xml:space="preserve">1N4001 </w:t></w:r><w:r><w:t>diode</w:t></w:r></w:p>
<w:p><w:r><w:t>Plain</w:t></w:r><w:r><w:tab/><w:t>text</w:t></w:r></w:p>
<w:p/>
</w:body></w:document>`

describe('docxXmlToText', () => {
  it('keeps headings as # lines, list items as bullets, and decodes entities', () => {
    expect(docxXmlToText(XML)).toBe('# Lab 6: Diodes & Rectifiers\n## Equipment\n• 1N4001 diode\nPlain\ttext')
  })
})

describe('unzipEntry / readDocxText', () => {
  const xml = new TextEncoder().encode(XML)
  it('reads a deflated document.xml out of a .docx', async () => {
    const docx = zip({ '[Content_Types].xml': { data: new Uint8Array([60, 47, 62]) }, 'word/document.xml': { data: xml, deflate: true } })
    expect(await readDocxText(docx)).toContain('## Equipment')
  })
  it('reads stored entries and returns null for missing ones', async () => {
    const bytes = new Uint8Array(zip({ 'word/document.xml': { data: xml } }))
    expect(new TextDecoder().decode((await unzipEntry(bytes, 'word/document.xml'))!)).toBe(XML)
    expect(await unzipEntry(bytes, 'word/missing.xml')).toBeNull()
  })
  it('returns null for something that is not a zip', async () => {
    expect(await readDocxText(new TextEncoder().encode('%PDF-1.7 not a zip').buffer as ArrayBuffer)).toBeNull()
  })
})

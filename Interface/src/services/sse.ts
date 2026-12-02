/**
 * Minimal Server-Sent Events reader shared by both HTTP adapters.
 *
 *   event: chunk   data: {"text": "..."}   -> onChunk(text)
 *   event: done    data: <final JSON>      -> resolved value
 *   event: error   data: {"message": "..."} -> rejects
 *
 * Multi-line `data:` fields are joined per the SSE spec. Blank-line delimited.
 */
export async function readSse<T>(body: ReadableStream<Uint8Array>, onChunk: (text: string) => void): Promise<T> {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let final: T | null = null

  const handle = (block: string) => {
    let event = 'message'
    const data: string[] = []
    for (const line of block.split('\n')) {
      if (line.startsWith('event:')) event = line.slice(6).trim()
      else if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''))
    }
    if (!data.length) return
    const text = data.join('\n')
    if (event === 'chunk') {
      const parsed = JSON.parse(text) as { text?: string } | string
      onChunk(typeof parsed === 'string' ? parsed : (parsed.text ?? ''))
    } else if (event === 'done') {
      final = JSON.parse(text) as T
    } else if (event === 'error') {
      const parsed = JSON.parse(text) as { message?: string }
      throw new Error(parsed.message ?? 'Backend reported an error')
    }
  }

  while (true) {
    const { value, done } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    buffer = buffer.replace(/\r\n/g, '\n')
    let idx: number
    while ((idx = buffer.indexOf('\n\n')) !== -1) {
      handle(buffer.slice(0, idx))
      buffer = buffer.slice(idx + 2)
    }
  }
  if (buffer.trim()) handle(buffer)
  if (final === null) throw new Error('Stream ended without a `done` event')
  return final
}

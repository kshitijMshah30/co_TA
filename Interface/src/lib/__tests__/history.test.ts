import { describe, expect, it } from 'vitest'
import { serverHistory, type SaveStatus } from '../history'

/** In-memory stand-in for /api/history with the same version rule as server/db.mjs saveHistory. */
function fakeServer() {
  const db = { state: null as string | null, version: 0, up: true, signedIn: true, proxyError: false }
  const fetchImpl = (async (_url: string, init?: RequestInit) => {
    if (!db.up) throw new TypeError('fetch failed')
    if (db.proxyError) return new Response('', { status: 502 })
    if (!db.signedIn) return new Response('{}', { status: 401 })
    if (!init?.method) return new Response(JSON.stringify({ state: db.state, version: db.version }), { status: 200 })
    const body = JSON.parse(init.body as string) as { state: string; baseVersion: number }
    if (body.baseVersion !== db.version) return new Response(JSON.stringify({ state: db.state, version: db.version }), { status: 409 })
    db.state = body.state
    db.version++
    return new Response(JSON.stringify({ version: db.version }), { status: 200 })
  }) as typeof fetch
  return { db, fetchImpl }
}

async function signedInDevice(fetchImpl: typeof fetch) {
  const h = serverHistory({ fetchImpl, debounceMs: 0, retryMs: 60_000 })
  h.setUser('alice@purdue.edu')
  await h.storage.getItem('k')
  return h
}

describe('serverHistory conflicts', () => {
  it('a tab that lost a save conflict cannot overwrite the newer history later', async () => {
    const { db, fetchImpl } = fakeServer()
    const phone = await signedInDevice(fetchImpl)
    const laptop = await signedInDevice(fetchImpl)

    phone.storage.setItem('k', 'phone chat')
    await phone.flush()
    laptop.storage.setItem('k', 'laptop, stale') // 409: the laptop skipped its reload (TA reply streaming)
    await laptop.flush()
    laptop.storage.setItem('k', 'laptop, stale + reply') // the reply finished: save again
    await laptop.flush()

    expect(db.state).toBe('phone chat')
  })

  it('saves again normally once the tab has reloaded the newer history', async () => {
    const { db, fetchImpl } = fakeServer()
    const phone = await signedInDevice(fetchImpl)
    const laptop = await signedInDevice(fetchImpl)
    let reloads = 0
    laptop.onRemoteChange(() => reloads++)

    phone.storage.setItem('k', 'phone chat')
    await phone.flush()
    laptop.storage.setItem('k', 'laptop, stale')
    await laptop.flush()
    expect(reloads).toBe(1)

    expect(await laptop.storage.getItem('k')).toBe('phone chat') // what rehydrate does
    laptop.storage.setItem('k', 'phone chat + laptop msg')
    await laptop.flush()
    expect(db.state).toBe('phone chat + laptop msg')
  })
})

describe('serverHistory save status', () => {
  it('reports when the server is unreachable and when it comes back', async () => {
    const { db, fetchImpl } = fakeServer()
    const h = await signedInDevice(fetchImpl)
    const seen: SaveStatus[] = []
    h.onStatus((s) => seen.push(s))

    db.up = false
    h.storage.setItem('k', 'one')
    await h.flush()
    db.up = true
    await h.flush() // the retry
    expect(seen).toEqual(['offline', 'ok'])
    expect(db.state).toBe('one')
  })

  it('keeps and retries a save when a proxy answers 5xx (server behind it is down)', async () => {
    const { db, fetchImpl } = fakeServer()
    const h = await signedInDevice(fetchImpl)
    const seen: SaveStatus[] = []
    h.onStatus((s) => seen.push(s))

    db.proxyError = true
    h.storage.setItem('k', 'one')
    await h.flush()
    db.proxyError = false
    await h.flush()
    expect(seen).toEqual(['offline', 'ok'])
    expect(db.state).toBe('one')
  })

  it('reports a failed load and an expired sign-in', async () => {
    const { db, fetchImpl } = fakeServer()
    const h = serverHistory({ fetchImpl, debounceMs: 0 })
    const seen: SaveStatus[] = []
    h.onStatus((s) => seen.push(s))
    h.setUser('alice@purdue.edu')

    db.up = false
    expect(await h.storage.getItem('k')).toBeNull()
    db.up = true
    await h.storage.getItem('k')
    db.signedIn = false
    h.storage.setItem('k', 'one')
    await h.flush()
    expect(seen).toEqual(['load-failed', 'ok', 'expired'])
  })
})

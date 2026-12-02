/**
 * Where the signed-in student's chat history is saved (VITE_HISTORY_STORE).
 *
 *   browser  localStorage, one slot per student (lib/userStorage.ts). Stays on this device.
 *   server   the student server's database (GET/PUT /api/history). Follows the student to any device.
 *
 * Both plug into the session store's Zustand `persist` as its storage, so nothing else in the
 * app knows which one is active. The server version adds three things the browser one doesn't need:
 *   - saves are debounced (typing and streaming change state many times a second)
 *   - every save says which version it was based on; if another device saved first the server
 *     answers 409 and this tab reloads the newer history instead of overwriting it
 *   - when the tab comes back into view it reloads, so a laptop left open picks up phone chats
 */
import type { StateStorage } from 'zustand/middleware'
import { sessionScope } from './userStorage'
import { AUTH_BASE_URL, HISTORY_STORE, REQUIRE_LOGIN } from '../services/config'

export interface HistoryScope {
  readonly where: 'browser' | 'server'
  storage: StateStorage
  /** Whose history to read and write; null = signed out (reads return nothing, writes are dropped). */
  setUser(id: string | null): void
  /** Resolves once every pending save has reached storage. Call before signing out. */
  flush(): Promise<void>
  /** Called when storage has newer history than this tab (another device saved, or the tab came back into view). */
  onRemoteChange(cb: () => void): void
  /** Called whenever saving starts or stops working, so the app can tell the student. */
  onStatus(cb: (status: SaveStatus) => void): void
}

/**
 * Whether the student's chats are reaching storage.
 *   ok          saving normally (or nobody is signed in)
 *   offline     a save failed to reach the server; retrying automatically
 *   load-failed this student's history couldn't be loaded, so nothing is being saved yet
 *   expired     the sign-in expired; nothing is saved until the student signs in again
 */
export type SaveStatus = 'ok' | 'offline' | 'load-failed' | 'expired'

export function browserHistory(scope = sessionScope): HistoryScope {
  return { where: 'browser', storage: scope.storage, setUser: scope.setUser, flush: async () => {}, onRemoteChange: () => {}, onStatus: () => {} }
}

export interface ServerHistoryOptions {
  baseUrl?: string
  fetchImpl?: typeof fetch
  debounceMs?: number
  retryMs?: number
  /** Window-like object for focus/unload events; omitted in tests. */
  win?: Pick<Window, 'addEventListener'> & { document: Pick<Document, 'visibilityState'> }
}

export function serverHistory(options: ServerHistoryOptions = {}): HistoryScope {
  const url = `${(options.baseUrl ?? '').replace(/\/$/, '')}/api/history`
  const doFetch = options.fetchImpl ?? ((...args: Parameters<typeof fetch>) => fetch(...args))
  const debounceMs = options.debounceMs ?? 800
  const retryMs = options.retryMs ?? 5000

  let user: string | null = null
  /** Set once this user's history was read from the server; writes before that are dropped. */
  let loadedFor: string | null = null
  /** Server version this tab last saw; every save is based on it. */
  let version = 0
  let pending: string | null = null
  let timer: ReturnType<typeof setTimeout> | null = null
  /** Saves go one at a time so each one is based on the version the previous one produced. */
  let chain: Promise<void> = Promise.resolve()
  const listeners: Array<() => void> = []
  const notify = () => listeners.forEach((cb) => cb())
  const statusListeners: Array<(s: SaveStatus) => void> = []
  let status: SaveStatus = 'ok'
  const setStatus = (next: SaveStatus) => {
    if (next === status) return
    status = next
    statusListeners.forEach((cb) => cb(next))
  }

  const put = (state: string, keepalive = false) =>
    doFetch(url, {
      method: 'PUT',
      credentials: 'include',
      keepalive,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ state, baseVersion: version }),
    })

  function saveNow(): Promise<void> {
    if (timer) clearTimeout(timer)
    timer = null
    if (pending === null) return chain
    const state = pending
    const forUser = user
    pending = null
    chain = chain.then(async () => {
      if (forUser !== user || loadedFor !== user) return // signed out or switched while waiting
      // Offline, server restarting, or a proxy in front of it answering 5xx: keep the newest
      // unsaved state and try again soon.
      const retryLater = () => {
        if (pending === null && forUser === user) pending = state
        timer ??= setTimeout(() => void saveNow(), retryMs)
        setStatus('offline')
      }
      let res: Response
      try {
        res = await put(state)
      } catch {
        return retryLater()
      }
      if (res.ok) {
        version = ((await res.json()) as { version: number }).version
        setStatus('ok')
      } else if (res.status === 409) {
        // Another device saved first. Its history wins; reload it instead of overwriting it.
        // `version` stays where it was: only a reload (getItem) may adopt the server's version.
        // Adopting it here would let this tab's next save (e.g. once a streaming reply finishes,
        // when the reload was skipped) pass the check and overwrite the other device's chats.
        pending = null
        notify()
      } else if (res.status === 401) {
        loadedFor = null // session expired; the next sign-in reloads
        setStatus('expired')
      } else {
        retryLater()
      }
    })
    return chain
  }

  const storage: StateStorage = {
    async getItem() {
      const forUser = user
      if (!forUser) return null
      let res: Response
      try {
        res = await doFetch(url, { credentials: 'include', headers: { Accept: 'application/json' } })
      } catch {
        if (forUser === user) setStatus('load-failed')
        return null
      }
      if (!res.ok) {
        if (forUser === user) setStatus(res.status === 401 ? 'expired' : 'load-failed')
        return null
      }
      const data = (await res.json()) as { state: string | null; version: number }
      if (forUser !== user) return null
      version = data.version
      loadedFor = forUser
      setStatus('ok')
      return data.state
    },
    setItem(_name, value) {
      if (!user || loadedFor !== user) return
      pending = value
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => void saveNow(), debounceMs)
    },
    removeItem() {
      /* the app never deletes a whole history; deleting sessions is a normal save */
    },
  }

  const win = options.win ?? (typeof window !== 'undefined' ? window : undefined)
  if (win) {
    // Laptop left open while the student used their phone: catch up when they come back.
    win.addEventListener('visibilitychange', () => {
      if (win.document.visibilityState === 'visible' && loadedFor && loadedFor === user) void saveNow().then(notify)
    })
    // Closing the tab: send the last unsaved change (keepalive lets it finish after the page is gone).
    win.addEventListener('pagehide', () => {
      if (pending !== null && loadedFor === user) {
        void put(pending, true).catch(() => {})
        pending = null
      }
    })
  }

  return {
    where: 'server',
    storage,
    setUser(id) {
      if (id === user) return
      if (timer) clearTimeout(timer)
      timer = null
      pending = null
      loadedFor = null
      version = 0
      user = id
      setStatus('ok')
    },
    async flush() {
      await saveNow()
      if (pending !== null) await saveNow()
    },
    onRemoteChange(cb) {
      listeners.push(cb)
    },
    onStatus(cb) {
      statusListeners.push(cb)
    },
  }
}

/** The one the app uses, picked from .env. Server history needs sign-in, so the demo (no login) stays in the browser. */
export const historyScope: HistoryScope =
  REQUIRE_LOGIN && HISTORY_STORE === 'server' ? serverHistory({ baseUrl: AUTH_BASE_URL }) : browserHistory()

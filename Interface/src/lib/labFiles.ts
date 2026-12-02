/**
 * Manuals for uploaded labs, kept in this browser's IndexedDB under the lab id. localStorage
 * holds the lab itself (store/useLabStore.ts) but is far too small for a PDF.
 * Nothing here is sent anywhere; a backend upload endpoint would replace this later.
 */

const DB_NAME = 'ai-ta-lab-manuals'
const STORE = 'manuals'

let opening: Promise<IDBDatabase> | null = null

function db(): Promise<IDBDatabase> {
  opening ??= new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === 'undefined') return reject(new Error('This browser can’t store files.'))
    const req = indexedDB.open(DB_NAME, 1)
    req.onupgradeneeded = () => req.result.createObjectStore(STORE)
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error ?? new Error('Couldn’t open file storage.'))
  }).catch((err: unknown) => {
    opening = null
    throw err
  })
  return opening
}

async function run<T>(mode: IDBTransactionMode, op: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const store = (await db()).transaction(STORE, mode).objectStore(STORE)
  return new Promise<T>((resolve, reject) => {
    const req = op(store)
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error ?? new Error('File storage failed.'))
  })
}

export async function saveManual(labId: string, file: File): Promise<void> {
  await run('readwrite', (s) => s.put(file, labId))
}

export async function loadManual(labId: string): Promise<File | null> {
  const found = await run<unknown>('readonly', (s) => s.get(labId))
  return found instanceof Blob ? (found instanceof File ? found : new File([found], 'manual', { type: found.type })) : null
}

export async function deleteManual(labId: string): Promise<void> {
  await run('readwrite', (s) => s.delete(labId))
}

/**
 * Opens the manual in a new tab (PDF, text) or downloads it (Word). False when it is gone.
 * Call it straight from a click: the tab is opened before the file is read, because Safari
 * blocks tabs opened after an await. If pop-ups are blocked anyway, the file downloads instead.
 */
export async function openManual(labId: string, type: string): Promise<boolean> {
  const viewable = type === 'application/pdf' || type.startsWith('text/')
  const tab = viewable ? window.open('', '_blank') : null
  const file = await loadManual(labId).catch(() => null)
  if (!file) {
    tab?.close()
    return false
  }
  const url = URL.createObjectURL(file)
  if (tab) {
    tab.opener = null
    tab.location.href = url
  } else {
    const a = document.createElement('a')
    a.href = url
    a.download = file.name
    a.click()
  }
  // The tab needs the URL while it loads; free it once it surely has.
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
  return true
}

/** For click handlers: says why nothing opened instead of failing silently. */
export async function openManualOrExplain(labId: string, type: string): Promise<void> {
  if (!(await openManual(labId, type))) window.alert('That manual isn’t stored in this browser anymore. Edit the lab to attach it again.')
}

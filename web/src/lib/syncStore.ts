import { dataRoots, requestPolicy } from './endpoints'
import type { Snapshot } from './model'
import { isCapacitor } from './native'
import { byteLimits, freshness, parseStrictJson, verifySnapshot, verifyVersion } from './nativeState'

export { contentHash, verifySnapshot } from './nativeState'

const dbName = 'fpmi-offline-v1'
const store = 'confirmed'

function openStore(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(dbName, 1)
    request.onupgradeneeded = () => request.result.createObjectStore(store)
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

// The schedule, change log and publication marker are always one atomic record.
export async function readSnapshot(): Promise<Snapshot | undefined> {
  const db = await openStore()
  try {
    const saved = await new Promise<unknown>((resolve, reject) => {
      const req = db.transaction(store).objectStore(store).get('latest')
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error)
    })
    return saved === undefined ? undefined : verifySnapshot(saved)
  } finally { db.close() }
}
async function commit(snapshot: Snapshot) {
  const db = await openStore()
  try {
    return await new Promise<Snapshot | undefined>((resolve, reject) => {
      const tx = db.transaction(store, 'readwrite')
      let competing: Snapshot | undefined
      tx.oncomplete = () => resolve(competing)
      tx.onabort = () => reject(tx.error)
      const records = tx.objectStore(store)
      const latest = records.get('latest')
      latest.onsuccess = () => {
        // Another tab may have committed since our read. Compare inside the
        // transaction, then verify a competing record outside it (async hash).
        let marker
        if (latest.result) {
          try { marker = verifyVersion(latest.result.version) } catch { /* replace a broken marker */ }
        }
        if (marker && marker.contentHash !== snapshot.version.contentHash) {
          try {
            if (freshness(snapshot.version, marker) === 'stale') competing = latest.result
          } catch { competing = latest.result }
        }
        if (!competing) records.put(snapshot, 'latest')
      }
    })
  } finally { db.close() }
}

// Only transport errors and older markers permit trying another mirror. Never
// hide a bad document, split publication or digest mismatch with a fallback.
class Retryable extends Error {}
function transportFailure(): never { throw new Retryable('Schedule network error') }

async function get(root: string, file: keyof Snapshot, query: string, signal: AbortSignal) {
  const response = await fetch(`${root}data/${file}.json?${query}`, { ...requestPolicy, signal }).catch(transportFailure)
  if (!response.ok) throw new Retryable(`Schedule HTTP ${response.status}`)
  if (response.redirected || !/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type') ?? '')) {
    throw new Error('Invalid schedule response')
  }
  const reader = response.body?.getReader()
  if (!reader) throw new Error('Missing schedule body')
  const limit = byteLimits[file], chunks: Uint8Array[] = []
  let size = 0
  while (true) {
    const { done, value } = await reader.read().catch(transportFailure)
    if (done) break
    size += value.byteLength
    if (size > limit) {
      void reader.cancel().catch(() => undefined)
      throw new Error('JSON byte limit exceeded')
    }
    chunks.push(value)
  }
  const bytes = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength }
  return parseStrictJson(bytes, limit)
}

async function download(root: string, signal: AbortSignal, current?: Snapshot): Promise<Snapshot> {
  const version = verifyVersion(await get(root, 'version', `t=${Date.now()}`, signal))
  if (current) {
    const status = freshness(version, current.version)
    if (status === 'unchanged') return current
    if (status === 'stale') throw new Retryable('Stale schedule publication')
  }
  signal.throwIfAborted()
  const query = `v=${version.contentHash}`
  const [schedule, diff] = await Promise.all([get(root, 'schedule', query, signal), get(root, 'diff', query, signal)])
  return verifySnapshot({ version, schedule, diff })
}

async function attempt(root: string, current?: Snapshot) {
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout>
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Retryable('Schedule timeout')), 5_000)
  })
  try {
    return await Promise.race([download(root, controller.signal, current), deadline])
  } finally {
    clearTimeout(timer!)
    controller.abort() // Also abandon the sibling body on partial failure.
  }
}

export async function checkUpdate(current?: Snapshot): Promise<Snapshot> {
  const bundled = import.meta.env.BASE_URL
  let roots = dataRoots()
  // Legacy remote builds can start from a complete local bundle, but only on
  // cold transport failure. Capacitor's APK seed is read separately at boot.
  if (!current && !isCapacitor() && !roots.includes(bundled)) {
    roots = navigator.onLine === false ? [bundled] : [...roots, bundled]
  }
  let lastError: Retryable | undefined
  for (const root of roots) {
    try {
      const next = await attempt(root, current)
      if (next === current) return current
      // Private webviews may deny storage. Still render the verified in-memory copy.
      if (!isCapacitor()) {
        const competing = await commit(next).catch(() => undefined)
        if (competing) {
          const saved = await verifySnapshot(competing).catch(() => undefined)
          if (saved && freshness(next.version, saved.version) === 'stale') return saved
        }
      }
      return next
    } catch (error) {
      if (!(error instanceof Retryable)) throw error
      lastError = error
    }
  }
  throw lastError ?? new Error('No schedule source')
}

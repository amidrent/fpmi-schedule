import type { Diff, Schedule, Snapshot, Version } from './model'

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
    return await new Promise<Snapshot | undefined>((resolve, reject) => {
      const req = db.transaction(store).objectStore(store).get('latest')
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error)
    })
  } finally { db.close() }
}
async function commit(snapshot: Snapshot) {
  const db = await openStore()
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(store, 'readwrite')
      tx.oncomplete = () => resolve()
      tx.onabort = () => reject(tx.error)
      tx.objectStore(store).put(snapshot, 'latest')
    })
  } finally { db.close() }
}

/** Match json.dumps(sort_keys=True, separators=(',', ':')) including ensure_ascii. */
export async function contentHash({ semesterConfig, books, slots }: Schedule) {
  const canonical = JSON.stringify({ semesterConfig, books, slots }, (_, value) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return value
    return Object.fromEntries(Object.keys(value).sort().map(k => [k, value[k]]))
  }).replace(/[\x7f-\uffff]/g, ch => `\\u${ch.charCodeAt(0).toString(16).padStart(4, '0')}`)
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonical))
  return [...new Uint8Array(digest)].map(n => n.toString(16).padStart(2, '0')).join('')
}

export function remoteDataUrl() {
  const base = import.meta.env.VITE_DATA_BASE_URL
  return base ? `${base.replace(/\/+$/, '')}/data/` : undefined
}

async function download(base: string, current?: Snapshot, signal?: AbortSignal): Promise<Snapshot> {
  async function get<T>(path: string): Promise<T> {
    const response = await fetch(base + path, { cache: 'no-store', signal })
    if (!response.ok) throw new Error(`Schedule HTTP ${response.status}`)
    return response.json()
  }
  const version = await get<Version>(`version.json?t=${Date.now()}`)
  if (current && current.version.contentHash === version.contentHash) return current
  const key = encodeURIComponent(version.contentHash)
  const [schedule, diff] = await Promise.all([
    get<Schedule>(`schedule.json?v=${key}`), get<Diff>(`diff.json?v=${key}`),
  ])
  return { version, schedule, diff }
}

export async function verifySnapshot(snapshot: Snapshot) {
  const { version, schedule, diff } = snapshot
  if (version.schemaVersion !== 1 || schedule.schemaVersion !== 1 || !/^[a-f0-9]{64}$/.test(version.contentHash)
    || version.contentHash !== schedule.contentHash || diff.currentHash !== version.contentHash
    || schedule.generatedAt !== version.generatedAt || diff.generatedAt !== version.generatedAt
    || schedule.slots.length !== version.slotCount || !schedule.slots.length || schedule.bells.length !== 8
    || !schedule.facets || diff.added.length + diff.removed.length + diff.changed.length !== version.diffCount
    || await contentHash(schedule) !== version.contentHash) throw new Error('Inconsistent schedule snapshot')
  return snapshot
}
export async function checkUpdate(current?: Snapshot): Promise<Snapshot> {
  const remote = remoteDataUrl()
  const bundled = `${import.meta.env.BASE_URL}data/`
  let publication: Snapshot
  if (remote && (current || navigator.onLine !== false)) {
    try {
      publication = await download(remote, current, AbortSignal.timeout(5_000))
    } catch (error) {
      // Never downgrade a confirmed snapshot or mix files from two publications.
      if (current) throw error
      publication = await download(bundled)
    }
  } else {
    publication = await download(bundled, current)
  }
  if (publication === current) return current
  // Integrity failures are not network failures: reject them on either path.
  const snapshot = await verifySnapshot(publication)
  // Private webviews may deny storage. Still render the verified in-memory copy.
  await commit(snapshot).catch(() => undefined)
  return snapshot
}

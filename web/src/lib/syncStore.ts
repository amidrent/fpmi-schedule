import { dataRoots, requestPolicy } from './endpoints'
import type { Snapshot } from './model'
import { isCapacitor, nativeAdapter, type NativeAdapter } from './native'
import { byteLimits, freshness, initialNativeState, nextNativeState, parseStrictJson, verifySnapshot, verifyVersion,
  type NativeEdit, type NativePreferences, type NativeState } from './nativeState'
import { initialFilters } from './profiles'

export { contentHash, verifySnapshot } from './nativeState'

function hasCode(error: unknown, code: string) {
  return !!error && typeof error === 'object' && 'code' in error && error.code === code
}

type Publication = { snapshot: Snapshot; rejected?: boolean }
type StateProblem = 'read-only' | 'unreadable' | 'unsaved'

/** One queue for APK adoption, user gestures and refresh. The UI may preview
 * unsaved preferences, but a downloaded snapshot is not published until CAS. */
export class NativeSession {
  private readonly pending: (NativeEdit | Publication)[] = []
  private writing?: Promise<void>
  private local?: NativePreferences
  onChange?: () => void

  private constructor(private readonly adapter: NativeAdapter, private readonly boot: NativeState,
    private confirmed: NativeState | null, private problem?: StateProblem) {}

  static async hydrate(adapter = nativeAdapter()) {
    if (!isCapacitor() || !adapter.readEmbeddedSnapshot) throw new Error('Missing local timetable')
    let problem: StateProblem | undefined = !adapter.readState || !adapter.commitState ? 'read-only' : undefined
    let saved: NativeState | null = null
    try { saved = await adapter.readState?.() ?? null }
    catch (error) {
      if (hasCode(error, 'READ_ONLY')) problem = 'read-only'
      else if (hasCode(error, 'IO_ERROR')) problem = 'unreadable'
      else throw error
    }
    // A bad or older APK seed must never displace a valid on-device publication.
    const seed = saved ? await adapter.readEmbeddedSnapshot().catch(() => undefined) : await adapter.readEmbeddedSnapshot()
    const boot = saved ?? initialNativeState(seed!)
    const session = new NativeSession(adapter, boot, saved, problem)
    // Hydration is read-only. Stage home resolution and APK adoption together;
    // React starts the writer only after the picker/dashboard has mounted.
    if (saved) {
      let newer: Snapshot | undefined
      try {
        if (seed && freshness(seed.version, saved.snapshot.version) === 'newer') newer = seed
      } catch { /* equal-time split: retain the committed publication */ }
      if (saved.homeKey || newer) session.pending.push(({ profiles, homeKey, active }) => ({
        active: initialFilters('', profiles, homeKey, active) ?? null, snapshot: newer,
      }))
    }
    return session
  }

  get state() { return this.confirmed ?? this.boot }
  private get locked() { return this.problem === 'read-only' || this.problem === 'unreadable' }
  get view() {
    const preferences = this.local ?? this.pending.reduce<NativePreferences>((current, edit) =>
      typeof edit === 'function' ? { ...current, ...edit(current) } : current, this.state)
    return { preferences, problem: this.problem, change: this.change, retry: this.retry }
  }

  private async write(edit?: NativeEdit) {
    const { readState, commitState } = this.adapter
    if (!readState || !commitState) throw new Error('Missing state bridge')
    for (let attempt = 0; ; attempt++) {
      const base = this.confirmed
      const next = base ? (edit ? nextNativeState(base, edit) : base) : this.boot
      if (next === base) return
      try {
        const { revision } = await commitState({ expectedRevision: base?.revision ?? 0, state: next })
        if (revision !== next.revision) throw new Error('Unconfirmed native revision')
        this.confirmed = next
        return
      } catch (error) {
        if (attempt !== 0 || !hasCode(error, 'CONFLICT')) throw error
        const latest = await readState()
        if (!latest) throw new Error('Missing competing native state')
        this.confirmed = latest
      }
    }
  }

  change = (edit: NativeEdit) => {
    if (this.locked) {
      const current = this.view.preferences
      this.local = { ...current, ...edit(current) }
    } else this.pending.push(edit)
    this.onChange?.()
    return this.problem ? Promise.resolve() : this.retry()
  }

  async install(snapshot: Snapshot) {
    if (this.problem) throw new Error('State not writable')
    const job: Publication = { snapshot }
    this.pending.push(job)
    await this.retry()
    if (job.rejected || this.problem) throw new Error('Schedule not saved')
  }

  retry = (): Promise<void> => {
    if (this.locked) return Promise.resolve()
    return this.writing ??= Promise.resolve().then(async () => {
      try {
        if (!this.confirmed) await this.write()
        while (this.pending.length) {
          const job = this.pending[0]
          if (typeof job === 'function') await this.write(job)
          else {
            try { await this.write(() => ({ snapshot: job.snapshot })) }
            catch (error) {
              if (hasCode(error, 'IO_ERROR') || hasCode(error, 'READ_ONLY') || hasCode(error, 'CONFLICT')) throw error
              // A rejected publication (including an equal-time split after a
              // conflict) must not poison the queue for later user gestures.
              job.rejected = true
            }
          }
          this.pending.shift()
        }
        this.problem = undefined
      } catch (error) {
        // Retain the intended deltas, not a stale serialized record, for explicit retry.
        this.problem = hasCode(error, 'READ_ONLY') ? 'read-only' : 'unsaved'
      } finally {
        this.writing = undefined
        this.onChange?.()
      }
    })
  }
}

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
  if (isCapacitor()) return undefined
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

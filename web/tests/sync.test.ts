import { matchesGlob } from 'node:path'
import * as endpoints from '../src/lib/endpoints'
import type { Snapshot } from '../src/lib/model'
import { blank } from '../src/lib/filters'
import type { NativeAdapter } from '../src/lib/native'
import { byteLimits, initialNativeState, nextNativeState, validateNativeState, type NativeState } from '../src/lib/nativeState'
import { dataCache, runtimeKey, shellManifest } from '../src/lib/offline'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { checkUpdate, contentHash, NativeSession, readSnapshot, verifySnapshot } from '../src/lib/syncStore'
import { checkApkUpdate } from '../src/useSchedule'
import { live as data, snapshot } from './data'
import malformed from './fixtures/native/malformed.json'
import fixture from './fixtures/native/snapshot.json'

const remote = 'https://amidrent.github.io/fpmi-schedule/'
const bundled = import.meta.env.BASE_URL

afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

function servePublication(base: string, source = snapshot) {
  const files = new Map(Object.entries(source).map(([key, value]) => [`${base}data/${key}.json`, value]))
  return async (url: string) => {
    const value = files.get(url.split('?')[0])
    return value ? Response.json(value) : new Response(null, { status: 404 })
  }
}

describe('native schedule sync', () => {
  beforeEach(() => {
    vi.stubEnv('VITE_BUILD_TARGET', 'tauri')
    vi.stubEnv('VITE_DATA_BASE_URL', remote)
  })

  it('fetches one complete remote publication and rechecks only the marker when unchanged', async () => {
    vi.stubEnv('VITE_DATA_BASE_URL', remote.slice(0, -1))
    const fetch = vi.fn(servePublication(remote))
    vi.stubGlobal('fetch', fetch)
    const current = await checkUpdate()
    expect(current).toEqual(snapshot)
    expect(await checkUpdate(current)).toBe(current)
    expect(fetch.mock.calls.map(([url]) => url.split('?')[0])).toEqual(
      ['version', 'schedule', 'diff', 'version'].map(name => `${remote}data/${name}.json`),
    )
  })

  it('starts offline from the whole bundle, even after a partial remote download', async () => {
    const local = servePublication(bundled)
    const fetch = vi.fn(async (url: string) => {
      if (url.startsWith(`${remote}data/version.json`)) return Response.json(snapshot.version)
      if (url.startsWith(remote)) throw new TypeError('offline')
      return local(url)
    })
    vi.stubGlobal('fetch', fetch)
    expect(await checkUpdate()).toEqual(snapshot)
    expect(fetch.mock.calls.slice(-3).map(([url]) => url.split('?')[0])).toEqual(
      ['version', 'schedule', 'diff'].map(name => `${bundled}data/${name}.json`),
    )
  })

  it('does not wait for the network when the device is already offline', async () => {
    vi.stubGlobal('navigator', { onLine: false })
    const fetch = vi.fn(servePublication(bundled))
    vi.stubGlobal('fetch', fetch)
    expect(await checkUpdate()).toEqual(snapshot)
    expect(fetch).toHaveBeenCalledTimes(3)
  })

  it('keeps the confirmed snapshot instead of falling back on a warm start', async () => {
    const fetch = vi.fn(servePublication(bundled))
    vi.stubGlobal('fetch', fetch)
    await expect(checkUpdate(snapshot)).rejects.toThrow('HTTP 404')
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it.each([remote, bundled])('rejects changed content at %s even with matching advertised hashes', async base => {
    const corrupt = structuredClone(snapshot)
    corrupt.schedule.slots[0].roomRaw = 'Changed'
    vi.stubGlobal('fetch', servePublication(base, corrupt))
    await expect(checkUpdate()).rejects.toThrow('Inconsistent schedule snapshot')
  })
})

const small = fixture as Snapshot
const mirror = 'https://mirror.example.org/timetable/'

async function nextPublication() {
  const next = structuredClone(small)
  next.version.generatedAt = next.schedule.generatedAt = next.diff.generatedAt = '2026-09-02T00:00:00Z'
  next.schedule.books[0].name = 'Updated'
  const digest = await contentHash(next.schedule)
  next.version.contentHash = next.schedule.contentHash = next.diff.currentHash = digest
  return next
}

describe('authoritative Android session', () => {
  const initial = () => initialNativeState(small)
  function adapter(saved: NativeState | null, seed = small) {
    return {
      host: 'android', readState: vi.fn(async () => saved), readEmbeddedSnapshot: vi.fn(async () => seed),
      commitState: vi.fn<NonNullable<NativeAdapter['commitState']>>(async ({ state }) => {
        await validateNativeState(state)
        return { revision: state.revision }
      }),
    } satisfies NativeAdapter
  }
  beforeEach(() => vi.stubEnv('VITE_BUILD_TARGET', 'capacitor'))

  it('creates only revision one with no implicit choice, never opens IndexedDB, and skips identical writes', async () => {
    const open = vi.fn()
    vi.stubGlobal('indexedDB', { open })
    const api = adapter(null)
    const session = await NativeSession.hydrate(api)
    expect(api.readState).toHaveBeenCalledBefore(api.readEmbeddedSnapshot)
    expect(api.commitState).not.toHaveBeenCalled()
    await session.retry()
    expect(api.readEmbeddedSnapshot).toHaveBeenCalledBefore(api.commitState)
    expect(api.commitState).toHaveBeenCalledWith({ expectedRevision: 0, state: initial() })
    await session.change(() => ({ density: 'standard' }))
    expect(api.commitState).toHaveBeenCalledOnce()
    expect(await readSnapshot()).toBeUndefined()
    expect(open).not.toHaveBeenCalled()
  })

  it('adopts a newer APK and applies the pinned home in one transaction, retaining all other settings', async () => {
    const newer = await nextPublication()
    const home = { ...blank(), c: ['2'] }
    const saved = nextNativeState(initial(), () => ({ active: blank(), profiles: [{ name: 'Курс', filters: home }],
      homeKey: '?c=2', notifications: { enabled: true, leadMinutes: 10 }, density: 'compact', tourDone: true }))
    const api = adapter(saved, newer)
    const session = await NativeSession.hydrate(api)
    expect(session.view.preferences.active).toEqual(home)
    expect(api.commitState).not.toHaveBeenCalled()
    await session.retry()
    expect(api.commitState).toHaveBeenCalledOnce()
    expect(session.state).toMatchObject({ ...saved, revision: 3, active: home, snapshot: newer,
      selection: [{ id: '9c38e377fb3e' }] })
    const oldApk = adapter(session.state)
    const later = await NativeSession.hydrate(oldApk)
    await later.retry()
    expect(later.state).toBe(session.state)
    oldApk.readEmbeddedSnapshot.mockRejectedValueOnce(new Error('Damaged APK'))
    const withoutSeed = await NativeSession.hydrate(oldApk)
    await withoutSeed.retry()
    expect(withoutSeed.state).toBe(session.state)
    expect(oldApk.commitState).not.toHaveBeenCalled()
  })

  it('serializes overlapping saves and a refresh without publishing data before acknowledgement', async () => {
    const api = adapter(initial()), next = await nextPublication()
    const session = await NativeSession.hydrate(api)
    let finish!: (value: { revision: number }) => void
    api.commitState.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    const refresh = session.install(next)
    const choice = session.change(() => ({ active: { ...blank(), c: ['2'] } }))
    const tour = session.change(() => ({ tourDone: true }))
    await Promise.resolve()
    expect(api.commitState).toHaveBeenCalledOnce()
    expect(session.state.snapshot).toBe(small)
    expect(session.view.preferences.tourDone).toBe(true)
    finish({ revision: 2 })
    await Promise.all([choice, refresh, tour])
    expect(api.commitState.mock.calls.map(([v]) => v.expectedRevision)).toEqual([1, 2, 3])
    expect(session.state).toMatchObject({ revision: 4, snapshot: next, tourDone: true, selection: [{ id: '9c38e377fb3e' }] })
    expect(session.view.problem).toBeUndefined()
  })

  it('re-reads and rebases just the intent once on conflict, preserving a concurrent publication and consent', async () => {
    const api = adapter(initial()), newer = await nextPublication()
    const session = await NativeSession.hydrate(api)
    const other = nextNativeState(initial(), () => ({ snapshot: newer, active: blank(), density: 'compact',
      notifications: { enabled: true, leadMinutes: 15 }, appearance: { mode: 'light', palette: 'onyx' } }))
    api.commitState.mockRejectedValueOnce({ code: 'CONFLICT' })
    api.readState.mockResolvedValueOnce(other)
    await session.change(current => ({ appearance: { ...current.appearance, mode: 'dark' } }))
    expect(api.readState).toHaveBeenCalledTimes(2)
    expect(api.commitState.mock.calls.map(([v]) => v.expectedRevision)).toEqual([1, 2])
    expect(session.state).toEqual({ ...other, revision: 3, appearance: { mode: 'dark', palette: 'onyx' } })
  })

  it('does not install a late refresh after a competing commit wins with fresher data', async () => {
    const api = adapter(initial()), next = await nextPublication()
    const session = await NativeSession.hydrate(api)
    const latest = structuredClone(next)
    latest.schedule.books[0].name = 'Newest'
    latest.schedule.generatedAt = latest.diff.generatedAt = latest.version.generatedAt = '2026-09-03T00:00:00Z'
    latest.version.contentHash = latest.schedule.contentHash = latest.diff.currentHash = await contentHash(latest.schedule)
    const other = nextNativeState(initial(), () => ({ snapshot: latest, density: 'compact' }))
    api.commitState.mockRejectedValueOnce({ code: 'CONFLICT' })
    api.readState.mockResolvedValueOnce(other)
    await session.install(next)
    expect(session.state).toBe(other)
    expect(api.commitState).toHaveBeenCalledOnce()
  })

  it('rejects an equal-time split on conflict without blocking a queued preference save', async () => {
    const api = adapter(initial()), next = await nextPublication()
    const session = await NativeSession.hydrate(api)
    const rival = structuredClone(next)
    rival.schedule.books[0].name = 'Rival'
    rival.version.contentHash = rival.schedule.contentHash = rival.diff.currentHash = await contentHash(rival.schedule)
    api.commitState.mockRejectedValueOnce({ code: 'CONFLICT' })
    api.readState.mockResolvedValueOnce(nextNativeState(initial(), () => ({ snapshot: rival })))
    const refresh = session.install(next)
    const edit = session.change(() => ({ density: 'compact' }))
    await expect(refresh).rejects.toThrow('not saved')
    await edit
    expect(session.state).toMatchObject({ revision: 3, snapshot: rival, density: 'compact' })
    expect(session.view.problem).toBeUndefined()
  })

  it('stops on the second conflict and keeps unsaved intent for explicit retry', async () => {
    const api = adapter(initial())
    const session = await NativeSession.hydrate(api)
    api.commitState.mockRejectedValueOnce({ code: 'CONFLICT' }).mockRejectedValueOnce({ code: 'CONFLICT' })
    api.readState.mockResolvedValueOnce({ ...initial(), revision: 2, tourDone: true })
    await session.change(() => ({ density: 'compact' }))
    expect(session.view.problem).toBe('unsaved')
    expect(session.state.density).toBe('standard')
    expect(api.commitState).toHaveBeenCalledTimes(2)
    expect(api.readState).toHaveBeenCalledTimes(2)
    await session.retry()
    expect(session.state).toMatchObject({ revision: 3, tourDone: true, density: 'compact' })
    expect(session.view.problem).toBeUndefined()
  })

  it('keeps a verified seed usable on disk failure and retries creation before user changes', async () => {
    const api = adapter(null)
    api.commitState.mockRejectedValueOnce({ code: 'IO_ERROR' })
    const session = await NativeSession.hydrate(api)
    await session.retry()
    expect(session.state).toEqual(initial())
    expect(session.view.problem).toBe('unsaved')
    await session.change(() => ({ active: blank() }))
    expect(session.view.preferences.active).toEqual(blank())
    expect(api.commitState).toHaveBeenCalledOnce()
    await session.retry()
    expect(api.commitState.mock.calls.map(([v]) => v.expectedRevision)).toEqual([0, 0, 1])
    expect(session.state.active).toEqual(blank())
    expect(session.view.problem).toBeUndefined()
  })

  it('never treats a failed read as an empty store or overwrites unreadable saved choices', async () => {
    const api = adapter(initial())
    api.readState.mockRejectedValueOnce({ code: 'IO_ERROR' })
    const session = await NativeSession.hydrate(api)
    expect(session.state.snapshot).toBe(small)
    expect(session.view.problem).toBe('unreadable')
    await session.change(() => ({ density: 'compact' }))
    await session.retry()
    expect(api.commitState).not.toHaveBeenCalled()
  })

  it('uses read-only local recovery for a future schema without overwriting it', async () => {
    const api = adapter(null)
    api.readState.mockRejectedValueOnce({ code: 'READ_ONLY' })
    const session = await NativeSession.hydrate(api)
    expect(session.view.problem).toBe('read-only')
    await session.change(() => ({ active: blank() }))
    await session.retry()
    expect(session.state.notifications.enabled).toBe(false)
    expect(api.commitState).not.toHaveBeenCalled()
  })
})

describe('ordered complete-root attempts', () => {
  beforeEach(() => {
    vi.spyOn(endpoints, 'dataRoots').mockReturnValue([remote, mirror])
    vi.stubEnv('VITE_BUILD_TARGET', 'capacitor')
  })

  it.each(['CORS', 'HTTP', 'stale'])('starts over on the next root after %s', async failure => {
    const next = await nextPublication(), serve = servePublication(mirror, next)
    const fetch = vi.fn(async (url: string) => {
      if (url.startsWith(mirror)) return serve(url)
      if (failure === 'CORS') throw new TypeError('Failed to fetch')
      if (failure === 'HTTP') return new Response(null, { status: 503 })
      return Response.json({ ...next.version, generatedAt: '2026-08-31T23:59:59Z' })
    })
    vi.stubGlobal('fetch', fetch)
    expect(await checkUpdate(small)).toEqual(next)
    expect(fetch.mock.calls.map(([url]) => url.split('?')[0])).toEqual([
      `${remote}data/version.json`, `${mirror}data/version.json`, `${mirror}data/schedule.json`, `${mirror}data/diff.json`,
    ])
    for (const [url] of fetch.mock.calls.slice(2)) expect(url).toMatch(`?v=${next.version.contentHash}`)
    expect(fetch).toHaveBeenCalledWith(expect.stringMatching(/version\.json\?t=\d+$/), expect.objectContaining({
      cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error',
    }))
  })

  it('never assembles two partial mirrors, even when their markers agree', async () => {
    const next = await nextPublication()
    const fetch = vi.fn(async (url: string) => {
      const root = url.startsWith(remote) ? remote : mirror
      if (url.includes(root === remote ? 'diff.json' : 'schedule.json')) return new Response(null, { status: 404 })
      return servePublication(root, next)(url)
    })
    vi.stubGlobal('fetch', fetch)
    await expect(checkUpdate(small)).rejects.toThrow('HTTP 404')
    expect(fetch).toHaveBeenCalledTimes(6)
  })

  it('gives the marker and both bodies one shared five-second deadline per root', async () => {
    const next = await nextPublication()
    vi.useFakeTimers()
    const signals: AbortSignal[] = []
    const fetch = vi.fn(async (url: string, init: RequestInit) => {
      signals.push(init.signal!)
      if (url.startsWith(mirror)) return Response.json(small.version)
      if (url.includes('version.json')) {
        await new Promise(resolve => setTimeout(resolve, 4_000))
        return Response.json(next.version)
      }
      return new Promise<Response>(() => {})
    })
    vi.stubGlobal('fetch', fetch)
    const result = checkUpdate(small)
    await vi.advanceTimersByTimeAsync(4_999)
    expect(fetch).toHaveBeenCalledTimes(3)
    expect(signals[0].aborted).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(await result).toBe(small)
    expect(signals[0].aborted).toBe(true)
    expect(signals[1]).toBe(signals[0])
    expect(signals[2]).toBe(signals[0])
    expect(signals[3]).not.toBe(signals[0])
    expect(fetch).toHaveBeenCalledTimes(4)
  })

  it.each(malformed.markers)('rejects $case before loading any bodies', async ({ generatedAt, contentHash, retryMirror }) => {
    const fetch = vi.fn(async () => Response.json({ ...small.version, generatedAt, contentHash }))
    vi.stubGlobal('fetch', fetch)
    await expect(checkUpdate(small)).rejects.toThrow()
    expect(fetch).toHaveBeenCalledTimes(retryMirror ? 2 : 1)
  })

  it.each(['split', 'digest', 'bells', 'facets'])('does not hide %s corruption behind a healthy mirror', async failure => {
    const corrupt = structuredClone(small)
    if (failure === 'split') corrupt.diff.generatedAt = '2026-09-02T00:00:00Z'
    if (failure === 'digest') corrupt.schedule.books[0].name = 'Wrong'
    if (failure === 'bells') corrupt.schedule.bells.reverse()
    if (failure === 'facets') corrupt.schedule.facets.groups.reverse()
    const fetch = vi.fn((url: string) => url.startsWith(remote) ? servePublication(remote, corrupt)(url) : servePublication(mirror, small)(url))
    vi.stubGlobal('fetch', fetch)
    await expect(checkUpdate()).rejects.toThrow('Inconsistent')
    expect(fetch).toHaveBeenCalledTimes(3)
  })

  it.each(['version', 'schedule', 'diff'] as const)('caps decoded bytes of %s independently of Content-Length', async file => {
    const fetch = vi.fn(async (url: string) => {
      if (!url.includes(`${file}.json`)) return servePublication(remote, small)(url)
      return new Response(new Uint8Array(byteLimits[file] + 1), { headers: { 'content-type': 'application/json', 'content-length': '1' } })
    })
    vi.stubGlobal('fetch', fetch)
    await expect(checkUpdate()).rejects.toThrow('byte limit')
    expect(fetch.mock.calls.every(([url]) => url.startsWith(remote))).toBe(true)
  })

  it('strictly parses even an unchanged marker and never accepts MIME confusion or redirects', async () => {
    const invalid = [
      new Response(JSON.stringify(small.version)),
      new Response(new Uint8Array([255]), { headers: { 'content-type': 'application/json' } }),
      new Response(`{"slotCount":1,${JSON.stringify(small.version).slice(1)}`, { headers: { 'content-type': 'application/json' } }),
      Response.json({ ...small.version, extra: true }), Response.json({ ...small.version, schemaVersion: 2 }),
      Response.json({ ...small.version, slotCount: small.version.slotCount + 1 }),
      Object.defineProperty(Response.json(small.version), 'redirected', { value: true }),
    ]
    for (const response of invalid) {
      const fetch = vi.fn(async () => response)
      vi.stubGlobal('fetch', fetch)
      await expect(checkUpdate(small)).rejects.toThrow()
      expect(fetch).toHaveBeenCalledOnce()
    }
  })
})

describe('browser publication storage', () => {
  it('preserves a competing tab’s later record and rejects a concurrent equal-time split', async () => {
    const other = await nextPublication(), put = vi.fn()
    // Simulate a second tab writing between the initial read and the readwrite transaction.
    const lookup = { result: other, onsuccess: vi.fn() }
    const tx = { oncomplete: vi.fn(), objectStore: () => ({ put, get: () => {
      queueMicrotask(() => { lookup.onsuccess(); tx.oncomplete() })
      return lookup
    } }) }
    const request = { onsuccess: vi.fn(), result: { transaction: () => tx, close: vi.fn() } }
    vi.stubGlobal('indexedDB', { open: () => { queueMicrotask(() => request.onsuccess()); return request } })
    vi.stubGlobal('fetch', servePublication(bundled, small))
    expect(await checkUpdate()).toEqual(other)
    other.version.generatedAt = other.schedule.generatedAt = other.diff.generatedAt = small.version.generatedAt
    await expect(checkUpdate()).rejects.toThrow('Inconsistent')
    expect(put).not.toHaveBeenCalled()
  })
  it('continues in memory when IndexedDB is denied and preserves the last meaningful diff', async () => {
    const open = vi.fn(() => { throw new Error('denied') })
    vi.stubGlobal('indexedDB', { open })
    const source = structuredClone(small)
    source.diff.previousHash = 'a'.repeat(64)
    source.diff.added = [source.schedule.slots[0]]
    source.version.diffCount = 1
    const fetch = vi.fn(servePublication(bundled, source))
    vi.stubGlobal('fetch', fetch)
    const current = await checkUpdate()
    expect(current).toEqual(source)
    expect(open).toHaveBeenCalledOnce()
    expect(await checkUpdate(current)).toBe(current)
    expect(fetch).toHaveBeenCalledTimes(4)
    expect(open).toHaveBeenCalledOnce()
  })
})

describe('optional APK update', () => {
  const apkUrl = 'https://github.com/amidrent/fpmi-schedule/releases/download/v1.10.0/app.apk'
  const update = { version: '1.10.0', apkUrl }

  beforeEach(() => {
    vi.stubEnv('VITE_BUILD_TARGET', 'tauri')
    vi.stubEnv('VITE_DATA_BASE_URL', remote)
  })

  it('checks only in the native build and accepts a newer stable release', async () => {
    vi.stubEnv('VITE_BUILD_TARGET', '')
    const fetch = vi.fn(async () => Response.json(update))
    vi.stubGlobal('fetch', fetch)
    expect(await checkApkUpdate()).toBeUndefined()
    expect(fetch).not.toHaveBeenCalled()
    vi.stubEnv('VITE_BUILD_TARGET', 'tauri')
    expect(await checkApkUpdate()).toEqual(update)
    expect(fetch).toHaveBeenCalledWith(`${remote}data/app-version.json`, expect.objectContaining({ cache: 'no-store' }))
  })

  it('silently ignores a missing, unreachable or malformed manifest', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockRejectedValueOnce(new TypeError('offline')).mockResolvedValueOnce(new Response('not JSON')))
    await expect(checkApkUpdate()).resolves.toBeUndefined()
    await expect(checkApkUpdate()).resolves.toBeUndefined()
    await expect(checkApkUpdate()).resolves.toBeUndefined()
  })

  it.each(['0.0.4', '0.0.3', '0.0.2', '0.0.1', '0.0.0', '1.2', '2.01.0', '2.0.0-beta', 2])('ignores version %s', async version => {
    vi.stubGlobal('fetch', async () => Response.json({ ...update, version }))
    expect(await checkApkUpdate()).toBeUndefined()
  })

  it.each([
    apkUrl.replace('https:', 'http:'), apkUrl.replace('github.com', 'github.com.example.org'),
    apkUrl.replace('releases/', 'releases-evil/'), apkUrl.replace('download/', '%2e%2e/'), null,
  ])('rejects untrusted release URL %s', async url => {
    vi.stubGlobal('fetch', async () => Response.json({ ...update, apkUrl: url }))
    expect(await checkApkUpdate()).toBeUndefined()
  })
})

describe('publication integrity', () => {
  it('verifies the actual Python snapshot, independently of serialization order and wall clock', async () => {
    expect(await verifySnapshot(snapshot)).toBe(snapshot)
    expect(await contentHash({ ...data, generatedAt: 'later' })).toBe(data.contentHash)
  })
  it('rejects a split deployment and a changed lesson even if the advertised hashes agree', async () => {
    await expect(verifySnapshot({ ...snapshot, version: { ...snapshot.version, contentHash: 'a'.repeat(64) } })).rejects.toThrow()
    await expect(verifySnapshot({ ...snapshot, diff: { ...snapshot.diff, currentHash: 'b'.repeat(64) } })).rejects.toThrow()
    const corrupt = structuredClone(snapshot)
    corrupt.schedule.slots[2].roomRaw = 'Wrong room'
    await expect(verifySnapshot(corrupt)).rejects.toThrow()
  })
  it('checks diff membership, unique change IDs, fields and both slot shapes, not the previous local hash', async () => {
    const candidate = structuredClone(small)
    const [after, added, removed] = candidate.schedule.slots
    candidate.diff.previousHash = 'b'.repeat(64)
    candidate.diff.changed = [{ id: after.id, before: { ...after, start: '09:00' }, after: structuredClone(after), fields: ['start'] }]
    candidate.diff.added = [added]
    candidate.diff.removed = [{ ...removed, id: '123456abcdef' }]
    candidate.version.diffCount = 3
    expect(await verifySnapshot(candidate)).toBe(candidate)
    const broken: ((s: Snapshot) => void)[] = [
      s => { s.diff.changed[0].id = added.id }, s => { s.diff.changed[0].before.id = added.id },
      s => { s.diff.changed[0].after.start = '11:00' }, s => { s.diff.changed[0].before.start = '99:99' },
      s => { s.diff.changed[0].fields = ['start', 'start'] }, s => { s.diff.changed[0].fields = ['end'] },
      s => { s.diff.removed[0].id = removed.id }, s => { s.diff.added[0] = after },
      s => { s.version.diffCount++ }, s => { Object.assign(s.diff, { schemaVersion: 1 }) },
    ]
    for (const mutate of broken) {
      const invalid = structuredClone(candidate)
      mutate(invalid)
      await expect(verifySnapshot(invalid)).rejects.toThrow()
    }
  })
  it('keeps the publication marker out of shell precache and uses a bounded NetworkFirst fallback', () => {
    const precached = (path: string) => shellManifest.globPatterns.some(g => matchesGlob(path, g))
      && !shellManifest.globIgnores.some(g => matchesGlob(path, g))
    expect(precached('index.html')).toBe(true)
    expect(precached('assets/font.woff2')).toBe(true)
    expect(precached('data/preview.png')).toBe(false)
    for (const name of ['version', 'schedule', 'diff']) {
      const path = `data/${name}.json`
      expect(precached(path)).toBe(false)
      const url = `https://example.org/pages/${path}`
      expect(runtimeKey(`${url}?v=123&t=456`)).toBe(url)
    }
    expect(shellManifest.maximumFileSizeToCacheInBytes).toBeGreaterThanOrEqual(5 * 1024 ** 2)
    expect(dataCache.networkTimeoutSeconds).toBe(3)
  })
})

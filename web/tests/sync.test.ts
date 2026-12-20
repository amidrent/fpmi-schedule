import { matchesGlob } from 'node:path'
import { dataCache, runtimeKey, shellManifest } from '../src/lib/offline'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { checkUpdate, contentHash, verifySnapshot } from '../src/lib/syncStore'
import { checkApkUpdate } from '../src/useSchedule'
import { live as data, snapshot } from './data'

const remote = 'https://amidrent.github.io/fpmi-schedule/'
const bundled = import.meta.env.BASE_URL

afterEach(() => {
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
  beforeEach(() => { vi.stubEnv('VITE_DATA_BASE_URL', remote) })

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

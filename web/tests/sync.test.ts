import { matchesGlob } from 'node:path'
import { dataCache, runtimeKey, shellManifest } from '../src/lib/offline'
import { describe, expect, it } from 'vitest'
import { contentHash, verifySnapshot } from '../src/lib/syncStore'
import { live as data, snapshot } from './data'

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

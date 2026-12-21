// @vitest-environment jsdom
import { webcrypto } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import session from '../src/data/session.json'
import { endpoints } from '../src/lib/endpoints'
import { approvedLink, backHandler, checkApkUpdate, haptic, installNativeLinks, nativeAdapter, shareBaseUrl, startTelegram } from '../src/lib/native'
import fixture from './fixtures/native/snapshot.json'

const seed = {
  version: JSON.stringify(fixture.version), schedule: JSON.stringify(fixture.schedule), diff: JSON.stringify(fixture.diff),
}
const runtime = () => ({
  isNativePlatform: vi.fn(() => true), getPlatform: vi.fn(() => 'android'),
  isPluginAvailable: vi.fn(() => true), Plugins: { FpmiBridge: { readEmbeddedSnapshot: vi.fn(async () => seed), openExternal: vi.fn() } },
})

beforeEach(() => {
  vi.stubEnv('VITE_BUILD_TARGET', '')
  vi.stubGlobal('crypto', webcrypto)
  vi.stubGlobal('matchMedia', () => ({ matches: false }))
  vi.stubGlobal('fetch', vi.fn())
})
afterEach(() => {
  document.querySelectorAll('script').forEach(s => s.remove())
  history.replaceState(null, '', '/')
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('platform boundary', () => {
  it('does not even probe a native runtime during import, web or installed PWA boot', async () => {
    const cap = runtime()
    vi.stubGlobal('Capacitor', cap)
    vi.resetModules()
    const api = await import('../src/lib/native')
    expect(api.nativeAdapter()).toEqual({ host: 'web' })
    api.startTelegram(vi.fn())
    vi.stubGlobal('matchMedia', (q: string) => ({ matches: q === '(display-mode: standalone)' }))
    expect(api.nativeAdapter()).toEqual({ host: 'pwa' })
    expect(await api.checkApkUpdate()).toBeUndefined()
    expect(cap.isNativePlatform).not.toHaveBeenCalled()
    expect(cap.isPluginAvailable).not.toHaveBeenCalled()
    expect(document.querySelector('script')).toBeNull()
    expect(fetch).not.toHaveBeenCalled()
  })
  it('only loads the Telegram SDK on its web launch signals', () => {
    history.replaceState(null, '', '/?day=2026-09-01#tgWebAppPlatform=web')
    const connected = vi.fn()
    startTelegram(connected)
    const script = document.querySelector('script')!
    expect(script.src).toBe('https://telegram.org/js/telegram-web-app.js')
    expect(connected).not.toHaveBeenCalled()
    vi.stubGlobal('Telegram', { WebApp: {} })
    script.dispatchEvent(new Event('load'))
    expect(connected).toHaveBeenCalledOnce()
    expect(nativeAdapter()).toEqual({ host: 'telegram' })
  })
  it('retains Telegram handshake, insets, haptics and Back cleanup without native calls', async () => {
    const cap = runtime(), connected = vi.fn(), close = vi.fn()
    const BackButton = { show: vi.fn(), hide: vi.fn(), onClick: vi.fn(), offClick: vi.fn() }
    const app = { ready: vi.fn(), expand: vi.fn(), safeAreaInset: { top: 6 }, contentSafeAreaInset: { top: 2 },
      HapticFeedback: { selectionChanged: vi.fn() }, BackButton }
    vi.stubGlobal('Capacitor', cap)
    vi.stubGlobal('Telegram', { WebApp: app })
    startTelegram(connected)
    expect(nativeAdapter()).toEqual({ host: 'telegram' })
    expect(connected).toHaveBeenCalledOnce()
    expect(app.ready).toHaveBeenCalledOnce()
    expect(app.expand).toHaveBeenCalledOnce()
    expect(document.documentElement.style.getPropertyValue('--tg-top')).toBe('8px')
    haptic()
    expect(app.HapticFeedback.selectionChanged).toHaveBeenCalledOnce()
    const cleanup = backHandler(close)
    expect(BackButton.onClick).toHaveBeenCalledWith(close)
    cleanup?.()
    expect(BackButton.offClick).toHaveBeenCalledWith(close)
    expect(BackButton.hide).toHaveBeenCalledOnce()
    await checkApkUpdate()
    expect(cap.isNativePlatform).not.toHaveBeenCalled()
    expect(fetch).not.toHaveBeenCalled()
  })
  it.each(['android', 'ios'])('requires the native build and plugin before lazily binding %s', host => {
    const cap = runtime(), ready = vi.fn()
    cap.getPlatform.mockReturnValue(host)
    vi.stubGlobal('Capacitor', cap)
    vi.stubGlobal('Telegram', { WebApp: { ready } })
    vi.stubEnv('VITE_BUILD_TARGET', 'capacitor')
    startTelegram(vi.fn())
    expect(ready).not.toHaveBeenCalled()
    const adapter = nativeAdapter()
    expect(adapter.host).toBe(host)
    expect(cap.isPluginAvailable).toHaveBeenCalledWith('FpmiBridge')
    expect(cap.Plugins.FpmiBridge.readEmbeddedSnapshot).not.toHaveBeenCalled()
    expect(adapter.checkOta).toBeUndefined()
    expect(fetch).not.toHaveBeenCalled()
    return expect(adapter.readEmbeddedSnapshot!()).resolves.toEqual(fixture)
  })
  it('fails closed without the platform, plugin or required method, never falling through to web or Telegram', () => {
    vi.stubEnv('VITE_BUILD_TARGET', 'capacitor')
    history.replaceState(null, '', '/#tgWebAppVersion=1')
    const cap = runtime()
    vi.stubGlobal('Capacitor', cap)
    startTelegram(vi.fn())
    expect(document.querySelector('script')).toBeNull()
    cap.isNativePlatform.mockReturnValueOnce(false)
    expect(nativeAdapter).toThrow()
    cap.getPlatform.mockReturnValueOnce('web')
    expect(nativeAdapter).toThrow()
    cap.isPluginAvailable.mockReturnValueOnce(false)
    expect(nativeAdapter).toThrow()
    vi.stubGlobal('Capacitor', { ...cap, Plugins: {} })
    expect(nativeAdapter).toThrow()
    expect(fetch).not.toHaveBeenCalled()
  })
  it('rejects corrupt, duplicate-key and oversized packaged JSON without a network fallback', async () => {
    vi.stubEnv('VITE_BUILD_TARGET', 'capacitor')
    const cap = runtime()
    vi.stubGlobal('Capacitor', cap)
    for (const broken of [
      { ...seed, version: `{"schemaVersion":1,${seed.version.slice(1)}` },
      { ...seed, version: ' '.repeat(16 * 1024) + seed.version },
      { ...seed, schedule: JSON.stringify({ ...fixture.schedule, slots: [] }) },
      { ...seed, diff: JSON.stringify({ ...fixture.diff, currentHash: 'a'.repeat(64) }) },
    ]) {
      cap.Plugins.FpmiBridge.readEmbeddedSnapshot.mockResolvedValueOnce(broken)
      await expect(nativeAdapter().readEmbeddedSnapshot!()).rejects.toThrow()
    }
    expect(fetch).not.toHaveBeenCalled()
  })
  it('routes only exact session, attribution, Drive and release links to the external handler', async () => {
    vi.stubEnv('VITE_BUILD_TARGET', 'capacitor')
    const cap = runtime(), open = cap.Plugins.FpmiBridge.openExternal
    vi.stubGlobal('Capacitor', cap)
    const external = nativeAdapter().openExternal!
    const folder = 'https://drive.google.com/drive/folders/abc_123-xyz'
    const urls = [...Object.values(session.sources), 'https://www.openstreetmap.org/copyright', endpoints().releasesUrl,
      folder, 'https://drive.google.com/file/d/abc/view']
    for (const url of urls) {
      await external(url)
      expect(open).toHaveBeenLastCalledWith({ url })
    }
    for (const url of ['intent://example', 'javascript:void(0)', 'https://localhost/', 'https://fpmi.bsu.by/',
      session.sources['RU-1'] + '&x=1', folder.replace('https:', 'http:'), folder.replace('https://', 'https://guest@'),
      folder.replace('.com', '.com.example.org'), folder + '?next=x', folder + '#fragment', folder + '%2f',
      folder + '/../xyz', folder + '\n', endpoints().releasesUrl + '../']) {
      expect(approvedLink(url)).toBe(false)
      await expect(external(url)).rejects.toThrow()
    }
    expect(open).toHaveBeenCalledTimes(urls.length)
  })
  it('blocks synthetic anchor navigation and lets Android Back fall through after sheet cleanup', () => {
    vi.stubEnv('VITE_BUILD_TARGET', 'capacitor')
    const cap = runtime(), close = vi.fn()
    vi.stubGlobal('Capacitor', cap)
    const remove = installNativeLinks(), cleanup = backHandler(close)
    const anchor = document.body.appendChild(document.createElement('a'))
    try {
      anchor.href = session.sources.timetable
      const child = anchor.appendChild(document.createElement('span'))
      expect(child.dispatchEvent(new MouseEvent('click', { cancelable: true, bubbles: true }))).toBe(false)
      expect(cap.Plugins.FpmiBridge.openExternal).not.toHaveBeenCalled()
      expect(window.dispatchEvent(new Event('fpmi-back', { cancelable: true }))).toBe(false)
      expect(close).toHaveBeenCalledOnce()
    } finally { cleanup?.(); remove?.(); anchor.remove() }
    expect(window.dispatchEvent(new Event('fpmi-back', { cancelable: true }))).toBe(true)
  })
  it('isolates legacy Tauri from the plugin and never shares its local or data-only origin', () => {
    vi.stubEnv('VITE_BUILD_TARGET', 'tauri')
    vi.stubEnv('VITE_DATA_BASE_URL', 'https://mirror.example.org/')
    const cap = runtime()
    vi.stubGlobal('Capacitor', cap)
    expect(nativeAdapter().readState).toBeUndefined()
    expect(cap.isNativePlatform).not.toHaveBeenCalled()
    expect(shareBaseUrl()).toBe('https://amidrent.github.io/fpmi-schedule/')
  })
})

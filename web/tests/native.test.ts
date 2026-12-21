// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { backHandler, checkApkUpdate, haptic, nativeAdapter, publicSiteUrl, startTelegram } from '../src/lib/native'
import fixture from './fixtures/native/snapshot.json'

const runtime = () => ({
  isNativePlatform: vi.fn(() => true), getPlatform: vi.fn(() => 'android'),
  isPluginAvailable: vi.fn(() => true), Plugins: { FpmiBridge: { readEmbeddedSnapshot: vi.fn(async () => fixture) } },
})

beforeEach(() => {
  vi.stubEnv('VITE_BUILD_TARGET', '')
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
    return expect(adapter.readEmbeddedSnapshot!()).resolves.toBe(fixture)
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
  it('isolates legacy Tauri from the plugin and never shares its local or data-only origin', () => {
    vi.stubEnv('VITE_BUILD_TARGET', 'tauri')
    vi.stubEnv('VITE_DATA_BASE_URL', 'https://mirror.example.org/')
    const cap = runtime()
    vi.stubGlobal('Capacitor', cap)
    expect(nativeAdapter().readState).toBeUndefined()
    expect(cap.isNativePlatform).not.toHaveBeenCalled()
    expect(publicSiteUrl()).toBe('https://amidrent.github.io/fpmi-schedule/')
  })
})

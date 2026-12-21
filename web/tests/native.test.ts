// @vitest-environment jsdom
import { webcrypto } from 'node:crypto'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { App } from '../src/App'
import session from '../src/data/session.json'
import { blank } from '../src/lib/filters'
import type { Snapshot } from '../src/lib/model'
import { initialNativeState, nextNativeState, type NativeState } from '../src/lib/nativeState'
import { NativeSession } from '../src/lib/syncStore'
import { endpoints } from '../src/lib/endpoints'
import { approvedLink, backHandler, checkApkUpdate, confirmLocalBoot, haptic, installNativeLinks, nativeAdapter, shareBaseUrl, startTelegram } from '../src/lib/native'
import fixture from './fixtures/native/snapshot.json'

const seed = {
  version: JSON.stringify(fixture.version), schedule: JSON.stringify(fixture.schedule), diff: JSON.stringify(fixture.diff),
}
const runtime = () => ({
  isNativePlatform: vi.fn(() => true), getPlatform: vi.fn(() => 'android'),
  isPluginAvailable: vi.fn(() => true), Plugins: { FpmiBridge: {
    readEmbeddedSnapshot: vi.fn(async () => seed), openExternal: vi.fn(),
    confirmBoot: vi.fn(async (_input: { bundleVersion: number }) => {}),
    bootInfo: vi.fn(async () => ({ versionName: '0.1.0', versionCode: 1000, bundleVersion: 1000007 })),
    checkOta: vi.fn(async () => ({ status: 'current' })),
    readState: vi.fn(async (): Promise<{ state: string | null }> => ({ state: null })),
    commitState: vi.fn(async ({ expectedRevision }: { expectedRevision: number; state: string }) => ({ revision: expectedRevision + 1 })),
  } },
})

beforeEach(() => {
  vi.stubEnv('VITE_BUILD_TARGET', '')
  vi.stubGlobal('crypto', webcrypto)
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  vi.stubGlobal('fetch', vi.fn())
})
afterEach(() => {
  document.querySelectorAll('script').forEach(s => s.remove())
  history.replaceState(null, '', '/')
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('Capacitor state bridge', () => {
  const initial = () => initialNativeState(fixture as Snapshot)
  it.each(['', 'tauri', 'telegram', 'pwa'])('never reads or writes native preferences outside Capacitor (%s)', async host => {
    const cap = runtime()
    vi.stubGlobal('Capacitor', cap)
    if (host === 'tauri') vi.stubEnv('VITE_BUILD_TARGET', 'tauri')
    if (host === 'telegram') vi.stubGlobal('Telegram', { WebApp: {} })
    if (host === 'pwa') vi.stubGlobal('matchMedia', () => ({ matches: true }))
    await expect(NativeSession.hydrate()).rejects.toThrow()
    expect(nativeAdapter().commitState).toBeUndefined()
    expect(nativeAdapter().checkOta).toBeUndefined()
    expect(cap.isNativePlatform).not.toHaveBeenCalled()
    expect(cap.Plugins.FpmiBridge.readState).not.toHaveBeenCalled()
    expect(cap.Plugins.FpmiBridge.commitState).not.toHaveBeenCalled()
  })

  it('strictly decodes reads and sends only validated UTF-8 JSON text with an exact CAS revision', async () => {
    vi.stubEnv('VITE_BUILD_TARGET', 'capacitor')
    const cap = runtime(), bridge = cap.Plugins.FpmiBridge
    vi.stubGlobal('Capacitor', cap)
    const adapter = nativeAdapter()
    expect(await adapter.readState!()).toBeNull()
    const state = initial(), encoded = JSON.stringify(state)
    bridge.readState.mockResolvedValueOnce({ state: encoded })
    expect(await adapter.readState!()).toEqual(state)
    bridge.readState.mockResolvedValueOnce({ state: `{"revision":1,${encoded.slice(1)}` })
    await expect(adapter.readState!()).rejects.toThrow('duplicate')
    await expect(adapter.commitState!({ state, expectedRevision: 1 })).rejects.toThrow()
    await expect(adapter.commitState!({ state: { ...state, selection: [{ id: '000000000000', title: 'X', room: '' }] },
      expectedRevision: 0 })).rejects.toThrow()
    expect(bridge.commitState).not.toHaveBeenCalled()
    expect(await adapter.commitState!({ state, expectedRevision: 0 })).toEqual({ revision: 1 })
    expect(bridge.commitState).toHaveBeenCalledWith({ state: encoded, expectedRevision: 0 })
  })

  it('renders the first picker before CAS(0) and only an explicit dismissal applies the faculty', async () => {
    vi.stubEnv('VITE_BUILD_TARGET', 'capacitor')
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    const cap = runtime(), bridge = cap.Plugins.FpmiBridge
    vi.stubGlobal('Capacitor', cap)
    const frame = vi.fn(() => 1)
    vi.stubGlobal('requestAnimationFrame', frame)
    vi.stubGlobal('cancelAnimationFrame', vi.fn())
    vi.stubGlobal('scrollTo', vi.fn())
    vi.stubGlobal('scrollBy', vi.fn())
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
    HTMLElement.prototype.scrollIntoView = vi.fn()
    HTMLDialogElement.prototype.showModal = function () { this.open = true }
    HTMLDialogElement.prototype.close = function () { this.open = false }
    const get = vi.spyOn(Storage.prototype, 'getItem'), set = vi.spyOn(Storage.prototype, 'setItem')
    const container = document.body.appendChild(document.createElement('div'))
    const root = createRoot(container)
    let pickerAtCommit: string | null | undefined, pickerAtConfirm: string | null | undefined
    let confirm!: () => void
    bridge.confirmBoot.mockImplementationOnce(async () => {
      pickerAtConfirm = container.querySelector('dialog[open]')?.getAttribute('aria-label')
      await new Promise<void>(resolve => { confirm = resolve })
    })
    bridge.commitState.mockImplementationOnce(async () => {
      pickerAtCommit = container.querySelector('dialog[open]')?.getAttribute('aria-label')
      return { revision: 1 }
    })
    try {
      await act(async () => root.render(createElement(App, {})))
      await act(async () => { await vi.waitFor(() => expect(frame).toHaveBeenCalled(), { timeout: 4000 }) })
      const waitForWrites = (count: number) => act(async () => {
        await vi.waitFor(() => expect(bridge.commitState).toHaveBeenCalledTimes(count), { timeout: 4000 })
      })
      expect(bridge.confirmBoot).toHaveBeenCalledExactlyOnceWith({ bundleVersion: 1000000 })
      expect(pickerAtConfirm).toBe('Выберите профиль')
      expect(bridge.commitState).not.toHaveBeenCalled()
      await act(async () => confirm())
      await waitForWrites(1)
      expect(pickerAtCommit).toBe('Выберите профиль')
      const first = bridge.commitState.mock.calls[0][0]
      expect(first.expectedRevision).toBe(0)
      expect(JSON.parse(first.state)).toEqual(initial())
      act(() => container.querySelector<HTMLButtonElement>('dialog button[aria-label="Закрыть"]')!.click())
      await waitForWrites(2)
      const faculty = JSON.parse(bridge.commitState.mock.calls[1][0].state) as NativeState
      expect(faculty).toEqual(nextNativeState(initial(), () => ({ active: blank() })))
      act(() => container.querySelector<HTMLButtonElement>('.tour-card footer button')!.click())
      await waitForWrites(3)
      expect(JSON.parse(bridge.commitState.mock.calls[2][0].state)).toEqual({ ...faculty, revision: 3, tourDone: true })
      expect(get).not.toHaveBeenCalled()
      expect(set).not.toHaveBeenCalled()
      expect(fetch).not.toHaveBeenCalled()
    } finally { act(() => root.unmount()); container.remove() }
  }, 15000)

  it('mounts only after hydration; ignores query/demo, search, previews and draft filters until a gesture applies settings', async () => {
    vi.stubEnv('VITE_BUILD_TARGET', 'capacitor')
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    const cap = runtime(), bridge = cap.Plugins.FpmiBridge
    vi.stubGlobal('Capacitor', cap)
    const frame = vi.fn(() => 1), open = vi.fn()
    vi.stubGlobal('requestAnimationFrame', frame)
    vi.stubGlobal('cancelAnimationFrame', vi.fn())
    vi.stubGlobal('indexedDB', { open })
    vi.stubGlobal('scrollTo', vi.fn())
    const get = vi.spyOn(Storage.prototype, 'getItem'), set = vi.spyOn(Storage.prototype, 'setItem')
    history.replaceState(null, '', '/?day=2026-09-07&c=2&g=10&demo=weekend&palette=onyx')
    HTMLDialogElement.prototype.showModal = function () { this.open = true }
    HTMLDialogElement.prototype.close = function () { this.open = false }
    const saved = nextNativeState(initial(), () => ({ active: { ...blank(), c: ['1'], g: ['2'] },
      tourDone: true, appearance: { palette: 'stone', mode: 'dark' }, density: 'compact' }))
    let release!: (value: { state: string }) => void
    bridge.readState.mockImplementationOnce(() => new Promise(resolve => { release = resolve }))
    const container = document.body.appendChild(document.createElement('div'))
    const root = createRoot(container)
    const click = (selector: string) => act(() => container.querySelector<HTMLButtonElement>(selector)!.click())
    try {
      await act(async () => root.render(createElement(App, {})))
      expect(bridge.readState).toHaveBeenCalledOnce()
      expect(container.querySelector('.dashboard')).toBeNull()
      expect(bridge.readEmbeddedSnapshot).not.toHaveBeenCalled()
      expect(bridge.confirmBoot).not.toHaveBeenCalled()
      expect(bridge.commitState).not.toHaveBeenCalled()
      await act(async () => {
        release({ state: JSON.stringify(saved) })
        await vi.waitFor(() => expect(frame).toHaveBeenCalledOnce(), { timeout: 4000 })
      })
      expect(bridge.confirmBoot).toHaveBeenCalledTimes(1)
      expect(document.documentElement.dataset.palette).toBe('stone')
      expect(container.querySelector('[data-density="compact"]')).not.toBeNull()
      expect(container.querySelector('.dashboard')!.getAttribute('aria-description')).toContain('1 курс, 2')
      expect(container.querySelector('dialog')).toBeNull()
      click('.search-trigger')
      const input = container.querySelector('input[type="search"]')!
      act(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'T1')
        input.dispatchEvent(new Event('input', { bubbles: true }))
      })
      click('dialog .row')
      expect(container.querySelectorAll('dialog[open]')).toHaveLength(2)
      act(() => { window.dispatchEvent(new Event('fpmi-back', { cancelable: true })) })
      click('dialog button[aria-label="Закрыть"]')
      click('.actions button:last-child')
      click('dialog .choice')
      click('dialog button[aria-label="Закрыть"]')
      expect(bridge.commitState).not.toHaveBeenCalled()
      click('button[aria-label="Настройки"]')
      await act(async () => {
        container.querySelector<HTMLButtonElement>('[aria-label="Плотность"] button')!.click()
        await vi.waitFor(() => expect(bridge.commitState).toHaveBeenCalledOnce(), { timeout: 4000 })
      })
      const write = bridge.commitState.mock.calls[0][0]
      expect(write.expectedRevision).toBe(saved.revision)
      expect(JSON.parse(write.state) as NativeState).toEqual({ ...saved, revision: saved.revision + 1, density: 'standard' })
      expect(fetch).not.toHaveBeenCalled()
      expect(open).not.toHaveBeenCalled()
      expect(get).not.toHaveBeenCalled()
      expect(set).not.toHaveBeenCalled()
    } finally { act(() => root.unmount()); container.remove() }
  }, 15000)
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
    expect(typeof adapter.checkOta).toBe(host === 'android' ? 'function' : 'undefined')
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
  it('never echoes bootInfo and rejects invalid native version and status responses', async () => {
    vi.stubEnv('VITE_BUILD_TARGET', 'capacitor')
    const cap = runtime(), plugin = cap.Plugins.FpmiBridge
    vi.stubGlobal('Capacitor', cap)
    const adapter = nativeAdapter()
    expect((await adapter.bootInfo!()).bundleVersion).toBe(1000007)
    await confirmLocalBoot()
    expect(plugin.confirmBoot).toHaveBeenCalledExactlyOnceWith({ bundleVersion: 1000000 })
    plugin.bootInfo.mockResolvedValueOnce({ versionName: '0.1.0', versionCode: 1000, bundleVersion: 1001000 })
    await expect(adapter.bootInfo!()).rejects.toThrow()
    plugin.checkOta.mockResolvedValueOnce({ status: 'ready' })
    await expect(adapter.checkOta!()).rejects.toThrow()
    vi.stubGlobal('Capacitor', { ...cap, Plugins: { FpmiBridge: { readEmbeddedSnapshot: plugin.readEmbeddedSnapshot } } })
    await expect(confirmLocalBoot()).rejects.toThrow()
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

// @vitest-environment jsdom
import { webcrypto } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { version } from '../package.json'
import { App } from '../src/App'
import { AboutSheet, ExportSheet } from '../src/Extras'
import { blank } from '../src/lib/filters'
import type { Snapshot } from '../src/lib/model'
import * as store from '../src/lib/syncStore'
import { useAppUpdate, useSchedule } from '../src/useSchedule'
import fixture from './fixtures/native/snapshot.json'
import { data, mondaySlot, snapshot } from './data'

const reloadKey = 'fpmi-sw-reloaded'
const reload = vi.fn()
let root: Root, update: ReturnType<typeof useAppUpdate>
function registration() {
  return {
    update: vi.fn(async () => {}), waiting: null as EventTarget | null,
    installing: null as (EventTarget & { state: ServiceWorkerState }) | null,
  }
}
let reg: ReturnType<typeof registration>
function container() {
  return Object.assign(new EventTarget(), {
    controller: new EventTarget() as EventTarget | null,
    getRegistration: vi.fn(async (): Promise<typeof reg | undefined> => reg),
  })
}
let sw: ReturnType<typeof container>

function Harness({ open, about }: { open: boolean; about: boolean }) {
  update = useAppUpdate(open, reload)
  return about ? <AboutSheet update={update} data={data} url={location.href} close={vi.fn()} replay={vi.fn()} /> : null
}
function render(open = false, about = false) {
  act(() => root.render(<Harness open={open} about={about} />))
}
function controllerChange() {
  sw.controller = new EventTarget()
  act(() => { sw.dispatchEvent(new Event('controllerchange')) })
}
const visible = () => act(() => { document.dispatchEvent(new Event('visibilitychange')) })
const check = () => act(async () => { await update.checkNow() })
const row = () => document.querySelector<HTMLButtonElement>('button.row')!
const status = () => document.querySelector('[role="status"]')!.textContent
const tap = () => act(async () => { row().click() })

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubEnv('VITE_BUILD_TARGET', '')
  reg = registration()
  sw = container()
  vi.stubGlobal('navigator', { onLine: true, serviceWorker: sw })
  HTMLDialogElement.prototype.showModal = function () { this.open = true }
  HTMLDialogElement.prototype.close = function () { this.open = false }
  document.body.replaceChildren(document.createElement('div'))
  root = createRoot(document.body.firstElementChild!)
  reload.mockClear()
})
afterEach(() => {
  act(() => root.unmount())
  vi.restoreAllMocks()
  vi.useRealTimers()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  sessionStorage.clear()
})

describe('native boot and refresh isolation', () => {
  let schedule: ReturnType<typeof useSchedule>
  function ScheduleHarness() {
    schedule = useSchedule()
    return null
  }
  it('shows local recovery instead of requesting the network when the binding is absent', async () => {
    vi.stubEnv('VITE_BUILD_TARGET', 'capacitor')
    const fetch = vi.fn(), open = vi.fn()
    vi.stubGlobal('fetch', fetch)
    vi.stubGlobal('indexedDB', { open })
    await act(async () => { root.render(<App />) })
    expect(status()).toContain('локальное расписание')
    expect(status()).not.toContain('интернет')
    expect(fetch).not.toHaveBeenCalled()
    expect(open).not.toHaveBeenCalled()
    expect(sw.getRegistration).not.toHaveBeenCalled()
  })
  it('renders the verified seed before refresh and never uses browser storage', async () => {
    vi.stubEnv('VITE_BUILD_TARGET', 'capacitor')
    vi.stubGlobal('crypto', webcrypto)
    const readEmbeddedSnapshot = vi.fn(async () => ({
      version: JSON.stringify(fixture.version), schedule: JSON.stringify(fixture.schedule), diff: JSON.stringify(fixture.diff),
    }))
    vi.stubGlobal('Capacitor', {
      isNativePlatform: () => true, getPlatform: () => 'android', isPluginAvailable: () => true,
      Plugins: { FpmiBridge: { readEmbeddedSnapshot, confirmBoot: vi.fn() } },
    })
    const fetch = vi.fn(async () => Response.json(fixture.version)), open = vi.fn()
    vi.stubGlobal('fetch', fetch)
    vi.stubGlobal('indexedDB', { open })
    const frame = vi.fn((_handler: FrameRequestCallback) => 1)
    vi.stubGlobal('requestAnimationFrame', frame)
    await act(async () => { root.render(<ScheduleHarness />) })
    await act(async () => { await vi.waitFor(() => expect(frame).toHaveBeenCalledOnce()) })
    expect(schedule.snapshot).toEqual(fixture)
    expect(readEmbeddedSnapshot).toHaveBeenCalledOnce()
    await act(async () => schedule.native!.mounted())
    visible(); window.dispatchEvent(new Event('online'))
    expect(fetch).not.toHaveBeenCalled()
    await act(async () => { frame.mock.calls[0][0](0) })
    expect(fetch).toHaveBeenCalledOnce()
    expect(open).not.toHaveBeenCalled()
    expect(schedule.failed).toBe(false)
  })
  it('boots the tracked publication in airplane mode and stays usable without IndexedDB or a service worker', async () => {
    vi.stubEnv('VITE_BUILD_TARGET', 'capacitor')
    vi.stubGlobal('navigator', { onLine: false, serviceWorker: sw })
    vi.stubGlobal('crypto', webcrypto)
    const readEmbeddedSnapshot = vi.fn(async () => Object.fromEntries(
      ['version', 'schedule', 'diff'].map(name => [name, readFileSync(`public/data/${name}.json`, 'utf8')]),
    ))
    const confirmBoot = vi.fn()
    vi.stubGlobal('Capacitor', {
      isNativePlatform: () => true, getPlatform: () => 'android', isPluginAvailable: () => true,
      Plugins: { FpmiBridge: { readEmbeddedSnapshot, confirmBoot } },
    })
    const fetch = vi.fn(), open = vi.fn(), frame = vi.fn((_handler: FrameRequestCallback) => 1)
    vi.stubGlobal('fetch', fetch)
    vi.stubGlobal('indexedDB', { open })
    vi.stubGlobal('requestAnimationFrame', frame)
    await act(async () => { root.render(<ScheduleHarness />) })
    await act(async () => { await vi.waitFor(() => expect(frame).toHaveBeenCalledOnce(), { timeout: 4_000 }) })
    expect(confirmBoot).not.toHaveBeenCalled()
    await act(async () => schedule.native!.mounted())
    expect(confirmBoot).toHaveBeenCalledExactlyOnceWith({ bundleVersion: 1000000 })
    await act(async () => { frame.mock.calls[0][0](0) })
    expect(schedule.snapshot).toEqual(snapshot)
    expect(schedule.failed).toBe(true)
    expect(open).not.toHaveBeenCalled()
    expect(fetch).not.toHaveBeenCalled()
    expect(sw.getRegistration).not.toHaveBeenCalled()
  })
  it('distinguishes picker cancellation, a failed write and a completed calendar export', async () => {
    vi.stubEnv('VITE_BUILD_TARGET', 'capacitor')
    const saveCalendar = vi.fn().mockRejectedValueOnce({ code: 'CANCELLED' }).mockRejectedValueOnce(new Error('IO'))
    vi.stubGlobal('Capacitor', {
      isNativePlatform: () => true, getPlatform: () => 'android', isPluginAvailable: () => true,
      Plugins: { FpmiBridge: { readEmbeddedSnapshot: vi.fn(), saveCalendar } },
    })
    act(() => root.render(<ExportSheet data={data} slots={[mondaySlot]} filters={blank()} close={vi.fn()} />))
    const save = document.querySelector<HTMLButtonElement>('button.primary')!
    expect(save.textContent).toBe('Сохранить .ics')
    await act(async () => save.click())
    expect(document.querySelector('[role="status"]')).toBeNull()
    await act(async () => save.click())
    expect(status()).toContain('Не удалось сохранить')
    await act(async () => save.click())
    expect(status()).toBe('Календарь сохранён')
    expect(saveCalendar).toHaveBeenCalledTimes(3)
  })
  it('does not treat a missing native updater as SW success, including on controller change', async () => {
    vi.stubEnv('VITE_BUILD_TARGET', 'capacitor')
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    render(); controllerChange(); visible(); await check()
    expect(update.status).toBe('error')
    expect(reload).not.toHaveBeenCalled()
    expect(sw.getRegistration).not.toHaveBeenCalled()
    expect(fetch).not.toHaveBeenCalled()
  })
  it('shows native APK and web versions, real OTA status and only an explicit release link', async () => {
    vi.stubEnv('VITE_BUILD_TARGET', 'capacitor')
    const checkOta = vi.fn(), bootInfo = vi.fn(async () => ({ versionName: '0.1.0', versionCode: 1000, bundleVersion: 1000008 }))
    vi.stubGlobal('Capacitor', {
      isNativePlatform: () => true, getPlatform: () => 'android', isPluginAvailable: () => true,
      Plugins: { FpmiBridge: { readEmbeddedSnapshot: vi.fn(), bootInfo, checkOta } },
    })
    await act(async () => render(true, true))
    expect(document.body.textContent).toContain('APK 0.1.0 (1000)')
    expect(document.body.textContent).toContain('Веб-версия 1000008')
    expect(checkOta).not.toHaveBeenCalled()
    for (const [result, label] of [['current', 'Последняя версия'], ['offline', 'Нет интернета'], ['error', 'Не удалось проверить'],
      ['staged', 'Готово — применится при следующем запуске'], ['needs-apk', 'Нужен новый APK']]) {
      checkOta.mockResolvedValueOnce({ status: result })
      await tap()
      expect(status()).toBe(label)
      expect(!!document.querySelector('a[href="https://github.com/amidrent/fpmi-schedule/releases/"]')).toBe(result === 'needs-apk')
    }
    expect(reload).not.toHaveBeenCalled()
    expect(sw.getRegistration).not.toHaveBeenCalled()
  })
  it('coalesces web refreshes, keeps confirmed data on failure and acknowledges a new publication', async () => {
    const current = fixture as Snapshot
    vi.spyOn(store, 'readSnapshot').mockResolvedValue(current)
    let finish!: (next: Snapshot) => void
    const refresh = vi.spyOn(store, 'checkUpdate').mockRejectedValueOnce(new Error('offline'))
      .mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    await act(async () => { root.render(<ScheduleHarness />) })
    expect(schedule).toMatchObject({ snapshot: current, failed: true, updated: false })
    visible(); visible()
    window.dispatchEvent(new Event('online'))
    expect(refresh).toHaveBeenCalledTimes(2)
    const next = { ...current, version: { ...current.version, contentHash: 'a'.repeat(64) } }
    await act(async () => finish(next))
    expect(schedule).toMatchObject({ snapshot: next, failed: false, updated: true })
    act(schedule.acknowledge)
    expect(schedule.updated).toBe(false)
  })
})

describe('safe service worker activation', () => {
  it('ignores the first claim of an uncontrolled tab but recognizes the next update', () => {
    sw.controller = null
    render()
    controllerChange()
    expect(update.ready).toBe(false)
    expect(reload).not.toHaveBeenCalled()
    expect(sessionStorage.getItem(reloadKey)).toBeNull()
    controllerChange()
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('reloads immediately on a safe dashboard without leaving a banner', () => {
    vi.useFakeTimers()
    render()
    controllerChange()
    expect(reload).toHaveBeenCalledTimes(1)
    expect(sessionStorage.getItem(reloadKey)).toBe(String(Date.now()))
    expect(update.deferred).toBe(false)
    visible()
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('defers through a dialog and retries once on close without resubscribing', () => {
    const listen = vi.spyOn(sw, 'addEventListener')
    render(); render(true)
    controllerChange()
    visible()
    expect(reload).not.toHaveBeenCalled()
    expect(update).toMatchObject({ ready: true, deferred: true, status: 'available' })
    render(false)
    expect(reload).toHaveBeenCalledTimes(1)
    expect(update.deferred).toBe(false)
    expect(listen).toHaveBeenCalledTimes(1)
  })

  it.each(['input', 'textarea', 'select', 'div'])('protects the active editable %s until safe on return', tag => {
    render()
    const field = document.body.appendChild(document.createElement(tag))
    if (tag === 'div') field.setAttribute('contenteditable', 'true')
    field.focus()
    expect(document.activeElement).toBe(field)
    controllerChange(); visible()
    expect(reload).not.toHaveBeenCalled()
    expect(update.deferred).toBe(true)
    field.blur()
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
    visible()
    expect(reload).not.toHaveBeenCalled()
    hidden.mockReturnValue(false)
    visible()
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('honors the session guard for 60 seconds but permits an explicit reload', () => {
    vi.useFakeTimers()
    sessionStorage.setItem(reloadKey, String(Date.now() - 59_999))
    render(); controllerChange()
    expect(reload).not.toHaveBeenCalled()
    expect(update).toMatchObject({ ready: true, deferred: true })
    act(update.applyUpdate)
    expect(reload).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(1)
    visible()
    expect(reload).toHaveBeenCalledTimes(1)
    controllerChange()
    expect(reload).toHaveBeenCalledTimes(2)
  })

  it('falls back to manual reload if session storage is unavailable', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('denied') })
    render(); controllerChange()
    expect(reload).not.toHaveBeenCalled()
    expect(update.deferred).toBe(true)
    act(update.applyUpdate)
    expect(reload).toHaveBeenCalledTimes(1)
  })
})

describe('manual check in About', () => {
  it('shows the installed version, announces offline/error/current and allows retry', async () => {
    vi.stubGlobal('navigator', { onLine: false, serviceWorker: sw })
    render(true, true)
    expect(row().textContent).toContain('Проверить обновления')
    expect(row().textContent).toContain(`Версия ${version}`)
    await tap()
    expect(update.status).toBe('offline')
    expect(status()).toBe('Нет интернета')
    expect(sw.getRegistration).not.toHaveBeenCalled()
    vi.stubGlobal('navigator', { onLine: true, serviceWorker: sw })
    reg.update.mockRejectedValueOnce(new Error('failed'))
    await tap()
    expect(update.status).toBe('error')
    expect(status()).toBe('Не удалось проверить')
    await tap()
    expect(update.status).toBe('up-to-date')
    expect(status()).toBe('Последняя версия')
    expect(reg.update).toHaveBeenCalledTimes(2)
  })

  it('handles an unregistered preview without a service worker update call', async () => {
    sw.getRegistration.mockResolvedValueOnce(undefined)
    render(true); await check()
    expect(update.status).toBe('up-to-date')
    expect(reg.update).not.toHaveBeenCalled()
  })

  it('offers a waiting worker, stays open through activation and reloads on tap', async () => {
    reg.waiting = new EventTarget()
    render(true, true); await tap()
    expect(reg.update).toHaveBeenCalledTimes(1)
    expect(update).toMatchObject({ status: 'available', ready: true })
    expect(status()).toBe('Готово, обновить')
    expect(row().textContent).toContain('Обновить сейчас')
    controllerChange()
    expect(reload).not.toHaveBeenCalled()
    expect(document.querySelector('dialog[open]')).not.toBeNull()
    await tap()
    expect(reload).toHaveBeenCalledTimes(1)
    expect(reg.update).toHaveBeenCalledTimes(1)
  })

  it.each([['installed', 'available'], ['redundant', 'error']] as const)('waits for an installing worker to become %s', async (state, result) => {
    const worker = Object.assign(new EventTarget(), { state: 'installing' as ServiceWorkerState })
    reg.installing = worker
    render(true, true); await tap(); await tap()
    expect(status()).toBe('Проверяем…')
    expect(reg.update).toHaveBeenCalledTimes(1)
    worker.state = state
    await act(async () => { worker.dispatchEvent(new Event('statechange')) })
    expect(update.status).toBe(result)
    expect(update.ready).toBe(state === 'installed')
    expect(reload).not.toHaveBeenCalled()
  })

  it.each([true, false])('settles after four seconds and rechecks waiting (%s)', async waiting => {
    vi.useFakeTimers()
    reg.installing = Object.assign(new EventTarget(), { state: 'installing' as const })
    render(true, true); await tap()
    await act(async () => { await vi.advanceTimersByTimeAsync(3_999) })
    expect(update.status).toBe('checking')
    if (waiting) reg.waiting = reg.installing
    await act(async () => { await vi.advanceTimersByTimeAsync(1) })
    expect(update.status).toBe(waiting ? 'available' : 'up-to-date')
  })

  it('bounds an unresponsive update and never lets a late check hide activation', async () => {
    vi.useFakeTimers()
    reg.update.mockImplementation(() => new Promise(() => {}))
    render(true, true); await tap()
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000) })
    expect(update.status).toBe('error')
    await tap(); controllerChange()
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000) })
    expect(update.status).toBe('available')
    expect(reload).not.toHaveBeenCalled()
  })

  it('links a newer native APK without invoking the web updater', async () => {
    vi.stubEnv('VITE_BUILD_TARGET', 'tauri')
    vi.stubEnv('VITE_DATA_BASE_URL', 'https://example.org/')
    const apkUrl = 'https://github.com/amidrent/fpmi-schedule/releases/download/v1.0.0/app.apk'
    const fetch = vi.fn().mockResolvedValueOnce(Response.json({ version }))
      .mockResolvedValueOnce(Response.json({ version: '1.0.0', apkUrl }))
    vi.stubGlobal('fetch', fetch)
    render(true, true); await tap()
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(status()).toBe('Версия 1.0.0')
    const link = document.querySelector<HTMLAnchorElement>('a.row')!
    expect(link).toMatchObject({ href: apkUrl, target: '_blank', rel: 'noreferrer' })
    expect(sw.getRegistration).not.toHaveBeenCalled()
    expect(reload).not.toHaveBeenCalled()
  })
})

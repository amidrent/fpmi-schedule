// @vitest-environment jsdom
import { webcrypto } from 'node:crypto'
import { act, useReducer } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { App } from '../src/App'
import { Settings } from '../src/Settings'
import { blank } from '../src/lib/filters'
import type { Snapshot } from '../src/lib/model'
import { initialNativeState, nextNativeState, type NativeState } from '../src/lib/nativeState'
import { NativeSession } from '../src/lib/syncStore'
import vectors from './fixtures/native/reminders.json'
import fixture from './fixtures/native/snapshot.json'

const initial = initialNativeState(fixture as Snapshot)
const group = { ...blank(), c: ['1'], g: ['2'] }
let root: Root, container: HTMLDivElement
let saved: NativeState, writing: Promise<void> | undefined
let post: string, exact: string, grant: string, nextAt: string | null
const bridge = {
  readEmbeddedSnapshot: vi.fn(async () => ({ schedule: JSON.stringify(fixture.schedule),
    version: JSON.stringify(fixture.version), diff: JSON.stringify(fixture.diff) })),
  readState: vi.fn(async () => ({ state: JSON.stringify(saved) })),
  commitState: vi.fn(async ({ state }: { state: string }) => {
    saved = JSON.parse(state)
    return { revision: saved.revision }
  }),
  confirmBoot: vi.fn(async () => {}),
  notificationAccess: vi.fn(async ({ requestPost }: { requestPost: boolean }) => {
    if (requestPost) post = grant
    return { post, exact }
  }),
  reminderStatus: vi.fn(async () => {
    if (!saved.notifications.enabled) return { reason: 'off', nextAt: null }
    if (post !== 'granted') return { reason: 'blocked', nextAt: null }
    return { reason: nextAt ? 'scheduled' : 'empty', nextAt, approximate: exact === 'denied' }
  }),
  openSystemSettings: vi.fn(async () => {}),
  cancelReminders: vi.fn(async () => {}),
}
const cap = { isNativePlatform: vi.fn(() => true), getPlatform: () => 'android', isPluginAvailable: () => true,
  Plugins: { FpmiBridge: bridge } }
const region = () => container.querySelector<HTMLElement>('section[aria-label="Напоминания о парах"]')
const button = (label: string) => [...region()!.querySelectorAll('button')].find(item => item.textContent === label)
const click = async (label: string) => {
  expect(button(label), label).toBeDefined()
  writing = undefined
  await act(async () => button(label)!.click())
  // Wait for the actual CAS and Web Crypto work, not an arbitrary timer or React paint.
  await act(async () => { await writing })
}
const promptCalls = () => bridge.notificationAccess.mock.calls.filter(([options]) => options.requestPost)

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('Capacitor', cap)
  vi.stubGlobal('crypto', webcrypto)
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  vi.stubGlobal('requestAnimationFrame', vi.fn(() => 1))
  vi.stubGlobal('cancelAnimationFrame', vi.fn())
  vi.stubEnv('VITE_BUILD_TARGET', 'capacitor')
  HTMLDialogElement.prototype.showModal = function () { this.open = true }
  HTMLDialogElement.prototype.close = function () { this.open = false }
  saved = nextNativeState(initial, () => ({ active: group, tourDone: true }))
  post = 'prompt'; exact = grant = 'granted'; nextAt = vectors.offsets[0].at
  container = document.body.appendChild(document.createElement('div'))
  root = createRoot(container)
})
afterEach(() => {
  act(() => root.unmount()); container.remove()
  vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks()
})

async function renderSettings(android = true) {
  const session = android ? await NativeSession.hydrate() : undefined
  function View() {
    const [, publish] = useReducer(count => count + 1, 0)
    if (session) session.onChange = publish
    return <Settings native={session && { ...session.view,
      change: edit => writing = session.change(edit), retry: () => writing = session.retry(),
    }} filters={saved.active!} data={saved.snapshot.schedule} hidden={0} profiles={[]}
      appearance={saved.appearance} setAppearance={vi.fn()} density="standard" setDensity={vi.fn()} time="real"
      update={vi.fn()} open={vi.fn()} close={vi.fn()} />
  }
  await act(async () => root.render(<View />))
}

describe('Android lesson reminder settings', () => {
  it.each(['web', 'pwa', 'telegram', 'tauri'])('no group or runtime probe on %s', async host => {
    vi.stubEnv('VITE_BUILD_TARGET', host === 'tauri' ? 'tauri' : '')
    if (host === 'pwa') vi.stubGlobal('matchMedia', () => ({ matches: true }))
    if (host === 'telegram') vi.stubGlobal('Telegram', { WebApp: {} })
    await renderSettings(false)
    expect(region()).toBeNull()
    expect(cap.isNativePlatform).not.toHaveBeenCalled()
    expect(bridge.notificationAccess).not.toHaveBeenCalled()
  })

  it('wires the real App, never asks on startup, and starts off at five minutes', async () => {
    history.replaceState(null, '', '/?notifications=true&demo=weekend')
    await act(async () => root.render(<App />))
    await act(async () => { await vi.waitFor(() => expect(bridge.readEmbeddedSnapshot).toHaveBeenCalled()) })
    expect(bridge.notificationAccess).not.toHaveBeenCalled()
    await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Настройки"]')!.click())
    expect(region()?.textContent).toContain('Выключены')
    expect(region()?.textContent).toContain('1 курс, группа')
    expect(region()?.textContent).toContain('Android попросит разрешить уведомления')
    expect(saved.notifications).toEqual(vectors.defaults)
    expect(button('5 мин')?.getAttribute('aria-pressed')).toBe('true')
    expect(promptCalls()).toHaveLength(0)
    expect(bridge.commitState).not.toHaveBeenCalled()
    history.replaceState(null, '', '/')
  })

  it('requires separate confirmation for faculty-wide alerts and never enables on cancellation', async () => {
    saved = nextNativeState(saved, () => ({ active: blank() }))
    await renderSettings()
    expect(region()?.textContent).toContain('Весь факультет')
    await click('Включить')
    expect(region()?.textContent).toContain('о парах всех групп')
    await click('Отмена')
    expect(promptCalls()).toHaveLength(0)
    expect(bridge.commitState).not.toHaveBeenCalled()
    await click('Включить'); await click('Включить для всего факультета')
    expect(promptCalls()).toHaveLength(1)
    expect(saved.notifications).toEqual({ enabled: true, leadMinutes: 5 })
    expect(region()?.textContent).toContain('Ближайшее в 14:25, 1 сентября')
  })

  it('persists each lead without prompting, reports approximate Minsk time and refreshes after settings', async () => {
    exact = 'denied'
    await renderSettings()
    for (const { minutes } of vectors.offsets.slice(1)) {
      await click(`${minutes} мин`)
      expect(saved.notifications).toEqual({ enabled: false, leadMinutes: minutes })
    }
    expect(promptCalls()).toHaveLength(0)
    nextAt = vectors.offsets[2].at
    await click('Включить')
    expect(saved.notifications).toEqual({ enabled: true, leadMinutes: 15 })
    expect(region()?.textContent).toContain('Примерно в 14:15')
    expect(region()?.textContent).not.toMatch(/[\u00b7\u2192]/)
    await click('Настройки точных сигналов')
    expect(bridge.openSystemSettings).toHaveBeenCalledWith({ panel: 'exact' })
    exact = 'granted'; nextAt = null
    await act(async () => { window.dispatchEvent(new Event('fpmi-resume')) })
    expect(region()?.textContent).toContain('Нет ближайших пар')
    expect(button('Настройки точных сигналов')).toBeUndefined()
    expect(promptCalls()).toHaveLength(1)
  })

  it.each(['denied', 'blocked'])('stays off after %s and offers settings without another prompt', async denial => {
    grant = denial
    await renderSettings()
    await click('Включить')
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')) })
    expect(promptCalls()).toHaveLength(1)
    expect(bridge.commitState).not.toHaveBeenCalled()
    expect(region()?.textContent).toContain('Уведомления запрещены в системе')
    expect(button('Включить')).toBeUndefined()
    await click('Настройки уведомлений')
    expect(bridge.openSystemSettings).toHaveBeenCalledWith({ panel: 'notifications' })
    post = 'granted'
    await act(async () => { window.dispatchEvent(new Event('fpmi-resume')) })
    expect(region()?.textContent).toContain('Выключены')
    expect(promptCalls()).toHaveLength(1)
  })

  it('detects a disabled channel after resume and still allows immediate opt-out', async () => {
    await renderSettings(); await click('Включить')
    post = 'blocked'
    await act(async () => { window.dispatchEvent(new Event('fpmi-resume')) })
    expect(region()?.textContent).toContain('Уведомления запрещены в системе')
    await click('Выключить')
    expect(bridge.cancelReminders).toHaveBeenCalledOnce()
    expect(saved.notifications.enabled).toBe(false)
  })

  it('vetoes delivery before a failing opt-out CAS, exposes OS settings and retries the disabled intent', async () => {
    post = 'granted'
    saved = nextNativeState(saved, () => ({ notifications: { enabled: true, leadMinutes: 5 } }))
    bridge.commitState.mockRejectedValueOnce({ code: 'IO_ERROR' })
    await renderSettings(); await click('Выключить')
    expect(bridge.cancelReminders).toHaveBeenCalledBefore(bridge.commitState)
    expect(saved.notifications.enabled).toBe(true)
    expect(region()?.textContent).toContain('Не удалось сохранить изменения')
    await click('Настройки уведомлений')
    expect(bridge.openSystemSettings).toHaveBeenCalledWith({ panel: 'notifications' })
    await click('Повторить сохранение')
    expect(saved.notifications.enabled).toBe(false)
    expect(region()?.textContent).toContain('Выключены')
    expect(promptCalls()).toHaveLength(0)
  })
})

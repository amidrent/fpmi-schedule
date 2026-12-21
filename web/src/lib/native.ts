import { endpoints, isReleaseApk, legacyDataRoot, requestPolicy } from './endpoints'
import type { Snapshot } from './model'
import { byteLimits, deserializeNativeState, parseStrictJson, serializeNativeState, verifySnapshot, type NativeState } from './nativeState'
import * as telegram from './telegram'

export type Host = 'web' | 'pwa' | 'telegram' | 'android' | 'ios'
export type Access = 'unsupported' | 'prompt' | 'granted' | 'denied' | 'blocked'
export type NotificationAccess = { post: Access; exact: Access }
export type ReminderStatus = { nextAt: string | null; reason: 'off' | 'blocked' | 'empty' | 'scheduled'; approximate?: boolean }
export type LaunchTarget = { view: 'today' }
export type BootInfo = { versionName: string; versionCode: number; bundleVersion: number }
export type OtaStatus = 'current' | 'staged' | 'needs-apk' | 'offline' | 'error'
declare const __FPMI_BUNDLE_VERSION__: number
export interface NativeAdapter {
  host: Host
  readState?(): Promise<NativeState | null>
  readEmbeddedSnapshot?(): Promise<Snapshot>
  commitState?(input: { expectedRevision: number; state: NativeState }): Promise<{ revision: number }>
  bootInfo?(): Promise<BootInfo>
  confirmBoot?(input: { bundleVersion: number }): Promise<void>
  checkOta?(): Promise<OtaStatus>
  notificationAccess?(requestPost: boolean): Promise<NotificationAccess>
  reminderStatus?(): Promise<ReminderStatus>
  cancelReminders?(): Promise<void>
  openSystemSettings?(panel: 'notifications' | 'exact'): Promise<void>
  onTarget?(handler: (target: LaunchTarget) => void, hydrated?: Pick<NativeState, 'profiles' | 'homeKey'>): () => void
  openExternal?(url: string): Promise<void>
  saveCalendar?(ics: string): Promise<void>
}

export const isTauri = () => import.meta.env.VITE_BUILD_TARGET === 'tauri'
export const isCapacitor = () => import.meta.env.VITE_BUILD_TARGET === 'capacitor'
export const shareBaseUrl = () => endpoints().shareBaseUrl

declare const __FPMI_EXTERNAL_LINKS__: readonly string[]
export function approvedLink(url: string) {
  return url.startsWith('https://') && (__FPMI_EXTERNAL_LINKS__.includes(url)
    || /^https:\/\/drive\.google\.com\/(drive\/folders\/[\w-]+|file\/d\/[\w-]+\/view)$/.test(url))
}

// Capacitor injects these methods into the local document before app startup.
// Do not import a runtime or even probe a plugin on browser hosts.
interface CapacitorRuntime {
  isNativePlatform(): boolean
  getPlatform(): string
  isPluginAvailable(name: string): boolean
  Plugins?: { FpmiBridge?: {
    bootInfo?(): Promise<BootInfo>
    confirmBoot?(input: { bundleVersion: number }): Promise<void>
    checkOta?(): Promise<{ status: OtaStatus }>
    notificationAccess?(input: { requestPost: boolean }): Promise<NotificationAccess>
    reminderStatus?(): Promise<ReminderStatus>
    cancelReminders?(): Promise<void>
    openSystemSettings?(input: { panel: 'notifications' | 'exact' }): Promise<void>
    takeTarget?(): Promise<{ view?: string }>
    readState?(): Promise<{ state: string | null; target?: string }>
    commitState?(input: { expectedRevision: number; state: string }): Promise<{ revision: number }>
    readEmbeddedSnapshot(): Promise<Record<keyof Snapshot, string>>
    openExternal?(options: { url: string }): Promise<void>
    saveCalendar?(options: { ics: string }): Promise<void>
  } }
}

// A pinned home is a normal launch command, not the widget's selection. Only
// the hydration view suppresses that command. Restore the original pin before
// interaction, or in the coalesced APK adoption if one was staged at hydration.
const targetHomes = new WeakMap<NativeState['profiles'], { boot: NativeState; pin: string }>()
function restoreTargetHome(view: Pick<NativeState, 'profiles' | 'homeKey'>, adopting = false) {
  const entry = targetHomes.get(view.profiles)
  // When the APK seed is newer, the rendered preferences are a derived copy.
  // Leave the source masked until the adoption has computed its selection.
  if (!entry || (!adopting && entry.boot !== view)) return
  entry.boot.homeKey = entry.pin
  view.homeKey = entry.pin
  targetHomes.delete(view.profiles)
}

export function nativeAdapter(): NativeAdapter {
  if (!isCapacitor()) {
    if (isTauri() || typeof window === 'undefined') return { host: 'web' }
    if (window.Telegram?.WebApp) return { host: 'telegram' }
    const installed = window.matchMedia?.('(display-mode: standalone)').matches
      || (window.navigator as Navigator & { standalone?: boolean }).standalone
    return { host: installed ? 'pwa' : 'web' }
  }
  const runtime = (window as Window & { Capacitor?: CapacitorRuntime }).Capacitor
  const host = runtime?.isNativePlatform() && runtime.getPlatform()
  if (!runtime || (host !== 'android' && host !== 'ios') || !runtime.isPluginAvailable('FpmiBridge')) {
    throw new Error('Native bridge unavailable')
  }
  const bridge = runtime.Plugins?.FpmiBridge
  if (typeof bridge?.readEmbeddedSnapshot !== 'function') throw new Error('Missing native seed reader')
  return {
    host,
    bootInfo: host === 'android' && typeof bridge.bootInfo === 'function' ? async () => {
      const info = await bridge.bootInfo!()
      if (typeof info.versionName !== 'string' || !/^(?:0|[1-9]\d{0,2})(?:\.(?:0|[1-9]\d{0,2})){2}$/.test(info.versionName)
        || info.versionCode !== info.versionName.split('.').reduce((code, part) => code * 1000 + Number(part), 0)
        || info.versionCode <= 0 || !Number.isSafeInteger(info.bundleVersion)
        || Math.floor(info.bundleVersion / 1000) !== info.versionCode) throw new Error('Invalid native versions')
      return info
    } : undefined,
    confirmBoot: host === 'android' && typeof bridge.confirmBoot === 'function' ? input => bridge.confirmBoot!(input) : undefined,
    checkOta: host === 'android' && typeof bridge.checkOta === 'function' ? async () => {
      const { status } = await bridge.checkOta!()
      if (!['current', 'staged', 'needs-apk', 'offline', 'error'].includes(status)) throw new Error('Invalid OTA status')
      return status
    } : undefined,
    notificationAccess: host === 'android' && typeof bridge.notificationAccess === 'function' ? async requestPost => {
      if (typeof requestPost !== 'boolean') throw new Error('Expected notification gesture')
      const access = await bridge.notificationAccess!({ requestPost })
      const known = ['unsupported', 'prompt', 'granted', 'denied', 'blocked']
      if (!known.includes(access.post) || !known.includes(access.exact)) throw new Error('Invalid notification access')
      return access
    } : undefined,
    reminderStatus: host === 'android' && typeof bridge.reminderStatus === 'function' ? async () => {
      const status = await bridge.reminderStatus!()
      if (!['off', 'blocked', 'empty', 'scheduled'].includes(status.reason)
        || (status.approximate !== undefined && typeof status.approximate !== 'boolean')
        || (status.reason === 'scheduled' ? typeof status.nextAt !== 'string' || !status.nextAt.endsWith('Z')
          || !Number.isFinite(Date.parse(status.nextAt)) : status.nextAt !== null)) throw new Error('Invalid reminder status')
      return status
    } : undefined,
    cancelReminders: host === 'android' && typeof bridge.cancelReminders === 'function' ? () => bridge.cancelReminders!() : undefined,
    openSystemSettings: host === 'android' && typeof bridge.openSystemSettings === 'function' ? async panel => {
      if (panel !== 'notifications' && panel !== 'exact') throw new Error('Unknown settings panel')
      await bridge.openSystemSettings!({ panel })
    } : undefined,
    onTarget: host === 'android' && typeof bridge.takeTarget === 'function' ? (handler, hydrated) => {
      if (hydrated) restoreTargetHome(hydrated)
      let disposed = false
      // The event only signals availability. Always consume through the native
      // mailbox, including the first read after hydration, never event.detail.
      const take = () => {
        void bridge.takeTarget!().then(target => {
          if (!disposed && target.view === 'today') handler({ view: 'today' })
        }).catch(() => { /* A retiring bridge cannot navigate its replacement. */ })
      }
      window.addEventListener('fpmi-target', take)
      take()
      return () => { disposed = true; window.removeEventListener('fpmi-target', take) }
    } : undefined,
    // The plugin transports the document as bounded text: JSONObject would
    // otherwise lose duplicate keys before Kotlin could validate them.
    readState: typeof bridge.readState === 'function' ? async () => {
      const { state, target } = await bridge.readState!()
      if (state === null) return null
      if (typeof state !== 'string') throw new Error('Invalid native response')
      const saved = await deserializeNativeState(state, { rebuildSelection: true })
      if (host !== 'android' || !bridge.takeTarget || target !== 'today' || !saved.homeKey) return saved
      const boot = { ...saved, homeKey: '' }
      targetHomes.set(boot.profiles, { boot, pin: saved.homeKey })
      return boot
    } : undefined,
    commitState: typeof bridge.commitState === 'function' ? async ({ expectedRevision, state }) => {
      if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0 || state.revision !== expectedRevision + 1) {
        throw new Error('Invalid native revision')
      }
      const pin = targetHomes.get(state.profiles)?.pin
      const encoded = await serializeNativeState(pin ? { ...state, homeKey: pin } : state)
      const result = await bridge.commitState!({ expectedRevision, state: encoded })
      if (pin && result.revision === state.revision) restoreTargetHome(state, true)
      return result
    } : undefined,
    async readEmbeddedSnapshot() {
      const raw = await bridge.readEmbeddedSnapshot()
      return verifySnapshot({
        version: parseStrictJson(raw.version, byteLimits.version),
        schedule: parseStrictJson(raw.schedule, byteLimits.schedule),
        diff: parseStrictJson(raw.diff, byteLimits.diff),
      })
    },
    openExternal: typeof bridge.openExternal === 'function' ? async url => {
      if (!approvedLink(url)) throw new Error('Unapproved destination')
      await bridge.openExternal!({ url })
    } : undefined,
    saveCalendar: typeof bridge.saveCalendar === 'function' ? ics => bridge.saveCalendar!({ ics }) : undefined,
  }
}

// Use the running chunk's build constant, never a value echoed from bootInfo.
export async function confirmLocalBoot() {
  const { host, confirmBoot } = nativeAdapter()
  if (host !== 'android') return
  if (!confirmBoot) throw new Error('Missing native boot confirmation')
  await confirmBoot({ bundleVersion: __FPMI_BUNDLE_VERSION__ })
}

// Also covers links inside the lazy map and session sheets. Use the original
// attribute, not a URL the browser may already have normalized past traversal.
export function installNativeLinks() {
  if (!isCapacitor()) return
  const handle = async (event: MouseEvent) => {
    const link = event.target instanceof Element ? event.target.closest('a[href]') : null
    if (!link) return
    event.preventDefault()
    const url = link.getAttribute('href')!
    if (!event.isTrusted || !approvedLink(url)) return
    try {
      const open = nativeAdapter().openExternal
      if (!open) throw new Error('Missing external link handler')
      await open(url)
    } catch { window.alert('Не удалось открыть ссылку. Проверьте, установлен ли браузер.') }
  }
  document.addEventListener('click', handle, true)
  return () => document.removeEventListener('click', handle, true)
}

export async function saveCalendar(ics: string) {
  const save = nativeAdapter().saveCalendar
  if (!save) throw new Error('Calendar export unavailable')
  await save(ics)
}

export function startTelegram(connected: () => void) {
  if (!isCapacitor() && !isTauri()) telegram.startTelegram(connected)
}
export function backHandler(close?: () => void) {
  if (!isCapacitor()) return isTauri() ? undefined : telegram.backHandler(close)
  if (!close) return
  const back = (event: Event) => { event.preventDefault(); close() }
  window.addEventListener('fpmi-back', back)
  return () => window.removeEventListener('fpmi-back', back)
}
export function haptic() {
  if (!isCapacitor() && !isTauri()) telegram.haptic()
}

declare const __APP_VERSION__: string
export type ApkUpdate = { version: string; apkUrl: string }

// Legacy Tauri only: stable X.Y.Z releases, numeric (not lexicographic) order.
function newerRelease(version: string) {
  const next = version.split('.').map(Number)
  if (next.length !== 3 || next.join('.') !== version || !next.every(n => Number.isSafeInteger(n) && n >= 0)) return false
  const installed = __APP_VERSION__.split('.').map(Number)
  const i = next.findIndex((n, i) => n !== installed[i])
  return i !== -1 && next[i] > installed[i]
}

export async function checkApkUpdate(manual = false): Promise<ApkUpdate | undefined> {
  if (!isTauri()) return
  try {
    const root = legacyDataRoot()
    if (!root) return
    const response = await fetch(`${root}data/app-version.json`, { ...requestPolicy, signal: AbortSignal.timeout(5_000) })
    if (!response.ok || response.redirected) throw new Error('APK manifest unavailable')
    const { version, apkUrl } = await response.json()
    if (typeof version === 'string' && newerRelease(version) && isReleaseApk(apkUrl)) return { version, apkUrl }
  } catch (error) {
    // A missing optional manifest should not interrupt the background check.
    if (manual) throw error
  }
}

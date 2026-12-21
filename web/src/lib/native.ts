import { endpoints, isReleaseApk, legacyDataRoot, requestPolicy } from './endpoints'
import type { Snapshot } from './model'
import { byteLimits, deserializeNativeState, parseStrictJson, serializeNativeState, verifySnapshot, type NativeState } from './nativeState'
import * as telegram from './telegram'

export type Host = 'web' | 'pwa' | 'telegram' | 'android' | 'ios'
export type Access = 'unsupported' | 'prompt' | 'granted' | 'denied' | 'blocked'
export type LaunchTarget = { view: 'today' }
export interface NativeAdapter {
  host: Host
  readState?(): Promise<NativeState | null>
  readEmbeddedSnapshot?(): Promise<Snapshot>
  commitState?(input: { expectedRevision: number; state: NativeState }): Promise<{ revision: number }>
  bootInfo?(): Promise<{ versionName: string; versionCode: number; bundleVersion: number }>
  confirmBoot?(input: { bundleVersion: number }): Promise<void>
  checkOta?(): Promise<'current' | 'staged' | 'needs-apk' | 'offline' | 'error'>
  notificationAccess?(requestPost: boolean): Promise<{ post: Access; exact: Access }>
  reminderStatus?(): Promise<{ nextAt: string | null; reason: 'off' | 'blocked' | 'empty' | 'scheduled' }>
  openSystemSettings?(panel: 'notifications' | 'exact'): Promise<void>
  onTarget?(handler: (target: LaunchTarget) => void): () => void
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
    readState?(): Promise<{ state: string | null }>
    commitState?(input: { expectedRevision: number; state: string }): Promise<{ revision: number }>
    readEmbeddedSnapshot(): Promise<Record<keyof Snapshot, string>>
    openExternal?(options: { url: string }): Promise<void>
    saveCalendar?(options: { ics: string }): Promise<void>
  } }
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
    // The plugin transports the document as bounded text: JSONObject would
    // otherwise lose duplicate keys before Kotlin could validate them.
    readState: typeof bridge.readState === 'function' ? async () => {
      const { state } = await bridge.readState!()
      if (state === null) return null
      if (typeof state !== 'string') throw new Error('Invalid native response')
      return deserializeNativeState(state, { rebuildSelection: true })
    } : undefined,
    commitState: typeof bridge.commitState === 'function' ? async ({ expectedRevision, state }) => {
      if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0 || state.revision !== expectedRevision + 1) {
        throw new Error('Invalid native revision')
      }
      const encoded = await serializeNativeState(state)
      return bridge.commitState!({ expectedRevision, state: encoded })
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

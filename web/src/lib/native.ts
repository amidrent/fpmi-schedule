import { endpoints, isReleaseApk, legacyDataRoot, requestPolicy } from './endpoints'
import type { Snapshot } from './model'
import type { NativeState } from './nativeState'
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
export const publicSiteUrl = () => endpoints().publicSiteUrl

// Do not import a native runtime or even probe a plugin on browser hosts.
// Bind only the seed reader for now. Other capabilities remain unsupported
// until their corresponding native contracts are implemented.
interface CapacitorRuntime {
  isNativePlatform(): boolean
  getPlatform(): string
  isPluginAvailable(name: string): boolean
  Plugins?: { FpmiBridge?: Pick<NativeAdapter, 'readEmbeddedSnapshot'> }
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
  return { host, readEmbeddedSnapshot: bridge.readEmbeddedSnapshot.bind(bridge) }
}

export function startTelegram(connected: () => void) {
  if (!isCapacitor() && !isTauri()) telegram.startTelegram(connected)
}
export function backHandler(close?: () => void) {
  if (!isCapacitor() && !isTauri()) return telegram.backHandler(close)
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

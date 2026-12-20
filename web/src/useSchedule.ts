import { useEffect, useState } from 'react'
import type { Snapshot } from './lib/model'
import { checkUpdate, readSnapshot, remoteDataUrl } from './lib/syncStore'

declare const __APP_VERSION__: string
type ApkUpdate = { version: string; apkUrl: string }
const releases = 'https://github.com/amidrent/fpmi-schedule/releases/'

// Only stable X.Y.Z releases, with numeric (not lexicographic) precedence.
function newerRelease(version: string) {
  const next = version.split('.').map(Number)
  if (next.length !== 3 || next.join('.') !== version || !next.every(n => Number.isSafeInteger(n) && n >= 0)) return false
  const installed = __APP_VERSION__.split('.').map(Number)
  const i = next.findIndex((n, i) => n !== installed[i])
  return i !== -1 && next[i] > installed[i]
}

export async function checkApkUpdate(): Promise<ApkUpdate | undefined> {
  const base = remoteDataUrl()
  if (import.meta.env.VITE_BUILD_TARGET !== 'tauri' || !base) return
  try {
    const response = await fetch(`${base}app-version.json`, { cache: 'no-store', signal: AbortSignal.timeout(5_000) })
    if (!response.ok) return
    const { version, apkUrl } = await response.json()
    if (typeof version !== 'string' || !newerRelease(version)) return
    if (typeof apkUrl !== 'string' || !apkUrl.startsWith(releases) || !new URL(apkUrl).href.startsWith(releases)) return
    return { version, apkUrl }
  } catch { /* The optional manifest may not be published or reachable. */ }
}

export function useSchedule() {
  const [snapshot, setSnapshot] = useState<Snapshot>()
  const [failed, setFailed] = useState(false)
  const [updated, setUpdated] = useState(false)
  useEffect(() => {
    let current: Snapshot | undefined, busy = false, disposed = false
    async function refresh() {
      if (disposed || busy) return
      busy = true
      try {
        if (!current) {
          current = await readSnapshot().catch(() => undefined)
          if (disposed) return
          if (current) setSnapshot(current)
        }
        if (current && !navigator.onLine) { setFailed(true); return }
        const next = await checkUpdate(current)
        if (disposed) return
        if (current && current.version.contentHash !== next.version.contentHash) setUpdated(true)
        current = next
        setSnapshot(next)
        setFailed(false)
      } catch { if (!disposed) setFailed(true) }
      finally { busy = false }
    }
    const offline = () => setFailed(true)
    const visible = () => { if (!document.hidden) void refresh() }
    void refresh()
    const timer = window.setInterval(visible, 10 * 60_000)
    window.addEventListener('online', refresh)
    window.addEventListener('offline', offline)
    document.addEventListener('visibilitychange', visible)
    return () => {
      disposed = true
      clearInterval(timer)
      window.removeEventListener('online', refresh)
      window.removeEventListener('offline', offline)
      document.removeEventListener('visibilitychange', visible)
    }
  }, [])
  return { snapshot, failed, updated, acknowledge: () => setUpdated(false) }
}

export function useAppUpdate() {
  const [ready, setReady] = useState<boolean | ApkUpdate>(false)
  useEffect(() => {
    let disposed = false
    if (import.meta.env.VITE_BUILD_TARGET === 'tauri') {
      void checkApkUpdate().then(update => { if (!disposed && update) setReady(update) })
      return () => { disposed = true }
    }
    if (!('serviceWorker' in navigator)) return
    let hadController = Boolean(navigator.serviceWorker.controller)
    const onChange = () => {
      if (disposed) return
      if (hadController) setReady(true)
      else hadController = true
    }
    const check = () => {
      if (document.hidden || !navigator.onLine) return
      void navigator.serviceWorker.getRegistration().then(reg => reg?.update()).catch(() => undefined)
    }
    navigator.serviceWorker.addEventListener('controllerchange', onChange)
    const timer = window.setInterval(check, 30 * 60_000)
    document.addEventListener('visibilitychange', check)
    window.addEventListener('online', check)
    return () => {
      disposed = true
      clearInterval(timer)
      navigator.serviceWorker.removeEventListener('controllerchange', onChange)
      document.removeEventListener('visibilitychange', check)
      window.removeEventListener('online', check)
    }
  }, [])
  return ready
}

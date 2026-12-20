import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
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

export async function checkApkUpdate(manual = false): Promise<ApkUpdate | undefined> {
  const base = remoteDataUrl()
  if (import.meta.env.VITE_BUILD_TARGET !== 'tauri' || !base) return
  try {
    const response = await fetch(`${base}app-version.json`, { cache: 'no-store', signal: AbortSignal.timeout(5_000) })
    if (!response.ok) {
      if (manual) throw new Error('APK manifest unavailable')
      return
    }
    const { version, apkUrl } = await response.json()
    if (typeof version !== 'string' || !newerRelease(version)) return
    if (typeof apkUrl !== 'string' || !apkUrl.startsWith(releases) || !new URL(apkUrl).href.startsWith(releases)) return
    return { version, apkUrl }
  } catch (error) {
    // A missing optional manifest should not interrupt the background check.
    if (manual) throw error
  }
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

const reloadPage = () => location.reload()
const reloadKey = 'fpmi-sw-reloaded'
type CheckStatus = 'idle' | 'checking' | 'up-to-date' | 'offline' | 'error'

function isSafeToReload(hasDialog: boolean) {
  const active = document.activeElement as HTMLElement | null
  return !hasDialog && !document.hidden && !active?.matches('input, textarea, select')
    && !active?.isContentEditable && active?.contentEditable !== 'true' && !active?.closest('[contenteditable="true"]')
}

async function updateRegistration() {
  const reg = await navigator.serviceWorker?.getRegistration()
  await reg?.update()
  return reg
}

async function findUpdate(signal: AbortSignal): Promise<'ready' | ApkUpdate | undefined> {
  if (import.meta.env.VITE_BUILD_TARGET === 'tauri') return checkApkUpdate(true)
  const reg = await updateRegistration()
  if (signal.aborted || !reg) return
  if (reg.waiting) return 'ready'
  const worker = reg.installing
  if (!worker) return
  return new Promise((resolve, reject) => {
    const changed = () => {
      if (worker.state === 'redundant') reject(new Error('Installation failed'))
      if (['installed', 'activating', 'activated'].includes(worker.state)) resolve('ready')
    }
    const timer = window.setTimeout(() => resolve(reg.waiting ? 'ready' : undefined), 4_000)
    signal.addEventListener('abort', () => clearTimeout(timer))
    worker.addEventListener('statechange', changed, { signal })
    changed()
  })
}

export function useAppUpdate(hasDialog: boolean, reload = reloadPage) {
  const [update, setUpdate] = useState<'ready' | 'reloading' | ApkUpdate>()
  const [checkStatus, setCheckStatus] = useState<CheckStatus>('idle')
  const checking = useRef<AbortController | null>(null)
  const hasDialogRef = useRef(hasDialog)
  const pendingReload = useRef(false)

  const applyUpdate = useCallback(() => {
    pendingReload.current = false
    setUpdate('reloading')
    reload()
  }, [reload])

  const tryAutoReload = useCallback(() => {
    if (!pendingReload.current || !isSafeToReload(hasDialogRef.current)) return
    try {
      const last = sessionStorage.getItem(reloadKey)
      const now = Date.now()
      if (last !== null && now - Number(last) < 60_000) return
      sessionStorage.setItem(reloadKey, String(now))
    } catch { return } // Without a persistent loop guard, leave the manual action available.
    applyUpdate()
  }, [applyUpdate])

  useLayoutEffect(() => {
    hasDialogRef.current = hasDialog
    if (!hasDialog) tryAutoReload()
  }, [hasDialog, tryAutoReload])

  useEffect(() => () => checking.current?.abort(), [])
  async function checkNow() {
    if (!navigator.onLine) { setCheckStatus('offline'); return }
    if (checking.current || update) return
    setCheckStatus('checking')
    const request = new AbortController()
    checking.current = request
    // Browsers don't expose a cancellation signal for getRegistration() or update().
    const timer = window.setTimeout(() => request.abort(), 10_000)
    try {
      const found = await Promise.race([findUpdate(request.signal), new Promise<never>((_, reject) => {
        request.signal.onabort = reject
      })])
      if (found) setUpdate(current => current ?? found)
      setCheckStatus(navigator.onLine ? 'up-to-date' : 'offline')
    } catch { setCheckStatus(navigator.onLine ? 'error' : 'offline') }
    finally {
      clearTimeout(timer)
      request.abort()
      checking.current = null
    }
  }

  useEffect(() => {
    if (import.meta.env.VITE_BUILD_TARGET === 'tauri') {
      let disposed = false
      void checkApkUpdate().then(apk => { if (!disposed && apk) setUpdate(current => current ?? apk) })
      return () => { disposed = true }
    }
    const sw = navigator.serviceWorker
    if (!sw) return
    let hadController = Boolean(sw.controller)
    const onChange = () => {
      if (!hadController) { hadController = true; return }
      // Only a controller change, not an installing worker, authorizes an automatic reload.
      pendingReload.current = true
      setUpdate('ready')
      tryAutoReload()
    }
    const check = () => {
      if (document.hidden) return
      tryAutoReload()
      if (navigator.onLine) void updateRegistration().catch(() => undefined)
    }
    sw.addEventListener('controllerchange', onChange)
    const timer = window.setInterval(check, 30 * 60_000)
    document.addEventListener('visibilitychange', check)
    window.addEventListener('online', check)
    return () => {
      clearInterval(timer)
      sw.removeEventListener('controllerchange', onChange)
      document.removeEventListener('visibilitychange', check)
      window.removeEventListener('online', check)
    }
  }, [tryAutoReload])

  return {
    version: __APP_VERSION__, status: update ? 'available' as const : checkStatus,
    ready: typeof update === 'string', deferred: update === 'ready',
    apk: typeof update === 'object' ? update : undefined, checkNow, applyUpdate,
  }
}

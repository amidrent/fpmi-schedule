import { useEffect, useState } from 'react'
import type { Snapshot } from './lib/model'
import { checkUpdate, readSnapshot } from './lib/syncStore'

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
  const [ready, setReady] = useState(false)
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return
    let hadController = Boolean(navigator.serviceWorker.controller)
    let disposed = false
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

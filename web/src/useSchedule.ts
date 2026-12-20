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

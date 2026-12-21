import { createRoot } from 'react-dom/client'
import { App } from './App'
import { applyTheme, readAppearance } from './lib/themes'
import { installNativeLinks, isCapacitor, startTelegram } from './lib/native'
import './style.css'

const container = document.getElementById('root')!
const root = createRoot(container, isCapacitor() ? {
  // Never acknowledge a render failure or navigate to the remote site. The
  // native watchdog owns recovery, even if the renderer stops responding.
  onUncaughtError() {
    container.setAttribute('role', 'alert')
    container.textContent = 'Не удалось открыть локальное расписание.'
  },
} : undefined)
if (isCapacitor()) {
  installNativeLinks()
  // Timetable applies the verified native appearance before its first paint.
  // Never use WebView preferences or URL overrides while hydration is pending.
  applyTheme({ palette: 'graphite', mode: 'system' })
  root.render(<App />)
} else {
  applyTheme(readAppearance())
  root.render(<App />)
  startTelegram(() => {
    applyTheme(readAppearance())
    root.render(<App telegram />)
  })
}

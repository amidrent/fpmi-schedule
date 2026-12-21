import { createRoot } from 'react-dom/client'
import { App } from './App'
import { applyTheme, readAppearance } from './lib/themes'
import { installNativeLinks, isCapacitor, startTelegram } from './lib/native'
import './style.css'

const root = createRoot(document.getElementById('root')!)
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

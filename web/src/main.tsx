import { createRoot } from 'react-dom/client'
import { App } from './App'
import { applyTheme, readAppearance } from './lib/themes'
import { installNativeLinks, isCapacitor, startTelegram } from './lib/native'
import './style.css'

if (isCapacitor()) {
  installNativeLinks()
  applyTheme({ palette: 'graphite', mode: 'system' })
} else applyTheme(readAppearance())
const root = createRoot(document.getElementById('root')!)
root.render(<App />)
startTelegram(() => {
  applyTheme(readAppearance())
  root.render(<App telegram />)
})

import { createRoot } from 'react-dom/client'
import { App } from './App'
import { applyTheme, savedTheme } from './lib/themes'
import { startTelegram } from './lib/telegram'
import './style.css'

applyTheme(savedTheme())
const root = createRoot(document.getElementById('root')!)
function render() { root.render(<App />) }
render()
startTelegram(() => { applyTheme(savedTheme()); render() })

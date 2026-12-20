import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { VitePWA } from 'vite-plugin-pwa'
import { version } from './package.json'
import { shellManifest } from './src/lib/offline'

const tauri = process.env.VITE_BUILD_TARGET === 'tauri'
const prefix = process.env.VITE_BASE_PATH?.replace(/^\/+|\/+$/g, '')
const base = !tauri && prefix ? `/${prefix}/` : '/'
export default defineConfig({
  base,
  define: { __APP_VERSION__: JSON.stringify(version) },
  plugins: [react(), tailwindcss(), !tauri && VitePWA({
    strategies: 'injectManifest', srcDir: 'src', filename: 'sw.ts',
    registerType: 'autoUpdate', injectRegister: 'script-defer',
    injectManifest: shellManifest,
    manifest: {
      name: 'Расписание ФПМИ БГУ', short_name: 'ФПМИ', lang: 'ru', display: 'standalone',
      theme_color: '#EFEFF2', background_color: '#EFEFF2', start_url: base, scope: base,
      icons: [192, 512].map(n => ({ src: `${base}icon-${n}.png`, sizes: `${n}x${n}`, type: 'image/png' })),
    },
  })],
})

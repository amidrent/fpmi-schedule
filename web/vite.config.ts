import { defineConfig, loadEnv, type Plugin } from 'vite'
import { Ajv2020 } from 'ajv/dist/2020.js'
import standalone from 'ajv/dist/standalone/index.js'
import { buildSync } from 'esbuild'
import defaults from '../config/endpoints.json'
import schema from '../config/native-state.schema.json'
import { normalizeHttpsUrl, validateEndpoints, webBasePath } from './src/lib/endpoints'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { VitePWA } from 'vite-plugin-pwa'
import { version } from './package.json'
import { shellManifest } from './src/lib/offline'

// Compile the actual Draft 2020-12 contract, not a second hand-maintained
// schema. Bundle Ajv's CommonJS helpers here: no eval or compiler in the WebView.
const validators: Plugin = {
  name: 'fpmi-schema',
  resolveId: id => id === 'virtual:fpmi-schema' ? `\0${id}` : null,
  load(id) {
    if (id !== '\0virtual:fpmi-schema') return
    const ajv = new Ajv2020({
      strict: true, ownProperties: true, inlineRefs: false, code: { source: true, esm: true },
      // Civil dates and the source URL are checked semantically in nativeState.
      formats: {
        date: /^\d{4}-\d\d-\d\d$/, uri: /^https:\/\//,
        'date-time': /^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?Z$/,
      },
    })
    ajv.addSchema(schema, 'state')
    const contents = standalone(ajv, { state: 'state', snapshot: 'state#/$defs/snapshot', version: 'state#/$defs/version' })
    return buildSync({ stdin: { contents, resolveDir: process.cwd() }, bundle: true, format: 'esm', write: false }).outputFiles[0].text
  },
}

function browserPwa(base: string) {
  return VitePWA({
    strategies: 'injectManifest', srcDir: 'src', filename: 'sw.ts',
    registerType: 'autoUpdate', injectRegister: 'script-defer',
    injectManifest: shellManifest,
    manifest: {
      name: 'Расписание ФПМИ БГУ', short_name: 'ФПМИ', lang: 'ru', display: 'standalone',
      theme_color: '#EFEFF2', background_color: '#EFEFF2', start_url: base, scope: base,
      icons: [192, 512].map(n => ({ src: `${base}icon-${n}.png`, sizes: `${n}x${n}`, type: 'image/png' })),
    },
  })
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), ['VITE_', 'FPMI_ENDPOINTS_JSON'])
  const native = ['tauri', 'capacitor'].includes(env.VITE_BUILD_TARGET)
  const base = native ? '/' : webBasePath(env.VITE_BASE_PATH)
  const input = env.FPMI_ENDPOINTS_JSON
  const endpoints = validateEndpoints(input === undefined ? defaults : JSON.parse(input))
  if (env.VITE_DATA_BASE_URL) {
    if (input !== undefined) throw new Error('Use only one endpoint override')
    normalizeHttpsUrl(env.VITE_DATA_BASE_URL)
  }
  return {
    base,
    define: { __APP_VERSION__: JSON.stringify(version), __FPMI_ENDPOINTS__: JSON.stringify(endpoints) },
    plugins: [validators, react(), tailwindcss(), !native && browserPwa(base)],
  }
})

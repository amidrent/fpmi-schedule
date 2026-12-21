import { readFileSync, readdirSync } from 'node:fs'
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
import capacitor from './capacitor.config'
import session from './src/data/session.json'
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
    injectManifest: { ...shellManifest, globIgnores: [...shellManifest.globIgnores, 'ota/**'] },
    manifest: {
      name: 'Расписание ФПМИ БГУ', short_name: 'ФПМИ', lang: 'ru', display: 'standalone',
      theme_color: '#EFEFF2', background_color: '#EFEFF2', start_url: base, scope: base,
      icons: [192, 512].map(n => ({ src: `${base}icon-${n}.png`, sizes: `${n}x${n}`, type: 'image/png' })),
    },
  })
}

function bundleVersion(serial?: string) {
  if (!/^(?:0|[1-9]\d{0,2})(?:\.(?:0|[1-9]\d{0,2})){2}$/.test(version)) throw new Error('Invalid APK version')
  const code = version.split('.').reduce((n, part) => n * 1000 + Number(part), 0)
  if (!code || (serial !== undefined && !/^[1-9]\d{0,2}$/.test(serial))) throw new Error('Invalid bundle allocation')
  return code * 1000 + Number(serial ?? 0)
}

function packagedApp(endpoints: ReturnType<typeof validateEndpoints>, links: string[], build: number): Plugin {
  const policy = [
    "default-src 'none'", "base-uri 'none'", "form-action 'none'", "script-src 'self'", "worker-src 'none'",
    "style-src 'self' 'unsafe-inline'", "font-src 'self'", "img-src 'self'", "frame-src 'none'", "object-src 'none'",
    `connect-src 'self' ${endpoints.dataBases.map(base => `${base}data/`).join(' ')}`,
  ].join('; ')
  return {
    name: 'fpmi-apk',
    transformIndexHtml: () => [{ tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: policy }, injectTo: 'head-prepend' }],
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'bundle-meta.json',
        source: JSON.stringify({ bundleVersion: build, minNativeVersion: version }) })
      if (build % 1000 === 0) {
        this.emitFile({ type: 'asset', fileName: 'native-links.json', source: JSON.stringify(links) })
        this.emitFile({ type: 'asset', fileName: 'native-endpoints.json', source: JSON.stringify(endpoints) })
      } else {
        // OTA has no seed or native policy. Include only the static shell, not public/**.
        for (const fileName of ['icon-192.png', 'icon-512.png', 'mark.svg', ...readdirSync('public/fonts').map(f => `fonts/${f}`)]) {
          this.emitFile({ type: 'asset', fileName, source: readFileSync(`public/${fileName}`) })
        }
      }
    },
  }
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), ['VITE_', 'FPMI_ENDPOINTS_JSON'])
  const apk = env.VITE_BUILD_TARGET === 'capacitor'
  const native = apk || env.VITE_BUILD_TARGET === 'tauri'
  const build = bundleVersion(apk ? process.env.FPMI_OTA_SERIAL : undefined)
  const base = native ? '/' : webBasePath(env.VITE_BASE_PATH)
  const input = env.FPMI_ENDPOINTS_JSON
  const endpoints = validateEndpoints(input === undefined ? defaults : JSON.parse(input))
  if (env.VITE_DATA_BASE_URL) {
    if (input !== undefined) throw new Error('Use only one endpoint override')
    normalizeHttpsUrl(env.VITE_DATA_BASE_URL)
  }
  const links = [...Object.values(session.sources), 'https://www.openstreetmap.org/copyright', endpoints.releasesUrl]
  return {
    base,
    build: apk ? { target: `chrome${capacitor.android!.minWebViewVersion}`, copyPublicDir: build % 1000 === 0 } : {},
    define: {
      __APP_VERSION__: JSON.stringify(version), __FPMI_ENDPOINTS__: JSON.stringify(endpoints),
      __FPMI_EXTERNAL_LINKS__: JSON.stringify(links), __FPMI_BUNDLE_VERSION__: build,
      // themes.ts also uses the Telegram helper. Never probe that host in the APK.
      ...(apk && { 'window.Telegram': 'undefined' }),
    },
    plugins: [validators, react(), tailwindcss(), !native && browserPwa(base), apk && packagedApp(endpoints, links, build)],
  }
})

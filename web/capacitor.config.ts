import type { CapacitorConfig } from '@capacitor/cli'

const config: CapacitorConfig = {
  appId: 'io.github.amidrent.fpmi',
  appName: 'Расписание ФПМИ',
  webDir: 'dist',
  server: { hostname: 'localhost', androidScheme: 'https' },
  loggingBehavior: 'none',
  android: {
    path: '../android',
    // Tailwind 4 (color-mix), :has(), AbortSignal.throwIfAborted and ES2022.
    minWebViewVersion: 111,
    webContentsDebuggingEnabled: false,
    allowMixedContent: false,
    resolveServiceWorkerRequests: false,
  },
  cordova: { preferences: { DisableDeploy: 'true' } },
  plugins: {
    CapacitorHttp: { disabled: true },
    CapacitorCookies: { disabled: true },
    SystemBars: { insetsHandling: 'native', initialViewportFitValueHint: 'cover' },
  },
}

export default config

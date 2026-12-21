export interface Endpoints {
  readonly dataBases: readonly string[]
  readonly otaManifestUrls: readonly string[]
  readonly releasesUrl: string
  readonly shareBaseUrl: string
}

// This module also runs in Vite's config process. Only the validated document is
// compiled into the client; no URL comes from a query, storage or a publication.
declare const __FPMI_ENDPOINTS__: Endpoints
export const endpoints = () => __FPMI_ENDPOINTS__

export function normalizeHttpsUrl(value: unknown, directory = true): string {
  const invalid = () => new Error('Invalid public HTTPS endpoint')
  if (typeof value !== 'string' || /[^\x21-\x7e]/.test(value)) throw invalid()
  // Check the unparsed authority and segments too: URL would silently remove
  // userinfo delimiters, backslashes, dot segments and some IP spellings.
  const match = /^https:\/\/([a-z0-9.-]+)(?::443)?(\/[a-zA-Z0-9._~/-]*)?$/.exec(value)
  if (!match) throw invalid()
  const [, host, path = '/'] = match
  const labels = host.split('.')
  if (host.length > 253 || labels.length < 2 || !/^[a-z]{2,63}$/.test(labels.at(-1)!)
    || labels.some(label => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label) || label.startsWith('xn--'))) throw invalid()
  const url = new URL(value)
  if (url.origin !== `https://${host}` || url.pathname !== path || (!directory && path.endsWith('/'))) throw invalid()
  const trimmed = path.endsWith('/') ? path.slice(0, -1) : path
  if (trimmed.endsWith('/') || trimmed.includes('//') || trimmed.split('/').some(part => part === '.' || part === '..')) throw invalid()
  return url.origin + trimmed + (directory ? '/' : '')
}

export function validateEndpoints(value: unknown): Endpoints {
  const keys = ['dataBases', 'otaManifestUrls', 'releasesUrl', 'shareBaseUrl']
  if (!value || typeof value !== 'object' || Object.keys(value).length !== keys.length || !keys.every(k => Object.hasOwn(value, k))) {
    throw new Error('Invalid endpoint configuration')
  }
  const config = value as Record<string, unknown>
  function channel(roots: unknown, directory: boolean) {
    if (!Array.isArray(roots) || roots.length > 3 || (directory && !roots.length)) throw new Error('Invalid endpoint list')
    return [...new Set(roots.map(root => normalizeHttpsUrl(root, directory)))]
  }
  return {
    dataBases: channel(config.dataBases, true), otaManifestUrls: channel(config.otaManifestUrls, false),
    releasesUrl: normalizeHttpsUrl(config.releasesUrl), shareBaseUrl: normalizeHttpsUrl(config.shareBaseUrl),
  }
}

export function isReleaseApk(value: unknown): value is string {
  if (typeof value !== 'string' || !value.endsWith('.apk')) return false
  try {
    const url = new URL(normalizeHttpsUrl(value, false)), base = new URL(endpoints().releasesUrl)
    return url.origin === base.origin && url.pathname.startsWith(base.pathname)
  } catch { return false }
}

export const requestPolicy = {
  cache: 'no-store', redirect: 'error', credentials: 'omit', referrerPolicy: 'no-referrer',
} as const satisfies RequestInit

export function webBasePath(value = '') {
  if (value.includes('//')) throw new Error('Invalid web base path')
  const path = value.replace(/^\/|\/$/g, '')
  if (!path) return '/'
  if (!path.split('/').every(s => /^[a-zA-Z0-9._~-]+$/.test(s) && s !== '.' && s !== '..')) throw new Error('Invalid web base path')
  return `/${path}/`
}

export function legacyDataRoot() {
  const legacy = import.meta.env.VITE_DATA_BASE_URL
  return legacy ? normalizeHttpsUrl(legacy) : undefined
}

export function dataRoots() {
  if (import.meta.env.VITE_BUILD_TARGET === 'capacitor') return endpoints().dataBases
  // Preserve the Tauri bundle when no remote is configured. Browser subpaths,
  // previews and Telegram stay under their own service worker scope by default.
  if (import.meta.env.VITE_BUILD_TARGET === 'tauri') return [legacyDataRoot() ?? import.meta.env.BASE_URL]
  return [import.meta.env.BASE_URL]
}

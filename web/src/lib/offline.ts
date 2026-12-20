/** The build-time shell and runtime data cache must never share a URL. */
export const shellManifest = {
  globPatterns: ['**/*.{js,css,html,svg,png,woff2}'],
  globIgnores: ['data/**'],
  maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
}
export const dataCache = {
  cacheName: 'fpmi-data-v1',
  networkTimeoutSeconds: 3,
}
export function runtimeKey(requestURL: string) {
  const url = new URL(requestURL)
  url.search = ''
  return url.href
}

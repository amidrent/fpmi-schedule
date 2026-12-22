import { afterEach, describe, expect, it, vi } from 'vitest'
import config from '../../config/endpoints.json'
import { dataRoots, endpoints, isReleaseApk, normalizeHttpsUrl, validateEndpoints, webBasePath } from '../src/lib/endpoints'

const pages = 'https://amidrent.github.io/fpmi-schedule/'
const mirror = 'https://mirror.example.org/schedule/'

afterEach(() => vi.unstubAllEnvs())

describe('public build input', () => {
  it('ships one Pages root, signed Pages OTA manifest, and independent release and public-site directories', () => {
    expect(endpoints()).toEqual(config)
    expect(config).toEqual({ dataBases: [pages], otaManifestUrls: [`${pages}ota/ota-manifest.json`], shareBaseUrl: pages,
      releasesUrl: 'https://github.com/amidrent/fpmi-schedule/releases/' })
  })
  it('normalizes directories, deduplicates in order and keeps full manifest paths', () => {
    const manifest = `${mirror}ota/manifest.json`
    const input = { ...config, dataBases: [mirror.slice(0, -1), pages, mirror], otaManifestUrls: [manifest, manifest] }
    expect(validateEndpoints(input)).toEqual({ ...config, dataBases: [mirror, pages], otaManifestUrls: [manifest] })
    expect(normalizeHttpsUrl('https://example.org:443')).toBe('https://example.org/')
  })
  it.each([
    null, {}, { ...config, extra: 1 }, { ...config, shareBaseUrl: undefined }, { ...config, publicSiteUrl: pages }, { ...config, dataBases: [] },
    { ...config, dataBases: pages }, { ...config, dataBases: [pages, 1] }, { ...config, otaManifestUrls: [mirror] },
    { ...config, dataBases: [pages, mirror, pages, mirror] }, { ...config, otaManifestUrls: null },
    { ...config, releasesUrl: 'http://example.org/' }, { ...config, shareBaseUrl: 'https://example.org/?data=1' },
  ])('rejects malformed or non-closed document %#', value => {
    expect(() => validateEndpoints(value)).toThrow()
  })
  it.each([
    '', '/', '//example.org', 'http://example.org', 'https:example.org', ' https://example.org', 'https://example.org/\n',
    'https://guest:@example.org', 'https://@example.org', 'https://example.org:8443', 'https://example.org.',
    'https://example.org//path', 'https://example.org/path//', 'https://example.org//', 'https://example.org/?', 'https://example.org/#', 'https://example.org/p?q=1',
    'https://example.org/a/../b', 'https://example.org/./', 'https://example.org/..', 'https://example.org/\\evil.org',
    'https://example.org/a%2Fb', 'https://example.org/%2e%2E', 'https://example.org/%255c', 'https://ex%61mple.org',
    'https://localhost/', 'https://127.0.0.1/', 'https://127.1/', 'https://[::1]/', 'https://0x7f000001/',
    'https://example..org', 'https://-host.org/', 'https://example.org:0443/', 'https://еxample.org/',
  ])('rejects noncanonical URL %j', url => expect(() => normalizeHttpsUrl(url)).toThrow())
  it('only allows a release file inside the exact configured path and origin', () => {
    const url = `${config.releasesUrl}download/v1.0.0/app.apk`
    expect(isReleaseApk(url)).toBe(true)
    for (const candidate of [url.replace('releases/', 'releases-x/'), url.replace('github.com', 'github.com.example.org'),
      url.replace('download/', 'download/../'), `${url}?redirect`, url.replace('.apk', '.json')]) {
      expect(isReleaseApk(candidate)).toBe(false)
    }
  })
  it('allows root and subpath installs but no authority, traversal or query in the local base', () => {
    expect(webBasePath()).toBe('/')
    expect(webBasePath('/fpmi-schedule/')).toBe('/fpmi-schedule/')
    expect(webBasePath('preview/branch')).toBe('/preview/branch/')
    for (const path of ['https://example.org', '//foo//', '/\\example.org', '/a/../b', '/%2f', '/?q=1']) expect(() => webBasePath(path)).toThrow()
  })
  it('keeps the browser base by default, validates the legacy override and isolates Capacitor trust', () => {
    vi.stubEnv('VITE_BUILD_TARGET', '')
    vi.stubEnv('VITE_DATA_BASE_URL', '')
    expect(dataRoots()).toEqual([import.meta.env.BASE_URL])
    vi.stubEnv('VITE_DATA_BASE_URL', mirror.slice(0, -1))
    expect(dataRoots()).toEqual([import.meta.env.BASE_URL])
    vi.stubEnv('VITE_BUILD_TARGET', 'tauri')
    vi.stubEnv('VITE_DATA_BASE_URL', '')
    expect(dataRoots()).toEqual([import.meta.env.BASE_URL])
    vi.stubEnv('VITE_DATA_BASE_URL', mirror.slice(0, -1))
    expect(dataRoots()).toEqual([mirror])
    vi.stubEnv('VITE_DATA_BASE_URL', 'http://example.org/')
    expect(() => dataRoots()).toThrow()
    vi.stubEnv('VITE_BUILD_TARGET', 'capacitor')
    expect(dataRoots()).toEqual(config.dataBases)
  })
})

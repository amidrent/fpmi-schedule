/// <reference lib="webworker" />
import { clientsClaim } from 'workbox-core'
import { cleanupOutdatedCaches, createHandlerBoundToURL, precacheAndRoute } from 'workbox-precaching'
import { NavigationRoute, registerRoute } from 'workbox-routing'
import { NetworkFirst } from 'workbox-strategies'
import { dataCache, runtimeKey } from './lib/offline'

declare const self: ServiceWorkerGlobalScope
const base = new URL('./', self.location.href)
const data = new URL('data/', base).pathname
void self.skipWaiting()
clientsClaim()
cleanupOutdatedCaches()
precacheAndRoute(self.__WB_MANIFEST)
registerRoute(new NavigationRoute(createHandlerBoundToURL(new URL('index.html', base).href)))

// Cache keys ignore busting parameters only in the runtime fallback, never on the wire.
registerRoute(({ url }) => url.origin === base.origin && url.pathname.startsWith(data) && url.pathname.endsWith('.json'),
  new NetworkFirst({
    ...dataCache,
    plugins: [{
      cacheKeyWillBeUsed: async ({ request }) => runtimeKey(request.url),
      cacheWillUpdate: async ({ response }) => response.ok ? response : null,
    }],
  }))

// On first navigation the page can fetch the data before the worker takes control.
// Warm a complete fallback in the runtime cache without making installation depend on Drive.
self.addEventListener('install', event => {
  event.waitUntil(caches.open(dataCache.cacheName).then(async cache => {
    const files = ['version', 'schedule', 'diff'].map(name => new URL(`data/${name}.json`, base).href)
    if (!await cache.match(files[1])) await cache.addAll(files)
  }).catch(() => undefined))
})

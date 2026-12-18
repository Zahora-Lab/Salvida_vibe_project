/// <reference lib="webworker" />
import { precacheAndRoute, cleanupOutdatedCaches, createHandlerBoundToURL } from 'workbox-precaching'
import { NavigationRoute, registerRoute } from 'workbox-routing'

declare const self: ServiceWorkerGlobalScope

// #113: registerType 'autoUpdate' with injectManifest needs the service worker
// itself to take over: activate the new version right away and control the
// open pages, instead of waiting until every tab/installed app is closed
// (which kept serving the old precached bundle after each deploy).
self.addEventListener('install', () => {
  void self.skipWaiting()
})
self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim())
})

cleanupOutdatedCaches()
precacheAndRoute(self.__WB_MANIFEST)

// SPA fallback: any navigation request gets index.html from precache,
// except the API paths proxied to the backend (#117), e.g. opening a PDF.
registerRoute(
  new NavigationRoute(createHandlerBoundToURL('/index.html'), {
    // #105: also any path that looks like a file (robots.txt, sitemap.xml…).
    denylist: [/^\/api(\/|$)/, /^\/globalKpis$/, /^\/health$/, /\/[^/]+\.[a-z0-9]+$/i],
  }),
)

self.addEventListener('push', (event) => {
  let payload: { title: string; body: string } = { title: 'Salvida', body: '' }
  try {
    payload = event.data ? event.data.json() : payload
  } catch {
    payload.body = event.data ? event.data.text() : ''
  }

  event.waitUntil(
    self.registration.showNotification(payload.title || 'Salvida', {
      body: payload.body || '',
      icon: '/icons/icon-192.svg',
      badge: '/icons/icon-192.svg',
      data: payload,
    })
  )
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  event.waitUntil(
    self.clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then((clientList) => {
        const existing = clientList.find((c) => c.url.includes(self.location.origin))
        if (existing) return existing.focus()
        return self.clients.openWindow('/')
      })
  )
})

// Older copies of this file intercepted navigations and answered a failed
// fetch with a network-error response. Android Chrome and the app WebView
// show that as "Web page not available / net::ERR_FAILED", including on
// Payment Collections while the network was up. This script only removes
// that worker.
// Offline visits stay in IndexedDB, not in the Cache API.
self.addEventListener("install", (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.map((key) => caches.delete(key)));
    await self.registration.unregister();
  })());
});

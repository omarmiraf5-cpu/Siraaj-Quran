/*
 * MyDiiwaan's service worker.
 *
 * It does two small things and nothing more: it lets a browser treat the
 * site as an installable app, and it shows a friendly page when someone opens
 * the home-screen icon with no connection. It keeps no copy of the portal
 * itself, so what people see is always the live site: no out-of-date pages,
 * and nothing about anyone's children is stored by it.
 */
const CACHE = "mydiiwaan-offline-v1";
const OFFLINE = "/offline.html";

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll([OFFLINE, "/icons/icon-192.png"]))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE && k.startsWith("mydiiwaan-offline-")).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Only opening a page is handled: if it can't be reached, the offline page.
// Everything else (data, images, scripts) goes straight to the network.
self.addEventListener("fetch", (event) => {
  if (event.request.mode !== "navigate") return;
  event.respondWith(fetch(event.request).catch(() => caches.match(OFFLINE)));
});

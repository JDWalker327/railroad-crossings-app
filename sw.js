const CACHE_NAME = "railroad-crossings-app-v66";
const APP_SHELL_URLS = [
  "./",
  "./index.html",
  "./style.css",
  "./app.js",
  "./accounts.js",
  "./team-view.js",
  "./alerts.js",
  "./push.js",
  "./push-native.js",
  "./blocked-crossings.js",
  "./planned-closures.js",
  "./past-closures.js",
  "./privacy.html",
  "./manifest.webmanifest",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/maskable-192.png",
  "./icons/maskable-512.png",
  "./icons/apple-touch-icon.png",
  "./images/rr-up.png",
  "./images/rr-bnsf.png",
  "./images/rr-cn.png",
  "./images/rr-cpkc.png",
  "./images/rr-csx.png",
  "./images/rr-ns.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(APP_SHELL_URLS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    Promise.all([
      caches.keys().then((cacheNames) =>
        Promise.all(
          cacheNames.map((cacheName) => {
            if (cacheName !== CACHE_NAME) {
              return caches.delete(cacheName);
            }
            return null;
          })
        )
      ),
      self.clients.claim(),
    ])
  );
});

function isAppShellAsset(url) {
  return (
    url.pathname.endsWith("/") ||
    url.pathname.endsWith(".html") ||
    url.pathname.endsWith(".css") ||
    url.pathname.endsWith(".js") ||
    url.pathname.endsWith(".webmanifest") ||
    url.pathname.endsWith(".png") ||
    url.pathname.includes("/icons/")
  );
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (request.mode === "navigate") {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_NAME);
      try {
        const response = await fetch(request);
        if (response.ok) {
          await cache.put(request, response.clone());
        }
        return response;
      } catch (error) {
        return (await cache.match(request)) || (await cache.match("./index.html"));
      }
    })());
    return;
  }

  if (!isAppShellAsset(url)) return;

  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    // Network-first for the app shell: a deploy is picked up on the next load
    // instead of one load later.
    try {
      const response = await fetch(request);
      if (response.ok) {
        await cache.put(request, response.clone());
      }
      return response;
    } catch (error) {
      const cachedResponse = await cache.match(request);
      return cachedResponse || Response.error();
    }
  })());
});

// Phone notifications (web push) + app icon badge.
self.addEventListener("push", (event) => {
  let payload = {};
  try { payload = event.data ? event.data.json() : {}; } catch (e) {}
  const title = payload.title || "Railroad Crossings";
  const options = {
    body: payload.body || "",
    icon: "./icons/icon-192.png",
    badge: "./icons/icon-192.png",
    tag: payload.tag || undefined,
    renotify: !!payload.tag,
    data: { url: payload.url || "./" }
  };
  event.waitUntil((async () => {
    await self.registration.showNotification(title, options);
    if (typeof payload.badgeCount === "number") {
      try {
        const setBadge = (self.navigator && self.navigator.setAppBadge) || (self.registration && self.registration.setAppBadge);
        const clearBadge = (self.navigator && self.navigator.clearAppBadge) || (self.registration && self.registration.clearAppBadge);
        if (payload.badgeCount > 0 && setBadge) await setBadge.call(self.navigator || self.registration, payload.badgeCount);
        else if (payload.badgeCount <= 0 && clearBadge) await clearBadge.call(self.navigator || self.registration);
      } catch (e) {}
    }
  })());
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || "./";
  event.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const c of all) {
      if ("focus" in c) { try { await c.focus(); } catch (e) {} return; }
    }
    await self.clients.openWindow(url);
  })());
});

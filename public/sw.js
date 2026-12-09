const CACHE_PREFIX = "accomplish-ai-static-";
const CACHE_NAME = `${CACHE_PREFIX}v4`;
const PRECACHE_ASSETS = [
  "/offline.html",
  "/logo.png",
  "/icons/pwa-192.png",
  "/icons/pwa-512.png",
  "/icons/pwa-maskable-512.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(PRECACHE_ASSETS))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
            .map((oldKey) => caches.delete(oldKey)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Never intercept API, auth callbacks, Next dynamic RSC calls, or template downloads
  if (
    url.pathname.startsWith("/api/") ||
    url.pathname.startsWith("/sso-callback") ||
    url.pathname.startsWith("/auth/") ||
    request.headers.get("RSC") === "1"
  ) {
    return;
  }

  // Cache-first for static image/icon assets
  if (
    url.pathname.startsWith("/icons/") ||
    url.pathname === "/logo.png" ||
    url.pathname.startsWith("/_next/static/")
  ) {
    event.respondWith(
      caches.match(request, { cacheName: CACHE_NAME }).then((cached) => {
        if (cached) return cached;
        return fetch(request).then((response) => {
          if (response && response.ok && response.type === "basic") {
            const clone = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, clone)).catch(() => {});
          }
          return response;
        });
      }),
    );
    return;
  }

  // Cache only the generic offline page, never a signed-in document.
  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request).catch(async () => (await caches.match("/offline.html", { cacheName: CACHE_NAME })) ?? Response.error()),
    );
  }
});

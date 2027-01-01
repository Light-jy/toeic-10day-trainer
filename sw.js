const CACHE_NAME = "toeic-10day-v9";
const ASSETS = [
  "./",
  "./index.html",
  "./styles.css",
  "./app.js",
  "./manifest.json",
  "./icon.svg",
  "./data/meta.js",
  "./data/day01.js",
  "./data/day02.js",
  "./data/day03.js",
  "./data/day04.js",
  "./data/day05.js",
  "./data/day06.js",
  "./data/day07.js",
  "./data/day08.js",
  "./data/day09.js",
  "./data/day10.js"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  // Never intercept sync API or cross-origin cloud sync requests
  if (event.request.method !== "GET" || url.pathname.startsWith("/api/") || url.origin !== location.origin) {
    return;
  }
  // Network-first so mobile PWA always picks up latest UI updates immediately, with offline fallback
  event.respondWith(
    fetch(event.request)
      .then((resp) => {
        const clone = resp.clone();
        caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
        return resp;
      })
      .catch(() => caches.match(event.request))
  );
});

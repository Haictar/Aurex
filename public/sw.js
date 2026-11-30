const CACHE_NAME = "aurex-shell-v8";
const RUNTIME_CACHE = "aurex-runtime-v1";
const SHELL_ASSETS = [
  "/",
  "/index.html",
  "/manifest.json",
  "/aurex-icon.svg",
  "/aurex-icon-192.png",
  "/aurex-icon-512.png",
  "/aurex-logo.png",
  "/static/styles.css",
  "/static/app.js",
  "/static/pose-tracker.js",
  "/static/translations.js",
  "/data/exercises.json",
  "/data/workout_history.json",
  "/data/workout_goals.json",
  "/sounds/count.mp3",
  "/sounds/milestone.mp3",
  "/sounds/succeed.mp3",
];
self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(SHELL_ASSETS))
      .then(() => self.skipWaiting())
      .catch((error) => {
        console.error("Could not cache the Aurex app shell:", error);
        throw error;
      }),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const cacheNames = await caches.keys();
    await Promise.all(cacheNames
      .filter((name) => name.startsWith("aurex-") && ![CACHE_NAME, RUNTIME_CACHE].includes(name))
      .map((name) => caches.delete(name)));
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  const isAppAsset = url.origin === self.location.origin;
  const isModelAsset = isAppAsset && url.pathname.startsWith("/models/");
  const isRuntimeAsset = url.origin === "https://cdn.jsdelivr.net";
  if (!isAppAsset && !isRuntimeAsset) return;

  if (request.mode === "navigate") {
    event.respondWith((async () => {
      try {
        const response = await fetch(request);
        const cache = await caches.open(CACHE_NAME);
        try {
          await cache.put("/index.html", response.clone());
        } catch (error) {
          console.warn("Could not cache the latest Aurex page:", error);
        }
        return response;
      } catch (error) {
        const cachedPage = await caches.match("/index.html");
        if (cachedPage) return cachedPage;
        throw error;
      }
    })());
    return;
  }

  event.respondWith((async () => {
    const cached = await caches.match(request);
    if (cached) return cached;
    const response = await fetch(request);
    if (response.ok && (isAppAsset || isRuntimeAsset)) {
      const cache = await caches.open(isRuntimeAsset || isModelAsset ? RUNTIME_CACHE : CACHE_NAME);
      try {
        await cache.put(request, response.clone());
      } catch (error) {
        console.warn("Could not cache an Aurex resource for offline use:", request.url, error);
      }
    }
    return response;
  })());
});

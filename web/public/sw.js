// Offline support and push alerts.
//
// The app shell (pages, scripts, styles, the fall model, the logo) is cached
// so Sentinel still opens if the internet drops.
// Nothing under /api/ is ever cached: alerts and status must always be live,
// and a stale answer there would be worse than no answer.
const CACHE = "sentinel-shell-v3";
const PAGES = ["/", "/family"];
const STATIC = ["/model.json", "/nn.json", "/capture-worklet.js", "/logo.svg", "/icon.svg", "/icon-192.png",
  "/manifest-sensor.webmanifest", "/manifest-family.webmanifest"];

async function precache() {
  const cache = await caches.open(CACHE);
  await cache.addAll([...PAGES, ...STATIC]);
  // The built pages reference hashed /assets/ files; cache those too, so the
  // very first visit is enough to work offline afterwards.
  for (const page of PAGES) {
    const html = await (await fetch(page, { cache: "no-store" })).text();
    const assets = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((m) => m[1]);
    await cache.addAll(assets);
  }
}

self.addEventListener("install", (e) => {
  e.waitUntil(precache().then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil((async () => {
    for (const key of await caches.keys()) if (key !== CACHE) await caches.delete(key);
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin) return;
  if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/samples/") || url.pathname.startsWith("/video/")) return;

  // Hashed build files never change: cache first.
  if (url.pathname.startsWith("/assets/")) {
    e.respondWith(caches.match(e.request).then((hit) => hit || fetchAndStore(e.request)));
    return;
  }
  // Pages and the models: network first so updates arrive, cache when offline.
  e.respondWith(fetchAndStore(e.request).catch(async () => (await caches.match(e.request)) || caches.match(url.pathname === "/family" || url.pathname === "/family.html" ? "/family" : "/")));
});

async function fetchAndStore(request) {
  const res = await fetch(request);
  if (res.ok) {
    const cache = await caches.open(CACHE);
    await cache.put(request, res.clone());
  }
  return res;
}

// Push alerts (server/push.mjs). The relay encrypts each message to this
// phone; the browser decrypts it before it reaches us. A push must always
// show a notification: browsers stop delivering to sites that push silently.
self.addEventListener("push", (e) => {
  let m = {};
  try {
    m = e.data ? e.data.json() : {};
  } catch {
    m = { title: "Sentinel", body: e.data ? e.data.text() : "" };
  }
  e.waitUntil(self.registration.showNotification(m.title || "Sentinel", {
    body: m.body || "Open Sentinel Family to see what happened.",
    tag: m.tag,
    // A newer message with the same tag (the "okay" after a fall) replaces
    // the old one, and still makes a sound.
    renotify: Boolean(m.tag),
    // A fall stays on screen until someone deals with it.
    requireInteraction: m.urgent === true,
    vibrate: m.urgent ? [500, 200, 500, 200, 500] : [200],
    icon: "/icon-192.png",
    badge: "/icon-192.png",
    timestamp: m.at,
    data: { url: "/family" },
  }));
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  e.waitUntil((async () => {
    const open = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const family = open.find((c) => new URL(c.url).pathname.startsWith("/family"));
    if (family) return family.focus();
    return self.clients.openWindow("/family");
  })());
});

const SHELL_CACHE = "jicops-shell-v4";
const STATIC_CACHE = "jicops-static-v4";
const SHELL_URLS = [
  "/",
  "/manifest.webmanifest",
  "/brand/jicops-official.png",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
];
const MAX_STATIC_CACHE_ENTRIES = 160;

// Only these immutable, version-pinned Leaflet assets may be cached cross-origin.
// Supabase responses, signed profile-photo URLs, user data and map tiles are excluded.
const ALLOWED_LEAFLET_URLS = new Set([
  "https://unpkg.com/leaflet@1.9.4/dist/leaflet.css",
  "https://unpkg.com/leaflet@1.9.4/dist/leaflet.js",
  "https://unpkg.com/leaflet.markercluster@1.5.3/dist/MarkerCluster.css",
  "https://unpkg.com/leaflet.markercluster@1.5.3/dist/MarkerCluster.Default.css",
  "https://unpkg.com/leaflet.markercluster@1.5.3/dist/leaflet.markercluster.js",
]);

function isOpenStreetMapTile(url) {
  return url.hostname === "tile.openstreetmap.org";
}

function isAllowedSameOriginStatic(url) {
  if (url.origin !== self.location.origin) return false;
  if (url.pathname.startsWith("/assets/")) return true;
  return SHELL_URLS.includes(url.pathname);
}

function isCacheableResponse(response) {
  if (!response || (!response.ok && response.type !== "opaque")) return false;
  const cacheControl = response.headers?.get("cache-control") || "";
  if (/no-store|private/i.test(cacheControl)) return false;
  return true;
}

async function putBounded(cacheName, request, response) {
  if (!isCacheableResponse(response)) return;
  const cache = await caches.open(cacheName);
  await cache.put(request, response.clone());
  const keys = await cache.keys();
  if (keys.length > MAX_STATIC_CACHE_ENTRIES) {
    const excess = keys.length - MAX_STATIC_CACHE_ENTRIES;
    await Promise.all(keys.slice(0, excess).map((key) => cache.delete(key)));
  }
}

async function warmShell() {
  const cache = await caches.open(SHELL_CACHE);
  await Promise.all(SHELL_URLS.map(async (path) => {
    try {
      const response = await fetch(path, { credentials: "same-origin", cache: "reload" });
      if (response.ok) await cache.put(path, response.clone());
    } catch {
      // Keep successfully cached shell resources even if one URL is unavailable.
    }
  }));
}

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    await warmShell();
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names
      .filter((name) =>
        (name.startsWith("jicops-shell-") && name !== SHELL_CACHE) ||
        (name.startsWith("jicops-static-") && name !== STATIC_CACHE) ||
        name === "jicops-campus-v1",
      )
      .map((name) => caches.delete(name)));
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  if (request.headers.has("authorization")) return;

  const url = new URL(request.url);

  // The public OSM tile endpoint prohibits bulk/offline tile prefetching.
  // Let normal browser HTTP caching rules apply; this worker never stores tiles.
  if (isOpenStreetMapTile(url)) return;

  // Do not intercept or cache Supabase, auth, edge-function, storage or any
  // other unrecognised API response. This prevents private data leaking into a
  // shared static cache on the device.
  if (url.hostname.endsWith(".supabase.co") || url.hostname === "supabase.co") return;

  if (request.mode === "navigate" && url.origin === self.location.origin) {
    event.respondWith((async () => {
      try {
        const response = await fetch(request);
        if (response.ok) {
          const shell = await caches.open(SHELL_CACHE);
          await shell.put("/", response.clone());
        }
        return response;
      } catch {
        const shell = await caches.open(SHELL_CACHE);
        return (await shell.match("/")) || Response.error();
      }
    })());
    return;
  }

  const sameOriginStatic = isAllowedSameOriginStatic(url);
  const approvedLeaflet = url.origin === "https://unpkg.com" && ALLOWED_LEAFLET_URLS.has(url.href);
  if (!sameOriginStatic && !approvedLeaflet) return;

  event.respondWith((async () => {
    const cacheName = approvedLeaflet ? STATIC_CACHE : SHELL_CACHE;
    const cache = await caches.open(cacheName);
    const cached = await cache.match(request);
    if (cached) return cached;

    const response = await fetch(request);
    if (response.ok || response.type === "opaque") {
      try {
        await putBounded(cacheName, request, response);
      } catch {
        // Cache quota or storage failures must not break the online resource.
      }
    }
    return response;
  })());
});

self.addEventListener("push", (event) => {
  let payload = {};
  try {
    payload = event.data?.json() || {};
  } catch {
    payload = { message: event.data?.text() || "A new JICOPS mission signal is waiting." };
  }

  event.waitUntil((async () => {
    const isEmergency = payload.type === "emergency_alert";
    const clients = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const visibleClient = clients.find((client) => {
      try {
        return new URL(client.url).origin === self.location.origin && client.visibilityState === "visible";
      } catch {
        return false;
      }
    });

    if (isEmergency && visibleClient) {
      visibleClient.postMessage({ type: "JICOPS_SOS_PUSH", payload });
    }

    const notificationOptions = {
      body: payload.message || payload.body || "A new JICOPS mission update is waiting.",
      icon: "/icons/icon-192.png",
      badge: "/icons/icon-192.png",
      data: {
        url: payload.url || "/app/hq",
        alertId: payload.alert_id || null,
        type: payload.type || "mission",
      },
      tag: isEmergency
        ? `jicops-sos-${payload.alert_id || payload.id || "active"}`
        : payload.id || payload.type || "jicops",
      renotify: isEmergency && !visibleClient,
      requireInteraction: isEmergency,
    };

    if (visibleClient) {
      notificationOptions.silent = true;
    } else if (isEmergency) {
      notificationOptions.vibrate = [550, 220, 550, 220, 900];
    } else {
      notificationOptions.vibrate = [120, 80, 120];
    }

    await self.registration.showNotification(
      payload.title || (isEmergency ? "JICOPS SOS · Emergency assistance" : "JICOPS mission signal"),
      notificationOptions,
    );
  })());
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clients) => {
    const target = event.notification.data?.url || "/app/hq";
    const existing = clients.find((client) => "focus" in client);
    return existing ? existing.focus().then(() => existing.navigate(target)) : self.clients.openWindow(target);
  }));
});

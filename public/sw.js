const CACHE = "jicops-shell-v3";
const SHELL = ["/", "/manifest.webmanifest", "/brand/jicops-official.png", "/icons/icon-192.png", "/icons/icon-512.png"];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(SHELL)));
  self.skipWaiting();
});
self.addEventListener("activate", (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key)))));
  self.clients.claim();
});
self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;
  event.respondWith(fetch(event.request).then((response) => {
    const copy = response.clone();
    caches.open(CACHE).then((cache) => cache.put(event.request, copy));
    return response;
  }).catch(() => caches.match(event.request).then((cached) => cached || caches.match("/"))));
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

    // Keep the foreground JICOPS alarm path, but still show a visible
    // notification. Safari on iOS expects a user-visible notification for
    // every Web Push event; silently consuming a push can revoke permission.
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
      // Foreground in-app sound should handle the alert; keep the required
      // visible notification silent to avoid stacking a second alarm sound.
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

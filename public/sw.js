const CACHE = "jicops-shell-v2";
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
    if (isEmergency) {
      // An open, visible JICOPS client plays the repeating in-app alarm. Do not
      // layer a second OS notification sound over the foreground alarm.
      const clients = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const visibleClient = clients.find((client) => {
        try {
          return new URL(client.url).origin === self.location.origin && client.visibilityState === "visible";
        } catch {
          return false;
        }
      });
      if (visibleClient) {
        visibleClient.postMessage({ type: "JICOPS_SOS_PUSH", payload });
        return;
      }
    }

    await self.registration.showNotification(
      payload.title || (isEmergency ? "JICOPS SOS · Emergency assistance" : "JICOPS mission signal"),
      {
        body: payload.message || payload.body || "A new mission update is waiting.",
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
        renotify: isEmergency,
        requireInteraction: isEmergency,
        vibrate: isEmergency ? [550, 220, 550, 220, 900] : [120, 80, 120],
      },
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

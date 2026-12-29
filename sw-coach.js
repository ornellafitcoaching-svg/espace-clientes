// ============================================================================
// sw-coach.js — service worker des NOTIFICATIONS PUSH (malgré son nom, partagé) :
//   • espace coach (coach.html → js/push-coach.js) sur le téléphone d'Ornella ;
//   • mini-appli « Mon suivi » des clientes (mon-espace.html → js/push-espace.js).
// Uniquement les notifications : PAS de cache, PAS de gestionnaire fetch
// (le site se charge exactement comme avant, aucune interférence).
// Charge utile reçue : { title, body, url, icon? } (assistant-quotidien, notif-bilans,
// push-coach, notif-clientes). Sans icon : icône de l'espace coach.
// ============================================================================
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

self.addEventListener("push", (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (_) { d = { body: e.data ? e.data.text() : "" }; }
  // iOS exige qu'un push affiche TOUJOURS une notification (sinon l'abonnement est coupé).
  e.waitUntil(self.registration.showNotification(d.title || "Espace Coach", {
    body: d.body || "",
    icon: d.icon || "img/coach-192.png",
    badge: d.icon || "img/coach-192.png",
    data: { url: d.url || "coach.html" },
  }));
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const url = new URL((e.notification.data && e.notification.data.url) || "coach.html", self.registration.scope).href;
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
    for (const c of list) {
      if ("focus" in c) return c.focus().then((w) => (w && "navigate" in w ? w.navigate(url) : w)).catch(() => self.clients.openWindow(url));
    }
    return self.clients.openWindow(url);
  }));
});

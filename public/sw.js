/* public/sw.js — PlayRoom's notifications when the app isn't open.
   The server sends a small message (config/push.js) and this shows it:
     { kind: "call", callId, name }       a friend is calling
     { kind: "call-end", callId, name }   it stopped ringing unanswered: "Missed call" in its place
   Tapping one brings PlayRoom to the front (or opens it); the app then asks
   the server and is told about the call still ringing.
   It keeps no copy of the app (no fetch handler): the app is always loaded
   fresh, so a new version is never held back by this. */
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

self.addEventListener("push", (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (err) { d = {}; }
  const tag = d.callId ? "call-" + d.callId : "playroom";
  const icon = "/logo192.png", badge = "/favicon-48.png";
  const name = String(d.name || "A friend").slice(0, 40);
  let title, opts;
  if (d.kind === "call") {
    title = "📞 " + name + " is calling";
    opts = { body: "Tap to answer in PlayRoom", tag, renotify: true, requireInteraction: true, icon, badge,
      vibrate: [400, 200, 400, 200, 400, 200, 400, 200, 800], data: { url: "/friends" } };
  } else if (d.kind === "call-end") {
    title = "Missed call from " + name;
    opts = { body: "Open PlayRoom to call back", tag, renotify: false, icon, badge, data: { url: "/friends" } };
  } else {
    title = String(d.title || "PlayRoom").slice(0, 60);
    opts = { body: String(d.body || "").slice(0, 160), tag, icon, badge, data: { url: typeof d.url === "string" && d.url[0] === "/" ? d.url : "/" } };
  }
  e.waitUntil(self.registration.showNotification(title, opts));
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || "/";
  e.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const c of all) {
      if ("focus" in c) { try { await c.focus(); return; } catch (err) { /* try the next, or open one */ } }
    }
    if (self.clients.openWindow) await self.clients.openWindow(url);
  })());
});

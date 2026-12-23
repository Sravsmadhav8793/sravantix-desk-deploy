/* Sravantix Desk service worker: keeps the app opening offline. It never stores /api/ responses. */
const V = "sd-v11", SHELL = ["/", "/m.css", "/m.js", "/core.js", "/rules.js", "/invoice.js", "/reports.js", "/entries.js", "/ask.js", "/gst.js", "/mca.js", "/ext7.js", "/gstbooks.js", "/calendar.js", "/learn.js", "/payrun.js", "/voice.js", "/docs.js", "/fin.js", "/ops.js", "/ext.js", "/ext2.js", "/ext3.js", "/gg.js", "/ext4.js", "/ext5.js", "/ext6.js", "/ev.js", "/mf.js", "/gstdoc.js", "/manifest.webmanifest", "/icon192.png", "/icon512.png", "/apple-touch-icon.png"];
self.addEventListener("install", (e) => { e.waitUntil(caches.open(V).then((c) => Promise.all(SHELL.map((u) => c.add(u).catch(() => {})))).then(() => self.skipWaiting())); });
self.addEventListener("activate", (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== V).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener("fetch", (e) => {
  const r = e.request, u = new URL(r.url);
  if (r.method !== "GET" || u.origin !== location.origin || u.pathname.startsWith("/api/")) return;
  const page = r.mode === "navigate";
  if (page && u.pathname !== "/" && u.pathname !== "/index.html") return;   // /claude, /oauth/authorize and /s/ links are separate pages: always from the server, never saved as "/"
  e.respondWith((async () => {
    const c = await caches.open(V), hit = await c.match(page ? "/" : r, { ignoreSearch: page });
    const net = fetch(r).then((res) => { if (res.ok && !page) c.put(r, res.clone()); else if (res.ok && page) c.put("/", res.clone()); return res; }).catch(() => null);
    if (hit) { e.waitUntil(net); return hit; }          // show the saved copy at once, refresh it in the background
    return (await net) || new Response("You are offline and this page was not saved yet.", { status: 503, headers: { "Content-Type": "text/plain" } });
  })());
});
self.addEventListener("notificationclick", (e) => {
  e.notification.close(); const view = (e.notification.data || {}).view || "";
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((cs) => {
    if (cs.length) { cs[0].focus(); if (view) cs[0].postMessage({ view }); return; }
    return self.clients.openWindow(view ? "/?v=" + view : "/");
  }));
});

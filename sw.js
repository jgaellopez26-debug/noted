// Noted - service worker (modo app instalable, uso sin conexión y notificaciones)
const CACHE = "nudge-v2";
const ARCHIVOS = [
    "./",
    "index.html",
    "style.css",
    "invitado.css",
    "app.js",
    "auth.js",
    "icon.svg",
    "manifest.json"
];

self.addEventListener("install", e => {
    e.waitUntil(caches.open(CACHE).then(c => c.addAll(ARCHIVOS)));
    self.skipWaiting();
});

self.addEventListener("activate", e => {
    e.waitUntil(
        caches.keys()
            .then(claves => Promise.all(
                claves.filter(k => k !== CACHE).map(k => caches.delete(k))
            ))
            .then(() => self.clients.claim())
    );
});

// Primero la red (para ver siempre la versión nueva); si no hay internet, lo guardado
self.addEventListener("fetch", e => {
    if (e.request.method !== "GET") return;
    const url = new URL(e.request.url);
    if (url.origin !== location.origin) return;

    e.respondWith(
        fetch(e.request)
            .then(resp => {
                const copia = resp.clone();
                caches.open(CACHE).then(c => c.put(e.request, copia));
                return resp;
            })
            .catch(() => caches.match(e.request))
    );
});

// Llega un aviso desde el servidor (aunque la app esté cerrada)
self.addEventListener("push", e => {
    let datos = {};
    try {
        datos = e.data ? e.data.json() : {};
    } catch (err) {
        datos = { cuerpo: e.data ? e.data.text() : "" };
    }
    e.waitUntil(
        self.registration.showNotification(datos.titulo || "Noted", {
            body: datos.cuerpo || "",
            icon: "icon-192.png",
            badge: "icon-192.png",
            data: { url: datos.url || "./" }
        })
    );
});

// Al tocar la notificación se abre la app
self.addEventListener("notificationclick", e => {
    e.notification.close();
    const destino = (e.notification.data && e.notification.data.url) || "./";
    e.waitUntil(
        clients.matchAll({ type: "window", includeUncontrolled: true }).then(lista => {
            for (const c of lista) {
                if ("focus" in c) return c.focus();
            }
            return clients.openWindow(destino);
        })
    );
});

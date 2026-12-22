// Minimal service worker: makes the app installable and shows a friendly
// message when offline. It always goes to the network first, so updates you
// push to GitHub show up immediately.
self.addEventListener("install", function () { self.skipWaiting(); });
self.addEventListener("activate", function (e) { e.waitUntil(self.clients.claim()); });
self.addEventListener("fetch", function (e) {
  if (e.request.mode !== "navigate") return; // let the browser handle everything else
  e.respondWith(
    fetch(e.request).catch(function () {
      return new Response(
        '<!DOCTYPE html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
        '<body style="font-family:sans-serif;padding:24px"><h1>Ingen forbindelse</h1>' +
        '<p>Du skal være online for at sende en melding. Prøv igen, når du har net.</p>' +
        '<p>Du kan også ringe til Københavns Kommune på <a href="tel:+4533663366">33 66 33 66</a>. ' +
        'I Tårnby og Dragør: Tårnby Kommune på <a href="tel:+4532471111">32 47 11 11</a>.</p></body>',
        { headers: { "Content-Type": "text/html; charset=utf-8" } }
      );
    })
  );
});

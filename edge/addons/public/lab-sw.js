/* Lab Entry's own background worker kept serving the page it had saved on the first visit: updates and the VIPERS layer never
 * arrived, and people saw "Bahmni" with no Log out (found 22 Dec 2026). This one takes its place: it deletes those saved
 * copies, reloads pages that were opened from them once, and then stays out of the way. The hospital server is on the same
 * network, so nothing is lost by not saving pages in the browser. */
self.addEventListener('install', function () { self.skipWaiting(); });
self.addEventListener('activate', function (e) {
  var stale = false;
  e.waitUntil(caches.keys().then(function (names) {
    var old = names.filter(function (n) { return /^omrs-|workbox|precache/i.test(n); }); stale = old.length > 0;
    return Promise.all(old.map(function (n) { return caches.delete(n); }));
  }).then(function () { return self.clients.claim(); }).then(function () {
    if (!stale) return;
    // NOT waited for: the reload itself waits until this worker is active, so waiting here would hang the page for ever
    self.clients.matchAll({ type: 'window' }).then(function (cs) { cs.forEach(function (c) { c.navigate(c.url).catch(function () {}); }); });
  }));
});
/* the page sends its worker messages and waits for an answer */
self.addEventListener('message', function (e) { if (e.ports && e.ports[0]) e.ports[0].postMessage({ success: true, result: undefined }); });

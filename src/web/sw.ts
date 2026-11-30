// Keeps the app usable offline. Pages try the network first so updates show up right away.
const sw = self as unknown as ServiceWorkerGlobalScope;
const CACHE = "sourcepick-__VERSION__";
const FILES = ["./", "index.html", "style.css", "lenses.js", "core.js", "store.js", "i18n.js", "config.js", "redirect.js", "app.js", "icons/icon.svg", "manifest.webmanifest"];
sw.addEventListener("install", (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES))); sw.skipWaiting(); });
sw.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))));
  sw.clients.claim();
});
function keep(req: RequestInfo, res: Response): Response {
  if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
  return res;
}
sw.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin) return;
  // A search (./?q=words) only passes through the page on its way to the search engine, so it does
  // not wait for the network: the saved page answers, and a new copy is fetched for the next time.
  if (e.request.mode === "navigate" && url.searchParams.has("q")) {
    const home = new URL("./", location.href).href;
    e.respondWith(caches.match(home).then((hit) => {
      if (!hit) return fetch(e.request);
      e.waitUntil(fetch(home).then((res) => keep(home, res)).catch(() => undefined));
      return hit;
    }));
    return;
  }
  // Scripts and styles carry a content hash (?v=), so a saved copy is always the right one.
  if (url.searchParams.has("v")) {
    e.respondWith(caches.match(e.request).then((hit) => hit || fetch(e.request).then((res) => keep(e.request, res))
      .catch(() => caches.match(e.request, { ignoreSearch: true }) as Promise<Response>)));
    return;
  }
  e.respondWith(
    fetch(e.request).then((res) => (url.search ? res : keep(e.request, res)))
      .catch(() => caches.match(e.request, { ignoreSearch: true }) as Promise<Response>) // no cached copy: the request fails
  );
});

// Address-bar searches (?q=) go straight to the search engine without drawing the page. Android
// share-sheet searches (?text=) fill the search box instead. Params: l lens ids, s extra/include domains, x exclude domains,
// e engine, p period (d w m y), f=1 Google Forums tab. Without l/s/x the saved settings are used.
(function () {
  "use strict";
  let params = new URLSearchParams(location.search);
  let core = window.SourceCore;
  let q = params.get("q");
  if (q === null) {
    if (!params.has("text") && !params.has("title") && !params.has("url")) return;
    // A share fills the box and stays on the page, so the person can pick sources for it and come
    // back with Back to try others. Sending them on to the results right away would leave no page
    // to come back to: Chromium browsers skip entries that navigated away without a tap.
    let shared = core.sharedQuery(params.get("text"), params.get("title"), params.get("url"));
    if (shared) { try { sessionStorage.setItem("sourcepick:shared", shared); } catch (e) { /* storage blocked */ } }
    history.replaceState(null, "", location.pathname);
    return;
  }
  q = q.trim();
  if (!q) return;

  // A search from the page's own form: the page left the exact address to open, built from what
  // was chosen on screen. It is used once, and only for the same words within a few seconds.
  let handed: string | null = null;
  try {
    let raw = sessionStorage.getItem("sourcepick:go");
    sessionStorage.removeItem("sourcepick:go");
    let go = raw ? JSON.parse(raw) as { q?: unknown; url?: unknown; t?: unknown } : null;
    if (go && go.q === q && typeof go.url === "string" && typeof go.t === "number" && Math.abs(Date.now() - go.t) < 20000 &&
        Object.keys(core.ENGINES).some(function (k) { return (go!.url as string).indexOf(core.ENGINES[k].url) === 0; })) handed = go.url;
  } catch (e) { /* storage blocked or not JSON: build the address below */ }
  if (handed) {
    window.__sourcepickRedirecting = true;
    document.documentElement.style.visibility = "hidden";
    location.replace(handed);
    return;
  }

  let store = window.SourceStore;
  let state = store.readLocal();
  let lenses = store.allLenses(state);
  let hasSpec = params.has("l") || params.has("s") || params.has("x");
  let list = function (k: string): string[] { return (params.get(k) || "").split(",").map(core.normalizeDomain).filter(Boolean) as string[]; };

  let include: string[], exclude: string[], opts: SearchOptions;
  if (hasSpec) {
    let ids = (params.get("l") || "").split(",").filter(Boolean);
    let c = core.collect(lenses, ids, [], list("s"));
    include = c.include;
    exclude = c.exclude.concat(list("x"));
    opts = { engine: params.get("e") || "google", period: (params.get("p") || "") as Period, forums: params.get("f") === "1" };
  } else {
    // An address-bar search. Sources chosen on the page last for one visit unless the person asked
    // to keep them, so without that setting only the sites to leave out apply.
    let ids = state.keep ? state.active : state.active.filter(function (id) {
      return lenses.some(function (l) { return l.id === id && l.mode === "exclude"; });
    });
    let s = core.collect(lenses, ids, state.off, state.keep ? state.extra : []);
    include = s.include;
    exclude = s.exclude;
    opts = { engine: state.engine, period: state.keep ? state.period : "", forums: state.engine === "google" && state.forums };
  }
  if (core.PERIODS.indexOf(opts.period as Period) < 0) opts.period = "";

  window.__sourcepickRedirecting = true;
  document.documentElement.style.visibility = "hidden";
  location.replace(core.searchUrl(q, include, exclude, opts));
})();

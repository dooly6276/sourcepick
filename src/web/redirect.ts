// Address-bar searches (?q=) go straight to the search engine without drawing the page. Android
// share-sheet searches (?text=) fill the search box instead. Params: l lens ids, s extra/include domains, x exclude domains,
// e engine, p period (d w m y), f=1 Google Forums tab. Without l/s/x the saved selection is used.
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
    if (shared) { try { sessionStorage.setItem("sourcepick:q", shared); } catch (e) { /* storage blocked */ } }
    history.replaceState(null, "", location.pathname);
    return;
  }
  q = q.trim();
  if (!q) return;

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
    let s = core.collect(lenses, state.active, state.off, state.extra);
    include = s.include;
    exclude = s.exclude;
    opts = { engine: state.engine, period: state.period, forums: state.engine === "google" && state.forums };
  }
  if (core.PERIODS.indexOf(opts.period as Period) < 0) opts.period = "";

  window.__sourcepickRedirecting = true;
  document.documentElement.style.visibility = "hidden";
  location.replace(core.searchUrl(q, include, exclude, opts));
})();

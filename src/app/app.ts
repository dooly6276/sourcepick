(function () {
  "use strict";
  if (window.__sourcepickRedirecting) return;

  let core = window.SourceCore;
  let store = window.SourceStore;
  let i18n = window.SourceI18n;
  let t = i18n.t;
  let LANG = i18n.lensLang;
  // The elements of index.html that are not plain HTMLElement; every other id is an HTMLElement.
  interface ElementTypes {
    q: HTMLInputElement;
    "add-site": HTMLInputElement;
    "save-lens-name": HTMLInputElement;
    forums: HTMLInputElement;
    multi: HTMLInputElement;
    "edit-id": HTMLInputElement;
    "new-name": HTMLInputElement;
    "import-link": HTMLInputElement;
    "new-sites": HTMLTextAreaElement;
    "new-lens-form": HTMLFormElement;
    "search-form": HTMLFormElement;
    period: HTMLSelectElement;
    "opt-suggest": HTMLInputElement;
    "opt-recent": HTMLInputElement;
    "opt-trends": HTMLInputElement;
    "opt-keep": HTMLInputElement;
    "new-fold": HTMLDetailsElement;
    "way-home": HTMLDetailsElement;
  }
  type ById<K extends string> = K extends keyof ElementTypes ? ElementTypes[K] : HTMLElement;
  let $ = function <K extends string>(id: K): ById<K> { return document.getElementById(id) as ById<K>; };
  let isPopup = document.body.classList.contains("popup");
  let isExt = store.isExtension;

  let state: State;
  let pendingImport: SharedLens | null = null;
  let badImport = false;
  let routed = false;

  // ---------- helpers ----------
  // Attributes: "text", "class", "on<event>" handlers, and anything else as an attribute.
  type Handler = (e: MouseEvent) => void;
  type Attrs = Record<string, string | boolean | Handler | null | undefined>;

  function el<K extends keyof HTMLElementTagNameMap>(tag: K, attrs?: Attrs | null, children?: (HTMLElement | null)[]): HTMLElementTagNameMap[K] {
    let n = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      let v = attrs[k];
      if (v === undefined || v === null || v === false) return;
      if (k === "text") n.textContent = v as string;
      else if (k === "class") n.className = v as string;
      else if (k.slice(0, 2) === "on") n.addEventListener(k.slice(2), v as EventListener);
      else n.setAttribute(k, v === true ? "" : (v as string));
    });
    (children || []).forEach(function (c) { if (c) n.appendChild(c); });
    return n;
  }

  let ICONS: Record<string, string[]> = {
    search: ["M10.5 4a6.5 6.5 0 1 0 0 13a6.5 6.5 0 0 0 0-13z", "M15.5 15.5 21 21"],
    clock: ["M12 3a9 9 0 1 0 0 18a9 9 0 0 0 0-18z", "M12 7.5V12l3 2"],
    x: ["M6 6l12 12M18 6 6 18"],
    fill: ["M17 17 7 7", "M7 15V7h8"],
  };
  function icon(name: string): HTMLElement {
    let NS = "http://www.w3.org/2000/svg";
    let svg = document.createElementNS(NS, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    ICONS[name].forEach(function (d) { let path = document.createElementNS(NS, "path"); path.setAttribute("d", d); svg.appendChild(path); });
    return svg as unknown as HTMLElement;
  }

  function lenses() { return store.allLenses(state); }
  function byId(id: string) { return lenses().filter(function (l) { return l.id === id; })[0]; }
  function name(l: { id?: string; name?: string | LocalizedName }): string { return core.lensName(l, LANG); }
  function shownLenses(mode?: LensMode) {
    return state.shown.map(byId).filter(function (l) { return l && (!mode || l.mode === mode); });
  }

  function persist() { return store.save(state); }

  function current() { return core.collect(lenses(), state.active, state.off, state.extra); }

  function opts() {
    return { engine: state.engine, period: state.period, forums: state.engine === "google" && state.forums };
  }

  function showMsg(id: string, msg?: string): void {
    let n = $(id);
    n.textContent = msg || "";
    n.hidden = !msg;
  }

  let flashTimers: Record<string, number> = {};

  function flash(id: string, msg: string): void {
    showMsg(id, msg);
    clearTimeout(flashTimers[id]);
    flashTimers[id] = setTimeout(function () { showMsg(id, ""); }, 2500);
  }

  function siteLabel(domain: string): string {
    let found: string | null = null;
    lenses().some(function (l) {
      return l.sites.some(function (s) { if (s.domain === domain && s.name) { found = s.name; return true; } return false; });
    });
    return found || domain;
  }

  function openUrl(url: string): void {
    if (isExt && chrome.tabs && chrome.tabs.create) {
      chrome.tabs.create({ url: url });
      if (isPopup) window.close();
    } else {
      window.open(url, "_blank", "noopener");
    }
  }

  // ---------- main view ----------
  // "All" comes first and is on until a source is picked, so a plain search covers the whole web.
  function renderGrid() {
    let box = $("lens-grid");
    box.textContent = "";
    let list = shownLenses("include");
    let picked = list.some(function (l) { return state.active.indexOf(l.id) >= 0; }) || state.extra.length > 0;
    box.appendChild(el("button", {
      type: "button", class: "lens-btn" + (picked ? "" : " is-on"), "aria-pressed": picked ? "false" : "true", onclick: clearPick,
    }, [el("span", { class: "lens-name", text: t("all") })]));
    list.forEach(function (l) {
      let on = state.active.indexOf(l.id) >= 0;
      box.appendChild(el("button", {
        type: "button",
        class: "lens-btn" + (on ? " is-on" : ""),
        "aria-pressed": on ? "true" : "false",
        title: t("tileTitle", l.sites.length),
        onclick: function (e) { pick(l.id, e.ctrlKey || e.metaKey || e.shiftKey); },
      }, [el("span", { class: "lens-name", text: name(l) })]));
    });
    box.appendChild(el("a", { href: "#sources", class: "lens-btn lens-add", onclick: openNew }, [el("span", { class: "lens-name", text: t("addLens") })]));
    foldGrid(box);
  }

  // The first rows of sources and a button for the rest keep the search box and the sources on one
  // screen (and the toolbar popup under its 600 px limit). A chosen source on a later row keeps the
  // grid open.
  let gridOpen = false;
  function foldGrid(box: HTMLElement): void {
    let max = isPopup || !matchMedia("(min-width: 700px)").matches ? 3 : 2;
    let items = Array.from(box.querySelectorAll<HTMLElement>(".lens-btn"));
    let rows: number[] = [];
    items.forEach(function (b) { if (rows.indexOf(b.offsetTop) < 0) rows.push(b.offsetTop); });
    if (rows.length <= max) return;
    rows.sort(function (a, b) { return a - b; });
    let last = rows[max - 1];
    let later = items.filter(function (b) { return b.offsetTop > last; });
    let forced = later.some(function (b) { return b.classList.contains("is-on"); });
    if (forced) return;
    let more = el("button", { type: "button", class: "lens-btn lens-more", "aria-expanded": gridOpen ? "true" : "false",
      onclick: function () { gridOpen = !gridOpen; renderGrid(); } }, [el("span", { class: "lens-name" })]);
    box.appendChild(more);
    let label = more.firstChild as HTMLElement;
    if (gridOpen) { label.textContent = t("barLess"); return; }
    let hidden = later.slice();
    hidden.forEach(function (b) { b.hidden = true; });
    label.textContent = t("barMore", hidden.length);
    // Keep the button itself on the last shown row.
    let shown = items.filter(function (b) { return hidden.indexOf(b) < 0; });
    while (more.offsetTop > last && shown.length > 1) {
      let end = shown.pop() as HTMLElement;
      if (end.classList.contains("is-on")) { shown.push(end); break; }
      end.hidden = true;
      hidden.unshift(end);
    }
    label.textContent = t("barMore", hidden.filter(function (b) { return !b.classList.contains("lens-add"); }).length);
  }

  function clearPick(): void {
    state.active = state.active.filter(function (id) { let l = byId(id); return l && l.mode === "exclude"; });
    state.extra = [];
    pagePlain = false;
    persist();
    renderMain();
    applyTab();
  }

  // A tap chooses that source alone, like a tab; tapping it again searches the whole web.
  // With "choose several" on (or Ctrl, Cmd or Shift held) taps add and remove sources instead.
  function pick(id: string, add: boolean): void {
    let includes = state.active.filter(function (x) { let l = byId(x); return l && l.mode === "include"; });
    let on = state.active.indexOf(id) >= 0;
    // Over a plain results page, a source that only looks selected (saved earlier) is applied to the
    // tab on the first press instead of being turned off.
    if (pagePlain) {
      pagePlain = false;
      if (on && tab) { renderMain(); applyTab(); return; }
    }
    if (add || state.multi) {
      if (on) state.active.splice(state.active.indexOf(id), 1);
      else state.active.push(id);
    } else {
      state.active = state.active.filter(function (x) { return includes.indexOf(x) < 0; });
      if (!(on && includes.length === 1)) state.active.push(id);
      // Sites that were in the results page's query but in no source go too, so the tab searches
      // only the chosen source (they would otherwise stay added and be saved as extra sites).
      if (pageExtra.length) {
        state.extra = state.extra.filter(function (d) { return pageExtra.indexOf(d) < 0; });
        pageExtra = [];
      }
    }
    persist();
    renderMain();
    applyTab();
  }

  function toggleActive(id: string): void { pick(id, true); }

  // ---------- current tab (extension popup) ----------
  // Opened over a Google, Bing, DuckDuckGo or Brave results page, the popup works on that page: the
  // search box holds its words, the buttons show its sources, and changes search that tab again.
  interface Tab { id: number; engine: EngineId; keep: URLSearchParams }
  let tab: Tab | null = null;
  let pageExtra: string[] = [];
  // The results page has no site filters, so the buttons show the saved sources, not the page's.
  let pagePlain = false;

  function connectTab(done: () => void): void {
    if (!isPopup || !chrome.tabs || !chrome.tabs.query) { done(); return; }
    chrome.tabs.query({ active: true, currentWindow: true }, function (tabs) {
      let cur = !chrome.runtime.lastError && tabs && tabs[0];
      if (!cur || cur.id === undefined) { done(); return; }
      let tabId = cur.id;
      chrome.tabs.sendMessage(tabId, { type: "sourcepick:page" }, function (r: { engine: EngineId; query?: string; search?: string } | undefined) {
        if (chrome.runtime.lastError || !r || !core.ENGINES[r.engine]) { done(); return; }
        tab = { id: tabId, engine: r.engine, keep: new URLSearchParams(r.search || "") };
        mirrorPage(tab, r.query || "");
        done();
      });
    });
  }

  function mirrorPage(tab: Tab, q: string): void {
    let eng = core.ENGINES[tab.engine];
    let f = core.parseFilters(q);
    let covered: string[] = [];
    state.engine = tab.engine;
    state.period = core.periodKey(tab.engine, tab.keep.get(eng.period.param));
    if (eng.forums) state.forums = tab.keep.get(eng.forums.param) === eng.forums.value;
    $("q").value = core.stripFilters(q);
    let note = $("tab-note");
    note.textContent = t("tabNote", eng.name);
    note.hidden = false;
    // A plain search with no site filters: keep the saved sources, so choosing one applies it to
    // this search instead of the popup first wiping the user's selection.
    if (!f.include.length && !f.exclude.length) { pageExtra = []; pagePlain = true; return; }
    state.active = shownLenses().filter(function (l) {
      let on = core.lensState(q, l, tab.engine) !== "none";
      if (on) covered = covered.concat(core.lensDomains(l));
      return on;
    }).map(function (l) { return l.id; });
    state.off = [];
    state.extra = f.include.filter(function (d) { return covered.indexOf(d) < 0; });
    pageExtra = state.extra.slice();
  }

  function applyTab(): boolean {
    if (!tab) return false;
    let q = $("q").value.trim();
    if (!q) return false;
    let c = current();
    let url = core.searchUrl(q, c.include, c.exclude, {
      engine: state.engine, period: state.period, forums: opts().forums,
      keepFrom: state.engine === tab.engine ? tab.keep : null,
    });
    chrome.tabs.update(tab.id, { url: url });
    tab.engine = state.engine;
    tab.keep = new URL(url).searchParams;
    $("tab-note").textContent = t("tabNote", core.ENGINES[state.engine].name);
    return true;
  }

  function openNew(e: MouseEvent): void {
    if (isPopup) {
      e.preventDefault();
      chrome.tabs.create({ url: chrome.runtime.getURL("index.html#sources") });
      window.close();
    }
  }

  function renderSummary() {
    let n = current().include.length;
    $("site-count").textContent = n === 1 ? t("siteCountOne") : n ? t("siteCount", n) : "";
    $("edit-toggle").hidden = !n;
    if (!n) setEditor(false);
    renderLimit();
  }

  function setEditor(open: boolean): void {
    let ed = $("editor"), btn = $("edit-toggle");
    if (ed.hidden === !open) return;
    ed.hidden = !open;
    btn.setAttribute("aria-expanded", open ? "true" : "false");
    btn.textContent = open ? t("editDone") : t("editSites");
    renderPerSite();
  }

  // Search engines ignore words past their limit without saying so; tell the user what is left out.
  function renderLimit() {
    let c = current();
    let f = core.fit($("q").value, c.include, c.exclude, state.engine);
    let eng = core.ENGINES[state.engine].name;
    let msg = "";
    let by: "" | "Length" = f.byLength ? "Length" : "";
    if (f.cut.include.length) msg = t(`limitInclude${by}`, eng, f.limit, c.include.length, f.include.length);
    else if (f.cut.exclude.length) msg = t(`limitExclude${by}`, eng, f.limit, f.cut.exclude.length);
    showMsg("limit-note", msg);
  }

  function renderEditor() {
    let box = $("site-list");
    box.textContent = "";
    let active = state.active.map(byId).filter(function (l) { return l && l.mode === "include"; });
    if (!active.length && !state.extra.length) box.appendChild(el("p", { class: "desc", text: t("editorEmpty") }));
    active.forEach(function (l) {
      let ul = el("ul", { class: "site-rows" });
      l.sites.forEach(function (s) {
        let input = el("input", { type: "checkbox", "data-domain": s.domain });
        input.checked = state.off.indexOf(s.domain) < 0;
        input.addEventListener("change", function () { toggleOff(s.domain, !input.checked); });
        ul.appendChild(el("li", null, [el("label", { class: "site-row" }, [
          input, el("span", { class: "site-name", text: s.name || s.domain }), s.name ? el("span", { class: "site-domain", text: s.domain }) : null,
        ])]));
      });
      let on = l.sites.filter(function (s) { return state.off.indexOf(s.domain) < 0; }).length;
      let head = el("div", { class: "list-head" }, [
        el("h3", { text: name(l) }),
        el("span", { class: "list-count", text: on + "/" + l.sites.length }),
        on < l.sites.length ? el("button", { type: "button", class: "btn-text", text: t("selectAll"), onclick: function () { turnOnAll(l); } }) : null,
      ]);
      box.appendChild(el("div", { class: "list-group" }, [head, ul]));
    });
    if (state.extra.length) {
      let ul2 = el("ul", { class: "site-rows" });
      state.extra.forEach(function (d) {
        ul2.appendChild(el("li", { class: "site-row" }, [
          el("span", { class: "site-name", text: d }),
          el("button", { type: "button", class: "btn-text danger", text: t("delete"), "aria-label": t("deleteSite", d), onclick: function () { removeExtra(d); } }),
        ]));
      });
      box.appendChild(el("div", { class: "list-group" }, [el("h3", { class: "list-head", text: t("addedSites") }), ul2]));
    }
  }

  function toggleOff(domain: string, off: boolean): void {
    let i = state.off.indexOf(domain);
    if (off && i < 0) state.off.push(domain);
    if (!off && i >= 0) state.off.splice(i, 1);
    persist();
    renderEditor(); renderSummary(); renderPerSite();
    // Redrawing the list drops focus; put it back on the same box for keyboard users.
    let box = document.querySelector<HTMLInputElement>('#site-list input[data-domain="' + domain + '"]');
    if (box) box.focus({ preventScroll: true });
  }

  function turnOnAll(l: Lens): void {
    let ds = core.lensDomains(l);
    state.off = state.off.filter(function (d) { return ds.indexOf(d) < 0; });
    persist();
    renderEditor(); renderSummary(); renderPerSite();
  }

  // Shares the sites in use right now as one source; the person who opens the link can add it.
  function shareSelection() {
    let c = current();
    if (!c.include.length) { showMsg("share-done", t("needSites")); return; }
    let picked = state.active.map(byId).filter(function (l) { return l && l.mode === "include"; }).map(name);
    let nm = $("save-lens-name").value.trim() || picked.join(", ").slice(0, 30) || t("addedSites");
    let url = shareUrl({ name: nm, mode: "include", sites: c.include.map(function (d) { return { domain: d }; }) });
    if (navigator.share && window.matchMedia && window.matchMedia("(pointer: coarse)").matches) {
      navigator.share({ title: nm, url: url }).catch(function () { /* closed the share sheet */ });
      return;
    }
    copyText(url, function () { flash("share-done", t("selectionCopied")); });
  }

  function removeExtra(d: string): void {
    state.extra = state.extra.filter(function (x) { return x !== d; });
    persist();
    renderMain();
  }

  function renderSegmented(boxId: string, items: string[][], value: string, onPick: (v: string) => void): void {
    let box = $(boxId);
    Array.prototype.slice.call(box.querySelectorAll("label")).forEach(function (n) { n.remove(); });
    items.forEach(function (it) {
      let input = el("input", { type: "radio", name: boxId, value: it[0] });
      input.checked = value === it[0];
      input.addEventListener("change", function () { onPick(it[0]); });
      box.appendChild(el("label", { class: "seg" }, [input, el("span", { text: it[1] })]));
    });
  }

  function renderOptions() {
    let sel = $("period");
    if (!sel.options.length) core.PERIODS.forEach(function (p) { sel.appendChild(el("option", { value: p, text: t(`period_${p || "all"}`) })); });
    sel.value = state.period;
    sel.classList.toggle("is-set", !!state.period);
    let box = $("exclude-list");
    box.textContent = "";
    if (shownLenses("exclude").length) {
      box.appendChild(el("h3", { class: "sub-head", text: t("excludeHead") }));
      box.appendChild(el("p", { class: "desc tight", text: t("excludeDesc") }));
    }
    shownLenses("exclude").forEach(function (l) {
      let input = el("input", { type: "checkbox" });
      input.checked = state.active.indexOf(l.id) >= 0;
      input.addEventListener("change", function () { toggleActive(l.id); });
      box.appendChild(el("label", { class: "check" }, [input, el("span", { text: name(l) })]));
    });
    $("forums-row").hidden = state.engine !== "google";
    $("forums").checked = state.forums;
    $("multi").checked = state.multi;
    $("opt-suggest").checked = state.suggest;
    $("opt-recent").checked = state.recent;
    $("opt-trends").checked = state.trends;
    $("trends-row").hidden = isExt;
    $("opt-keep").checked = state.keep;
    // Suggestions come from Google, so they are offered only while Google is the search engine.
    $("suggest-row").hidden = isExt || state.engine !== "google";
    $("opt-suggest-desc").textContent = t("optSuggestDesc", core.ENGINES.google.name);
    $("keep-row").hidden = isExt;
  }

  function renderPerSite() {
    let q = $("q").value.trim();
    let c = current();
    let sec = $("per-site");
    let ul = $("per-site-list");
    ul.textContent = "";
    // On the page the list sits with the site editor, so the home screen stays short; the popup,
    // which works on a results tab, shows it right away.
    if (!q || c.include.length < 2 || (!isPopup && $("editor").hidden)) { sec.hidden = true; return; }
    sec.hidden = false;
    let labels = c.include.map(siteLabel);
    c.include.forEach(function (d, i) {
      // Two sites with the same name (Naver blog and Naver cafe paths, for example) show the domain.
      let text = labels.indexOf(labels[i]) !== labels.lastIndexOf(labels[i]) ? d : labels[i];
      ul.appendChild(el("li", null, [el("a", {
        class: "chip", href: core.searchUrl(q, [d], c.exclude, opts()), target: "_blank", rel: "noopener", title: d,
        onclick: function (e) { if (isExt) { e.preventDefault(); openUrl((e.currentTarget as HTMLAnchorElement).href); } },
      }, [el("span", { text: text })])]));
    });
  }

  // Address-bar URL. Without lens params the redirect page uses whatever is selected on this
  // screen at the time of the search, so changing sources here also changes address-bar searches.
  function engineUrl() {
    return location.origin + location.pathname.replace(/index\.html$/, "") + "?q=%s";
  }

  function renderMain() {
    renderGrid();
    renderSummary();
    renderEditor();
    renderOptions();
    renderPerSite();
    renderRecent();
    renderTrends();
  }

  // ---------- recent searches ----------
  let RKEY = "sourcepick:recent";
  let RECENT_KEPT = 20, RECENT_SHOWN = 5;
  function recentList(): string[] {
    try {
      let v: unknown = JSON.parse(localStorage.getItem(RKEY) || "[]");
      return Array.isArray(v) ? v.filter(function (x): x is string { return typeof x === "string" && !!x; }).slice(0, RECENT_KEPT) : [];
    } catch (e) { return []; }
  }
  function saveRecent(list: string[]): void {
    try { localStorage.setItem(RKEY, JSON.stringify(list.slice(0, RECENT_KEPT))); } catch (e) { /* storage blocked */ }
  }
  function addRecent(q: string): void {
    if (!state.recent) return;
    saveRecent([q].concat(recentList().filter(function (x) { return x !== q; })));
  }
  // The block is there while there is something to show. After Clear all or the saving switch is
  // used on this screen it stays for the rest of the visit, saying what happened and offering the
  // switch back; on later visits someone who turned saving off sees no block at all.
  let recentOpen = false, recentUsed = false;
  function renderRecent() {
    let list = state.recent ? recentList() : [];
    let ul = $("recent-list");
    ul.textContent = "";
    $("recent").hidden = !list.length && !recentUsed;
    $("recent-clear").hidden = !list.length;
    ul.hidden = !list.length;
    $("recent-note").hidden = !!list.length;
    $("recent-note").textContent = t(state.recent ? "recentNone" : "recentOff");
    $("recent-save").textContent = t(state.recent ? "recentSaveOff" : "recentSaveOn");
    let more = list.length - RECENT_SHOWN;
    if (more <= 0) recentOpen = false;
    $("recent-more").hidden = more <= 0;
    $("recent-more").textContent = more <= 0 ? "" : recentOpen ? t("barLess") : t("barMore", more);
    $("recent-more").setAttribute("aria-expanded", recentOpen ? "true" : "false");
    list.slice(0, recentOpen ? RECENT_KEPT : RECENT_SHOWN).forEach(function (q) {
      ul.appendChild(el("li", null, [
        el("button", { type: "button", class: "recent-go", onclick: function () { searchFor(q); } }, [icon("clock"), el("span", { text: q })]),
        el("button", { type: "button", class: "recent-x", "aria-label": t("recentDelete", q), title: t("recentDelete", q), onclick: function () {
          saveRecent(recentList().filter(function (x) { return x !== q; }));
          renderRecent();
        } }, [icon("x")]),
      ]));
    });
  }

  // ---------- trending searches ----------
  // What people are searching for now, to pick from before typing; web app only. In Korea Google's
  // search box offers no such list, so the Korean screen reads trends.json, a copy of Google Trends'
  // feed that the Pages workflow saves every hour (scripts/trends.ts). Elsewhere the list is the one
  // of Google's own search box, which follows the visitor's country, with the copy as the fallback.
  // Nothing typed here is sent with either request.
  let TKEY = "sourcepick:trends";
  let TRENDS_FRESH = 30 * 60 * 1000, TRENDS_STALE = 12 * 60 * 60 * 1000;
  // `at` is when the copy was saved (ISO time), or "" for the list of Google's search box.
  interface Trends { list: string[]; at: string; t: number }
  let trends: Trends | null = null;
  let trendsAsked = false;

  function isText(x: unknown): x is string { return typeof x === "string" && !!x; }

  function renderTrends(): void {
    let now = !isExt && state.trends && trends && trends.list.length ? trends : null;
    $("trends").hidden = !now;
    if (!now) return;
    $("trends-note").textContent = now.at
      ? t("trendsBy", new Date(now.at).toLocaleTimeString(i18n.ui, { hour: "numeric", minute: "2-digit" }))
      : t("trendsLive");
    let ol = $("trends-list");
    ol.textContent = "";
    // Wide screens show two columns of the same length.
    ol.style.setProperty("--rows", String(Math.ceil(now.list.length / 2)));
    now.list.forEach(function (q, i) {
      ol.appendChild(el("li", null, [
        el("button", { type: "button", class: "trend-go", onclick: function () { searchFor(q); } },
          [el("span", { class: "trend-rank", text: String(i + 1) }), el("span", { class: "trend-text", text: q })]),
      ]));
    });
  }

  function loadTrends(): void {
    if (isExt || isPopup || !state.trends || trendsAsked) return;
    trendsAsked = true;
    try {
      let kept = JSON.parse(sessionStorage.getItem(TKEY) || "null") as Trends | null;
      if (kept && Array.isArray(kept.list) && Date.now() - kept.t < TRENDS_FRESH) { trends = kept; renderTrends(); return; }
    } catch (e) { /* storage blocked */ }
    let done = function (list: string[], at: string) {
      trends = { list: list.slice(0, 10), at: at, t: Date.now() };
      try { sessionStorage.setItem(TKEY, JSON.stringify(trends)); } catch (e) { /* storage blocked */ }
      renderTrends();
    };
    let saved = function () {
      fetch("trends.json", { cache: "no-cache" }).then(function (r) { return r.ok ? r.json() : null; }).then(function (d: { at?: unknown; regions?: Record<string, unknown> } | null) {
        let list = d && d.regions && d.regions[HOME_REGION];
        let at = d && isText(d.at) ? d.at : "";
        if (!Array.isArray(list) || !at || Date.now() - new Date(at).getTime() > TRENDS_STALE) return;
        done(list.filter(isText), at);
      }).catch(function () { /* offline, or no copy on this server */ });
    };
    if (HOME_REGION === "kr" || navigator.onLine === false) { saved(); return; }
    jsonp("https://www.google.com/complete/search?q=&cp=0&client=gws-wiz&hl=" + i18n.ui + "&callback=", function (data) {
      let rows: unknown[] = Array.isArray(data) && Array.isArray(data[0]) ? data[0] : [];
      // Each row starts with the words as HTML; DOMParser reads the text without running anything.
      let list = rows.map(function (r) {
        return Array.isArray(r) && isText(r[0]) ? (new DOMParser().parseFromString(r[0], "text/html").body.textContent || "").trim() : "";
      }).filter(isText);
      if (list.length) done(list, ""); else saved();
    }, saved);
  }

  // ---------- searching ----------
  // Leaves the exact results address for redirect.js, which runs when the form's ?q= page loads.
  function handOff(q: string, url: string): boolean {
    try {
      sessionStorage.setItem("sourcepick:go", JSON.stringify({ q: q, url: url, t: Date.now() }));
      return sessionStorage.getItem("sourcepick:go") !== null;
    } catch (e) { return false; }
  }

  // Returns true when the form should go on and submit itself.
  function startSearch(newTab: boolean): boolean {
    let q = $("q").value.trim();
    if (!q) { $("q").focus(); return false; }
    closeSuggest();
    rememberQuery(q);
    addRecent(q);
    renderRecent();
    let c = current();
    let url = core.searchUrl(q, c.include, c.exclude, opts());
    if (isExt) { if (!applyTab()) openUrl(url); return false; }
    if (newTab) { window.open(url, "_blank", "noopener"); return false; }
    persist();
    // The web app searches in the same tab through a real form submission to ?q=, like a search
    // engine's own page: Back returns here with the words and sources still in place, and Chrome
    // can offer Sourcepick as a search engine. Without session storage it opens the results itself.
    if (!handOff(q, url)) { location.assign(url); return false; }
    $("q").value = q;
    return true;
  }

  function searchFor(q: string): void {
    $("q").value = q;
    syncBox();
    let form = $("search-form");
    if (form.requestSubmit) form.requestSubmit();
    else if (startSearch(false)) form.submit();
  }

  function syncBox(): void {
    $("q-clear").hidden = !$("q").value;
    renderPerSite();
    renderLimit();
  }

  // ---------- suggestions ----------
  // Recent searches that start with the typed words, then the search engine's suggestions.
  interface Suggestion { text: string; mine: boolean }
  let sug: { items: Suggestion[]; at: number; seq: number; typed: string; timer: number } = { items: [], at: -1, seq: 0, typed: "", timer: 0 };
  let SUGGEST_MAX = 8;

  function closeSuggest(): void {
    sug.seq++;
    clearTimeout(sug.timer);
    sug.items = [];
    sug.at = -1;
    drawSuggest();
  }

  // Keeps the focus in the search box when a control of the list is pressed, so the keyboard of a
  // phone stays up.
  function holdFocus(e: MouseEvent): void { e.preventDefault(); }

  function fillFrom(text: string): void {
    $("q").value = text + " ";
    syncBox();
    updateSuggest();
    $("q").focus();
  }

  function drawSuggest(): void {
    let ul = $("suggest-list");
    ul.textContent = "";
    let typed = sug.typed.toLowerCase();
    sug.items.forEach(function (it, i) {
      let label = el("span");
      if (it.text.toLowerCase().indexOf(typed) === 0 && it.text.length > typed.length) {
        label.appendChild(document.createTextNode(it.text.slice(0, typed.length)));
        label.appendChild(el("b", { text: it.text.slice(typed.length) }));
      } else label.textContent = it.text;
      ul.appendChild(el("li", { role: "option", "aria-selected": i === sug.at ? "true" : "false" }, [
        el("button", { type: "button", tabindex: "-1", class: "suggest-row" + (i === sug.at ? " is-active" : ""), onclick: function () { searchFor(it.text); } },
          [icon(it.mine ? "clock" : "search"), label]),
        // Phones: an arrow that puts the suggestion in the box to go on typing from it.
        isPhone ? el("button", { type: "button", tabindex: "-1", class: "suggest-fill", "aria-label": t("suggestFill", it.text), onmousedown: holdFocus, onclick: function () { fillFrom(it.text); } }, [icon("fill")]) : null,
      ]));
    });
    let open = sug.items.length > 0;
    $("suggest").hidden = !open;
    $("suggest-foot").hidden = !suggestOn();
    $("search-form").classList.toggle("has-suggest", open);
    $("q").setAttribute("aria-expanded", open ? "true" : "false");
  }

  // Suggestions come from Google, so they are offered only on the web app while Google is the engine.
  function suggestOn(): boolean { return !isExt && state.suggest && state.engine === "google"; }

  function updateSuggest(): void {
    let typed = $("q").value.trim();
    if (!typed || isPopup) { closeSuggest(); return; }
    let seq = ++sug.seq;
    clearTimeout(sug.timer);
    let low = typed.toLowerCase();
    let seen = [low];
    sug.typed = typed;
    sug.at = -1;
    sug.items = [];
    (state.recent ? recentList() : []).forEach(function (r) {
      let k = r.toLowerCase();
      if (sug.items.length < 3 && k.indexOf(low) === 0 && seen.indexOf(k) < 0) { sug.items.push({ text: r, mine: true }); seen.push(k); }
    });
    drawSuggest();
    if (!suggestOn() || navigator.onLine === false) return;
    sug.timer = setTimeout(function () {
      fetchSuggest(typed, function (list) {
        if (seq !== sug.seq) return;
        list.forEach(function (text) {
          let k = text.toLowerCase();
          if (sug.items.length < SUGGEST_MAX && seen.indexOf(k) < 0) { sug.items.push({ text: text, mine: false }); seen.push(k); }
        });
        drawSuggest();
      });
    }, 120);
  }

  // Google answers suggestion requests from other sites only as a script that calls a function
  // (JSONP), so each request is a short-lived <script>. Nothing is requested when suggestions are off.
  let jsonpCalls = 0;
  function jsonp(url: string, done: (data: unknown) => void, fail?: () => void): void {
    let fn = "__sourcepickJsonp" + (++jsonpCalls);
    let win = window as unknown as Record<string, unknown>;
    let script = document.createElement("script");
    let finish = function () { win[fn] = undefined; script.remove(); clearTimeout(timer); };
    let timer = setTimeout(function () { finish(); if (fail) fail(); }, 4000);
    win[fn] = function (data: unknown) { finish(); done(data); };
    script.onerror = function () { finish(); if (fail) fail(); };
    script.src = url + fn;
    document.head.appendChild(script);
  }

  function fetchSuggest(text: string, done: (list: string[]) => void): void {
    jsonp("https://suggestqueries.google.com/complete/search?client=firefox&hl=" + i18n.ui + "&q=" + encodeURIComponent(text) + "&callback=", function (data) {
      let list: unknown = Array.isArray(data) ? data[1] : null;
      done(Array.isArray(list) ? list.filter(function (x): x is string { return typeof x === "string"; }) : []);
    });
  }

  function moveSuggest(dir: number): void {
    let n = sug.items.length;
    sug.at = sug.at + dir < -1 ? n - 1 : sug.at + dir >= n ? -1 : sug.at + dir;
    $("q").value = sug.at < 0 ? sug.typed : sug.items[sug.at].text;
    $("q-clear").hidden = !$("q").value;
    drawSuggest();
  }

  // ---------- manage view ----------
  let REGION_ORDER: ("custom" | "kr" | "jp" | "global")[] = ["custom", "kr", "jp", "global"];
  let HOME_REGION = { ko: "kr", ja: "jp", en: "global" }[LANG];
  let openRegions: Record<string, boolean> = {};

  // Other engines live in Manage so the main screen stays on Google for most people.
  function renderEngine() {
    renderSegmented("engine", Object.keys(core.ENGINES).map(function (k) { return [k, core.ENGINES[k].name]; }), state.engine, function (v) {
      state.engine = v as EngineId; persist(); renderEngine(); renderOptions(); renderPerSite(); renderLimit(); applyTab();
    });
  }

  // Exclude sources say so in Manage unless their name already does ("No news" or "언론사 제외").
  function manageTitle(l: Lens): string {
    let title = name(l);
    if (l.mode === "exclude" && title.toLowerCase().indexOf(t("modeExcludeShort").toLowerCase()) < 0) title += " (" + t("modeExcludeShort") + ")";
    return title;
  }

  // The order of the buttons on the main screen and on results pages; the exclude sources keep their
  // own order under Search options, so they are listed after the others.
  function renderOrder(focusId?: string, dir?: number) {
    let box = $("order-list");
    box.textContent = "";
    let list = shownLenses("include").concat(shownLenses("exclude"));
    list.forEach(function (l, i) {
      let title = manageTitle(l);
      let up = el("button", { type: "button", class: "btn-icon", "aria-label": t("moveUp", title), title: t("moveUp", title), "data-id": l.id, "data-dir": "-1", text: "\u2191", onclick: function () { move(l.id, -1); } });
      let down = el("button", { type: "button", class: "btn-icon", "aria-label": t("moveDown", title), title: t("moveDown", title), "data-id": l.id, "data-dir": "1", text: "\u2193", onclick: function () { move(l.id, 1); } });
      if (i === 0 || (l.mode === "exclude" && list[i - 1].mode !== "exclude")) up.disabled = true;
      if (i === list.length - 1 || (l.mode !== "exclude" && list[i + 1].mode === "exclude")) down.disabled = true;
      box.appendChild(el("li", { class: "order-row" }, [el("span", { class: "site-name", text: title }), el("span", { class: "order-actions" }, [up, down])]));
    });
    if (focusId) {
      let b = box.querySelector<HTMLButtonElement>('button[data-id="' + focusId + '"][data-dir="' + dir + '"]');
      if (b && b.disabled) b = box.querySelector<HTMLButtonElement>('button[data-id="' + focusId + '"]:not([disabled])');
      if (b) b.focus({ preventScroll: true });
    }
  }

  // Swaps a source with its neighbour of the same kind in state.shown.
  function move(id: string, dir: number): void {
    let list = shownLenses().filter(Boolean);
    let me = byId(id);
    let same = list.filter(function (l) { return l.mode === me.mode; });
    let at = same.indexOf(me), other = same[at + dir];
    if (!other) return;
    let i = state.shown.indexOf(id), j = state.shown.indexOf(other.id);
    state.shown[i] = other.id; state.shown[j] = id;
    persist();
    renderOrder(id, dir);
  }

  function renderManage() {
    renderEngine();
    renderOptions(); // the search settings are on this screen, which can be the first one opened
    renderOrder();
    let box = $("manage-list");
    box.textContent = "";
    let all = lenses();
    REGION_ORDER.forEach(function (region) {
      let list = all.filter(function (l) { return l.region === region; });
      if (!list.length) return;
      let ul = el("ul", { class: "manage-rows" });
      list.forEach(function (l) {
        let shown = state.shown.indexOf(l.id) >= 0;
        let input = el("input", { type: "checkbox", "aria-label": t("showLens", name(l)) });
        input.checked = shown;
        input.addEventListener("change", function () { setShown(l.id, input.checked); });
        let title = manageTitle(l);
        let info = el("div", { class: "manage-info" }, [
          el("span", { class: "site-name", text: title }),
          el("span", { class: "manage-sites", text: sitesSummary(l) }),
        ]);
        let row = el("li", { class: "manage-row" }, [el("label", { class: "manage-main" }, [input, info])]);
        if (region === "custom") {
          row.appendChild(el("div", { class: "manage-actions" }, [
            el("button", { type: "button", class: "btn-text", text: t("copyLink"), onclick: function () { copyShare(l); } }),
            el("button", { type: "button", class: "btn-text", text: t("edit"), onclick: function () { startEdit(l); } }),
            el("button", { type: "button", class: "btn-text danger", text: t("delete"), onclick: function () { deleteLens(l); } }),
          ]));
        }
        ul.appendChild(row);
      });
      let shownCount = list.filter(function (l) { return state.shown.indexOf(l.id) >= 0; }).length;
      let det = el("details", { class: "fold region" }, [
        el("summary", null, [el("h3", { text: t(`region_${region}`) }), el("span", { class: "muted", text: t("shownCount", shownCount, list.length) })]),
        ul,
      ]);
      if (!(region in openRegions)) openRegions[region] = region === "custom" || region === HOME_REGION;
      det.open = openRegions[region];
      det.addEventListener("toggle", function () { openRegions[region] = det.open; });
      box.appendChild(det);
    });
  }

  // Site names when they tell the sites apart, domains otherwise; long lists are cut short.
  function sitesSummary(l: { sites: Site[] }): string {
    let names = l.sites.map(function (s) { return s.name || s.domain; });
    let distinct = names.filter(function (n, i) { return names.indexOf(n) === i; }).length === names.length;
    let list = distinct ? names : l.sites.map(function (s) { return s.domain; });
    let MAX = 8;
    return list.length > MAX ? list.slice(0, MAX).join(", ") + " " + t("andMore", list.length - MAX) : list.join(", ");
  }

  function setShown(id: string, on: boolean): void {
    let i = state.shown.indexOf(id);
    if (on && i < 0) state.shown.push(id);
    if (!on && i >= 0) {
      state.shown.splice(i, 1);
      state.active = state.active.filter(function (x) { return x !== id; });
    }
    persist();
    renderManage();
  }

  function shareUrl(l: LensLike): string {
    let base = window.SOURCEPICK_WEB_URL || (location.origin + location.pathname.replace(/index\.html$/, ""));
    return base + "#add=" + core.encodeLens(l);
  }

  function copyText(text: string, done: () => void): void {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done, function () { fallbackCopy(text); done(); });
    } else { fallbackCopy(text); done(); }
  }

  function fallbackCopy(text: string): void {
    let ta = el("textarea", { readonly: true });
    ta.value = text;
    ta.style.position = "fixed"; ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand("copy"); } catch (e) { /* the link stays selectable on screen */ }
    ta.remove();
  }

  function copyShare(l: Lens): void {
    copyText(shareUrl(l), function () { flash("manage-done", t("linkCopied")); });
  }

  // core.normalizeDomain keeps the first word and accepts a bare word as a top-level domain
  // ("gov" for site:gov). Typed by hand, "hello world" or "naver" is a mistake, so only real-looking
  // endings are accepted without a dot.
  let BARE = ["com", "net", "org", "edu", "gov", "mil", "int", "info", "biz", "io", "ai", "dev", "app"];
  function siteInput(raw: string): string | null {
    raw = raw.trim();
    if (!raw || /\s/.test(raw)) return null;
    let d = core.normalizeDomain(raw);
    if (!d) return null;
    let host = d.split("/")[0];
    if (host.indexOf(".") < 0 && !/^[a-z]{2}$/.test(host) && BARE.indexOf(host) < 0) return null;
    return d;
  }

  function parseSites(text: string): { good: string[]; bad: string[] } {
    let good: string[] = [], bad: string[] = [];
    String(text || "").split(/[\s,]+/).filter(Boolean).forEach(function (raw) {
      let d = siteInput(raw);
      if (d) { if (good.indexOf(d) < 0) good.push(d); } else bad.push(raw);
    });
    return { good: good, bad: bad };
  }

  function sameLens(a: { mode?: LensMode; sites: Site[] }, b: { mode?: LensMode; sites: Site[] }): boolean {
    let x = core.lensDomains(a).slice().sort().join(" "), y = core.lensDomains(b).slice().sort().join(" ");
    return a.mode === b.mode && x === y;
  }

  // Adds a lens to "My sources", or returns the id of an identical one already there.
  function addCustom(lens: SharedLens): string {
    let dup = state.custom.filter(function (l) { return sameLens(l, lens); })[0];
    if (dup) {
      if (state.shown.indexOf(dup.id) < 0) state.shown.unshift(dup.id);
      return dup.id;
    }
    let id = "my-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
    state.custom.push({ id: id, name: lens.name, mode: lens.mode, sites: lens.sites.map(function (s) { return { domain: s.domain }; }) });
    state.shown.unshift(id);
    return id;
  }

  function startEdit(l: Lens): void {
    $("edit-id").value = l.id;
    $("new-name").value = name(l);
    (document.querySelector<HTMLInputElement>('input[name="new-mode"][value="' + l.mode + '"]') as HTMLInputElement).checked = true;
    $("new-sites").value = l.sites.map(function (s) { return s.domain; }).join("\n");
    $("new-submit").textContent = t("saveChanges");
    $("new-cancel").hidden = false;
    $("h-new").textContent = t("editLens");
    $("new-fold").open = true;
    $("h-new").scrollIntoView({ behavior: "smooth", block: "start" });
    $("new-name").focus({ preventScroll: true });
  }

  function resetForm() {
    $("new-lens-form").reset();
    $("edit-id").value = "";
    $("new-submit").textContent = t("saveLens");
    $("new-cancel").hidden = true;
    $("h-new").textContent = t("newLens");
    showMsg("new-error", "");
  }

  function deleteLens(l: Lens): void {
    if (!window.confirm(t("confirmDelete", name(l)))) return;
    state.custom = state.custom.filter(function (x) { return x.id !== l.id; });
    state.shown = state.shown.filter(function (x) { return x !== l.id; });
    state.active = state.active.filter(function (x) { return x !== l.id; });
    persist();
    renderManage();
    flash("manage-done", t("deleted"));
  }

  // ---------- routing ----------
  let manageFromMain = false;

  function route() {
    let hash = location.hash;
    let wasMain = !$("view-main").hidden && routed;
    routed = true;
    if (hash.indexOf("#add=") === 0) {
      pendingImport = core.decodeLens(hash.slice(5));
      badImport = !pendingImport;
      history.replaceState(null, "", location.pathname + location.search);
      hash = "";
    }
    let manage = hash === "#manage" || hash === "#new" || hash === "#sources" || hash === "#howto";
    if (manage) manageFromMain = manageFromMain || wasMain; else manageFromMain = false;
    $("view-main").hidden = manage;
    $("view-manage").hidden = !manage;
    if (manage) {
      renderManage();
      window.scrollTo(0, 0);
      if (hash === "#new") { $("new-fold").open = true; $("new-name").focus(); }
      if (hash === "#sources") $("sources").scrollIntoView();
      if (hash === "#howto") { $("way-home").open = true; $("howto").scrollIntoView(); }
      // One address for the view, so Back from any part of it leaves the view.
      if (hash !== "#manage") history.replaceState(null, "", location.pathname + location.search + "#manage");
    } else { renderMain(); renderImportCard(); }
  }

  function renderImportCard() {
    let card = $("import-card");
    $("import-add").hidden = !pendingImport;
    if (badImport) {
      $("import-text").textContent = t("badLink");
      $("import-sites").textContent = "";
      card.hidden = false;
      return;
    }
    if (!pendingImport) { card.hidden = true; return; }
    $("import-text").textContent = t("importAsk", pendingImport.name, pendingImport.sites.length);
    $("import-sites").textContent = sitesSummary(pendingImport);
    card.hidden = false;
  }

  // ---------- events ----------
  function bind() {
    $("search-form").addEventListener("submit", function (e) {
      if (!startSearch(false)) e.preventDefault();
    });
    $("q").addEventListener("input", function () { syncBox(); updateSuggest(); });
    // Phones: the on-screen keyboard covers the lower half, so while the box has the focus the logo
    // steps aside and the box moves to the top, leaving room for the suggestions. The delay lets a
    // tap on a source or a suggestion land before the layout moves back.
    if (!isExt && isPhone) {
      let typingOff = 0;
      $("q").addEventListener("focus", function () { clearTimeout(typingOff); document.body.classList.add("typing"); });
      $("q").addEventListener("blur", function () { typingOff = window.setTimeout(function () { document.body.classList.remove("typing"); }, 200); });
      // Android's Back key puts the keyboard away but leaves the focus in the box, which would keep
      // the logo and the links hidden. When the screen gets its height back, the box lets go.
      let view = window.visualViewport;
      if (view) {
        let last = view.height;
        view.addEventListener("resize", function () {
          if (view.height > last + 120 && document.activeElement === $("q")) $("q").blur();
          last = view.height;
        });
      }
    }
    $("q").addEventListener("keydown", function (e) {
      // While Korean or Japanese text is being composed, the keys belong to the input method.
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); startSearch(true); return; }
      if (e.key === "Escape" && sug.items.length) { e.preventDefault(); $("q").value = sug.typed; closeSuggest(); return; }
      if ((e.key === "ArrowDown" || e.key === "ArrowUp") && sug.items.length) { e.preventDefault(); moveSuggest(e.key === "ArrowDown" ? 1 : -1); }
    });
    $("q-clear").setAttribute("aria-label", t("qClear"));
    $("q-clear").addEventListener("click", function () {
      $("q").value = "";
      syncBox();
      closeSuggest();
      $("q").focus();
    });
    document.addEventListener("click", function (e) {
      if (sug.items.length && !$("search-form").contains(e.target as Node)) closeSuggest();
    });
    $("search-form").addEventListener("focusout", function (e) {
      let next = e.relatedTarget as Node | null;
      if (next && !$("search-form").contains(next)) closeSuggest();
    });
    // "/" moves to the search box from anywhere on the home screen, as on search engines.
    document.addEventListener("keydown", function (e) {
      let on = e.target as HTMLElement;
      if (e.key !== "/" || e.ctrlKey || e.metaKey || e.altKey || $("view-main").hidden || /^(INPUT|TEXTAREA|SELECT)$/.test(on.tagName)) return;
      e.preventDefault();
      $("q").focus();
    });
    $("period").addEventListener("change", function () {
      state.period = this.value as Period; persist(); renderOptions(); renderPerSite(); applyTab();
    });
    $("multi").addEventListener("change", function () { state.multi = this.checked; persist(); });
    $("opt-suggest").addEventListener("change", function () { state.suggest = this.checked; persist(); });
    $("suggest-off").addEventListener("mousedown", holdFocus);
    $("suggest-off").addEventListener("click", function () {
      state.suggest = false;
      persist();
      $("opt-suggest").checked = false;
      sug.seq++;
      clearTimeout(sug.timer);
      sug.items = sug.items.filter(function (it) { return it.mine; });
      sug.at = -1;
      drawSuggest();
      $("q").focus();
    });
    $("opt-keep").addEventListener("change", function () { state.keep = this.checked; persist(); });
    $("opt-recent").addEventListener("change", function () {
      state.recent = this.checked;
      if (!state.recent) saveRecent([]);
      persist();
    });
    $("opt-trends").addEventListener("change", function () { state.trends = this.checked; persist(); loadTrends(); });
    $("recent-clear").addEventListener("click", function () { saveRecent([]); recentUsed = true; renderRecent(); });
    $("recent-save").addEventListener("click", function () {
      state.recent = !state.recent;
      if (!state.recent) saveRecent([]);
      recentUsed = true;
      persist();
      $("opt-recent").checked = state.recent;
      renderRecent();
    });
    $("recent-more").addEventListener("click", function () { recentOpen = !recentOpen; renderRecent(); });

    $("open-manage").addEventListener("click", function (e) {
      if (isPopup && chrome.runtime && chrome.runtime.openOptionsPage) {
        e.preventDefault();
        chrome.runtime.openOptionsPage();
        window.close();
      }
    });

    $("edit-toggle").addEventListener("click", function () { setEditor($("editor").hidden); });

    $("add-site-form").addEventListener("submit", function (e) {
      e.preventDefault();
      let d = siteInput($("add-site").value);
      if (!d) { showMsg("add-site-error", t("badDomain")); $("add-site").focus(); return; }
      showMsg("add-site-error", "");
      let i = state.off.indexOf(d);
      if (i >= 0) state.off.splice(i, 1);
      if (current().include.indexOf(d) < 0) state.extra.push(d);
      $("add-site").value = "";
      persist();
      renderMain();
    });

    $("save-lens-form").addEventListener("submit", function (e) {
      e.preventDefault();
      let nm = $("save-lens-name").value.trim();
      let c = current();
      if (!nm) { showMsg("save-lens-error", t("needName")); return; }
      if (!c.include.length) { showMsg("save-lens-error", t("needSites")); return; }
      showMsg("save-lens-error", "");
      let id = addCustom({ name: nm, mode: "include", sites: c.include.map(function (d) { return { domain: d }; }) });
      state.active = state.active.filter(function (x) { let l = byId(x); return l && l.mode === "exclude"; });
      state.active.push(id);
      state.extra = [];
      $("save-lens-name").value = "";
      persist();
      renderMain();
    });

    $("share-selection").addEventListener("click", shareSelection);

    $("forums").addEventListener("change", function () {
      state.forums = this.checked; persist(); renderOptions(); renderPerSite(); applyTab();
    });

    $("engine-url").textContent = engineUrl();
    $("copy-engine").addEventListener("click", function () {
      copyText(engineUrl(), function () { flash("copy-done", t("copied")); });
    });

    $("import-add").addEventListener("click", function () {
      if (!pendingImport) return;
      let id = addCustom(pendingImport);
      if (pendingImport.mode === "include") {
        state.active = state.active.filter(function (x) { let l = byId(x); return l && l.mode === "exclude"; });
      }
      if (state.active.indexOf(id) < 0) state.active.push(id);
      pendingImport = null;
      persist();
      renderMain();
      renderImportCard();
      let btn = document.querySelector<HTMLElement>("#lens-grid .is-on");
      if (btn) btn.focus();
    });
    $("import-close").addEventListener("click", function () { pendingImport = null; badImport = false; renderImportCard(); });

    $("new-lens-form").addEventListener("submit", function (e) {
      e.preventDefault();
      let nm = $("new-name").value.trim();
      let mode = (document.querySelector<HTMLInputElement>('input[name="new-mode"]:checked') as HTMLInputElement).value as LensMode;
      let parsed = parseSites($("new-sites").value);
      if (!nm) { showMsg("new-error", t("needName")); return; }
      if (parsed.bad.length) { showMsg("new-error", t("badDomains", parsed.bad.slice(0, 3).join(", "))); return; }
      if (!parsed.good.length) { showMsg("new-error", t("needSitesManage")); return; }
      let sites = parsed.good.map(function (d) { return { domain: d }; });
      let editId = $("edit-id").value;
      if (editId) {
        state.custom.forEach(function (l) { if (l.id === editId) { l.name = nm; l.mode = mode; l.sites = sites; } });
      } else {
        addCustom({ name: nm, mode: mode, sites: sites });
      }
      persist();
      resetForm();
      renderManage();
      flash("manage-done", editId ? t("changesSaved") : t("lensSaved"));
    });
    $("new-cancel").addEventListener("click", resetForm);

    $("import-form").addEventListener("submit", function (e) {
      e.preventDefault();
      let v = $("import-link").value.trim();
      let m = v.match(/#add=([A-Za-z0-9_-]+)/);
      let lens = core.decodeLens(m ? m[1] : v);
      if (!lens) { showMsg("import-error", t("badLink")); return; }
      showMsg("import-error", "");
      let before = state.custom.length;
      addCustom(lens);
      $("import-link").value = "";
      persist();
      renderManage();
      flash("manage-done", t(state.custom.length > before ? "lensAdded" : "alreadyAdded", lens.name));
    });

    $("reset").addEventListener("click", function () {
      if (!window.confirm(t("confirmReset"))) return;
      state = store.defaults();
      persist();
      resetForm();
      renderManage();
      flash("manage-done", t("resetDone"));
    });

    // Back returns to the entry the person came from, so the browser's back button does not
    // bounce them into Manage again; opened straight on #manage it simply shows the main view.
    document.querySelector<HTMLAnchorElement>("#view-manage .back")!.addEventListener("click", function (e) {
      e.preventDefault();
      if (manageFromMain) { history.back(); return; }
      history.replaceState(null, "", location.pathname + location.search);
      route();
    });

    window.addEventListener("hashchange", route);
    // The number of sources that fit on the first rows changes with the width.
    let resized = 0;
    window.addEventListener("resize", function () {
      clearTimeout(resized);
      resized = setTimeout(function () { if (!$("view-main").hidden) renderGrid(); }, 150);
    });
    // Coming back from the results to a page the browser kept as it was.
    window.addEventListener("pageshow", function (e) { if (e.persisted) { closeSuggest(); syncBox(); renderRecent(); } });
    store.onChange(function (s) {
      state = s;
      if ($("view-manage").hidden) renderMain(); else renderManage();
    });
  }

  // ---------- start ----------
  i18n.apply(document);
  // iPad and some iPhone setups report a Mac user agent; a touch screen on "Macintosh" means iOS.
  let ua = navigator.userAgent;
  let isIos = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  let isPhone = /Mobi|Android/i.test(ua) || isIos;
  if (isExt) {
    $("bar-web").hidden = true;
    $("bar-ext").hidden = false;
    $("way-phone").hidden = true;
    $("way-ext").hidden = true;
    $("way-home").hidden = true;
  }
  // Phone browsers do not let people add their own search engines. Chrome for Android lists the web
  // app after one search from its form (see docs/ARCHITECTURE.md); Samsung Internet and Safari do not.
  let isAndroidChrome = /Android/.test(ua) && /Chrome\//.test(ua) && !/SamsungBrowser|EdgA|OPR|Whale|Firefox|YaBrowser|; wv\)/.test(ua);
  if (!isExt && isPhone) {
    if (isAndroidChrome) { $("bar-web").hidden = true; $("bar-android").hidden = false; }
    else $("way-bar").hidden = true;
  }
  renderExtLinks();
  if (!isExt) { setUpHome(); setUpInstall(); }

  // ---------- guides ----------
  // Steps for one job in this browser, shown as a card. `address` adds the page address with a copy
  // button, for settings where it has to be typed in.
  interface Guide { title: I18nKey; steps: I18nKey[]; note?: I18nKey; address?: boolean }

  function drawGuide(box: HTMLElement, g: Guide, onClose?: () => void): void {
    box.textContent = "";
    box.appendChild(el("p", { class: "guide-title", text: t(g.title) }));
    let list = el("ol");
    g.steps.forEach(function (k) { list.appendChild(el("li", { text: t(k, location.host) })); });
    box.appendChild(list);
    if (g.address) {
      let address = location.origin + location.pathname.replace(/index\.html$/, "");
      let done = el("p", { class: "done", role: "status", hidden: true, text: t("copied") });
      box.appendChild(el("div", { class: "copy-row" }, [
        el("code", { text: address }),
        el("button", { type: "button", class: "btn-secondary", text: t("copy"), onclick: function () {
          copyText(address, function () { done.hidden = false; setTimeout(function () { done.hidden = true; }, 2500); });
        } }),
      ]));
      box.appendChild(done);
    }
    if (g.note) box.appendChild(el("p", { class: "muted", text: t(g.note) }));
    if (onClose) box.appendChild(el("div", { class: "card-actions" }, [el("button", { type: "button", class: "btn-secondary", text: t("close"), onclick: onClose })]));
    box.hidden = false;
  }

  // How to open Sourcepick first in this browser: its homepage or start page where the browser has
  // one, the phone's home screen on iPhone and iPad (their browsers have no homepage setting).
  function homeGuide(): { button: I18nKey; guide: Guide } {
    if (isIos) return { button: "addToHome", guide: { title: "addToHome", steps: ["safariStep1", "safariStep2"], note: "addToHomeNote" } };
    if (/Android/.test(ua)) {
      if (/SamsungBrowser/.test(ua)) return { button: "setHome", guide: { title: "homeTitle", steps: ["homeStep1", "homeStep2", "homeStep3"], note: "homeNote" } };
      if (isAndroidChrome) return { button: "setHome", guide: { title: "homeTitle", steps: ["chromeHomeStep1", "chromeHomeStep2", "chromeHomeStep3"], note: "chromeHomeNote", address: true } };
      return { button: "setHome", guide: { title: "setHome", steps: ["otherStartStep1"], address: true } };
    }
    if (/Edg\//.test(ua)) return { button: "setStart", guide: { title: "setStart", steps: ["edgeStartStep1", "edgeStartStep2", "edgeStartStep3"], note: "edgeStartNote", address: true } };
    if (/Firefox\//.test(ua)) return { button: "setHome", guide: { title: "setHome", steps: ["firefoxHomeStep1", "firefoxHomeStep2"], address: true } };
    if (/Whale|OPR\//.test(ua)) return { button: "setStart", guide: { title: "setStart", steps: ["otherStartStep1"], address: true } };
    if (/Chrome\//.test(ua)) return { button: "setStart", guide: { title: "setStart", steps: ["chromeStartStep1", "chromeStartStep2", "chromeStartStep3"], note: "chromeStartNote", address: true } };
    if (/Safari\//.test(ua)) return { button: "setHome", guide: { title: "setHome", steps: ["safariMacStep1", "safariMacStep2", "safariMacStep3"], note: "safariMacNote" } };
    return { button: "setStart", guide: { title: "setStart", steps: ["otherStartStep1"], address: true } };
  }

  function setUpHome(): void {
    let installed = matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
    if (installed) { $("way-home").hidden = true; return; }
    let home = homeGuide();
    // Until the steps have been opened once the link sits at the top of the home screen, where a
    // first visitor sees it; after that it moves to the foot of the page.
    let SEEN = "sourcepick:homeGuide";
    let seen = false;
    try { seen = localStorage.getItem(SEEN) === "1"; } catch (e) { /* storage blocked */ }
    let toggle = function () {
      let card = $("guide");
      if (!card.hidden) { card.hidden = true; return; }
      drawGuide(card, home.guide, function () { card.hidden = true; });
      card.scrollIntoView({ behavior: "smooth", block: "nearest" });
      try { localStorage.setItem(SEEN, "1"); } catch (e) { /* storage blocked */ }
    };
    [$("home-first"), $("set-home")].forEach(function (button, i) {
      button.textContent = t(home.button);
      button.hidden = seen ? i === 0 : i === 1;
      button.addEventListener("click", toggle);
    });
    $("way-home-title").textContent = t(home.button);
    drawGuide($("way-home-body"), home.guide);
  }

  // Phones: an Install app button, which is easier to find than the browser's own icon or menu.
  // When the page was opened from another app (a small in-app window with no install option), a
  // link that opens it in Samsung Internet.
  interface InstallPrompt extends Event { prompt(): Promise<void>; userChoice: Promise<{ outcome: string }> }
  function setUpInstall(): void {
    let installed = matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
    if (installed) { $("way-phone").hidden = true; return; }
    let offer: InstallPrompt | null = null;
    let button = $("install-app") as HTMLButtonElement;
    // Always there on phones. Without an install offer from the browser (already installed, a private
    // tab, a browser that never offers) it opens steps that fit this phone instead.
    button.hidden = !isPhone;
    // On a phone the button gives the steps for this browser; the list for every browser is for
    // someone reading on a computer.
    if (isPhone) $("phone-steps").hidden = true;
    window.addEventListener("beforeinstallprompt", function (e) { offer = e as InstallPrompt; });
    window.addEventListener("appinstalled", function () { offer = null; showInstallHelp("installed"); });
    button.addEventListener("click", function () {
      if (!offer) { whyNoOffer().then(showInstallHelp); return; }
      let shown = offer;
      offer = null; // a prompt can be shown once; the browser fires the event again when it can
      $("install-help").hidden = true;
      shown.prompt().catch(function () { whyNoOffer().then(showInstallHelp); });
    });
    if (!/Android/.test(ua)) return;
    $("samsung-open").hidden = false;
    // No install offer a few seconds after load means a window that cannot install web apps, like
    // another app's in-app browser. On a Galaxy phone, offer to open the page in Samsung Internet.
    // (Samsung Internet's own in-app window cannot hand the page over, so it is left out.)
    if (/SamsungBrowser/.test(ua)) return;
    ($("open-samsung") as HTMLAnchorElement).href = "samsunginternet://open?url=" + encodeURIComponent(location.origin + location.pathname);
    let waited = function () {
      setTimeout(function () {
        if (offer) return;
        isGalaxy().then(function (yes) { if (yes && !offer) $("open-samsung-row").hidden = false; });
      }, 3000);
    };
    if (document.readyState === "complete") waited(); else window.addEventListener("load", waited);
    window.addEventListener("beforeinstallprompt", function () { $("open-samsung-row").hidden = true; });
  }
  function isInstalled(): Promise<boolean> {
    let nav = navigator as Navigator & { getInstalledRelatedApps?: () => Promise<unknown[]> };
    if (!nav.getInstalledRelatedApps) return Promise.resolve(false);
    return nav.getInstalledRelatedApps().then(function (apps) { return apps.length > 0; }, function () { return false; });
  }
  // Samsung Internet's Secret mode cannot install web apps and hides the install icon and menu item.
  // It gives pages a small fixed storage quota (2 GB on a Note20, against 10 GB in a normal tab).
  function isSecretMode(): Promise<boolean> {
    if (!/SamsungBrowser/.test(ua) || !navigator.storage || !navigator.storage.estimate) return Promise.resolve(false);
    return navigator.storage.estimate().then(function (e) { return (e.quota || Infinity) <= 2200 * 1048576; }, function () { return false; });
  }
  type NoOffer = "installed" | "secret" | "steps";
  function whyNoOffer(): Promise<NoOffer> {
    return isInstalled().then(function (yes) {
      if (yes) return "installed" as NoOffer;
      return isSecretMode().then(function (secret) { return (secret ? "secret" : "steps") as NoOffer; });
    });
  }
  function showInstallHelp(why: NoOffer): void {
    let g: Guide;
    if (why === "installed") g = { title: "installedTitle", steps: ["installedStep1", "installedStep2"] };
    else if (why === "secret") g = { title: "secretTitle", steps: ["secretStep1", "secretStep2", "secretStep3"] };
    else if (isIos) g = { title: "installHowTitle", steps: ["safariStep1", "safariStep2"] };
    else if (/SamsungBrowser/.test(ua)) g = { title: "installHowTitle", steps: ["samsungMenuStep1", "samsungMenuStep2", "samsungStep2"], note: "installMaybeDone" };
    else g = { title: "installHowTitle", steps: ["chromeAndroidStep1", "chromeAndroidStep2"], note: "installMaybeDone" };
    let card = $("install-help");
    drawGuide(card, g, function () { card.hidden = true; });
  }
  function isGalaxy(): Promise<boolean> {
    let data = (navigator as Navigator & { userAgentData?: { getHighEntropyValues(h: string[]): Promise<{ model?: string }> } }).userAgentData;
    if (/; SM-/.test(ua) || !data) return Promise.resolve(/; SM-/.test(ua));
    return data.getHighEntropyValues(["model"]).then(function (v) { return /^SM-/.test(v.model || ""); }, function () { return false; });
  }

  // Store buttons once the extension is published; until then a link to the install guide, or nothing.
  function renderExtLinks() {
    let links: SourcepickLinks = window.SOURCEPICK_LINKS || {};
    let box = $("ext-links");
    ([["chrome", "storeChrome"], ["edge", "storeEdge"], ["firefox", "storeFirefox"]] as const).forEach(function (x) {
      if (links[x[0]]) box.appendChild(el("a", { class: "btn-secondary", href: links[x[0]], target: "_blank", rel: "noopener", text: t(x[1]) }));
    });
    if (!box.children.length && links.repo) box.appendChild(el("a", { class: "btn-secondary", href: links.repo + "#install", target: "_blank", rel: "noopener", text: t("installGuide") }));
    if (!box.children.length) $("way-ext").hidden = true;
  }

  // The last search stays in the box when the person comes back from the results (the page may be
  // reloaded instead of restored), so it is easy to change and search again.
  let QKEY = "sourcepick:q";
  function rememberQuery(q: string): void {
    if (isExt) return;
    try { sessionStorage.setItem(QKEY, q); } catch (e) { /* storage blocked */ }
  }
  function restoreQuery(): void {
    if (isExt || $("q").value) return;
    try { $("q").value = sessionStorage.getItem(QKEY) || ""; } catch (e) { /* storage blocked */ }
  }
  // Text shared to the installed app from another app (redirect.js keeps it for this page).
  function takeShared(): void {
    try {
      let shared = sessionStorage.getItem("sourcepick:shared");
      sessionStorage.removeItem("sourcepick:shared");
      if (shared) $("q").value = shared;
    } catch (e) { /* storage blocked */ }
  }
  // A new visit starts like a search engine's home page: an empty box and the whole web. Coming
  // back from the results, or reloading, keeps the words, the sources and the period.
  function isNewVisit(): boolean {
    let entry = performance.getEntriesByType ? performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined : undefined;
    return !entry || entry.type === "navigate";
  }
  function startFresh(): void {
    takeShared();
    if (state.keep) return;
    let before = JSON.stringify([state.active, state.extra, state.period]);
    state.active = state.active.filter(function (id) { let l = byId(id); return l && l.mode === "exclude"; });
    state.extra = [];
    state.period = "";
    if (JSON.stringify([state.active, state.extra, state.period]) !== before) persist();
  }

  store.load().then(function (s) {
    state = s;
    // Drop ids of lenses that no longer exist (renamed or removed in an update).
    let ids = lenses().map(function (l) { return l.id; });
    state.shown = state.shown.filter(function (id) { return ids.indexOf(id) >= 0; });
    state.active = state.active.filter(function (id) { return ids.indexOf(id) >= 0; });
    bind();
    if (!isExt) { if (isNewVisit()) startFresh(); else restoreQuery(); }
    loadTrends();
    connectTab(function () {
      route();
      syncBox();
      if (isPopup) $("q").focus();
      // A keyboard is ready on computers, so typing can start right away. On phones the on-screen
      // keyboard would cover half of the page, so the box waits for a tap.
      else if (!pendingImport && !$("view-main").hidden && !isPhone && matchMedia("(min-width: 700px)").matches) $("q").focus();
    });
  });

  if (!isExt && "serviceWorker" in navigator && location.protocol === "https:") {
    navigator.serviceWorker.register("sw.js").catch(function () {});
  }
})();

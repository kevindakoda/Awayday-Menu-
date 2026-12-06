/* =====================================================================
   Enterprise Contracts — app
   A lightweight, hash-routed menu over window.ENTERPRISE_CATALOG:
     #/              → category menu
     #/c/<id>        → one category's contracts + rate tables
   The search box filters across every category.
   ===================================================================== */
(function () {
  "use strict";
  var CAT = (window.ENTERPRISE_CATALOG || { categories: [], updated: "" });
  var TODAY = new Date("2026-12-06");

  var view = document.getElementById("view");
  var searchEl = document.getElementById("search");
  var asofEl = document.getElementById("asof");
  if (asofEl) asofEl.textContent = CAT.updated ? ("Rates as of " + CAT.updated) : "";

  /* ------------------------------ helpers ------------------------------ */
  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }
  function fmtRate(n) {
    n = +n || 0;
    if (n === 0) return "$0";
    if (n < 1) {
      var r3 = Math.round(n * 1000) / 1000;
      var dec = (Math.round(r3 * 100) === r3 * 100) ? 2 : 3; // 3 decimals only when needed
      return "$" + r3.toFixed(dec);
    }
    var isInt = Math.abs(n - Math.round(n)) < 0.005;
    return "$" + n.toLocaleString("en-US", { minimumFractionDigits: isInt ? 0 : 2, maximumFractionDigits: isInt ? 0 : 2 });
  }
  function savingsPct(ent, list) {
    if (!(list > 0) || !(ent >= 0) || ent > list) return null;
    return Math.round(((list - ent) / list) * 100);
  }
  function avgSavings(sub) {
    var ps = (sub.rates || []).map(function (r) { return savingsPct(r.ent, r.list); }).filter(function (p) { return p != null; });
    if (!ps.length) return null;
    return Math.round(ps.reduce(function (a, b) { return a + b; }, 0) / ps.length);
  }
  function contractStatus(sub) {
    if (!sub.expires) return { key: "active", label: "Active" };
    var exp = new Date(sub.expires);
    var days = Math.round((exp - TODAY) / 86400000);
    if (days < 0) return { key: "expired", label: "Expired" };
    if (days <= 90) return { key: "expiring", label: "Expires in " + days + "d" };
    return { key: "active", label: "Active" };
  }
  function uniqueVendors() {
    var set = {};
    CAT.categories.forEach(function (c) { (c.subs || []).forEach(function (s) { if (s.vendor) set[s.vendor] = 1; }); });
    return Object.keys(set);
  }
  function countContracts() {
    return CAT.categories.reduce(function (a, c) { return a + (c.subs || []).length; }, 0);
  }
  function overallAvgSavings() {
    var all = [];
    CAT.categories.forEach(function (c) { (c.subs || []).forEach(function (s) { (s.rates || []).forEach(function (r) { var p = savingsPct(r.ent, r.list); if (p != null) all.push(p); }); }); });
    if (!all.length) return 0;
    return Math.round(all.reduce(function (a, b) { return a + b; }, 0) / all.length);
  }

  /* ------------------------------ renderers ------------------------------ */
  function rateTable(sub) {
    var rows = (sub.rates || []).map(function (r) {
      var pct = savingsPct(r.ent, r.list);
      return '<tr>' +
        '<td class="item-name">' + esc(r.item) + (r.note ? '<div class="note">' + esc(r.note) + '</div>' : '') + '</td>' +
        '<td class="note">' + esc(r.uom || "") + '</td>' +
        '<td class="num"><span class="rate-ent">' + fmtRate(r.ent) + '</span></td>' +
        '<td class="num">' + (r.list ? '<span class="rate-list">' + fmtRate(r.list) + '</span>' : '<span class="note">—</span>') + '</td>' +
        '<td class="num">' + (pct != null ? '<span class="badge save">▼ ' + pct + '%</span>' : '<span class="note">—</span>') + '</td>' +
        '</tr>';
    }).join("");
    return '<table class="rates"><thead><tr>' +
      '<th>Item / Service</th><th>Unit</th><th class="num">Enterprise rate</th><th class="num">List</th><th class="num">Savings</th>' +
      '</tr></thead><tbody>' + rows + '</tbody></table>';
  }

  function contractCard(sub, catName) {
    var st = contractStatus(sub);
    var avg = avgSavings(sub);
    return '<section class="contract">' +
      '<div class="contract-head">' +
        '<div>' +
          '<div class="sub">' + esc(sub.name) + (catName ? ' <span class="note">· ' + esc(catName) + '</span>' : '') + '</div>' +
          '<div class="vendor">Preferred vendor: <b>' + esc(sub.vendor) + '</b></div>' +
        '</div>' +
        '<div class="contract-meta">' +
          '<span class="badge preferred">★ ' + esc(sub.tier || "Preferred") + '</span>' +
          '<span class="badge ' + st.key + '"><span class="dot"></span>' + esc(st.label) + '</span>' +
          (avg != null ? '<span class="badge save">▼ ' + avg + '% avg vs list</span>' : '') +
        '</div>' +
      '</div>' +
      rateTable(sub) +
      '<div class="terms">📄 <span><b>' + esc(sub.contractNo || "—") + '</b> · ' +
        esc(sub.effective || "—") + ' → ' + esc(sub.expires || "—") +
        (sub.terms ? ' · ' + esc(sub.terms) : '') + '</span></div>' +
    '</section>';
  }

  function renderMenu() {
    var vendors = uniqueVendors().length;
    var hero = '<div class="hero">' +
      '<h1>Enterprise Contracts</h1>' +
      '<p>One place for every shop to see the group’s negotiated agreements — the preferred vendor and enterprise rates for each category. Order against these rates to capture the savings already negotiated for you.</p>' +
      '<div class="hero-stats">' +
        '<div class="hero-stat"><div class="n">' + CAT.categories.length + '</div><div class="l">Categories</div></div>' +
        '<div class="hero-stat"><div class="n">' + countContracts() + '</div><div class="l">Active contracts</div></div>' +
        '<div class="hero-stat"><div class="n">' + vendors + '</div><div class="l">Preferred vendors</div></div>' +
        '<div class="hero-stat"><div class="n">▼ ' + overallAvgSavings() + '%</div><div class="l">Avg vs list price</div></div>' +
      '</div>' +
    '</div>';

    var cards = CAT.categories.map(function (c) {
      var subs = c.subs || [];
      var vset = {}; subs.forEach(function (s) { if (s.vendor) vset[s.vendor] = 1; });
      var chips = subs.slice(0, 3).map(function (s) { return '<span class="chip">' + esc(s.name) + '</span>'; }).join("");
      if (subs.length > 3) chips += '<span class="chip more">+' + (subs.length - 3) + ' more</span>';
      return '<a class="cat-card" href="#/c/' + encodeURIComponent(c.id) + '">' +
        '<div class="cat-top"><div class="cat-ic">' + esc(c.icon || "📦") + '</div><div class="cat-name">' + esc(c.name) + '</div></div>' +
        '<div class="cat-blurb">' + esc(c.blurb || "") + '</div>' +
        '<div class="cat-subs">' + chips + '</div>' +
        '<div class="cat-foot"><span>' + subs.length + ' contract' + (subs.length !== 1 ? 's' : '') + ' · ' + Object.keys(vset).length + ' vendor' + (Object.keys(vset).length !== 1 ? 's' : '') + '</span><span class="go">View rates →</span></div>' +
      '</a>';
    }).join("");

    view.innerHTML = hero +
      '<div class="section-label">Browse by category</div>' +
      '<div class="cat-grid">' + cards + '</div>' +
      footer();
  }

  function renderCategory(id) {
    var cat = CAT.categories.filter(function (c) { return c.id === id; })[0];
    if (!cat) { renderMenu(); return; }
    var pills = CAT.categories.map(function (c) {
      return '<a class="pill ' + (c.id === id ? "active" : "") + '" href="#/c/' + encodeURIComponent(c.id) + '">' + esc(c.icon || "") + ' ' + esc(c.name) + '</a>';
    }).join("");
    var cards = (cat.subs || []).map(function (s) { return contractCard(s, null); }).join("");
    view.innerHTML =
      '<div class="crumb"><a href="#/">Enterprise Contracts</a> <span>›</span> <span>' + esc(cat.name) + '</span></div>' +
      '<div class="cat-header"><div class="cat-ic">' + esc(cat.icon || "📦") + '</div>' +
        '<div><h2>' + esc(cat.name) + '</h2><p>' + esc(cat.blurb || "") + '</p></div></div>' +
      '<div class="section-label">Switch category</div>' +
      '<div class="pillbar">' + pills + '</div>' +
      cards +
      footer();
  }

  function renderSearch(q) {
    var needle = q.toLowerCase();
    var matches = [];
    CAT.categories.forEach(function (c) {
      (c.subs || []).forEach(function (s) {
        var hay = (s.name + " " + s.vendor + " " + c.name + " " + (s.rates || []).map(function (r) { return r.item; }).join(" ")).toLowerCase();
        if (hay.indexOf(needle) >= 0) matches.push({ sub: s, cat: c });
      });
    });
    var body = matches.length
      ? matches.map(function (m) { return contractCard(m.sub, m.cat.name); }).join("")
      : '<div class="empty"><div class="big">🔍</div><h3>No contracts match “' + esc(q) + '”</h3><p>Try a category name, vendor, or product.</p></div>';
    view.innerHTML =
      '<div class="crumb"><a href="#/">Enterprise Contracts</a> <span>›</span> <span>Search: “' + esc(q) + '”</span></div>' +
      '<div class="section-label">' + matches.length + ' result' + (matches.length !== 1 ? 's' : '') + '</div>' +
      body + footer();
  }

  function footer() {
    return '<div class="footer">Enterprise procurement catalog · rates are illustrative seed data for internal reference · last updated ' + esc(CAT.updated || "—") + '</div>';
  }

  /* ------------------------------ routing ------------------------------ */
  function route() {
    var q = (searchEl && searchEl.value || "").trim();
    if (q) { renderSearch(q); window.scrollTo(0, 0); return; }
    var hash = location.hash || "#/";
    var m = hash.match(/^#\/c\/(.+)$/);
    if (m) renderCategory(decodeURIComponent(m[1]));
    else renderMenu();
    window.scrollTo(0, 0);
  }

  var searchTimer = null;
  if (searchEl) searchEl.addEventListener("input", function () {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(route, 140);
  });
  window.addEventListener("hashchange", function () {
    if (searchEl && searchEl.value) { searchEl.value = ""; } // navigating clears a search
    route();
  });
  route();
})();

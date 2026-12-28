/* =====================================================================
   Enterprise Contracts — app
   - Signed-in users browse the enterprise agreement menu (data from the
     Supabase `enterprise_contracts` table; falls back to the bundled seed
     catalog if the DB is unreachable).
   - Procurement Admins get an Edit mode: add / edit / delete contracts and
     their rate lines, persisted to Supabase (RLS enforces admin-only writes).
   Routes:  #/  → category menu   ·   #/c/<id> → one category's contracts
   ===================================================================== */
(function () {
  "use strict";

  var SEED = window.ENTERPRISE_CATALOG || { categories: [], updated: "" };
  var CAT = SEED;
  var STATE = { user: null, role: null, name: "", admin: false, editMode: false, dbMode: false };
  var TODAY = new Date();

  var view = document.getElementById("view");
  var searchEl = document.getElementById("search");
  var asofEl = document.getElementById("asof");
  var gateEl = document.getElementById("gate");
  var authEl = document.getElementById("authArea");
  var modalRoot = document.getElementById("modalRoot");

  /* ------------------------------ helpers ------------------------------ */
  function esc(s) {
    return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;")
      .replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }
  function fmtRate(n) {
    n = +n || 0;
    if (n === 0) return "$0";
    if (n < 1) {
      var r3 = Math.round(n * 1000) / 1000;
      var dec = (Math.round(r3 * 100) === r3 * 100) ? 2 : 3;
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
    var days = Math.round((new Date(sub.expires) - TODAY) / 86400000);
    if (days < 0) return { key: "expired", label: "Expired" };
    if (days <= 90) return { key: "expiring", label: "Expires in " + days + "d" };
    return { key: "active", label: "Active" };
  }
  function overallAvgSavings() {
    var all = [];
    CAT.categories.forEach(function (c) { (c.subs || []).forEach(function (s) { (s.rates || []).forEach(function (r) { var p = savingsPct(r.ent, r.list); if (p != null) all.push(p); }); }); });
    if (!all.length) return 0;
    return Math.round(all.reduce(function (a, b) { return a + b; }, 0) / all.length);
  }
  function countContracts() { return CAT.categories.reduce(function (a, c) { return a + (c.subs || []).length; }, 0); }
  function uniqueVendors() { var s = {}; CAT.categories.forEach(function (c) { (c.subs || []).forEach(function (x) { if (x.vendor) s[x.vendor] = 1; }); }); return Object.keys(s); }
  function slug(s) { return String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || ("cat-" + Date.now()); }

  /* ------------------------- Supabase (optional) ------------------------- */
  var _client = null;
  function sb() {
    if (_client) return _client;
    if (!window.supabase || !window.ENT_CONFIG) return null;
    _client = window.supabase.createClient(window.ENT_CONFIG.SUPABASE_URL, window.ENT_CONFIG.SUPABASE_KEY,
      { auth: { persistSession: true, autoRefreshToken: true } });
    return _client;
  }
  function buildCatalog(rows) {
    var by = {};
    rows.forEach(function (r) {
      var c = by[r.category_id] || (by[r.category_id] = { id: r.category_id, name: r.category_name, icon: r.category_icon || "📦", blurb: r.category_blurb || "", sort: r.category_sort || 0, subs: [] });
      c.subs.push({
        _id: r.id, name: r.subcategory, vendor: r.vendor, tier: r.tier, contractNo: r.contract_no,
        effective: r.effective_date, expires: r.expires_date, terms: r.terms,
        rates: Array.isArray(r.rates) ? r.rates : [], sort: r.sort || 0,
        catId: r.category_id, catName: r.category_name, catIcon: r.category_icon || "📦", catBlurb: r.category_blurb || "", catSort: r.category_sort || 0,
      });
    });
    var cats = Object.keys(by).map(function (k) { return by[k]; }).sort(function (a, b) { return a.sort - b.sort; });
    cats.forEach(function (c) { c.subs.sort(function (a, b) { return a.sort - b.sort; }); });
    return { updated: new Date().toISOString().slice(0, 10), categories: cats };
  }
  async function reload() {
    var c = sb();
    if (!c) { CAT = SEED; return; }
    try {
      var res = await c.from("enterprise_contracts").select("*");
      if (res.error) throw res.error;
      CAT = (res.data && res.data.length) ? buildCatalog(res.data) : SEED;
      STATE.dbMode = !!(res.data && res.data.length);
    } catch (e) { CAT = SEED; STATE.dbMode = false; }
  }
  async function saveContract(sub) {
    var row = {
      category_id: sub.catId, category_name: sub.catName, category_icon: sub.catIcon || "📦", category_blurb: sub.catBlurb || "", category_sort: sub.catSort || 0,
      subcategory: sub.name, vendor: sub.vendor || "", tier: sub.tier || "Preferred", contract_no: sub.contractNo || "",
      effective_date: sub.effective || "", expires_date: sub.expires || "", terms: sub.terms || "",
      rates: sub.rates || [], sort: sub.sort || 0, updated_at: new Date().toISOString(),
    };
    if (sub._id) row.id = sub._id;
    var res = await sb().from("enterprise_contracts").upsert(row);
    if (res.error) throw res.error;
  }
  async function deleteContract(id) {
    var res = await sb().from("enterprise_contracts").delete().eq("id", id);
    if (res.error) throw res.error;
  }

  /* ------------------------------ renderers ------------------------------ */
  function rateTable(sub) {
    var rows = (sub.rates || []).map(function (r) {
      var pct = savingsPct(r.ent, r.list);
      return '<tr><td class="item-name">' + esc(r.item) + (r.note ? '<div class="note">' + esc(r.note) + '</div>' : '') + '</td>' +
        '<td class="note">' + esc(r.uom || "") + '</td>' +
        '<td class="num"><span class="rate-ent">' + fmtRate(r.ent) + '</span></td>' +
        '<td class="num">' + (r.list ? '<span class="rate-list">' + fmtRate(r.list) + '</span>' : '<span class="note">—</span>') + '</td>' +
        '<td class="num">' + (pct != null ? '<span class="badge save">▼ ' + pct + '%</span>' : '<span class="note">—</span>') + '</td></tr>';
    }).join("");
    return '<table class="rates"><thead><tr><th>Item / Service</th><th>Unit</th><th class="num">Enterprise rate</th><th class="num">List</th><th class="num">Savings</th></tr></thead><tbody>' + rows + '</tbody></table>';
  }
  function contractCard(sub, catLabel, idx) {
    var st = contractStatus(sub), avg = avgSavings(sub);
    var admin = STATE.admin && STATE.editMode && STATE.dbMode && sub._id;
    return '<section class="contract">' +
      '<div class="contract-head"><div>' +
        '<div class="sub">' + esc(sub.name) + (catLabel ? ' <span class="note">· ' + esc(catLabel) + '</span>' : '') + '</div>' +
        '<div class="vendor">Preferred vendor: <b>' + esc(sub.vendor || "—") + '</b></div></div>' +
        '<div class="contract-meta">' +
          '<span class="badge preferred">★ ' + esc(sub.tier || "Preferred") + '</span>' +
          '<span class="badge ' + st.key + '"><span class="dot"></span>' + esc(st.label) + '</span>' +
          (avg != null ? '<span class="badge save">▼ ' + avg + '% avg vs list</span>' : '') +
          (admin ? '<button class="btn btn-outline btn-sm" data-edit="' + esc(sub._id) + '">✏️ Edit</button>' : '') +
        '</div></div>' +
      rateTable(sub) +
      '<div class="terms">📄 <span><b>' + esc(sub.contractNo || "—") + '</b> · ' + esc(sub.effective || "—") + ' → ' + esc(sub.expires || "—") + (sub.terms ? ' · ' + esc(sub.terms) : '') + '</span></div>' +
    '</section>';
  }
  function adminRibbon(addCatId) {
    if (!STATE.admin) return "";
    return '<div class="admin-ribbon">🛠️ Admin tools' +
      (STATE.dbMode ? '' : ' <span class="note">(showing bundled seed — publish to the database to edit)</span>') +
      '<label style="margin-left:6px;font-weight:600;display:inline-flex;gap:6px;align-items:center"><input type="checkbox" id="editToggle"' + (STATE.editMode ? ' checked' : '') + '> Edit mode</label>' +
      (STATE.editMode && STATE.dbMode ? '<button class="btn btn-teal btn-sm edit-btn" data-add="' + esc(addCatId || "") + '">＋ Add contract</button>' : '') +
      (STATE.dbMode ? '' : '<button class="btn btn-teal btn-sm edit-btn" id="seedBtn">⬆ Publish seed to database</button>') +
    '</div>';
  }
  function footer() { return '<div class="footer">Enterprise procurement catalog · rates are illustrative seed data for internal reference · last updated ' + esc(CAT.updated || "—") + '</div>'; }

  function renderMenu() {
    var hero = '<div class="hero"><h1>Enterprise Contracts</h1>' +
      '<p>One place for every shop to see the group’s negotiated agreements — the preferred vendor and enterprise rates for each category. Order against these rates to capture the savings already negotiated for you.</p>' +
      '<div class="hero-stats">' +
        '<div class="hero-stat"><div class="n">' + CAT.categories.length + '</div><div class="l">Categories</div></div>' +
        '<div class="hero-stat"><div class="n">' + countContracts() + '</div><div class="l">Active contracts</div></div>' +
        '<div class="hero-stat"><div class="n">' + uniqueVendors().length + '</div><div class="l">Preferred vendors</div></div>' +
        '<div class="hero-stat"><div class="n">▼ ' + overallAvgSavings() + '%</div><div class="l">Avg vs list price</div></div>' +
      '</div></div>';
    var cards = CAT.categories.map(function (c) {
      var subs = c.subs || [], vset = {}; subs.forEach(function (s) { if (s.vendor) vset[s.vendor] = 1; });
      var chips = subs.slice(0, 3).map(function (s) { return '<span class="chip">' + esc(s.name) + '</span>'; }).join("");
      if (subs.length > 3) chips += '<span class="chip more">+' + (subs.length - 3) + ' more</span>';
      return '<a class="cat-card" href="#/c/' + encodeURIComponent(c.id) + '">' +
        '<div class="cat-top"><div class="cat-ic">' + esc(c.icon || "📦") + '</div><div class="cat-name">' + esc(c.name) + '</div></div>' +
        '<div class="cat-blurb">' + esc(c.blurb || "") + '</div>' +
        '<div class="cat-subs">' + chips + '</div>' +
        '<div class="cat-foot"><span>' + subs.length + ' contract' + (subs.length !== 1 ? 's' : '') + ' · ' + Object.keys(vset).length + ' vendor' + (Object.keys(vset).length !== 1 ? 's' : '') + '</span><span class="go">View rates →</span></div></a>';
    }).join("");
    view.innerHTML = adminRibbon("") + hero + '<div class="section-label">Browse by category</div><div class="cat-grid">' + cards + '</div>' + footer();
  }
  function renderCategory(id) {
    var cat = CAT.categories.filter(function (c) { return c.id === id; })[0];
    if (!cat) { location.hash = "#/"; return; }
    var pills = CAT.categories.map(function (c) { return '<a class="pill ' + (c.id === id ? "active" : "") + '" href="#/c/' + encodeURIComponent(c.id) + '">' + esc(c.icon || "") + ' ' + esc(c.name) + '</a>'; }).join("");
    var cards = (cat.subs || []).map(function (s) { return contractCard(s, null); }).join("");
    view.innerHTML = adminRibbon(id) +
      '<div class="crumb"><a href="#/">Enterprise Contracts</a> <span>›</span> <span>' + esc(cat.name) + '</span></div>' +
      '<div class="cat-header"><div class="cat-ic">' + esc(cat.icon || "📦") + '</div><div><h2>' + esc(cat.name) + '</h2><p>' + esc(cat.blurb || "") + '</p></div></div>' +
      '<div class="section-label">Switch category</div><div class="pillbar">' + pills + '</div>' + cards + footer();
  }
  function renderSearch(q) {
    var needle = q.toLowerCase(), matches = [];
    CAT.categories.forEach(function (c) {
      (c.subs || []).forEach(function (s) {
        var hay = (s.name + " " + s.vendor + " " + c.name + " " + (s.rates || []).map(function (r) { return r.item; }).join(" ")).toLowerCase();
        if (hay.indexOf(needle) >= 0) matches.push({ sub: s, cat: c });
      });
    });
    var body = matches.length ? matches.map(function (m) { return contractCard(m.sub, m.cat.name); }).join("")
      : '<div class="empty"><div class="big">🔍</div><h3>No contracts match “' + esc(q) + '”</h3><p>Try a category name, vendor, or product.</p></div>';
    view.innerHTML = '<div class="crumb"><a href="#/">Enterprise Contracts</a> <span>›</span> <span>Search: “' + esc(q) + '”</span></div>' +
      '<div class="section-label">' + matches.length + ' result' + (matches.length !== 1 ? 's' : '') + '</div>' + body + footer();
  }

  /* ------------------------------ auth UI ------------------------------ */
  function renderAuthArea() {
    if (!sb()) { authEl.innerHTML = ""; return; }
    if (!STATE.user) { authEl.innerHTML = '<button class="btn btn-primary btn-sm" id="signinBtn">Sign in</button>'; return; }
    authEl.innerHTML = '<a class="btn btn-outline btn-sm" href="../" title="Back to the main portal">← Portal</a>' +
      '<div class="who"><b>' + esc(STATE.name || STATE.user.email) + '</b>' + esc(STATE.role || "User") + '</div>' +
      '<button class="btn btn-outline btn-sm" id="signoutBtn">Sign out</button>';
  }
  function showGate(msg) {
    gateEl.style.display = "grid";
    gateEl.innerHTML = '<div class="gate-card"><div class="g-brand"><div class="g-logo">📑</div><div><h2>Enterprise Contracts</h2><div class="g-sub">Sign in to view the group’s negotiated rates</div></div></div>' +
      '<form id="gateForm"><label>Email</label><input type="email" id="gEmail" autocomplete="username" required>' +
      '<label>Password</label><input type="password" id="gPass" autocomplete="current-password" required>' +
      '<div class="gate-msg' + (msg ? ' err' : '') + '" id="gMsg">' + esc(msg || "") + '</div>' +
      '<button type="submit" class="btn btn-teal" id="gBtn" style="width:100%;justify-content:center">Sign in</button></form>' +
      '<div class="gate-foot">Secured with Supabase Auth · access is role-based</div></div>';
    var form = document.getElementById("gateForm");
    form.addEventListener("submit", async function (e) {
      e.preventDefault();
      var btn = document.getElementById("gBtn"), m = document.getElementById("gMsg");
      btn.disabled = true; btn.textContent = "Signing in…"; m.textContent = "";
      var r = await sb().auth.signInWithPassword({ email: document.getElementById("gEmail").value.trim(), password: document.getElementById("gPass").value });
      if (r.error) { m.className = "gate-msg err"; m.textContent = r.error.message || "Invalid credentials."; btn.disabled = false; btn.textContent = "Sign in"; return; }
      await onAuthed(r.data.session);
    });
    document.getElementById("gEmail").focus();
  }
  function hideGate() { gateEl.style.display = "none"; gateEl.innerHTML = ""; }

  async function onAuthed(session) {
    STATE.user = session.user;
    try {
      var p = await sb().from("profiles").select("role,full_name").eq("id", session.user.id).single();
      if (p.data) { STATE.role = p.data.role; STATE.name = p.data.full_name || session.user.email; }
    } catch (_) { STATE.name = session.user.email; }
    STATE.admin = STATE.role === "Procurement Admin";
    hideGate();
    await reload();
    renderAuthArea();
    route();
  }
  async function signOut() { try { await sb().auth.signOut(); } catch (_) {} location.reload(); }

  /* ------------------------------ editor ------------------------------ */
  function rateRowHtml(r) {
    r = r || { item: "", uom: "", ent: "", list: "", note: "" };
    return '<div class="rate-edit">' +
      '<input class="r-item" placeholder="Item / service" value="' + esc(r.item) + '">' +
      '<input class="r-uom" placeholder="Unit" value="' + esc(r.uom || "") + '">' +
      '<input class="r-ent" type="number" step="any" placeholder="Rate" value="' + (r.ent == null ? "" : r.ent) + '">' +
      '<input class="r-list" type="number" step="any" placeholder="List" value="' + (r.list == null ? "" : r.list) + '">' +
      '<button type="button" class="rm" title="Remove line">✕</button></div>';
  }
  function openEditor(sub, isNew) {
    var cats = CAT.categories;
    var catOpts = cats.map(function (c) { return '<option value="' + esc(c.id) + '"' + (c.id === sub.catId ? " selected" : "") + '>' + esc(c.icon) + ' ' + esc(c.name) + '</option>'; }).join("") + '<option value="__new__"' + (sub.catId ? "" : " selected") + '>➕ New category…</option>';
    var tierOpts = ["Preferred — National", "Preferred", "National Contract", "Approved"].map(function (t) { return '<option' + (t === sub.tier ? " selected" : "") + '>' + t + '</option>'; }).join("");
    var ratesHtml = (sub.rates && sub.rates.length ? sub.rates : [null]).map(rateRowHtml).join("");
    modalRoot.innerHTML = '<div class="modal-ov" id="ovr"><div class="modal"><div class="modal-h"><h3>' + (isNew ? "Add contract" : "Edit contract") + '</h3><button class="modal-x" data-x>✕</button></div><div class="modal-b">' +
      '<div class="grid2"><div class="fld"><label>Category</label><select id="e_cat">' + catOpts + '</select></div>' +
      '<div class="fld" id="newCatWrap" style="display:none"><label>New category name</label><input id="e_newcat" placeholder="e.g. Food & Beverage"></div></div>' +
      '<div class="grid2"><div class="fld"><label>Subcategory</label><input id="e_sub" value="' + esc(sub.name || "") + '" placeholder="e.g. Telecom (Voice / SIP)"></div>' +
      '<div class="fld"><label>Preferred vendor</label><input id="e_vendor" value="' + esc(sub.vendor || "") + '"></div></div>' +
      '<div class="grid3"><div class="fld"><label>Tier</label><select id="e_tier">' + tierOpts + '</select></div>' +
      '<div class="fld"><label>Contract #</label><input id="e_cno" value="' + esc(sub.contractNo || "") + '"></div>' +
      '<div class="fld"><label>Terms</label><input id="e_terms" value="' + esc(sub.terms || "") + '"></div></div>' +
      '<div class="grid2"><div class="fld"><label>Effective date</label><input id="e_eff" type="date" value="' + esc(sub.effective || "") + '"></div>' +
      '<div class="fld"><label>Expires date</label><input id="e_exp" type="date" value="' + esc(sub.expires || "") + '"></div></div>' +
      '<label style="font-size:12px;font-weight:700;color:var(--gray-600);text-transform:uppercase;letter-spacing:.04em">Rate lines</label>' +
      '<div class="rate-head"><span>Item / service</span><span>Unit</span><span>Enterprise</span><span>List</span><span></span></div>' +
      '<div id="rateRows">' + ratesHtml + '</div>' +
      '<button type="button" class="btn btn-outline btn-sm" id="addRate" style="margin-top:6px">＋ Add rate line</button>' +
      '<div class="gate-msg err" id="e_msg"></div></div>' +
      '<div class="modal-f"><div>' + (isNew ? "" : '<button class="btn btn-danger" id="e_del">🗑 Delete</button>') + '</div>' +
      '<div style="display:flex;gap:10px"><button class="btn btn-outline" data-x>Cancel</button><button class="btn btn-teal" id="e_save">Save</button></div></div></div></div>';

    var ov = document.getElementById("ovr");
    var close = function () { modalRoot.innerHTML = ""; };
    ov.addEventListener("click", function (e) { if (e.target === ov) close(); });
    Array.prototype.forEach.call(modalRoot.querySelectorAll("[data-x]"), function (b) { b.addEventListener("click", close); });
    var catSel = document.getElementById("e_cat"), newWrap = document.getElementById("newCatWrap");
    var syncNew = function () { newWrap.style.display = catSel.value === "__new__" ? "" : "none"; };
    catSel.addEventListener("change", syncNew); syncNew();
    document.getElementById("addRate").addEventListener("click", function () {
      var d = document.createElement("div"); d.innerHTML = rateRowHtml(null); document.getElementById("rateRows").appendChild(d.firstChild);
    });
    modalRoot.addEventListener("click", function (e) { if (e.target.classList && e.target.classList.contains("rm")) e.target.parentNode.remove(); });

    if (!isNew) document.getElementById("e_del").addEventListener("click", async function () {
      if (!confirm("Delete this contract?")) return;
      try { await deleteContract(sub._id); close(); await reload(); route(); } catch (err) { document.getElementById("e_msg").textContent = err.message || String(err); }
    });
    document.getElementById("e_save").addEventListener("click", async function () {
      var msg = document.getElementById("e_msg");
      var rates = Array.prototype.map.call(document.querySelectorAll("#rateRows .rate-edit"), function (row) {
        var item = row.querySelector(".r-item").value.trim();
        if (!item) return null;
        var list = row.querySelector(".r-list").value;
        return { item: item, uom: row.querySelector(".r-uom").value.trim(), ent: +row.querySelector(".r-ent").value || 0, list: list === "" ? null : +list, note: "" };
      }).filter(Boolean);
      var subName = document.getElementById("e_sub").value.trim();
      if (!subName) { msg.textContent = "Subcategory is required."; return; }
      var catId, catName, catIcon = "📦", catBlurb = "", catSort = CAT.categories.length;
      if (catSel.value === "__new__") {
        catName = document.getElementById("e_newcat").value.trim();
        if (!catName) { msg.textContent = "Enter the new category name."; return; }
        catId = slug(catName);
      } else {
        var cc = CAT.categories.filter(function (c) { return c.id === catSel.value; })[0] || {};
        catId = catSel.value; catName = cc.name || catSel.value; catIcon = cc.icon || "📦"; catBlurb = cc.blurb || ""; catSort = cc.sort || 0;
      }
      var payload = {
        _id: sub._id, name: subName, vendor: document.getElementById("e_vendor").value.trim(),
        tier: document.getElementById("e_tier").value, contractNo: document.getElementById("e_cno").value.trim(),
        effective: document.getElementById("e_eff").value, expires: document.getElementById("e_exp").value,
        terms: document.getElementById("e_terms").value.trim(), rates: rates, sort: sub.sort || 0,
        catId: catId, catName: catName, catIcon: catIcon, catBlurb: catBlurb, catSort: catSort,
      };
      var btn = document.getElementById("e_save"); btn.disabled = true; btn.textContent = "Saving…";
      try { await saveContract(payload); close(); await reload(); route(); }
      catch (err) { msg.textContent = err.message || String(err); btn.disabled = false; btn.textContent = "Save"; }
    });
  }

  /* ------------------------------ routing ------------------------------ */
  function route() {
    if (asofEl) asofEl.textContent = CAT.updated ? ("Rates as of " + CAT.updated) : "";
    var q = (searchEl && searchEl.value || "").trim();
    if (q) { renderSearch(q); window.scrollTo(0, 0); return; }
    var m = (location.hash || "#/").match(/^#\/c\/(.+)$/);
    if (m) renderCategory(decodeURIComponent(m[1])); else renderMenu();
    window.scrollTo(0, 0);
  }

  // Delegated clicks for admin controls + sign-in/out live on static parents.
  view.addEventListener("click", function (e) {
    var ed = e.target.closest ? e.target.closest("[data-edit]") : null;
    if (ed) { var id = ed.getAttribute("data-edit"); var sub = findSub(id); if (sub) openEditor(sub, false); return; }
    var add = e.target.closest ? e.target.closest("[data-add]") : null;
    if (add) { openEditor(blankSub(add.getAttribute("data-add")), true); return; }
    if (e.target.id === "seedBtn") { publishSeed(e.target); return; }
  });
  view.addEventListener("change", function (e) {
    if (e.target.id === "editToggle") { STATE.editMode = e.target.checked; route(); }
  });
  authEl.addEventListener("click", function (e) {
    if (e.target.id === "signoutBtn") signOut();
    if (e.target.id === "signinBtn") showGate();
  });

  function findSub(id) {
    for (var i = 0; i < CAT.categories.length; i++) { var s = CAT.categories[i].subs.filter(function (x) { return x._id === id; })[0]; if (s) return s; }
    return null;
  }
  function blankSub(catId) {
    var c = CAT.categories.filter(function (x) { return x.id === catId; })[0];
    return { _id: null, name: "", vendor: "", tier: "Preferred", contractNo: "", effective: "", expires: "", terms: "", rates: [], sort: 999,
      catId: c ? c.id : "", catName: c ? c.name : "", catIcon: c ? c.icon : "📦", catBlurb: c ? c.blurb : "", catSort: c ? c.sort : 0 };
  }
  async function publishSeed(btn) {
    if (!confirm("Publish the bundled seed catalog to the database? (Only do this on an empty catalog.)")) return;
    btn.disabled = true; btn.textContent = "Publishing…";
    try {
      var rows = [];
      SEED.categories.forEach(function (c, ci) {
        (c.subs || []).forEach(function (s, si) {
          rows.push({ category_id: c.id, category_name: c.name, category_icon: c.icon || "📦", category_blurb: c.blurb || "", category_sort: ci,
            subcategory: s.name, vendor: s.vendor || "", tier: s.tier || "Preferred", contract_no: s.contractNo || "",
            effective_date: s.effective || "", expires_date: s.expires || "", terms: s.terms || "",
            rates: (s.rates || []).map(function (r) { return { item: r.item, uom: r.uom || "", ent: r.ent, list: r.list == null ? null : r.list, note: r.note || "" }; }), sort: si });
        });
      });
      var res = await sb().from("enterprise_contracts").insert(rows);
      if (res.error) throw res.error;
      await reload(); route();
    } catch (err) { alert("Publish failed: " + (err.message || err)); btn.disabled = false; btn.textContent = "⬆ Publish seed to database"; }
  }

  /* ------------------------------ boot ------------------------------ */
  var searchTimer = null;
  if (searchEl) searchEl.addEventListener("input", function () { clearTimeout(searchTimer); searchTimer = setTimeout(route, 140); });
  window.addEventListener("hashchange", function () { if (searchEl && searchEl.value) searchEl.value = ""; route(); });

  (async function boot() {
    var c = sb();
    if (!c) { CAT = SEED; renderAuthArea(); route(); return; } // no Supabase lib → public seed mode
    try {
      var s = await c.auth.getSession();
      if (s.data && s.data.session) { await onAuthed(s.data.session); return; }
    } catch (_) { /* fall through to gate */ }
    renderAuthArea();
    showGate();
  })();
})();

/* Flonce Manager app — interface only. Data comes live from the Manager Apps Script (URL + personal key typed in
 * ⚙️ on each phone, never in this repo). The last answer is kept on the phone so the app opens instantly offline. */
(function () {
  'use strict';
  var VERSION = '1.7.0';
  var F = window.Fmt, esc = F.esc;
  var WRITES = ['expense', 'receive', 'invoice', 'cost'];
  var LS = { cfg: 'fm_cfg', snap: 'fm_snap', pin: 'fm_pin', forms: 'fm_forms', outbox: 'fm_outbox', sent: 'fm_sent' };
  var state = { tab: 'home', period: 'today', q: '', product: '', loading: false, error: '', unlocked: false, user: '', form: '', ef: null, rf: null, formErr: [], busy: false,
    cq: '', cbusy: false, cres: null, cerr: '', anim: true, lastTab: '', sel: -1 };   // client lookup: kept in memory only, never saved on the phone
  var cfg = load(LS.cfg) || { url: '', key: '', demo: false };
  var snap = load(LS.snap);
  var forms = load(LS.forms);
  function outbox() { return load(LS.outbox) || []; }
  function setOutbox(list) { save(LS.outbox, list); }

  function load(k) { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) { return null; } }
  function save(k, v) { localStorage.setItem(k, JSON.stringify(v)); }
  function $(id) { return document.getElementById(id); }
  function toast(msg) { var t = $('toast'); t.textContent = msg; t.className = 'show'; clearTimeout(toast.t); toast.t = setTimeout(function () { t.className = ''; }, 2600); }
  async function sha(s) {
    var b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('fm:' + s));
    return Array.from(new Uint8Array(b)).map(function (x) { return x.toString(16).padStart(2, '0'); }).join('');
  }

  /* ───────── API ───────── */
  async function api(body) {
    if (cfg.demo) {
      var r = await fetch('demo.json', { cache: 'no-store' });
      var d = await r.json();
      d.at = new Date().toISOString();
      if (body.action === 'ping') return { ok: true, user: 'Démo' };
      if (body.action === 'forms') return { ok: true, user: 'Démo', data: d.demoForms };
      if (WRITES.indexOf(body.action) >= 0) return { ok: true, message: 'Démo: rien n\'est écrit ✔' };
      if (body.action === 'customer') return String(body.q || '').replace(/\D/g, '').length >= 9 || /^LG\d+$/i.test(body.q || '') ? { ok: true, data: d.demoCustomer } : { ok: false, error: 'Numéro incomplet (9 chiffres au moins)' };
      return { ok: true, user: 'Démo', data: d };
    }
    if (!cfg.url || !cfg.key) throw new Error('Réglages: collez l\'URL et votre clé.');
    body.key = cfg.key;
    var res = await fetch(cfg.url, { method: 'POST', body: JSON.stringify(body), redirect: 'follow' });
    var j = await res.json();
    if (WRITES.indexOf(body.action) >= 0 || body.action === 'customer') return j;   // the caller reads ok / errors
    if (!j.ok) throw new Error(j.error === 'cle invalide' ? 'Clé refusée (révoquée ou mal copiée).' : (j.error || 'Erreur'));
    return j;
  }
  async function refresh(fresh) {
    if (state.loading) return;
    var first = !snap;
    state.loading = true; state.error = ''; renderTop();
    try {
      var j = await api({ action: 'snapshot', fresh: !!fresh });
      snap = j.data; state.user = j.user; save(LS.snap, snap); state.anim = first || !!fresh;   // background refreshes do not replay the animation
    } catch (e) {
      state.error = navigator.onLine === false ? 'Hors ligne — dernières données affichées.' : (e.message || String(e));
    }
    state.loading = false; render();
  }

  function uid() { return (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(16) + Math.random().toString(16).slice(2)).replace(/[^a-z0-9-]/gi, '').slice(0, 36); }
  async function loadForms(fresh) {
    try { var j = await api({ action: 'forms', fresh: !!fresh }); forms = j.data; save(LS.forms, forms); }
    catch (e) { if (!forms) toast('⚠ Listes indisponibles: ' + e.message); }
    if (state.form) render();
  }
  // send one queued write. -> 'ok' | 'invalid' (server refused: kept with its errors) | 'offline' (kept, retried later)
  async function sendOne(item) {
    var j;
    try { j = await api({ action: item.action, opId: item.opId, form: item.form }); }
    catch (e) { return 'offline'; }
    var list = outbox();
    if (j.ok) {
      setOutbox(list.filter(function (x) { return x.opId !== item.opId; }));
      var sent = load(LS.sent) || [];
      sent.unshift({ label: item.label, at: new Date().toISOString(), msg: j.message || '' });
      save(LS.sent, sent.slice(0, 20));
      toast(j.message || 'Enregistré ✔');
      return 'ok';
    }
    if (j.retry) return 'offline';
    list.forEach(function (x) { if (x.opId === item.opId) x.errors = j.errors || [j.error || 'Erreur']; });
    setOutbox(list);
    return 'invalid';
  }
  var flushing = false;
  async function flush() {
    if (flushing) return;
    flushing = true;
    var sentAny = false;
    try {
      var items = outbox().filter(function (x) { return !x.errors; });
      for (var i = 0; i < items.length; i++) {
        var r = await sendOne(items[i]);
        if (r === 'offline') break;
        if (r === 'ok') sentAny = true;
      }
    } finally { flushing = false; }
    if (sentAny) refresh(true); else render();
  }
  // a new write from a form: queue it, try to send now; a refusal comes back into the form
  async function submit(action, form, label) {
    var item = { opId: uid(), action: action, form: form, label: label, at: new Date().toISOString() };
    setOutbox(outbox().concat([item]));
    state.busy = true; render();
    var r = await sendOne(item);
    state.busy = false;
    if (r === 'invalid') {
      var bad = outbox().filter(function (x) { return x.opId === item.opId; })[0];
      state.formErr = bad ? bad.errors : ['Erreur'];
      if (!state.form) toast('⚠ ' + state.formErr.join(' · '));
      setOutbox(outbox().filter(function (x) { return x.opId !== item.opId; }));
      render(); return;
    }
    if (r === 'offline') toast('📴 Hors ligne: gardé, envoyé dès que la connexion revient');
    if (state.form) { state.form = ''; state.ef = null; state.rf = null; state.formErr = []; }
    if (r === 'ok') refresh(true); else render();
    window.scrollTo(0, 0);
  }

  /* ───────── shell ───────── */
  var TABS = [['home', '🏠', 'Aujourd\'hui'], ['money', '💰', 'Argent'], ['stock', '📦', 'Stock'], ['delivery', '🚚', 'Livraison'], ['settings', '⚙️', 'Réglages']];
  function renderTop() {
    var st = state.loading ? '<span class="spin">↻</span>' : state.error ? '<span class="bad">⚠</span>' : snap ? '✔ ' + esc(F.when(snap.at)) : '';
    var lb = $('loadbar'); if (lb) lb.className = state.loading ? 'on' : '';
    $('top').innerHTML = '<div class="brand">Flonce<span class="dot"></span> <small>Manager</small></div><div class="st">' + st + '</div>' +
      '<button class="icon" id="btnClient" title="Client" aria-label="Chercher un client">👤</button>' +
      '<button class="icon" id="btnRefresh" title="Actualiser" aria-label="Actualiser">↻</button>';
    $('btnRefresh').onclick = function () { refresh(true); };
    $('btnClient').onclick = function () { state.form = ''; state.tab = 'client'; render(); window.scrollTo(0, 0); var i = $('cq'); if (i && !state.cres) i.focus(); };
  }
  function renderNav() {
    $('nav').innerHTML = TABS.map(function (t) {
      return '<button data-tab="' + t[0] + '" class="' + (state.tab === t[0] ? 'on' : '') + '"><span>' + t[1] + '</span>' + t[2] + '</button>';
    }).join('');
    $('nav').querySelectorAll('button').forEach(function (b) { b.onclick = function () { buzz(); state.tab = b.dataset.tab; render(); window.scrollTo(0, 0); }; });
  }
  function render() {
    renderTop(); renderNav();
    var h = '';
    if (state.error) h += '<div class="banner">' + esc(state.error) + '</div>';
    var ob = outbox();
    if (ob.length && !state.form) h += '<button class="banner obx" data-go="settings">⏳ ' + ob.length + ' opération(s) en attente' + (ob.some(function (x) { return x.errors; }) ? ' · ⚠ à corriger' : '') + '</button>';
    if (state.form === 'expense') h += expenseHtml();
    else if (state.form === 'receive') h += receiveHtml();
    else if (state.tab === 'settings') h += settingsHtml();
    else if (state.tab === 'client') h += clientHtml();
    else if (!snap && state.loading) h += skeleton();
    else if (!snap) h += '<div class="empty">' + (cfg.url || cfg.demo ? 'Pas encore de données. Touchez ↻ ou tirez vers le bas.' : 'Bienvenue 👋<br>Allez dans ⚙️ Réglages pour coller l\'URL et votre clé.') + '</div>';
    else h += ({ home: homeHtml, money: moneyHtml, stock: stockHtml, delivery: deliveryHtml }[state.tab])();
    var m = $('main'), screen = state.form || state.tab;
    if (screen !== state.lastTab) { state.lastTab = screen; state.anim = true; }
    m.innerHTML = h;
    if (state.anim && !reduced) { m.classList.remove('enter'); void m.offsetWidth; m.classList.add('enter'); countUp(m); }
    state.anim = false;
    bind();
  }

  /* ───────── helpers ───────── */
  // raw = [kind, number] lets the value count up; extra = HTML under the sub line (sparkline)
  function card(label, value, sub, cls, raw, extra) {
    var data = raw && typeof raw[1] === 'number' && isFinite(raw[1]) ? ' data-k="' + raw[0] + '" data-v="' + raw[1] + '"' : '';
    return '<div class="card ' + (cls || '') + '"><div class="lbl">' + label + '</div><div class="val"' + data + '>' + value + '</div>' + (sub ? '<div class="sub">' + sub + '</div>' : '') + (extra || '') + '</div>';
  }
  var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  function buzz() { try { if (navigator.vibrate) navigator.vibrate(8); } catch (e) { } }
  // numbers roll up from 0 (0.7 s, ease-out) on a new screen / new data / period change
  function countUp(root) {
    var els = root.querySelectorAll('.val[data-v]');
    if (!els.length) return;
    var t0 = performance.now(), D = 700;
    function step(t) {
      var p = Math.min(1, (t - t0) / D), e = 1 - Math.pow(1 - p, 3);
      els.forEach(function (el) {
        var v = parseFloat(el.dataset.v), k = el.dataset.k;
        el.textContent = F.value(k, p < 1 ? (k === 'pct' || k === 'x' ? v * e : Math.round(v * e)) : v);
      });
      if (p < 1) requestAnimationFrame(step);
    }
    requestAnimationFrame(step);
  }
  function skeleton() {
    var c = '<div class="grid">' + '<div class="sk c"></div>'.repeat(4) + '</div>';
    return '<section><div class="sk l"></div>' + c + '</section><section><div class="sk l"></div>' + c + '</section>';
  }
  // tiny line of the last n values (no axis), inside a KPI card
  function spark(vals) {
    if (!vals || vals.length < 2) return '';
    var max = Math.max.apply(null, vals), min = Math.min.apply(null, vals), W = 100, H = 26, r = max - min || 1;
    var pts = vals.map(function (v, i) { return (i * W / (vals.length - 1)).toFixed(1) + ',' + (H - 2 - (v - min) / r * (H - 4)).toFixed(1); });
    return '<svg class="spark" viewBox="0 0 100 26" preserveAspectRatio="none"><path d="M' + pts.join(' L') + '" vector-effect="non-scaling-stroke"/></svg>';
  }
  // 30-day chart: bars = orders (light) with delivered inside (accent), line = delivered revenue. Tap / slide = the day's figures.
  function trendHtml(se) {
    if (!se || !se.days || !se.days.length) return '';
    var n = se.days.length, W = 300, H = 130, bw = W / n, maxO = Math.max(1, Math.max.apply(null, se.orders)), maxR = Math.max(1, Math.max.apply(null, se.revenue));
    var g = '';
    for (var i = 0; i < n; i++) {
      var x = i * bw + bw * .15, w = bw * .7, ho = se.orders[i] / maxO * (H - 14), hd = Math.min(se.delivered[i] / maxO * (H - 14), ho || se.delivered[i] / maxO * (H - 14));
      g += '<g data-i="' + i + '"' + (i === state.sel ? ' class="sel"' : '') + '><rect class="b col" x="' + x.toFixed(1) + '" y="' + (H - ho).toFixed(1) + '" width="' + w.toFixed(1) + '" height="' + ho.toFixed(1) + '" rx="2" style="animation-delay:' + (i * 12) + 'ms"/>' +
        '<rect class="d col" x="' + x.toFixed(1) + '" y="' + (H - hd).toFixed(1) + '" width="' + w.toFixed(1) + '" height="' + hd.toFixed(1) + '" rx="2" style="animation-delay:' + (i * 12 + 80) + 'ms"/></g>';
    }
    var avg = se.revenue.map(function (v, i) { var a = se.revenue.slice(Math.max(0, i - 2), i + 1); return a.reduce(function (t, x) { return t + x; }, 0) / a.length; });
    maxR = Math.max(1, Math.max.apply(null, avg));
    var line = avg.map(function (v, i) { return ((i + .5) * bw).toFixed(1) + ',' + (H - 4 - v / maxR * (H - 18)).toFixed(1); }).join(' L');
    var axis = '<text class="axis" x="0" y="' + (H + 12) + '">' + F.day(se.days[0]) + '</text><text class="axis" x="' + (W / 2) + '" y="' + (H + 12) + '" text-anchor="middle">' + F.day(se.days[Math.floor(n / 2)]) + '</text>' +
      '<text class="axis" x="' + W + '" y="' + (H + 12) + '" text-anchor="end">' + F.day(se.days[n - 1]) + '</text>';
    var tot = function (a) { return a.reduce(function (s, v) { return s + v; }, 0); };
    return section('📈 30 derniers jours', '<div class="legend"><span><i style="background:var(--chip)"></i>Commandes</span><span><i style="background:var(--acc)"></i>Livrées</span>' +
      '<span><i style="background:var(--info)"></i>CA livré (moy. 3 j)</span></div><div class="chart"><svg id="trend" viewBox="0 0 ' + W + ' ' + (H + 14) + '" preserveAspectRatio="none">' + g +
      '<path class="ln" d="M' + line + '"/>' + axis + '</svg></div><div class="readout" id="readout">' + readout(se, state.sel) + '</div>' +
      '<p class="muted small">30 jours: ' + F.int(tot(se.orders)) + ' commandes · ' + F.int(tot(se.delivered)) + ' livrées · ' + F.money(tot(se.revenue)) + '</p>');
  }
  function readout(se, i) {
    if (i < 0 || i >= se.days.length) return '<span class="muted">Touchez une barre pour voir le jour</span>';
    return F.day(se.days[i]) + ' · ' + F.int(se.orders[i]) + ' commandes · ' + F.int(se.delivered[i]) + ' livrées · ' + F.money(se.revenue[i]);
  }
  function bindTrend() {
    var svg = $('trend'); if (!svg || !snap.series) return;
    var pick = function (ev) {
      var t = ev.touches ? ev.touches[0] : ev, r = svg.getBoundingClientRect(), n = snap.series.days.length;
      var i = Math.max(0, Math.min(n - 1, Math.floor((t.clientX - r.left) / r.width * n)));
      if (i === state.sel) return;
      state.sel = i; buzz();
      svg.querySelectorAll('g[data-i]').forEach(function (g) { g.classList.toggle('sel', +g.dataset.i === i); });
      $('readout').innerHTML = readout(snap.series, i);
    };
    svg.addEventListener('click', pick); svg.addEventListener('touchmove', pick, { passive: true }); svg.addEventListener('touchstart', pick, { passive: true });
  }
  function chips(list) {
    if (!list || !list.length) return '<p class="muted">—</p>';
    return '<div class="chips">' + list.map(function (x) { return '<span class="chip">' + esc(x.label) + ' <b>' + x.count + '</b></span>'; }).join('') + '</div>';
  }
  function bars(list) {
    if (!list || !list.length) return '<p class="muted">—</p>';
    var max = Math.max.apply(null, list.map(function (x) { return x.count; }));
    return '<div class="bars">' + list.map(function (x) {
      return '<div class="bar"><span class="bl">' + esc(x.label) + '</span><span class="bt"><i style="width:' + Math.max(4, Math.round(x.count / max * 100)) + '%"></i></span><b>' + x.count + '</b></div>';
    }).join('') + '</div>';
  }
  function parcels(list, more) {
    if (!list || !list.length) return '<p class="muted">Aucun ✔</p>';
    return '<div class="list">' + list.map(function (p) {
      return '<div class="row"><div>' + (p.code ? '<button class="link" data-client="' + esc(p.code) + '">' + esc(p.code) + '</button>' : '<b>—</b>') + ' · ' + esc(p.product) + (p.size ? ' ' + esc(p.size) : '') + (p.color ? ' ' + esc(p.color) : '') +
        '<div class="muted">' + esc(p.city) + ' · ' + esc(p.statut) + '</div></div><div class="days ' + (p.days > 7 ? 'bad' : '') + '">' + (p.days === null ? '' : p.days + ' j') + '</div></div>';
    }).join('') + (more > list.length ? '<p class="muted center">+ ' + (more - list.length) + ' autres dans la feuille</p>' : '') + '</div>';
  }
  function section(title, body, extra) { return '<section><h2>' + title + (extra || '') + '</h2>' + body + '</section>'; }

  /* ───────── 🏠 Aujourd'hui ───────── */
  var KPI_MAIN = [
    ['orders', 'Commandes', 'int', true], ['confRate', 'Taux confirmation', 'pct', true], ['delivered', 'Livrées', 'int', true],
    ['delRate', 'Taux livraison', 'pct', true], ['revenue', 'CA livré', 'mad', true], ['net', 'Bénéfice net', 'mad', true],
    ['ads', 'Pub (FB Ads)', 'mad', null], ['cpd', 'Pub / livrée', 'mad', false], ['roas', 'ROAS', 'x', true], ['retRate', 'Taux retour', 'pct', false]
  ];
  var KPI_MORE = [
    ['gross', 'Bénéfice brut', 'mad', true], ['cogs', 'Coût marchandise', 'mad', null], ['ship', 'Livraison (estim.)', 'mad', null],
    ['other', 'Autres dépenses', 'mad', null], ['aov', 'Panier moyen', 'mad', true], ['margin', 'Marge nette', 'pct', true],
    ['failed', 'Retours / refus', 'int', false], ['collected', 'COD encaissé', 'mad', true]
  ];
  var SPARK = { orders: 'orders', delivered: 'delivered', revenue: 'revenue' };   // KPI -> series used for its sparkline
  function kpiCards(defs, k) {
    return '<div class="grid">' + defs.map(function (d) {
      var dl = F.delta(d[2], k.cur[d[0]], k.prev[d[0]], d[3]);
      var se = snap.series, sp = se && SPARK[d[0]] ? spark(se[SPARK[d[0]]].slice(state.period === 'month' ? 0 : -14)) : '';
      return card(d[1], F.value(d[2], k.cur[d[0]]), dl.text ? '<span class="' + dl.cls + '">' + dl.text + '</span> vs avant' : '', d[0] === 'net' ? (k.cur.net < 0 ? 'neg' : 'pos') : '', [d[2], k.cur[d[0]]], sp);
    }).join('') + '</div>';
  }
  function homeHtml() {
    var t = snap.today, d = snap.delivery, s = snap.stock, k = snap.kpis[state.period];
    var alerts = [];
    if (d.horsZoneCount) alerts.push(['bad', '🔴 ' + d.horsZoneCount + ' Hors-zone — appeler LIVCASH', 'delivery']);
    if (d.stuckCount) alerts.push(['warn', '🟠 ' + d.stuckCount + ' colis bloqués > ' + d.lateDays + ' j', 'delivery']);
    var att = (t.reconf || []).filter(function (x) { return /attente stock/i.test(x.label); })[0];
    if (att) alerts.push(['warn', '📦 ' + att.count + ' en Attente stock (Reconfirmation)', 'stock']);
    var short = s.variants.filter(function (v) { return v.w > v.a; }).length;
    if (short) alerts.push(['bad', '📦 ' + short + ' variantes: commandes > stock', 'stock']);
    if (snap.claims && snap.claims.notContacted) alerts.push(['warn', '⏳ ' + snap.claims.notContacted + ' réclamation(s) LIVCASH pas encore contactée(s)', 'delivery']);
    if (snap.exchanges && snap.exchanges.late) alerts.push(['warn', '🔄 ' + snap.exchanges.late + ' échange(s) ouverts > ' + snap.exchanges.lateDays + ' j', 'delivery']);
    var pr = snap.products;
    if (pr && pr.noCostCount) alerts.push(['info', '💲 ' + pr.noCostCount + ' produit(s) livrés sans coût — bénéfice faux', '#nocost']);
    else if (k && k.cur.noCost) alerts.push(['info', 'ℹ️ ' + k.cur.noCost + ' livrées sans coût (Product Costs)', '']);
    var h = healthHtml(snap.health);
    if (alerts.length) h += '<div class="alerts">' + alerts.map(function (a) { return '<button class="alert ' + a[0] + '" data-go="' + a[2] + '">' + esc(a[1]) + '</button>'; }).join('') + '</div>';
    h += section('Aujourd\'hui', '<div class="grid">' +
      card('Nouvelles', F.int(t.newOrders), '', '', ['int', t.newOrders]) + card('Confirmées', F.int(t.confirmedToday), '', '', ['int', t.confirmedToday]) +
      card('À expédier', F.int(t.toShip), 'confirmées, pas envoyées', '', ['int', t.toShip]) + card('Envoyées', F.int(t.sentToday), '', '', ['int', t.sentToday]) +
      card('Livrées', F.int(t.deliveredToday), '', '', ['int', t.deliveredToday]) + card('CA livré', F.money(t.revenueToday), '', '', ['mad', t.revenueToday]) + '</div>' +
      '<h3>Confirmation des commandes du jour</h3>' + chips(t.confToday) +
      (t.reconf ? '<h3>Reconfirmation</h3>' + chips(t.reconf) : ''));
    h += trendHtml(snap.series);
    var seg = '<div class="seg">' + [['today', 'Jour'], ['week', '7 jours'], ['month', 'Mois']].map(function (p) {
      return '<button data-period="' + p[0] + '" class="' + (state.period === p[0] ? 'on' : '') + '">' + p[1] + '</button>';
    }).join('') + '</div>';
    h += section('Chiffres', seg + '<p class="muted small">' + F.day(k.from) + ' → ' + F.day(k.to) + ' · commandes par date de commande, livraisons et retours par date du statut</p>' + kpiCards(KPI_MAIN, k) +
      '<details><summary>Détails du bénéfice</summary>' + kpiCards(KPI_MORE, k) + '</details>');
    if (pr) h += topHtml(pr, k);
    return h;
  }

  function topHtml(pr, k) {
    var list = (pr.top && pr.top[state.period]) || [];
    var h = section('🏆 Top produits', '<p class="muted small">' + F.day(k.from) + ' → ' + F.day(k.to) + ' · par CA livré · touchez pour le stock</p>' +
      (list.length ? '<div class="list">' + list.map(function (x, i) {
        return '<button class="row" data-stock="' + esc(x.p) + '"><span><b class="rank">' + (i + 1) + '</b> ' + esc(x.p) +
          '<br><span class="muted">' + x.del + ' livrée(s)' + (x.fail ? ' · ' + x.fail + ' échec(s) · ' + F.pct(x.delRate) + ' livré' : '') + '</span></span>' +
          '<span class="right"><b>' + F.money(x.rev) + '</b><br>' + (x.gross === null ? '<span class="muted warn">marge ? (coût manquant)</span>' :
          '<span class="muted ' + (x.gross < 0 ? 'bad' : 'good') + '">marge ' + F.money(x.gross) + '</span>') + '</span></button>';
      }).join('') + '</div>' : '<p class="muted">Aucune livraison sur la période.</p>'));
    if (pr.noCostCount) h += '<section id="nocost"><h2>💲 Livrés sans coût (' + pr.noCostCount + ')</h2><p class="muted small">Sans coût d’achat, le bénéfice est surestimé. Ajoutez le coût dans Product Costs (ou 💲 Coûts à confirmer).</p><div class="list">' +
      pr.noCost.map(function (x) {
        return '<div class="row"><span>' + esc(x.p) + '<br><span class="muted">' + x.del + ' livrée(s) au total' + (x.month ? ' · ' + x.month + ' ce mois' : '') + '</span></span><b>' + F.money(x.rev) + '</b></div>';
      }).join('') + (pr.noCostCount > pr.noCost.length ? '<p class="muted">… et ' + (pr.noCostCount - pr.noCost.length) + ' autres</p>' : '') + '</div></section>';
    return h;
  }

  // one line when all is fine; the problems (sync late / OFF, import stuck, errors) as a block otherwise
  function healthHtml(hl) {
    if (!hl || !hl.items) return '';
    var ICON = { ok: '🟢', warn: '🟠', bad: '🔴' };
    if (hl.level === 'ok') return '<div class="health ok"><span class="pulse"></span>Système OK · ' + esc(hl.items.map(function (i) { return i.text; }).join(' · ')) + '</div>';
    return '<div class="health ' + hl.level + '">' + hl.items.filter(function (i) { return i.level !== 'ok'; }).map(function (i) {
      return '<div>' + ICON[i.level] + ' ' + esc(i.text) + '</div>';
    }).join('') + hl.items.filter(function (i) { return i.level === 'ok'; }).map(function (i) { return '<div class="muted">🟢 ' + esc(i.text) + '</div>'; }).join('') + '</div>';
  }

  /* ───────── 👤 Client ───────── */
  var STATUS_CLS = { VIP: 'good', Returning: 'info', 'One-Time': '', New: 'muted' };
  function clientHtml() {
    var h = '<section class="form"><h2>👤 Chercher un client</h2><form id="cform" class="crow"><input id="cq" type="search" inputmode="text" autocomplete="off" placeholder="06… ou code LG…" value="' + esc(state.cq) + '">' +
      '<button class="primary" type="submit"' + (state.cbusy ? ' disabled' : '') + '>' + (state.cbusy ? '<span class="spin">↻</span>' : 'Chercher') + '</button></form>' +
      '<p class="muted small">Numéro (n\'importe quel format) ou code commande. Les 90 derniers jours en détail, le total depuis la Customer Database.</p></section>';
    if (state.cerr) h += '<div class="banner errs">' + esc(state.cerr) + '</div>';
    var c = state.cres;
    if (!c) return h;
    var r = c.recent;
    h += '<section><h2><span>' + esc(c.name || 'Client') + '</span><span class="chip ' + (STATUS_CLS[c.status] || '') + '">' + esc(c.status) + '</span></h2>' +
      '<div class="crow2"><a class="call" href="tel:' + esc(c.phone) + '">📞 ' + esc(c.phone) + '</a>' + (c.city ? '<span class="muted">' + esc(c.city) + '</span>' : '') + '</div>' +
      '<div class="grid">' + card('Commandes', F.int(c.all.orders), 'depuis le début') + card('Livrées', F.int(c.all.delivered), 'depuis le début', c.all.delivered ? 'pos' : '') +
      card('Échecs (90 j)', F.int(r.failed), r.failed ? 'retours / refus' : '', r.failed ? 'neg' : '') + card('En cours', F.int(r.open), 'à envoyer ou en livraison') +
      card('Annulées (90 j)', F.int(r.cancelled)) + card('CA livré (90 j)', F.money(r.revenue)) + '</div></section>';
    h += section('Commandes (90 j)', c.list.length ? '<div class="list">' + c.list.map(function (o) {
      var st = o.statut || (o.conf === 'Confirmed' ? 'À envoyer' : o.conf || 'À confirmer');
      var cls = o.statut === 'Delivered' ? 'good' : /Retour|Refus|Annul|Pending/.test(o.statut) || o.conf === 'Cancelled' ? 'bad' : 'warn';
      return '<div class="row"><div><b>' + esc(o.product) + '</b>' + (o.size ? ' ' + esc(o.size) : '') + (o.color ? ' ' + esc(o.color) : '') +
        '<div class="muted">' + F.day(o.date) + (o.code ? ' · ' + esc(o.code) : '') + (o.change ? ' · ' + esc(o.change) : '') + '</div></div>' +
        '<div class="right"><b>' + F.money(o.price) + '</b><br><span class="small ' + cls + '">' + esc(st) + (o.days !== null && o.days !== undefined ? ' · ' + o.days + ' j' : '') + '</span></div></div>';
    }).join('') + '</div>' : '<p class="muted">Aucune commande sur 90 jours.</p>');
    return h;
  }
  async function lookup(q) {
    q = String(q || '').trim();
    state.cq = q; state.cerr = ''; state.cres = null;
    if (!q) { render(); return; }
    state.cbusy = true; render();
    try {
      var j = await api({ action: 'customer', q: q });
      if (j.ok) state.cres = j.data; else state.cerr = j.error || 'Erreur';
    } catch (e) { state.cerr = navigator.onLine === false ? 'Hors ligne — la recherche client a besoin d\'internet.' : (e.message || String(e)); }
    state.cbusy = false; render();
  }

  /* ───────── 💰 Argent ───────── */
  function moneyHtml() {
    var m = snap.money, sn = m.snap || {};
    var h = '<button class="primary wide" id="newExpense">＋ Dépense / Revenu / Transfert</button>' + section('Comptes', '<div class="total"><span class="val" data-k="mad" data-v="' + m.total + '">' + F.money(m.total) + '</span></div>' + '<div class="list">' + m.accounts.map(function (a) {
      return '<div class="row"><div>' + esc(a.name) + '</div><b class="' + (a.balance < 0 ? 'bad' : '') + '">' + F.money(a.balance) + '</b></div>';
    }).join('') + '</div>');
    h += section('À recevoir / à payer', '<div class="grid">' +
      card('COD chez LIVCASH', F.money(sn.codLiv), 'livré, pas encore facturé') +
      card('Payé par LIVCASH', F.money(sn.invRecv), 'pas encore ✔ reçu') +
      card('Dette fournisseurs', F.money(sn.supDebt)) + card('Stock (au coût)', F.money(sn.stockVal)) + '</div>' +
      (m.suppliers.length ? '<h3>Par fournisseur</h3><div class="list">' + m.suppliers.map(function (s) {
        return '<div class="row"><div>' + esc(s.name) + '</div><b>' + F.money(s.owed) + '</b></div>';
      }).join('') + '</div>' : ''));
    var pend = {};
    outbox().forEach(function (x) { if (x.action === 'invoice') pend['i:' + x.form.ref] = 1; if (x.action === 'cost') pend['c:' + x.form.id] = 1; });
    var accs = m.accounts.map(function (a) { return a.name; });
    if (m.invoices && m.invoicesCount) h += section('🧾 LIVCASH a payé — à recevoir', '<p class="muted small">' + m.invoicesCount + ' facture(s) · ' + F.money(m.invoicesTotal) + '. Touchez ✔ quand l\'argent est arrivé.</p><div class="list">' +
      m.invoices.map(function (x) {
        var acc = x.account || 'Cash';
        return '<div class="row inv"><div><b>' + esc(x.ref) + '</b> · ' + F.money(x.total) + '<div class="muted">payée ' + F.day(x.paid) + ' · ' + x.parcels + ' colis</div></div>' +
          (pend['i:' + x.ref] ? '<span class="muted">⏳</span>' : '<div class="act"><select data-invacc="' + esc(x.ref) + '">' + opts(accs.indexOf(acc) >= 0 ? accs : accs.concat([acc]), acc) + '</select>' +
          '<button class="ok" data-inv="' + esc(x.ref) + '" data-total="' + x.total + '">✔ Reçu</button></div>') + '</div>';
      }).join('') + '</div>');
    if (m.costs && m.costsCount) h += section('💲 Coûts d\'achat à confirmer (' + m.costsCount + ')', '<p class="muted small">Prix d\'achat unitaire → sert au bénéfice. OK = copié dans Product Costs.</p><div class="list">' +
      m.costs.map(function (x) {
        return '<div class="row inv"><div><b>' + esc(x.product) + '</b> ' + esc(x.size) + ' ' + esc(x.color) + '<div class="muted">' + F.day(x.date) + ' · ' + x.qty + ' pcs' + (x.supplier ? ' · ' + esc(x.supplier) : '') + '</div></div>' +
          (pend['c:' + x.id] ? '<span class="muted">⏳</span>' : '<div class="act"><input class="unit" inputmode="decimal" data-unit="' + esc(x.id) + '" value="' + (x.unit > 0 ? x.unit : '') + '" placeholder="DH"><button class="ok" data-cost="' + esc(x.id) + '">OK</button></div>') + '</div>';
      }).join('') + '</div>');
    h += section('Dernières opérations', m.last.length ? '<div class="list">' + m.last.map(function (x) {
      var sign = x.type === 'Income' ? '+' : x.type === 'Expense' ? '−' : '⇄';
      return '<div class="row"><div>' + esc(x.category) + '<div class="muted">' + F.day(x.date) + ' · ' + esc(x.account) + (x.to ? ' → ' + esc(x.to) : '') + (x.note ? ' · ' + esc(x.note) : '') + '</div></div>' +
        '<b class="' + (x.type === 'Income' ? 'good' : x.type === 'Expense' ? 'bad' : '') + '">' + sign + ' ' + F.money(x.amount) + '</b></div>';
    }).join('') + '</div>' : '<p class="muted">—</p>');
    return h;
  }

  /* ───────── 📦 Stock ───────── */
  function stockHtml() {
    var s = snap.stock, h = '<button class="primary wide" id="newReceive">📥 Réception de stock / correction</button>';
    h += '<div class="grid">' + card('Pièces dispo', F.int(s.totals.units)) + card('Variantes à 0', F.int(s.totals.zero), 'sur ' + s.totals.variants) + '</div>';
    h += '<div class="search"><input id="q" type="search" placeholder="🔍 Chercher un produit, une couleur…" value="' + esc(state.q) + '"></div>';
    if (state.product) {
      var vs = s.variants.filter(function (v) { return v.p === state.product; }), g = F.grid(vs);
      h += section(esc(state.product), '<div class="tablewrap"><table class="sgrid"><tr><th></th>' + g.sizes.map(function (z) { return '<th>' + esc(z || '—') + '</th>'; }).join('') + '</tr>' +
        g.colors.map(function (c) {
          return '<tr><th>' + esc(c || '—') + '</th>' + g.sizes.map(function (z) {
            var v = g.cell(z, c);
            if (!v) return '<td class="na">·</td>';
            return '<td class="' + (v.a <= 0 ? 'zero' : v.a <= 2 ? 'low' : '') + '">' + v.a + (v.w ? '<small>⏳' + v.w + '</small>' : '') + '</td>';
          }).join('') + '</tr>';
        }).join('') + '</table></div><p class="muted small">⏳ = commandes confirmées qui attendent cette variante</p>',
        ' <button class="link" id="backList">✕</button>');
    } else if (state.q) {
      var prods = {};
      s.variants.forEach(function (v) { if (F.matches(v.p + ' ' + v.s + ' ' + v.c, state.q)) { prods[v.p] = prods[v.p] || { a: 0, n: 0 }; prods[v.p].a += Math.max(v.a, 0); prods[v.p].n++; } });
      var names = Object.keys(prods).sort();
      h += section('Résultats', names.length ? '<div class="list">' + names.map(function (p) {
        return '<button class="row" data-prod="' + esc(p) + '"><div>' + esc(p) + '<div class="muted">' + prods[p].n + ' variantes</div></div><b>' + prods[p].a + '</b></button>';
      }).join('') + '</div>' : '<p class="muted">Aucun produit.</p>');
    } else {
      h += section('À réapprovisionner (' + s.restockCount + ')', s.restock.length ? '<div class="list">' + s.restock.map(function (v) {
        return '<button class="row" data-prod="' + esc(v.p) + '"><div>' + esc(v.p) + ' <span class="muted">' + esc(v.s) + ' · ' + esc(v.c) + '</span>' +
          (v.w ? '<div class="bad small">⏳ ' + v.w + ' commande(s) en attente</div>' : '') + '</div><b class="' + (v.a <= 0 ? 'bad' : 'warn') + '">' + v.a + '</b></button>';
      }).join('') + '</div>' : '<p class="muted">Rien à signaler ✔</p>');
    }
    return h;
  }

  /* ───────── 🚚 Livraison ───────── */
  function deliveryHtml() {
    var d = snap.delivery, h = '';
    h += '<div class="grid">' + card('En livraison', F.int(d.inDelivery)) + card('Hors-zone', F.int(d.horsZoneCount), '', d.horsZoneCount ? 'neg' : '') +
      card('Bloqués > ' + d.lateDays + ' j', F.int(d.stuckCount), '', d.stuckCount ? 'warnc' : '') + card('Retours en attente', F.int(d.pendingReturn)) + '</div>';
    h += section('Par statut', bars(d.byStatut));
    h += section('🔴 Hors-zone', parcels(d.horsZone, d.horsZoneCount));
    h += section('🟠 Bloqués > ' + d.lateDays + ' jours', parcels(d.stuck, d.stuckCount));
    h += section('↩️ Retours pas encore revenus', chips(d.pendingByStatut) + parcels(d.pendingList, d.pendingReturn));
    var ex = snap.exchanges, cl = snap.claims;
    if (ex) h += section('🔄 Échanges en cours (' + ex.count + ')', chips(ex.byStep.map(function (x) { return { label: x.label, count: x.count }; })) +
      (ex.late ? '<p class="small warn">' + ex.late + ' échange(s) ouverts depuis plus de ' + ex.lateDays + ' jours</p>' : '') +
      (ex.list.length ? '<div class="list">' + ex.list.map(function (x) {
        return '<div class="row"><div>' + (x.code ? '<button class="link" data-client="' + esc(x.code) + '">' + esc(x.code) + '</button> · ' : '') + esc(x.product) +
          (x.size ? ' ' + esc(x.size) : '') + (x.color ? ' ' + esc(x.color) : '') + '<div class="muted">' + esc(x.step) + (x.city ? ' · ' + esc(x.city) : '') + '</div></div>' +
          '<div class="days ' + (x.days > ex.lateDays ? 'bad' : '') + '">' + (x.days === null ? '' : x.days + ' j') + '</div></div>';
      }).join('') + (ex.count > ex.list.length ? '<p class="muted center">+ ' + (ex.count - ex.list.length) + ' autres</p>' : '') + '</div>' : '<p class="muted">Aucun échange ouvert ✔</p>'));
    else h += section('🔄 Échanges', chips(d.changes));
    if (cl) h += section('⏳ Réclamations LIVCASH (' + cl.count + ')', cl.count ?
      '<div class="grid">' + card('En attente', F.int(cl.count), F.money(cl.total) + ' en jeu', 'warnc') + card('Pas encore contactées', F.int(cl.notContacted), '', cl.notContacted ? 'neg' : '') + '</div>' +
      (cl.results.length > 1 ? '<h3>Résultats</h3>' + chips(cl.results) : '') +
      '<h3>Les plus anciennes</h3><div class="list">' + cl.list.map(function (x) {
        return '<div class="row"><div>' + (x.code ? '<button class="link" data-client="' + esc(x.code) + '">' + esc(x.code) + '</button> · ' : '') + esc(x.product) +
          '<div class="muted">' + esc(x.statut) + ' · ' + F.money(x.price) + (x.contacted ? ' · contactée ' + F.day(x.contacted) + (x.canal ? ' (' + esc(x.canal) + ')' : '') : ' · pas contactée') +
          (x.answer ? '<br>💬 ' + esc(x.answer) : '') + '</div></div><div class="days ' + (x.days > 30 ? 'bad' : '') + '">' + (x.days === null ? '' : x.days + ' j') + '</div></div>';
      }).join('') + (cl.count > cl.list.length ? '<p class="muted center">+ ' + (cl.count - cl.list.length) + ' autres dans la feuille</p>' : '') + '</div>' +
      '<p class="muted small">On note le contact et le résultat dans l\'onglet ⏳ Réclamations LIVCASH du fichier équipe.</p>' : '<p class="muted">Aucune réclamation en attente ✔</p>');
    return h;
  }

  /* ───────── ＋ forms ───────── */
  var TYPES = [['Dépense', 'Expense'], ['Revenu', 'Income'], ['Transfert', 'Transfer']];
  function today() { var d = new Date(), p = function (x) { return (x < 10 ? '0' : '') + x; }; return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()); }
  function opts(list, cur, empty) {
    return (empty !== undefined ? '<option value="">' + esc(empty) + '</option>' : '') + list.map(function (v) {
      return '<option value="' + esc(v) + '"' + (v === cur ? ' selected' : '') + '>' + esc(v) + '</option>';
    }).join('');
  }
  function formHead(title) {
    return '<div class="fhead"><h2>' + title + '</h2><button class="link" id="fClose">✕ Annuler</button></div>' +
      (state.formErr.length ? '<div class="banner errs">' + state.formErr.map(esc).join('<br>') + '</div>' : '');
  }
  function noForms() {
    return formHead('…') + '<div class="empty">' + (navigator.onLine === false ? 'Hors ligne: les listes n\'ont jamais été chargées.' : 'Chargement des listes…') + '</div>';
  }
  function expenseHtml() {
    if (!forms) return noForms();
    var f = forms.money, e = state.ef;
    var typeEn = TYPES.filter(function (t) { return t[0] === e.type; })[0][1];
    var cats = f.categories.filter(function (c) { return c.type === typeEn; }).map(function (c) { return c.name; });
    var isAds = /ads/i.test(e.category);
    return '<section class="form">' + formHead('＋ Opération') +
      '<div class="seg">' + TYPES.map(function (t) { return '<button data-etype="' + t[0] + '" class="' + (e.type === t[0] ? 'on' : '') + '">' + t[0] + '</button>'; }).join('') + '</div>' +
      '<label>Montant (DH)<input id="eAmount" inputmode="decimal" value="' + esc(e.amount) + '" placeholder="0"></label>' +
      '<label>Catégorie<select id="eCat">' + opts(cats, e.category, '— choisir —') + '</select></label>' +
      '<label>' + (typeEn === 'Transfer' ? 'Depuis le compte' : 'Compte') + '<select id="eAcc">' + opts(f.accounts, e.account, '— choisir —') + '</select></label>' +
      (typeEn === 'Transfer' ? '<label>Vers le compte<select id="eTo">' + opts(f.accounts, e.to, '— choisir —') + '</select></label>' : '') +
      (typeEn === 'Expense' ? '<label>Fournisseur' + (e.category === 'Supplier payment' ? '' : ' (optionnel)') + '<select id="eSup">' + opts(f.suppliers, e.supplier, '—') + '</select></label>' : '') +
      (isAds ? '<label>Produit (optionnel)<select id="eProd">' + opts(f.products, e.product, '— tous —') + '</select></label>' : '') +
      '<label>Date<input id="eDate" type="date" value="' + esc(e.date) + '"></label>' +
      '<label>Note' + (e.category === 'Other expense' ? ' (obligatoire)' : '') + '<input id="eNote" value="' + esc(e.note) + '" placeholder="ex: taxi, carton…"></label>' +
      '<button class="primary wide" id="eSave"' + (state.busy ? ' disabled' : '') + '>' + (state.busy ? 'Envoi…' : 'Enregistrer') + '</button></section>';
  }
  function curProduct() { return forms && forms.stock.products.filter(function (p) { return p.id === state.rf.product; })[0]; }
  function receiveHtml() {
    if (!forms) return noForms();
    var f = forms.stock, r = state.rf, p = curProduct();
    var h = '<section class="form">' + formHead('📥 Stock') +
      '<div class="seg"><button data-rmode="in" class="' + (r.mode === 'in' ? 'on' : '') + '">Réception</button><button data-rmode="fix" class="' + (r.mode === 'fix' ? 'on' : '') + '">Correction (−)</button></div>' +
      '<label>Produit<select id="rProd"><option value="">— choisir —</option>' + f.products.map(function (x) {
        return '<option value="' + esc(x.id) + '"' + (x.id === r.product ? ' selected' : '') + '>' + esc(x.name && x.name !== x.id ? x.name + ' (' + x.id + ')' : x.id) + '</option>';
      }).join('') + '</select></label>';
    if (p) {
      var sizes = p.sizes.length ? p.sizes : [''], colors = p.colors.length ? p.colors : [''];
      h += '<p class="muted small">' + (r.mode === 'fix' ? 'Pièces à ENLEVER (perdues, abîmées, erreur de saisie)' : 'Pièces reçues') + ' — vide = 0</p>' +
        '<div class="tablewrap"><table class="sgrid qgrid"><tr><th></th>' + sizes.map(function (z) { return '<th>' + esc(z || '—') + '</th>'; }).join('') + '</tr>' +
        colors.map(function (c) {
          return '<tr><th>' + esc(c || '—') + '</th>' + sizes.map(function (z) {
            var k = z + '|' + c;
            return '<td><input class="q" data-k="' + esc(k) + '" inputmode="numeric" value="' + esc(r.q[k] || '') + '"></td>';
          }).join('') + '</tr>';
        }).join('') + '</table></div><p class="units" id="rUnits">' + unitsText() + '</p>';
    }
    h += '<label>Fournisseur<select id="rSup">' + opts(f.suppliers, r.supplier, '—') + '</select></label>' +
      '<label>Date<input id="rDate" type="date" value="' + esc(r.date) + '"></label>' +
      '<label>Note<input id="rNote" value="' + esc(r.notes) + '" placeholder="ex: bon n°…"></label>' +
      '<button class="primary wide" id="rSave"' + (state.busy || !p ? ' disabled' : '') + '>' + (state.busy ? 'Envoi…' : 'Enregistrer') + '</button></section>';
    return h;
  }
  function unitsText() {
    var n = 0;
    Object.keys(state.rf.q).forEach(function (k) { var v = parseInt(state.rf.q[k], 10); if (v > 0) n += v; });
    return n ? (state.rf.mode === 'fix' ? '− ' : '+ ') + n + ' pièce(s)' : '';
  }
  function openForm(kind) {
    state.form = kind; state.formErr = [];
    if (kind === 'expense') state.ef = { type: 'Dépense', amount: '', category: '', account: '', to: '', supplier: '', product: '', date: today(), note: '' };
    else state.rf = { mode: 'in', product: '', q: {}, supplier: '', date: today(), notes: '' };
    render(); window.scrollTo(0, 0);
    loadForms(!forms);
  }

  /* ───────── ⚙️ Réglages ───────── */
  function settingsHtml() {
    return section('Connexion', '<label>URL du script (…/exec)<input id="sUrl" type="url" value="' + esc(cfg.url) + '" placeholder="https://script.google.com/macros/s/…/exec"></label>' +
      '<label>Votre clé personnelle<input id="sKey" type="password" value="' + esc(cfg.key) + '" autocomplete="off"></label>' +
      '<div class="btns"><button class="primary" id="sSave">Enregistrer</button><button id="sTest">Tester</button></div>' +
      (state.user ? '<p class="good">Connecté : ' + esc(state.user) + '</p>' : '')) +
      section('Sécurité', '<p class="muted small">Code demandé à l\'ouverture de l\'app.</p><div class="btns"><button id="sPin">' + (localStorage.getItem(LS.pin) ? 'Changer le code' : 'Créer un code') + '</button>' +
        (localStorage.getItem(LS.pin) ? '<button id="sPinOff">Enlever le code</button>' : '') + '</div>' +
        '<div class="btns"><button id="sWipe" class="danger">Effacer les données de ce téléphone</button></div>') +
      outboxHtml() +
      section('Démo', '<label class="check"><input type="checkbox" id="sDemo"' + (cfg.demo ? ' checked' : '') + '> Mode démo (chiffres inventés, pour essayer)</label>') +
      '<p class="muted center small">Flonce Manager v' + VERSION + (snap ? ' · données de ' + esc(F.when(snap.at)) + (snap.buildMs ? ' · calcul serveur ' + (snap.buildMs / 1000).toFixed(1) + ' s' : '') : '') + '</p>';
  }

  function outboxHtml() {
    var ob = outbox(), sent = load(LS.sent) || [];
    var h = ob.length ? section('⏳ En attente (' + ob.length + ')', '<div class="list">' + ob.map(function (x) {
      return '<div class="row"><div>' + esc(x.label) + '<div class="muted">' + esc(F.when(x.at)) + (x.errors ? '</div><div class="bad small">⚠ ' + x.errors.map(esc).join(' · ') : '') + '</div></div>' +
        '<button class="link" data-drop="' + esc(x.opId) + '">✕</button></div>';
    }).join('') + '</div><div class="btns"><button id="obSend">Envoyer maintenant</button></div>') : '';
    if (sent.length) h += section('Envoyé depuis ce téléphone', '<div class="list">' + sent.map(function (x) {
      return '<div class="row"><div>' + esc(x.label) + '<div class="muted">' + esc(F.when(x.at)) + '</div></div><span class="good">✔</span></div>';
    }).join('') + '</div>');
    return h;
  }

  /* ───────── events ───────── */
  function bind() {
    document.querySelectorAll('[data-go]').forEach(function (b) { b.onclick = function () {
      var g = b.dataset.go; if (!g) return;
      if (g.charAt(0) === '#') { var el = document.getElementById(g.slice(1)); if (el) el.scrollIntoView({ behavior: 'smooth' }); return; }
      state.tab = g; render(); window.scrollTo(0, 0); }; });
    document.querySelectorAll('[data-client]').forEach(function (b) { b.onclick = function () { state.tab = 'client'; window.scrollTo(0, 0); lookup(b.dataset.client); }; });
    if ($('cform')) $('cform').onsubmit = function (e) { e.preventDefault(); lookup($('cq').value); };
    document.querySelectorAll('[data-stock]').forEach(function (b) { b.onclick = function () { state.tab = 'stock'; state.q = ''; state.product = b.dataset.stock; render(); window.scrollTo(0, 0); }; });
    document.querySelectorAll('[data-period]').forEach(function (b) { b.onclick = function () { buzz(); state.period = b.dataset.period; state.anim = true; var y = window.scrollY; render(); window.scrollTo(0, y); }; });
    bindTrend();
    document.querySelectorAll('[data-prod]').forEach(function (b) { b.onclick = function () { state.product = b.dataset.prod; render(); window.scrollTo(0, 0); }; });
    if ($('newExpense')) $('newExpense').onclick = function () { openForm('expense'); };
    if ($('newReceive')) $('newReceive').onclick = function () { openForm('receive'); };
    if ($('fClose')) $('fClose').onclick = function () { state.form = ''; state.formErr = []; render(); };
    document.querySelectorAll('[data-etype]').forEach(function (b) { b.onclick = function () { state.ef.type = b.dataset.etype; state.ef.category = ''; render(); }; });
    var ev = function (id, key, rerender) { var el = $(id); if (!el) return; el[el.tagName === 'SELECT' ? 'onchange' : 'oninput'] = function () { state.ef[key] = el.value; if (rerender) render(); }; };
    ev('eAmount', 'amount'); ev('eCat', 'category', true); ev('eAcc', 'account'); ev('eTo', 'to'); ev('eSup', 'supplier'); ev('eProd', 'product'); ev('eDate', 'date'); ev('eNote', 'note');
    if ($('eSave')) $('eSave').onclick = function () {
      var e = state.ef, amt = Number(String(e.amount).replace(/\s/g, '').replace(',', '.'));
      var errs = [];
      if (!(amt > 0)) errs.push('Montant > 0'); if (!e.category) errs.push('Choisir la catégorie'); if (!e.account) errs.push('Choisir le compte');
      if (errs.length) { state.formErr = errs; render(); return; }
      submit('expense', { type: e.type, amount: e.amount, category: e.category, account: e.account, to: e.to, supplier: e.supplier, product: e.product, date: e.date, note: e.note },
        e.type + ' ' + F.money(amt) + ' · ' + e.category);
    };
    document.querySelectorAll('[data-rmode]').forEach(function (b) { b.onclick = function () { state.rf.mode = b.dataset.rmode; render(); }; });
    var rv = function (id, key, rerender) { var el = $(id); if (!el) return; el[el.tagName === 'SELECT' ? 'onchange' : 'oninput'] = function () { state.rf[key] = el.value; if (rerender) { if (key === 'product') state.rf.q = {}; render(); } }; };
    rv('rProd', 'product', true); rv('rSup', 'supplier'); rv('rDate', 'date'); rv('rNote', 'notes');
    document.querySelectorAll('input.q').forEach(function (el) { el.oninput = function () { state.rf.q[el.dataset.k] = el.value.replace(/[^0-9]/g, ''); if (el.value !== state.rf.q[el.dataset.k]) el.value = state.rf.q[el.dataset.k]; $('rUnits').textContent = unitsText(); }; });
    if ($('rSave')) $('rSave').onclick = function () {
      var r = state.rf, sign = r.mode === 'fix' ? -1 : 1, cells = [], n = 0;
      Object.keys(r.q).forEach(function (k) { var v = parseInt(r.q[k], 10); if (v > 0) { var sc = k.split('|'); cells.push({ size: sc[0], color: sc[1], qty: sign * v }); n += v; } });
      if (!n) { state.formErr = ['Entrez au moins une quantité']; render(); return; }
      submit('receive', { product: r.product, supplier: r.supplier, date: r.date, notes: r.notes, cells: cells },
        (r.mode === 'fix' ? 'Correction −' : 'Réception +') + n + ' · ' + r.product);
    };
    document.querySelectorAll('[data-inv]').forEach(function (b) {
      b.onclick = function () {
        var ref = b.dataset.inv, sel = document.querySelector('[data-invacc="' + ref + '"]'), acc = sel ? sel.value : '';
        if (!confirm('Facture ' + ref + ' : ' + F.money(Number(b.dataset.total)) + ' reçus dans « ' + acc + ' » ?')) return;
        submit('invoice', { ref: ref, account: acc }, 'LIVCASH ' + ref + ' ✔ ' + F.money(Number(b.dataset.total)) + ' → ' + acc);
      };
    });
    document.querySelectorAll('[data-cost]').forEach(function (b) {
      b.onclick = function () {
        var id = b.dataset.cost, inp = document.querySelector('[data-unit="' + id + '"]'), v = Number(String(inp.value).replace(',', '.'));
        if (!(v > 0)) { toast('Coût unitaire > 0'); inp.focus(); return; }
        submit('cost', { id: id, unit: inp.value }, 'Coût ' + id + ' = ' + F.money(v));
      };
    });
    document.querySelectorAll('[data-drop]').forEach(function (b) { b.onclick = function () { if (confirm('Supprimer cette opération (pas encore envoyée) ?')) { setOutbox(outbox().filter(function (x) { return x.opId !== b.dataset.drop; })); render(); } }; });
    if ($('obSend')) $('obSend').onclick = function () { setOutbox(outbox().map(function (x) { delete x.errors; return x; })); flush(); };
    var q = $('q');
    if (q) q.oninput = function () { state.q = q.value; state.product = ''; var pos = q.selectionStart; render(); var n = $('q'); n.focus(); n.setSelectionRange(pos, pos); };
    if ($('backList')) $('backList').onclick = function () { state.product = ''; render(); };
    if ($('sSave')) $('sSave').onclick = function () {
      cfg.url = $('sUrl').value.trim(); cfg.key = $('sKey').value.trim(); save(LS.cfg, cfg); toast('Enregistré'); refresh(true);
    };
    if ($('sTest')) $('sTest').onclick = async function () {
      cfg.url = $('sUrl').value.trim(); cfg.key = $('sKey').value.trim();
      try { var j = await api({ action: 'ping' }); state.user = j.user; save(LS.cfg, cfg); toast('Connexion OK ✔ (' + j.user + ')'); render(); }
      catch (e) { toast('⚠ ' + e.message); }
    };
    if ($('sDemo')) $('sDemo').onchange = function () { cfg.demo = $('sDemo').checked; save(LS.cfg, cfg); snap = null; localStorage.removeItem(LS.snap); refresh(true); };
    if ($('sPin')) $('sPin').onclick = async function () {
      var p = prompt('Nouveau code (4 chiffres ou plus) :');
      if (!p) return;
      if (!/^\d{4,}$/.test(p)) return toast('4 chiffres minimum');
      if (prompt('Retapez le code :') !== p) return toast('Les codes ne sont pas pareils');
      localStorage.setItem(LS.pin, await sha(p)); toast('Code enregistré'); render();
    };
    if ($('sPinOff')) $('sPinOff').onclick = function () { if (confirm('Enlever le code ?')) { localStorage.removeItem(LS.pin); render(); } };
    if ($('sWipe')) $('sWipe').onclick = function () {
      if (!confirm('Effacer URL, clé, code et données de CE téléphone ? (rien n\'est effacé dans Google)')) return;
      [LS.cfg, LS.snap, LS.pin].forEach(function (k) { localStorage.removeItem(k); });
      location.reload();
    };
  }

  /* ───────── PIN lock ───────── */
  function lock(then) {
    var hash = localStorage.getItem(LS.pin);
    if (!hash) return then();
    $('main').innerHTML = '<div class="lock"><div class="brand big">Flonce</div><input id="pin" type="password" inputmode="numeric" placeholder="Code" autofocus><button class="primary" id="pinGo">Ouvrir</button><p id="pinMsg" class="bad"></p></div>';
    $('nav').innerHTML = ''; $('top').innerHTML = '';
    var go = async function () {
      if (await sha($('pin').value) === hash) { state.unlocked = true; then(); }
      else { $('pinMsg').textContent = 'Code incorrect'; $('pin').value = ''; }
    };
    $('pinGo').onclick = go;
    $('pin').onkeydown = function (e) { if (e.key === 'Enter') go(); };
  }

  function start() {
    render();
    if (cfg.url || cfg.demo) { refresh(false); flush(); }
    var hiddenAt = 0;
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) { hiddenAt = Date.now(); return; }
      if (localStorage.getItem(LS.pin) && Date.now() - hiddenAt > 5 * 60000) { lock(function () { render(); refresh(false); }); return; }
      if (snap && Date.now() - new Date(snap.at).getTime() > 60000) refresh(false);
    });
    window.addEventListener('online', function () { flush(); refresh(false); });
  }
  // pull down from the top of the page = ↻ (touch only)
  (function () {
    var y0 = null, dy = 0, ptr = $('ptr'), LIM = 70;
    if (!ptr) return;
    window.addEventListener('touchstart', function (e) { y0 = window.scrollY <= 0 && !state.form ? e.touches[0].clientY : null; dy = 0; ptr.classList.remove('go'); }, { passive: true });
    window.addEventListener('touchmove', function (e) {
      if (y0 === null) return;
      dy = Math.max(0, e.touches[0].clientY - y0);
      var d = Math.min(dy * .5, LIM + 10);
      ptr.style.opacity = Math.min(1, d / LIM); ptr.style.transform = 'translateY(' + (d - 60) + 'px) rotate(' + (d * 4) + 'deg)';
    }, { passive: true });
    window.addEventListener('touchend', function () {
      if (y0 === null) return;
      ptr.classList.add('go');
      if (dy * .5 >= LIM && (cfg.url || cfg.demo)) { buzz(); ptr.style.transform = 'translateY(10px)'; ptr.innerHTML = '<span class="spin">↻</span>'; refresh(true).then(function () { ptr.style.transform = ''; ptr.style.opacity = 0; ptr.innerHTML = '↻'; }); }
      else { ptr.style.transform = ''; ptr.style.opacity = 0; }
      y0 = null;
    });
  })();
  if ('serviceWorker' in navigator) {
    var hadSw = !!navigator.serviceWorker.controller, reloaded = false;
    navigator.serviceWorker.addEventListener('controllerchange', function () { if (hadSw && !reloaded && !state.form) { reloaded = true; location.reload(); } });
    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then(function (r) { r.update(); }).catch(function () { });
  }
  lock(start);
})();

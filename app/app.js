/* Flonce Manager app — interface only. Data comes live from the Manager Apps Script (URL + personal key typed in
 * ⚙️ on each phone, never in this repo). The last answer is kept on the phone so the app opens instantly offline. */
(function () {
  'use strict';
  var VERSION = '2.1.1';
  var F = window.Fmt, esc = F.esc;
  var WRITES = ['expense', 'receive', 'invoice', 'cost'];
  var LS = { cfg: 'fm_cfg', snap: 'fm_snap', pin: 'fm_pin', forms: 'fm_forms', outbox: 'fm_outbox', sent: 'fm_sent' };
  var state = { tab: 'home', per: { key: 'today', from: '', to: '' }, pickOpen: false, done: {}, q: '', product: '', loading: false, error: '', unlocked: false, user: '', form: '', ef: null, rf: null, formErr: [], busy: false,
    cq: '', cbusy: false, cres: null, cerr: '', anim: true, lastTab: '', sel: -1, allTodo: false };   // client lookup: kept in memory only, never saved on the phone
  var cfg = load(LS.cfg) || { url: '', key: '', demo: false };
  var snap = load(LS.snap);
  var forms = load(LS.forms);
  function outbox() { return load(LS.outbox) || []; }
  function setOutbox(list) { save(LS.outbox, list); }

  function load(k) { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) { return null; } }
  function save(k, v) { localStorage.setItem(k, JSON.stringify(v)); }
  function $(id) { return document.getElementById(id); }
  function toast(msg) {
    var t = $('toast'), m = String(msg), icn = /^⚠/.test(m) ? 'alert' : /^📴/.test(m) ? 'wifioff' : 'check';
    t.innerHTML = ic(icn, 16) + '<span>' + esc(noEmoji(m.replace(/^⚠\s*/, '')).replace(/\s*✔\s*$/, '').replace(/\s*✔\s*\(/, ' (')) + '</span>'; t.className = 'show'; clearTimeout(toast.t); toast.t = setTimeout(function () { t.className = ''; }, 2600); }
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
    var dk = action === 'invoice' ? 'i:' + form.ref : action === 'cost' ? 'c:' + form.id : '';
    if (dk) state.done[dk] = Date.now();   // shown done at once (optimistic); undone below if the server refuses
    setOutbox(outbox().concat([item]));
    state.busy = true; render();
    var r = await sendOne(item);
    state.busy = false;
    if (r === 'invalid') {
      if (dk) delete state.done[dk];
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

  /* ───────── icons (inline SVG, Lucide-style strokes, ISC) ───────── */
  var ICONS = {
    calendar: '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4"/><path d="M8 2v4"/><path d="M3 10h18"/>',
    house: '<path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V20a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9.5"/><path d="M10 21v-6h4v6"/>',
    wallet: '<path d="M19 7V5a2 2 0 0 0-2-2H5a2 2 0 0 0 0 4h14a2 2 0 0 1 2 2v3"/><path d="M3 5v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-4"/><path d="M21 12h-4a2 2 0 0 0 0 4h4z"/>',
    package: '<path d="M21 8 12 3 3 8v8l9 5 9-5z"/><path d="m3 8 9 5 9-5"/><path d="M12 13v8"/><path d="m7.5 5.5 9 5"/>',
    truck: '<path d="M14 17V6a1 1 0 0 0-1-1H3a1 1 0 0 0-1 1v11h2"/><path d="M14 9h4l4 4v4h-2"/><path d="M9 17h6"/><circle cx="6.5" cy="17.5" r="2"/><circle cx="17.5" cy="17.5" r="2"/>',
    sliders: '<path d="M4 7h10"/><path d="M18 7h2"/><circle cx="16" cy="7" r="2"/><path d="M4 17h2"/><path d="M10 17h10"/><circle cx="8" cy="17" r="2"/>',
    usersearch: '<circle cx="10" cy="7" r="4"/><path d="M3 21v-1a6 6 0 0 1 9.5-4.9"/><circle cx="17" cy="17" r="3"/><path d="m21 21-1.8-1.8"/>',
    refresh: '<path d="M21 12a9 9 0 0 1-15.5 6.2L3 16"/><path d="M3 21v-5h5"/><path d="M3 12a9 9 0 0 1 15.5-6.2L21 8"/><path d="M21 3v5h-5"/>',
    check: '<path d="M20 6 9 17l-5-5"/>',
    alert: '<path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    pinoff: '<path d="M12.75 7.1a3 3 0 0 1 2.16 2.15"/><path d="M18.5 13.8A8 8 0 0 0 20 10a8 8 0 0 0-12.6-6.5"/><path d="m2 2 20 20"/><path d="M5.2 5.2A8 8 0 0 0 4 10c0 5 5.5 10.2 7.4 11.8a1 1 0 0 0 1.2 0 33 33 0 0 0 3.3-3.4"/><path d="M9.13 9.13a3 3 0 0 0 3.74 3.74"/>',
    timer: '<path d="M10 2h4"/><path d="M12 14 15 11"/><circle cx="12" cy="14" r="8"/>',
    pkgsearch: '<path d="M21 10V8l-9-5-9 5v8l9 5 1-.6"/><path d="m3 8 9 5 9-5"/><path d="M12 13v8"/><circle cx="18.5" cy="17.5" r="2.5"/><path d="m22 21-1.6-1.6"/>',
    pkgx: '<path d="M21 10V8l-9-5-9 5v8l9 5 1.5-.8"/><path d="m3 8 9 5 9-5"/><path d="M12 13v8"/><path d="m17 15 4 4"/><path d="m21 15-4 4"/>',
    pkgplus: '<path d="M21 10V8l-9-5-9 5v8l9 5 1.5-.8"/><path d="m3 8 9 5 9-5"/><path d="M12 13v8"/><path d="M19 15v6"/><path d="M16 18h6"/>',
    msgwarn: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/><path d="M12 7v4"/><path d="M12 14h.01"/>',
    msg: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
    repeat: '<path d="m17 2 4 4-4 4"/><path d="M3 11v-1a4 4 0 0 1 4-4h14"/><path d="m7 22-4-4 4-4"/><path d="M21 13v1a4 4 0 0 1-4 4H3"/>',
    tag: '<path d="M12.6 2.6A2 2 0 0 0 11.2 2H4a2 2 0 0 0-2 2v7.2a2 2 0 0 0 .6 1.4l8.7 8.7a2.4 2.4 0 0 0 3.4 0l6.6-6.6a2.4 2.4 0 0 0 0-3.4z"/><circle cx="7.5" cy="7.5" r="1.2"/>',
    receipt: '<path d="M4 2v20l2-1 2 1 2-1 2 1 2-1 2 1 2-1 2 1V2l-2 1-2-1-2 1-2-1-2 1-2-1-2 1z"/><path d="M16 8H8"/><path d="M16 12H8"/><path d="M12 16H8"/>',
    undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>',
    right: '<path d="m9 18 6-6-6-6"/>', down: '<path d="m6 9 6 6 6-6"/>', left: '<path d="m15 18-6-6 6-6"/>',
    plus: '<path d="M5 12h14"/><path d="M12 5v14"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/>',
    phone: '<path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 1.9.7 2.8a2 2 0 0 1-.5 2.1L8 9.9a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.8.7a2 2 0 0 1 1.7 2z"/>',
    'in': '<path d="M17 7 7 17"/><path d="M17 17H7V7"/>', out: '<path d="M7 17 17 7"/><path d="M7 7h10v10"/>',
    swap: '<path d="m16 3 4 4-4 4"/><path d="M20 7H4"/><path d="m8 21-4-4 4-4"/><path d="M4 17h16"/>',
    x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
    wifioff: '<path d="M12 20h.01"/><path d="M8.5 16.4a5 5 0 0 1 7 0"/><path d="M5 12.9a10 10 0 0 1 5.2-2.7"/><path d="M19 12.9a10 10 0 0 0-2.1-1.5"/><path d="M2 8.8a15 15 0 0 1 4.2-2.6"/><path d="M22 8.8a15 15 0 0 0-11.3-3.7"/><path d="m2 2 20 20"/>',
    chart: '<path d="M3 3v18h18"/><path d="m7 15 4-4 3 3 5-6"/>'
  };
  function ic(name, size, cls) {
    var s = size || 20;
    return '<svg class="ic' + (cls ? ' ' + cls : '') + '" width="' + s + '" height="' + s + '" viewBox="0 0 24 24" aria-hidden="true">' + (ICONS[name] || '') + '</svg>';
  }
  // emojis that arrive inside server labels (exchange steps, claim results) are dropped at display time only
  function noEmoji(s) { return String(s || '').replace(/^[\p{Extended_Pictographic}⬅-⯿←-⇿️‍\s]+/u, ''); }
  // "1 234 DH" -> number + small muted unit
  function U(text) { return String(text).replace(/ DH$/, '<span class="u"> DH</span>'); }
  function M(v) { return U(F.money(v)); }
  function pill(n, sev) { return '<span class="pill ' + (sev || '') + '">' + n + '</span>'; }
  function badge(text, sev) { return '<span class="badge ' + (sev || '') + '">' + esc(text) + '</span>'; }
  var SEV = { Delivered: 'good', 'Reçu': 'good', VIP: 'good', Sent: 'info', 'Programmé': 'info', 'À envoyer': 'info', Returning: 'info',
    'Pas de réponse': 'warn', Injoignable: 'warn', 'Reporté': 'warn', 'Pending return': 'warn', 'En attente': 'warn', 'À confirmer': 'warn',
    'Hors-zone': 'bad', 'Refusé': 'bad', 'Annulé': 'bad', Retour: 'bad', Cancelled: 'bad' };
  function sevOf(label) { return SEV[noEmoji(label)] || ''; }
  function h1(title, right) { return '<div class="ptitle"><h1>' + title + '</h1>' + (right || '') + '</div>'; }
  /* ───────── date picker (shared by Accueil and Argent) ───────── */
  function todayKey() { return (snap.days && snap.days.to) || F.localKey(); }
  function curPer() { return F.period(state.per.key, todayKey(), state.per.from, state.per.to); }
  var OLD_KEYS = { today: 1, week: 1, month: 1 };
  // KPIs of the chosen period { cur, prev, from, to } (+ conf chips, top). Old API without days: only its 3 periods.
  function K() {
    var p = curPer();
    if (snap.days) {
      var cur = F.sumDays(snap.days, p.from, p.to, 8) || F.sumDays({ n: 0 }, p.from, p.to);
      return { cur: cur || {}, prev: F.sumDays(snap.days, p.pfrom, p.pto, 8) || {}, from: p.from, to: p.to, per: p };
    }
    var k = snap.kpis[OLD_KEYS[p.key] ? p.key : 'today'];
    return { cur: k.cur, prev: k.prev, from: k.from, to: k.to, per: p, old: true };
  }
  function pickerHtml() {
    var p = curPer(), d = snap.days, min = d ? d.from : '', max = todayKey();
    var b = [['today', 'Aujourd\'hui'], ['yesterday', 'Hier'], ['week', '7 j'], ['month', 'Mois']].map(function (x) {
      return '<button data-per="' + x[0] + '" class="' + (p.key === x[0] ? 'on' : '') + '">' + x[1] + '</button>';
    }).join('') + '<button data-per="custom" class="cal' + (p.key === 'custom' ? ' on' : '') + '" aria-label="Choisir des dates">' + ic('calendar', 17) + '</button>';
    var h = '<div class="picker"><div class="seg">' + b + '</div>';
    if (state.pickOpen) h += '<div class="pickrow"><label>Du<input type="date" id="pFrom" min="' + min + '" max="' + max + '" value="' + (state.per.from || p.from) + '"></label>' +
      '<label>Au<input type="date" id="pTo" min="' + min + '" max="' + max + '" value="' + (state.per.to || p.to) + '"></label><button class="ok" id="pOk">OK</button></div>';
    else h += '<p class="muted small pdates">' + (p.from === p.to ? F.day(p.from) : F.day(p.from) + ' → ' + F.day(p.to)) + (d && p.from < d.from ? ' · données depuis le ' + F.day(d.from) : '') + '</p>';
    return h + '</div>';
  }

  /* ───────── shell ───────── */
  var TABS = [['home', 'house', 'Accueil'], ['money', 'wallet', 'Argent'], ['stock', 'package', 'Stock'], ['delivery', 'truck', 'Livraison'], ['settings', 'sliders', 'Réglages']];
  function renderTop() {
    var st = state.loading ? '' : state.error ? '<span class="bad">' + ic('alert', 14) + '</span>' : snap ? ic('check', 14) + ' ' + esc(F.when(snap.at)) : '';
    var lb = $('loadbar'); if (lb) lb.className = state.loading ? 'on' : '';
    $('top').innerHTML = '<div class="brand">Flonce<span class="dot"></span> <small>Manager</small></div><div class="st">' + st + '</div>' +
      '<button class="icon" id="btnClient" title="Client" aria-label="Chercher un client">' + ic('usersearch', 20) + '</button>' +
      '<button class="icon" id="btnRefresh" title="Actualiser" aria-label="Actualiser">' + ic('refresh', 20, state.loading ? 'spin' : '') + '</button>';
    $('btnRefresh').onclick = function () { buzz(); refresh(true); };
    $('btnClient').onclick = function () { buzz(); state.form = ''; state.tab = 'client'; render(); window.scrollTo(0, 0); var i = $('cq'); if (i && !state.cres) i.focus(); };
  }
  function renderNav() {
    $('nav').innerHTML = TABS.map(function (t) {
      return '<button data-tab="' + t[0] + '" class="' + (state.tab === t[0] ? 'on' : '') + '"><span>' + ic(t[1], 22) + '</span>' + t[2] + '</button>';
    }).join('');
    $('nav').querySelectorAll('button').forEach(function (b) { b.onclick = function () { buzz(); state.tab = b.dataset.tab; render(); window.scrollTo(0, 0); }; });
  }
  function render() {
    renderTop(); renderNav();
    var h = '';
    if (state.error) h += '<div class="banner">' + ic('alert', 16) + '<span>' + esc(state.error) + '</span></div>';
    var ob = outbox();
    if (ob.length && !state.form) h += '<button class="banner obx" data-go="settings">' + ic('clock', 16) + '<span>' + ob.length + ' opération(s) en attente' + (ob.some(function (x) { return x.errors; }) ? ' · à corriger' : '') + '</span>' + ic('right', 16) + '</button>';
    if (state.form === 'expense') h += expenseHtml();
    else if (state.form === 'receive') h += receiveHtml();
    else if (state.tab === 'settings') h += settingsHtml();
    else if (state.tab === 'client') h += clientHtml();
    else if (!snap && state.loading) h += skeleton();
    else if (!snap) h += '<div class="empty">' + (cfg.url || cfg.demo ? 'Pas encore de données.<br>Touchez ' + ic('refresh', 16) + ' ou tirez vers le bas.' : 'Bienvenue<br>Allez dans Réglages pour coller l\'URL et votre clé.') + '</div>';
    else h += ({ home: homeHtml, money: moneyHtml, stock: stockHtml, delivery: deliveryHtml }[state.tab])();
    var m = $('main'), screen = state.form || state.tab;
    if (screen !== state.lastTab) { state.lastTab = screen; state.anim = true; }
    m.innerHTML = h;
    if (state.anim && !reduced) { m.classList.remove('enter'); void m.offsetWidth; m.classList.add('enter'); countUp(m); }
    state.anim = false;
    bind();
  }

  /* ───────── helpers ───────── */
  // raw = [kind, number] lets the value count up; extra = HTML under the sub line (sparkline); go = data-go target
  function card(label, value, sub, cls, raw, extra, go) {
    var data = raw && typeof raw[1] === 'number' && isFinite(raw[1]) ? ' data-k="' + raw[0] + '" data-v="' + raw[1] + '"' : '';
    var tag = go ? 'button' : 'div';
    return '<' + tag + ' class="card ' + (cls || '') + (go ? ' tap' : '') + '"' + (go ? ' data-go="' + go + '"' : '') + '><div class="lbl">' + label + '</div><div class="val"' + data + '>' + U(value) + '</div>' +
      (sub ? '<div class="sub">' + sub + '</div>' : '') + (extra || '') + '</' + tag + '>';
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
        el.innerHTML = U(F.value(k, p < 1 ? (k === 'pct' || k === 'x' ? v * e : Math.round(v * e)) : v));
      });
      if (p < 1) requestAnimationFrame(step);
    }
    requestAnimationFrame(step);
  }
  function skeleton() {
    var c = '<div class="grid">' + '<div class="sk c"></div>'.repeat(4) + '</div>';
    return '<div class="sk t"></div><section><div class="sk l"></div>' + c + '</section><section><div class="sk l"></div>' + c + '</section>';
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
    var n = se.days.length, W = 300, H = 130, bw = W / n, maxO = Math.max(1, Math.max.apply(null, se.orders)), maxR;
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
    return section('30 derniers jours', '<div class="legend"><span><i style="background:var(--chip)"></i>Commandes</span><span><i style="background:var(--acc)"></i>Livrées</span>' +
      '<span><i style="background:var(--info)"></i>CA livré (moy. 3 j)</span></div><div class="chart"><svg id="trend" viewBox="0 0 ' + W + ' ' + (H + 14) + '" preserveAspectRatio="none">' + g +
      '<path class="ln" d="M' + line + '"/>' + axis + '</svg></div><div class="readout" id="readout">' + readout(se, state.sel) + '</div>' +
      '<p class="muted small">30 jours : ' + F.int(tot(se.orders)) + ' commandes · ' + F.int(tot(se.delivered)) + ' livrées · ' + F.money(tot(se.revenue)) + '</p>');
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
    return '<div class="chips">' + list.map(function (x) { return '<span class="chip">' + esc(noEmoji(x.label)) + ' <b>' + x.count + '</b></span>'; }).join('') + '</div>';
  }
  function bars(list) {
    if (!list || !list.length) return '<p class="muted">—</p>';
    var max = Math.max.apply(null, list.map(function (x) { return x.count; }));
    return '<div class="bars">' + list.map(function (x) {
      return '<div class="bar"><span class="bl">' + esc(x.label) + '</span><span class="bt"><i style="width:' + Math.max(4, Math.round(x.count / max * 100)) + '%"></i></span><b>' + x.count + '</b></div>';
    }).join('') + '</div>';
  }
  function okEmpty(text) { return '<p class="muted okline">' + ic('check', 16) + ' ' + text + '</p>'; }
  function code(c) { return c ? '<button class="code" data-client="' + esc(c) + '">' + esc(c) + '</button>' : ''; }
  function parcels(list, more) {
    if (!list || !list.length) return okEmpty('Aucun');
    return '<div class="list">' + list.map(function (p) {
      return '<div class="row"><div class="mid"><div class="t">' + code(p.code) + ' ' + esc(p.product) + (p.size ? ' ' + esc(p.size) : '') + (p.color ? ' ' + esc(p.color) : '') + '</div>' +
        '<div class="meta">' + esc(p.city) + ' · ' + esc(p.statut) + '</div></div><div class="days ' + (p.days > 7 ? 'bad' : '') + '">' + (p.days === null ? '' : p.days + ' j') + '</div></div>';
    }).join('') + (more > list.length ? '<p class="muted center">+ ' + (more - list.length) + ' autres dans la feuille</p>' : '') + '</div>';
  }
  // o = { icon, sev (icon colour), count, id, right }
  function section(title, body, o) {
    o = o || {};
    return '<section' + (o.id ? ' id="' + o.id + '"' : '') + '><h2>' + (o.icon ? '<span class="hic ' + (o.sev || '') + '">' + ic(o.icon, 18) + '</span>' : '') + '<span class="h2t">' + title + '</span>' +
      (o.count !== undefined && o.count !== null ? pill(o.count) : '') + (o.right || '') + '</h2>' + body + '</section>';
  }

  /* ───────── Accueil ───────── */
  var KPI_MAIN = [
    ['orders', 'Commandes', 'int', true], ['confirmed', 'Confirmées', 'int', true], ['confRate', 'Taux confirmation', 'pct', true], ['delivered', 'Livrées', 'int', true],
    ['delRate', 'Taux livraison', 'pct', true], ['revenue', 'CA livré', 'mad', true], ['net', 'Bénéfice net', 'mad', true],
    ['ads', 'Pub (FB Ads)', 'mad', null], ['cpd', 'Pub / livrée', 'mad', false], ['roas', 'ROAS', 'x', true]
  ];
  var KPI_MORE = [
    ['gross', 'Bénéfice brut', 'mad', true], ['cogs', 'Coût marchandise', 'mad', null], ['ship', 'Livraison (estim.)', 'mad', null],
    ['other', 'Autres dépenses', 'mad', null], ['aov', 'Panier moyen', 'mad', true], ['margin', 'Marge nette', 'pct', true],
    ['retRate', 'Taux retour', 'pct', false], ['failed', 'Retours / refus', 'int', false], ['collected', 'COD encaissé', 'mad', true]
  ];
  var SPARK = { orders: 'orders', delivered: 'delivered', revenue: 'revenue' };   // KPI -> series used for its sparkline
  function kpiCards(defs, k) {
    return '<div class="grid">' + defs.map(function (d) {
      var dl = F.delta(d[2], k.cur[d[0]], k.prev[d[0]], d[3]);
      var se = snap.series, sp = se && SPARK[d[0]] ? spark(se[SPARK[d[0]]].slice(k.per && k.per.key === 'month' ? 0 : -14)) : '';
      return card(d[1], F.value(d[2], k.cur[d[0]]), dl.text ? '<span class="' + dl.cls + '">' + dl.text + '</span> vs avant' : '', d[0] === 'net' ? (k.cur.net < 0 ? 'neg' : 'pos') : '', [d[2], k.cur[d[0]]], sp);
    }).join('') + '</div>';
  }
  // the attention items, same conditions / figures / targets as before; sorted bad → warn → info
  function attention(k) {
    var t = snap.today, d = snap.delivery, s = snap.stock, pr = snap.products, rows = [];
    if (d.horsZoneCount) rows.push({ sev: 'bad', icon: 'pinoff', title: 'Hors-zone', meta: 'Appeler LIVCASH', n: d.horsZoneCount, go: 'delivery#hz' });
    if (d.stuckCount) rows.push({ sev: 'warn', icon: 'timer', title: 'Colis bloqués', meta: 'Plus de ' + d.lateDays + ' j', n: d.stuckCount, go: 'delivery#stuck' });
    var att = (t.reconf || []).filter(function (x) { return /attente stock/i.test(x.label); })[0];
    if (att) rows.push({ sev: 'warn', icon: 'pkgsearch', title: 'Attente stock', meta: 'Reconfirmation', n: att.count, go: 'stock' });
    var short = s.variants.filter(function (v) { return v.w > v.a; }).length;
    if (short) rows.push({ sev: 'bad', icon: 'pkgx', title: 'Commandes > stock', meta: 'Variantes concernées', n: short, go: 'stock' });
    if (snap.claims && snap.claims.notContacted) rows.push({ sev: 'warn', icon: 'msgwarn', title: 'Réclamations LIVCASH', meta: 'Pas encore contactées', n: snap.claims.notContacted, go: 'delivery#claims' });
    if (snap.exchanges && snap.exchanges.late) rows.push({ sev: 'warn', icon: 'repeat', title: 'Échanges ouverts', meta: 'Depuis plus de ' + snap.exchanges.lateDays + ' j', n: snap.exchanges.late, go: 'delivery#exch' });
    if (pr && pr.noCostCount) rows.push({ sev: 'info', icon: 'tag', title: 'Produits livrés sans coût', meta: 'Bénéfice faux', n: pr.noCostCount, go: '#nocost' });
    else if (k && k.cur.noCost) rows.push({ sev: 'info', icon: 'tag', title: 'Livrées sans coût', meta: 'Product Costs', n: k.cur.noCost, go: '' });
    var rank = { bad: 0, warn: 1, info: 2 };
    return rows.map(function (r, i) { r.i = i; return r; }).sort(function (a, b) { return rank[a.sev] - rank[b.sev] || a.i - b.i; });
  }
  var MAX_ROWS = 5;
  function todoHtml(k) {
    var rows = attention(k), hl = snap.health, h = '';
    var bad = hl && hl.level !== 'ok';
    if (!rows.length && !bad) return hl ? '<div class="healthline">' + healthOk(hl) + '</div>' : '';
    if (bad) h += '<div class="sys"><h3>Système</h3>' + hl.items.filter(function (i) { return i.level !== 'ok'; }).map(function (i) {
      return '<div class="sysrow"><span class="dot ' + i.level + '"></span><span>' + esc(i.text) + '</span></div>';
    }).join('') + hl.items.filter(function (i) { return i.level === 'ok'; }).map(function (i) {
      return '<div class="sysrow muted"><span class="dot ok"></span><span>' + esc(i.text) + '</span></div>';
    }).join('') + '</div>';
    var nBad = rows.filter(function (r) { return r.sev === 'bad'; }).length, cap = Math.max(MAX_ROWS, nBad);
    var shown = state.allTodo || rows.length <= cap + 1 ? rows : rows.slice(0, cap);
    h += '<div class="list todo">' + shown.map(function (r) {
      var inner = '<span class="tic ' + r.sev + '">' + ic(r.icon, 20) + '</span><span class="mid"><span class="t">' + r.title + '</span><span class="meta">' + r.meta + '</span></span>' +
        pill(r.n, r.sev) + (r.go ? ic('right', 16, 'chev') : '');
      return r.go ? '<button class="row" data-go="' + r.go + '">' + inner + '</button>' : '<div class="row">' + inner + '</div>';
    }).join('') + (shown.length < rows.length || state.allTodo && rows.length > cap + 1 ?
      '<button class="row more" id="todoMore"><span class="mid"><span class="t">' + (state.allTodo ? 'Réduire' : 'Voir tout (' + rows.length + ')') + '</span></span>' + ic(state.allTodo ? 'down' : 'down', 16, 'chev' + (state.allTodo ? ' up' : '')) + '</button>' : '') + '</div>';
    if (hl && !bad) h += '<div class="healthline in">' + healthOk(hl) + '</div>';
    return section('À traiter', h, { count: rows.length || null });
  }
  function healthOk(hl) { return '<span class="dot ok pulse"></span><span>Système OK · ' + esc(hl.items.map(function (i) { return i.text; }).join(' · ')) + '</span>'; }
  function homeHtml() {
    var t = snap.today, k = K(), pr = snap.products, c = k.cur, isToday = k.per.key === 'today' || k.old;
    var v = isToday ? t : { newOrders: c.orders, confirmedToday: c.confirmedCnf, sentToday: c.sent, deliveredToday: c.delivered, revenueToday: c.revenue, confToday: c.conf || [] };
    var h = h1(k.per.label) + pickerHtml();
    h += '<section class="today"><div class="tiles">' +
      card('Nouvelles', F.int(v.newOrders), '', '', ['int', v.newOrders]) + card('Confirmées', F.int(v.confirmedToday), '', '', ['int', v.confirmedToday]) +
      card('À expédier', F.int(t.toShip), isToday ? 'confirmées, pas envoyées' : 'maintenant', '', ['int', t.toShip]) + card('Envoyées', F.int(v.sentToday), '', '', ['int', v.sentToday]) +
      card('Livrées', F.int(v.deliveredToday), '', '', ['int', v.deliveredToday]) + card('CA livré', F.money(v.revenueToday), '', '', ['mad', v.revenueToday]) + '</div>' +
      '<h3>' + (isToday ? 'Confirmation du jour' : 'Confirmation (commandes de la période)') + '</h3>' + chips(v.confToday) +
      (t.reconf ? '<h3>Reconfirmation' + (isToday ? '' : ' · maintenant') + '</h3>' + chips(t.reconf) : '') + '</section>';
    h += todoHtml(k);
    h += trendHtml(snap.series);
    h += section('Chiffres', '<p class="muted small">' + k.per.label + ' · ' + F.day(k.from) + ' → ' + F.day(k.to) + ' · commandes par date de commande, livraisons et retours par date du statut</p>' + kpiCards(KPI_MAIN, k) +
      '<details><summary>' + ic('right', 16, 'chev') + 'Détails du bénéfice</summary>' + kpiCards(KPI_MORE, k) + '</details>');
    if (pr) h += topHtml(pr, k);
    return h;
  }

  function topHtml(pr, k) {
    var list = k.cur.top || (k.old && pr.top && pr.top[k.per.key]) || [];
    var h = section('Top produits', '<p class="muted small">' + F.day(k.from) + ' → ' + F.day(k.to) + ' · par CA livré · touchez pour le stock</p>' +
      (list.length ? '<div class="list">' + list.map(function (x, i) {
        return '<button class="row" data-stock="' + esc(x.p) + '"><span class="rank">' + (i + 1) + '</span><span class="mid"><span class="t">' + esc(x.p) + '</span>' +
          '<span class="meta">' + x.del + ' livrée(s)' + (x.fail ? ' · ' + x.fail + ' échec(s) · ' + F.pct(x.delRate) + ' livré' : '') + '</span></span>' +
          '<span class="right"><b>' + M(x.rev) + '</b><span class="meta ' + (x.gross === null ? 'warn' : x.gross < 0 ? 'bad' : 'good') + '">' + (x.gross === null ? 'marge ? (coût manquant)' : 'marge ' + F.money(x.gross)) + '</span></span></button>';
      }).join('') + '</div>' : '<p class="muted">Aucune livraison sur la période.</p>'));
    if (pr.noCostCount) h += section('Livrés sans coût', '<p class="muted small">Sans coût d’achat, le bénéfice est surestimé. Ajoutez le coût dans Product Costs (ou Coûts à confirmer, écran Argent).</p><div class="list">' +
      pr.noCost.map(function (x) {
        return '<div class="row"><span class="mid"><span class="t">' + esc(x.p) + '</span><span class="meta">' + x.del + ' livrée(s) au total' + (x.month ? ' · ' + x.month + ' ce mois' : '') + '</span></span><b>' + M(x.rev) + '</b></div>';
      }).join('') + (pr.noCostCount > pr.noCost.length ? '<p class="muted">… et ' + (pr.noCostCount - pr.noCost.length) + ' autres</p>' : '') + '</div>', { id: 'nocost', icon: 'tag', count: pr.noCostCount });
    return h;
  }

  /* ───────── Client ───────── */
  var STATUS_CLS = { VIP: 'good', Returning: 'info', 'One-Time': '', New: 'muted' };
  function clientHtml() {
    var h = h1('Client') + '<section class="form"><form id="cform" class="crow"><span class="field">' + ic('search', 18) + '<input id="cq" type="search" inputmode="text" autocomplete="off" placeholder="06… ou code LG…" value="' + esc(state.cq) + '"></span>' +
      '<button class="primary" type="submit"' + (state.cbusy ? ' disabled' : '') + '>' + (state.cbusy ? ic('refresh', 18, 'spin') : 'Chercher') + '</button></form>' +
      '<p class="muted small">Numéro (n\'importe quel format) ou code commande. Les 90 derniers jours en détail, le total depuis la Customer Database.</p></section>';
    if (state.cerr) h += '<div class="banner errs">' + ic('alert', 16) + '<span>' + esc(state.cerr) + '</span></div>';
    var c = state.cres;
    if (!c) return h;
    var r = c.recent;
    h += '<section><div class="chead"><div class="cname">' + esc(c.name || 'Client') + '</div>' + badge(c.status, STATUS_CLS[c.status] || '') + '</div>' +
      '<div class="crow2"><a class="btn2" href="tel:' + esc(c.phone) + '">' + ic('phone', 16) + ' Appeler ' + esc(c.phone) + '</a>' + (c.city ? '<span class="muted">' + esc(c.city) + '</span>' : '') + '</div>' +
      '<div class="grid">' + card('Commandes', F.int(c.all.orders), 'depuis le début') + card('Livrées', F.int(c.all.delivered), 'depuis le début', c.all.delivered ? 'pos' : '') +
      card('Échecs (90 j)', F.int(r.failed), r.failed ? 'retours / refus' : '', r.failed ? 'neg' : '') + card('En cours', F.int(r.open), 'à envoyer ou en livraison') +
      card('Annulées (90 j)', F.int(r.cancelled)) + card('CA livré (90 j)', F.money(r.revenue)) + '</div></section>';
    h += section('Commandes (90 j)', c.list.length ? '<div class="list">' + c.list.map(function (o) {
      var st = o.statut || (o.conf === 'Confirmed' ? 'À envoyer' : o.conf || 'À confirmer');
      var cls = o.statut === 'Delivered' ? 'good' : /Retour|Refus|Annul|Pending/.test(o.statut) || o.conf === 'Cancelled' ? 'bad' : 'warn';
      return '<div class="row"><div class="mid"><div class="t"><b>' + esc(o.product) + '</b>' + (o.size ? ' ' + esc(o.size) : '') + (o.color ? ' ' + esc(o.color) : '') + '</div>' +
        '<div class="meta">' + F.day(o.date) + (o.code ? ' · ' + esc(o.code) : '') + (o.change ? ' · ' + esc(o.change) : '') + '</div></div>' +
        '<div class="right"><b>' + M(o.price) + '</b>' + badge(st + (o.days !== null && o.days !== undefined ? ' · ' + o.days + ' j' : ''), cls) + '</div></div>';
    }).join('') + '</div>' : '<p class="muted">Aucune commande sur 90 jours.</p>', { count: c.list.length });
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

  /* ───────── Argent ───────── */
  var CASH_SHOW = 8;
  // a tapped Reçu / OK shows done at once; "envoi…" while the phone is still sending; hidden again only if a NEWER snapshot still lists it
  function done(key) { var t = state.done[key]; return !!t && !(snap.at && Date.parse(snap.at) > t); }
  function doneTag(word, sending) { return '<span class="pend good">' + ic('check', 16) + ' ' + word + (sending ? ' <span class="muted">· envoi…</span>' : '') + '</span>'; }
  function cashRow(x) {
    var inc = x.type === 'Income', exp = x.type === 'Expense', sign = inc ? '+' : exp ? '−' : '⇄';
    return '<div class="row"><span class="tile ' + (inc ? 'good' : exp ? 'bad' : '') + '">' + ic(inc ? 'in' : exp ? 'out' : 'swap', 16) + '</span><div class="mid"><span class="t">' + esc(x.category) + '</span><span class="meta">' + F.day(x.date) + ' · ' + esc(x.account) + (x.to ? ' → ' + esc(x.to) : '') + (x.note ? ' · ' + esc(x.note) : '') + '</span></div>' +
      '<b class="' + (inc ? 'good' : exp ? 'bad' : '') + '">' + sign + ' ' + M(x.amount) + '</b></div>';
  }
  // money in / out of the chosen period (Cash Book by txn date; transfers listed, not counted)
  function cashHtml() {
    var p = curPer(), r = F.cashSum(snap.cash, p.from, p.to), more = state.allCash ? r.list.length : CASH_SHOW;
    var h = '<div class="tiles3">' + card('Entrées', F.money(r.inc), '', 'pos', ['mad', r.inc]) + card('Sorties', F.money(r.exp), '', 'neg', ['mad', r.exp]) +
      card('Net', F.money(r.net), '', r.net < 0 ? 'neg' : 'pos', ['mad', r.net]) + '</div>';
    if (r.cats.length) h += '<h3>Par catégorie</h3><div class="list">' + r.cats.map(function (c) {
      return '<div class="row"><div class="mid"><span class="t">' + esc(c.category) + '</span><span class="meta">' + c.n + ' opération(s)</span></div><b class="' + (c.type === 'Income' ? 'good' : 'bad') + '">' + (c.type === 'Income' ? '+' : '−') + ' ' + M(c.amount) + '</b></div>';
    }).join('') + '</div>';
    h += r.list.length ? '<h3>Opérations</h3><div class="list">' + r.list.slice(0, more).map(cashRow).join('') +
      (r.list.length > CASH_SHOW ? '<button class="row more" id="cashMore"><span class="mid"><span class="t">' + (state.allCash ? 'Réduire' : 'Voir tout (' + r.list.length + ')') + '</span></span>' + ic('down', 16, 'chev' + (state.allCash ? ' up' : '')) + '</button>' : '') + '</div>'
      : '<p class="muted">Aucune opération sur la période.</p>';
    return section('Entrées et sorties', h, { icon: 'swap' });
  }
  function moneyHtml() {
    var m = snap.money, sn = m.snap || {};
    var h = h1('Argent') + '<button class="primary wide" id="newExpense">' + ic('plus', 18) + ' Dépense / Revenu / Transfert</button>' +
      section('Comptes', '<div class="total"><span class="val" data-k="mad" data-v="' + m.total + '">' + M(m.total) + '</span></div>' + '<div class="list">' + m.accounts.map(function (a) {
        return '<div class="row"><div class="mid"><span class="t">' + esc(a.name) + '</span></div><b class="' + (a.balance < 0 ? 'bad' : '') + '">' + M(a.balance) + '</b></div>';
      }).join('') + '</div>');
    if (snap.cash) h += '<div class="pgap"></div>' + pickerHtml() + cashHtml();
    h += section('À recevoir / à payer', '<div class="grid">' +
      card('COD chez LIVCASH', F.money(sn.codLiv), 'livré, pas encore facturé') +
      card('Payé par LIVCASH', F.money(sn.invRecv), 'pas encore reçu') +
      card('Dette fournisseurs', F.money(sn.supDebt)) + card('Stock (au coût)', F.money(sn.stockVal)) + '</div>' +
      (m.suppliers.length ? '<h3>Par fournisseur</h3><div class="list">' + m.suppliers.map(function (s) {
        return '<div class="row"><div class="mid"><span class="t">' + esc(s.name) + '</span></div><b>' + M(s.owed) + '</b></div>';
      }).join('') + '</div>' : ''));
    var pend = {};
    outbox().forEach(function (x) { if (x.action === 'invoice') pend['i:' + x.form.ref] = 1; if (x.action === 'cost') pend['c:' + x.form.id] = 1; });
    var accs = m.accounts.map(function (a) { return a.name; });
    if (m.invoices && m.invoicesCount) h += section('LIVCASH a payé — à recevoir', '<p class="muted small">' + m.invoicesCount + ' facture(s) · ' + F.money(m.invoicesTotal) + '. Touchez Reçu quand l\'argent est arrivé.</p><div class="list">' +
      m.invoices.map(function (x) {
        var acc = x.account || 'Cash';
        return '<div class="row two"><div class="mid"><span class="t"><b>' + esc(x.ref) + '</b> · ' + M(x.total) + '</span><span class="meta">payée ' + F.day(x.paid) + ' · ' + x.parcels + ' colis</span></div>' +
          (pend['i:' + x.ref] || done('i:' + x.ref) ? doneTag('Reçu', pend['i:' + x.ref]) : '<div class="act"><select data-invacc="' + esc(x.ref) + '">' + opts(accs.indexOf(acc) >= 0 ? accs : accs.concat([acc]), acc) + '</select>' +
          '<button class="ok" data-inv="' + esc(x.ref) + '" data-total="' + x.total + '">' + ic('check', 16) + ' Reçu</button></div>') + '</div>';
      }).join('') + '</div>', { icon: 'receipt', count: m.invoicesCount });
    if (m.costs && m.costsCount) h += section('Coûts d\'achat à confirmer', '<p class="muted small">Prix d\'achat unitaire → sert au bénéfice. OK = copié dans Product Costs.</p><div class="list">' +
      m.costs.map(function (x) {
        return '<div class="row two"><div class="mid"><span class="t"><b>' + esc(x.product) + '</b> ' + esc(x.size) + ' ' + esc(x.color) + '</span><span class="meta">' + F.day(x.date) + ' · ' + x.qty + ' pcs' + (x.supplier ? ' · ' + esc(x.supplier) : '') + '</span></div>' +
          (pend['c:' + x.id] || done('c:' + x.id) ? doneTag('Coût OK', pend['c:' + x.id]) : '<div class="act"><input class="unit" inputmode="decimal" data-unit="' + esc(x.id) + '" value="' + (x.unit > 0 ? x.unit : '') + '" placeholder="DH"><button class="ok" data-cost="' + esc(x.id) + '">OK</button></div>') + '</div>';
      }).join('') + '</div>', { icon: 'tag', count: m.costsCount });
    h += section('Dernières opérations', m.last.length ? '<div class="list">' + m.last.map(function (x) {
      var inc = x.type === 'Income', exp = x.type === 'Expense', sign = inc ? '+' : exp ? '−' : '⇄';
      return '<div class="row"><span class="tile ' + (inc ? 'good' : exp ? 'bad' : '') + '">' + ic(inc ? 'in' : exp ? 'out' : 'swap', 16) + '</span><div class="mid"><span class="t">' + esc(x.category) + '</span><span class="meta">' + F.day(x.date) + ' · ' + esc(x.account) + (x.to ? ' → ' + esc(x.to) : '') + (x.note ? ' · ' + esc(x.note) : '') + '</span></div>' +
        '<b class="' + (inc ? 'good' : exp ? 'bad' : '') + '">' + sign + ' ' + M(x.amount) + '</b></div>';
    }).join('') + '</div>' : '<p class="muted">—</p>');
    return h;
  }

  /* ───────── Stock ───────── */
  function stockHtml() {
    var s = snap.stock, h = h1('Stock') + '<button class="primary wide" id="newReceive">' + ic('pkgplus', 18) + ' Réception de stock / correction</button>';
    h += '<div class="grid">' + card('Pièces dispo', F.int(s.totals.units), '', '', ['int', s.totals.units]) + card('Variantes à 0', F.int(s.totals.zero), 'sur ' + s.totals.variants, '', ['int', s.totals.zero]) + '</div>';
    h += '<div class="search"><span class="field">' + ic('search', 18) + '<input id="q" type="search" placeholder="Chercher un produit, une couleur…" value="' + esc(state.q) + '"></span></div>';
    if (state.product) {
      var vs = s.variants.filter(function (v) { return v.p === state.product; }), g = F.grid(vs);
      h += '<section><h2><button class="back" id="backList" aria-label="Retour">' + ic('left', 20) + '</button><span class="h2t">' + esc(state.product) + '</span></h2>' +
        '<div class="tablewrap"><table class="sgrid"><tr><th></th>' + g.sizes.map(function (z) { return '<th>' + esc(z || '—') + '</th>'; }).join('') + '</tr>' +
        g.colors.map(function (c) {
          return '<tr><th>' + esc(c || '—') + '</th>' + g.sizes.map(function (z) {
            var v = g.cell(z, c);
            if (!v) return '<td class="na">·</td>';
            return '<td class="' + (v.a <= 0 ? 'zero' : v.a <= 2 ? 'low' : '') + '">' + v.a + (v.w ? '<small>' + ic('clock', 10) + v.w + '</small>' : '') + '</td>';
          }).join('') + '</tr>';
        }).join('') + '</table></div><p class="muted small">' + ic('clock', 12) + ' = commandes confirmées qui attendent cette variante</p></section>';
    } else if (state.q) {
      var prods = {};
      s.variants.forEach(function (v) { if (F.matches(v.p + ' ' + v.s + ' ' + v.c, state.q)) { prods[v.p] = prods[v.p] || { a: 0, n: 0 }; prods[v.p].a += Math.max(v.a, 0); prods[v.p].n++; } });
      var names = Object.keys(prods).sort();
      h += section('Résultats', names.length ? '<div class="list">' + names.map(function (p) {
        return '<button class="row" data-prod="' + esc(p) + '"><div class="mid"><span class="t">' + esc(p) + '</span><span class="meta">' + prods[p].n + ' variantes</span></div><b>' + prods[p].a + '</b>' + ic('right', 16, 'chev') + '</button>';
      }).join('') + '</div>' : '<p class="muted">Aucun produit.</p>', { count: names.length });
    } else {
      h += section('À réapprovisionner', s.restock.length ? '<div class="list">' + s.restock.map(function (v) {
        return '<button class="row" data-prod="' + esc(v.p) + '"><div class="mid"><span class="t">' + esc(v.p) + '</span><span class="meta">' + esc(v.s) + ' · ' + esc(v.c) + '</span>' +
          (v.w ? '<span class="meta bad">' + ic('clock', 12) + ' ' + v.w + ' commande(s) en attente</span>' : '') + '</div>' + pill(v.a, v.a <= 0 ? 'bad' : 'warn') + ic('right', 16, 'chev') + '</button>';
      }).join('') + '</div>' : okEmpty('Rien à signaler'), { count: s.restockCount });
    }
    return h;
  }

  /* ───────── Livraison ───────── */
  function deliveryHtml() {
    var d = snap.delivery, h = h1('Livraison');
    h += '<div class="grid">' + card('En livraison', F.int(d.inDelivery), '', '', ['int', d.inDelivery], '', '#bystat') + card('Hors-zone', F.int(d.horsZoneCount), '', d.horsZoneCount ? 'neg' : '', ['int', d.horsZoneCount], '', '#hz') +
      card('Bloqués > ' + d.lateDays + ' j', F.int(d.stuckCount), '', d.stuckCount ? 'warnc' : '', ['int', d.stuckCount], '', '#stuck') + card('Retours en attente', F.int(d.pendingReturn), '', '', ['int', d.pendingReturn], '', '#ret') + '</div>';
    h += section('Par statut', bars(d.byStatut), { id: 'bystat', icon: 'truck' });
    h += section('Hors-zone', parcels(d.horsZone, d.horsZoneCount), { id: 'hz', icon: 'pinoff', sev: d.horsZoneCount ? 'bad' : '', count: d.horsZoneCount });
    h += section('Bloqués > ' + d.lateDays + ' jours', parcels(d.stuck, d.stuckCount), { id: 'stuck', icon: 'timer', sev: d.stuckCount ? 'warn' : '', count: d.stuckCount });
    h += section('Retours pas encore revenus', chips(d.pendingByStatut) + parcels(d.pendingList, d.pendingReturn), { id: 'ret', icon: 'undo', count: d.pendingReturn });
    var ex = snap.exchanges, cl = snap.claims;
    if (ex) h += section('Échanges en cours', chips(ex.byStep.map(function (x) { return { label: x.label, count: x.count }; })) +
      (ex.late ? '<p class="small warn">' + ex.late + ' échange(s) ouverts depuis plus de ' + ex.lateDays + ' jours</p>' : '') +
      (ex.list.length ? '<div class="list">' + ex.list.map(function (x) {
        return '<div class="row"><div class="mid"><div class="t">' + code(x.code) + ' ' + esc(x.product) +
          (x.size ? ' ' + esc(x.size) : '') + (x.color ? ' ' + esc(x.color) : '') + '</div><div class="meta">' + esc(noEmoji(x.step)) + (x.city ? ' · ' + esc(x.city) : '') + '</div></div>' +
          '<div class="days ' + (x.days > ex.lateDays ? 'bad' : '') + '">' + (x.days === null ? '' : x.days + ' j') + '</div></div>';
      }).join('') + (ex.count > ex.list.length ? '<p class="muted center">+ ' + (ex.count - ex.list.length) + ' autres</p>' : '') + '</div>' : okEmpty('Aucun échange ouvert')),
      { id: 'exch', icon: 'repeat', sev: ex.late ? 'warn' : '', count: ex.count });
    else h += section('Échanges', chips(d.changes), { id: 'exch', icon: 'repeat' });
    if (cl) h += section('Réclamations LIVCASH', cl.count ?
      '<div class="grid">' + card('En attente', F.int(cl.count), F.money(cl.total) + ' en jeu', 'warnc', ['int', cl.count]) + card('Pas encore contactées', F.int(cl.notContacted), '', cl.notContacted ? 'neg' : '', ['int', cl.notContacted]) + '</div>' +
      (cl.results.length > 1 ? '<h3>Résultats</h3>' + chips(cl.results) : '') +
      '<h3>Les plus anciennes</h3><div class="list">' + cl.list.map(function (x) {
        return '<div class="row"><div class="mid"><div class="t">' + code(x.code) + ' ' + esc(x.product) + '</div>' +
          '<div class="meta">' + esc(x.statut) + ' · ' + F.money(x.price) + (x.contacted ? ' · contactée ' + F.day(x.contacted) + (x.canal ? ' (' + esc(x.canal) + ')' : '') : ' · pas contactée') + '</div>' +
          (x.answer ? '<div class="meta">' + ic('msg', 14) + ' ' + esc(x.answer) + '</div>' : '') + '</div><div class="days ' + (x.days > 30 ? 'bad' : '') + '">' + (x.days === null ? '' : x.days + ' j') + '</div></div>';
      }).join('') + (cl.count > cl.list.length ? '<p class="muted center">+ ' + (cl.count - cl.list.length) + ' autres dans la feuille</p>' : '') + '</div>' +
      '<p class="muted small">On note le contact et le résultat dans l\'onglet Réclamations LIVCASH du fichier équipe.</p>' : okEmpty('Aucune réclamation en attente'),
      { id: 'claims', icon: 'msgwarn', sev: cl.notContacted ? 'warn' : '', count: cl.count });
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
    return '<div class="fhead"><h2>' + title + '</h2><button class="txtbtn" id="fClose">' + ic('x', 16) + ' Annuler</button></div>' +
      (state.formErr.length ? '<div class="banner errs">' + ic('alert', 16) + '<span>' + state.formErr.map(esc).join('<br>') + '</span></div>' : '');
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
    return '<section class="form">' + formHead('Opération') +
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
    var h = '<section class="form">' + formHead('Stock') +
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
    return h1('Réglages') + section('Connexion', '<label>URL du script (…/exec)<input id="sUrl" type="url" value="' + esc(cfg.url) + '" placeholder="https://script.google.com/macros/s/…/exec"></label>' +
      '<label>Votre clé personnelle<input id="sKey" type="password" value="' + esc(cfg.key) + '" autocomplete="off"></label>' +
      '<div class="btns"><button class="primary" id="sSave">Enregistrer</button><button id="sTest">Tester</button></div>' +
      (state.user ? '<p class="good">Connecté : ' + esc(state.user) + '</p>' : '')) +
      section('Sécurité', '<p class="muted small">Code demandé à l\'ouverture de l\'app.</p><div class="btns"><button id="sPin">' + (localStorage.getItem(LS.pin) ? 'Changer le code' : 'Créer un code') + '</button>' +
        (localStorage.getItem(LS.pin) ? '<button id="sPinOff">Enlever le code</button>' : '') + '</div>' +
        '<div class="btns wipe"><button id="sWipe" class="danger txtbtn">Effacer les données de ce téléphone</button></div>') +
      outboxHtml() +
      section('Démo', '<label class="check"><input type="checkbox" id="sDemo"' + (cfg.demo ? ' checked' : '') + '> Mode démo (chiffres inventés, pour essayer)</label>') +
      '<p class="muted center small">Flonce Manager v' + VERSION + (snap ? ' · données de ' + esc(F.when(snap.at)) + (snap.buildMs ? ' · calcul serveur ' + (snap.buildMs / 1000).toFixed(1) + ' s' : '') : '') + '</p>';
  }

  function outboxHtml() {
    var ob = outbox(), sent = load(LS.sent) || [];
    var h = ob.length ? section('En attente', '<div class="list">' + ob.map(function (x) {
      return '<div class="row"><div class="mid"><span class="t">' + esc(x.label) + '</span><span class="meta">' + esc(F.when(x.at)) + '</span>' + (x.errors ? '<span class="meta bad">' + ic('alert', 12) + ' ' + x.errors.map(esc).join(' · ') + '</span>' : '') + '</div>' +
        '<button class="back" data-drop="' + esc(x.opId) + '" aria-label="Supprimer">' + ic('x', 18) + '</button></div>';
    }).join('') + '</div><div class="btns"><button id="obSend">Envoyer maintenant</button></div>', { icon: 'clock', count: ob.length }) : '';
    if (sent.length) h += section('Envoyé depuis ce téléphone', '<div class="list">' + sent.map(function (x) {
      return '<div class="row"><div class="mid"><span class="t">' + esc(x.label) + '</span><span class="meta">' + esc(F.when(x.at)) + '</span></div><span class="good">' + ic('check', 18) + '</span></div>';
    }).join('') + '</div>');
    return h;
  }

  /* ───────── events ───────── */
  function bind() {
    document.querySelectorAll('[data-go]').forEach(function (b) { b.onclick = function () {
      var g = b.dataset.go; if (!g) return;
      buzz();
      var parts = g.split('#'), tab = parts[0], id = parts[1];
      if (tab && tab !== state.tab) { state.tab = tab; render(); window.scrollTo(0, 0); }
      if (id) { var el = document.getElementById(id); if (el) setTimeout(function () { var y = el.getBoundingClientRect().top + window.scrollY - 64; window.scrollTo({ top: y, behavior: 'smooth' }); }, tab ? 60 : 0); }
    }; });
    if ($('todoMore')) $('todoMore').onclick = function () { buzz(); state.allTodo = !state.allTodo; var y = window.scrollY; render(); window.scrollTo(0, y); };
    document.querySelectorAll('[data-client]').forEach(function (b) { b.onclick = function () { state.tab = 'client'; window.scrollTo(0, 0); lookup(b.dataset.client); }; });
    if ($('cform')) $('cform').onsubmit = function (e) { e.preventDefault(); lookup($('cq').value); };
    document.querySelectorAll('[data-stock]').forEach(function (b) { b.onclick = function () { state.tab = 'stock'; state.q = ''; state.product = b.dataset.stock; render(); window.scrollTo(0, 0); }; });
    document.querySelectorAll('[data-per]').forEach(function (b) {
      b.onclick = function () {
        buzz(); var y = window.scrollY;
        if (b.dataset.per === 'custom') { state.pickOpen = !state.pickOpen; render(); window.scrollTo(0, y); return; }
        state.per = { key: b.dataset.per, from: '', to: '' }; state.pickOpen = false; state.allCash = false; state.anim = true; render(); window.scrollTo(0, y);
      };
    });
    if ($('pOk')) $('pOk').onclick = function () {
      var a = $('pFrom').value, z = $('pTo').value;
      if (!a || !z) { toast('Choisissez les deux dates'); return; }
      buzz(); var y = window.scrollY;
      state.per = { key: 'custom', from: a, to: z }; state.pickOpen = false; state.allCash = false; state.anim = true; render(); window.scrollTo(0, y);
    };
    if ($('cashMore')) $('cashMore').onclick = function () { buzz(); state.allCash = !state.allCash; var y = window.scrollY; render(); window.scrollTo(0, y); };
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
      if (dy * .5 >= LIM && (cfg.url || cfg.demo)) { buzz(); ptr.style.transform = 'translateY(10px)'; ptr.innerHTML = ic('refresh', 18, 'spin'); refresh(true).then(function () { ptr.style.transform = ''; ptr.style.opacity = 0; ptr.innerHTML = ic('refresh', 18); }); }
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

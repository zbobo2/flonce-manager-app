/* Pure formatting helpers (browser + node tests). No data, no secrets. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Fmt = factory();
})(this, function () {
  'use strict';
  function group(n) {
    var s = String(Math.round(Math.abs(n)));
    return s.replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  }
  // 1234.5 -> "1 235 DH" ; null -> "—"
  function money(n) {
    if (n === null || n === undefined || isNaN(n)) return '—';
    return (n < 0 ? '−' : '') + group(n) + ' DH';
  }
  function int(n) { return n === null || n === undefined || isNaN(n) ? '—' : (n < 0 ? '−' : '') + group(n); }
  // 0.8013 -> "80 %"
  function pct(r) { return r === null || r === undefined || isNaN(r) ? '—' : Math.round(r * 100) + ' %'; }
  function ratio(r) { return r === null || r === undefined || isNaN(r) ? '—' : (Math.round(r * 10) / 10).toFixed(1) + '×'; }
  function value(kind, v) { return kind === 'mad' ? money(v) : kind === 'pct' ? pct(v) : kind === 'x' ? ratio(v) : int(v); }
  // change vs previous period -> { text, cls } ; good = true (up is good), false (up is bad), null (neutral)
  function delta(kind, cur, prev, good) {
    if (cur === null || prev === null || cur === undefined || prev === undefined || isNaN(cur) || isNaN(prev)) return { text: '', cls: '' };
    var d = cur - prev;
    if (Math.abs(d) < 1e-9) return { text: '= ', cls: 'flat' };
    var text;
    if (kind === 'pct') text = (d > 0 ? '+' : '−') + Math.round(Math.abs(d) * 100) + ' pt';
    else if (prev !== 0) text = (d > 0 ? '+' : '−') + Math.round(Math.abs(d / prev) * 100) + ' %';
    else text = (d > 0 ? '+' : '−') + (kind === 'mad' ? money(Math.abs(d)) : group(Math.abs(d)));
    var cls = good === null ? 'flat' : ((d > 0) === good ? 'up' : 'down');
    return { text: text, cls: cls };
  }
  // ISO time -> "HH:MM" (today) or "dd/MM HH:MM"
  function when(iso, now) {
    if (!iso) return '';
    var d = new Date(iso), n = now || new Date();
    var p = function (x) { return (x < 10 ? '0' : '') + x; };
    var hm = p(d.getHours()) + ':' + p(d.getMinutes());
    return d.toDateString() === n.toDateString() ? hm : p(d.getDate()) + '/' + p(d.getMonth() + 1) + ' ' + hm;
  }
  // 'yyyy-mm-dd' -> 'dd/MM'
  function day(k) { var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(k || ''); return m ? m[3] + '/' + m[2] : (k || ''); }
  function esc(s) {
    return String(s === null || s === undefined ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  // search: every word of q must appear in text (accents / case ignored)
  function fold(s) { return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, ''); }
  function matches(text, q) {
    var t = fold(text);
    return fold(q).split(/\s+/).filter(Boolean).every(function (w) { return t.indexOf(w) >= 0; });
  }
  // stock variants [{p,s,c,a,w}] of one product -> { sizes, colors, cell(size,color) }
  var SIZE_ORDER = ['XS', 'S', 'M', 'L', 'XL', 'XXL', '2XL', '3XL', '4XL', '5XL', 'TU', 'STD'];
  function grid(variants) {
    var sizes = [], colors = [], map = {};
    variants.forEach(function (v) {
      if (sizes.indexOf(v.s) < 0) sizes.push(v.s);
      if (colors.indexOf(v.c) < 0) colors.push(v.c);
      map[v.s + '|' + v.c] = v;
    });
    sizes.sort(function (a, b) {
      var i = SIZE_ORDER.indexOf(String(a).toUpperCase()), j = SIZE_ORDER.indexOf(String(b).toUpperCase());
      if (i < 0 && j < 0) return String(a).localeCompare(String(b), 'fr', { numeric: true });
      return (i < 0 ? 99 : i) - (j < 0 ? 99 : j);
    });
    colors.sort(function (a, b) { return String(a).localeCompare(String(b), 'fr'); });
    return { sizes: sizes, colors: colors, cell: function (s, c) { return map[s + '|' + c] || null; } };
  }
  /* ── date picker: periods are summed on the phone from the API's per-day block (same rules as the server) ── */
  function p2(x) { return (x < 10 ? '0' : '') + x; }
  function dms(k) { return Date.UTC(+k.slice(0, 4), +k.slice(5, 7) - 1, +k.slice(8, 10)); }
  function dkey(ms) { var d = new Date(ms); return d.getUTCFullYear() + '-' + p2(d.getUTCMonth() + 1) + '-' + p2(d.getUTCDate()); }
  function addDays(k, n) { return dkey(dms(k) + n * 864e5); }
  function localKey(d) { d = d || new Date(); return d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate()); }
  var PLABEL = { today: 'Aujourd\'hui', yesterday: 'Hier', week: '7 derniers jours', month: 'Ce mois' };
  // key = today | yesterday | week | month | custom (from, to) -> { key, from, to, pfrom, pto, label }
  function period(key, t, from, to) {
    var r;
    if (key === 'yesterday') { var y = addDays(t, -1); r = { from: y, to: y, pfrom: addDays(t, -2), pto: addDays(t, -2) }; }
    else if (key === 'week') r = { from: addDays(t, -6), to: t, pfrom: addDays(t, -13), pto: addDays(t, -7) };
    else if (key === 'month') {
      var yy = +t.slice(0, 4), mm = +t.slice(5, 7), dd = +t.slice(8, 10), py = mm === 1 ? yy - 1 : yy, pm = mm === 1 ? 12 : mm - 1;
      var pLast = new Date(Date.UTC(yy, mm - 1, 0)).getUTCDate();
      r = { from: t.slice(0, 8) + '01', to: t, pfrom: py + '-' + p2(pm) + '-01', pto: py + '-' + p2(pm) + '-' + p2(Math.min(dd, pLast)) };
    } else if (key === 'custom' && from && to) {
      if (from > to) { var x = from; from = to; to = x; }
      var n = Math.round((dms(to) - dms(from)) / 864e5) + 1;
      r = { from: from, to: to, pfrom: addDays(from, -n), pto: addDays(from, -1) };
    } else { key = 'today'; r = { from: t, to: t, pfrom: addDays(t, -1), pto: addDays(t, -1) }; }
    r.key = key;
    r.label = PLABEL[key] || (r.from === r.to ? day(r.from) : day(r.from) + ' → ' + day(r.to));
    return r;
  }
  var SUMS = ['orders', 'confirmed', 'confirmedCnf', 'sent', 'delivered', 'revenue', 'cogs', 'noCost', 'ship', 'failed', 'ads', 'other', 'collected'];
  function rt(a, b) { return b ? a / b : null; }
  // days = API block {from, to, n, m, conf, products, prod}. -> sums + rates (as appKpis_), conf chips, top products; null when the
  // window is wholly outside the data (no comparison then). partial = the window starts before the first day of data.
  function sumDays(days, from, to, topMax) {
    if (!days || !days.n || to < days.from || from > days.to) return null;
    var a = Math.max(0, Math.round((dms(from) - dms(days.from)) / 864e5)), b = Math.min(days.n - 1, Math.round((dms(to) - dms(days.from)) / 864e5));
    var k = {}, i;
    SUMS.forEach(function (m) { var s = 0, arr = days.m[m] || []; for (i = a; i <= b; i++) s += arr[i] || 0; k[m] = s; });
    k.gross = k.revenue - k.cogs - k.ship; k.net = k.gross - k.ads - k.other;
    k.confRate = rt(k.confirmed, k.orders); k.delRate = rt(k.delivered, k.delivered + k.failed); k.retRate = rt(k.failed, k.delivered + k.failed);
    k.aov = rt(k.revenue, k.delivered); k.cpd = rt(k.ads, k.delivered); k.roas = rt(k.revenue, k.ads); k.margin = rt(k.net, k.revenue);
    k.partial = from < days.from;
    k.conf = Object.keys(days.conf || {}).map(function (lb) { var s = 0; for (i = a; i <= b; i++) s += days.conf[lb][i] || 0; return { label: lb, count: s }; })
      .filter(function (c) { return c.count > 0; }).sort(function (x, y) { return y.count - x.count || (x.label < y.label ? -1 : 1); });
    var by = {};
    (days.prod || []).forEach(function (r) {
      if (r[0] < a || r[0] > b) return;
      var n = days.products[r[1]], x = by[n] = by[n] || { p: n, del: 0, rev: 0, gross: 0, fail: 0 };
      x.del += r[2]; x.rev += r[3]; x.fail += r[5];
      if (r[2]) x.gross = x.gross === null || r[4] === null ? null : x.gross + r[4];
    });
    k.top = Object.keys(by).map(function (n) { var x = by[n]; x.delRate = rt(x.del, x.del + x.fail); return x; }).filter(function (x) { return x.del > 0; })
      .sort(function (x, y) { return y.rev - x.rev || y.del - x.del || (x.p < y.p ? -1 : 1); }).slice(0, topMax || 8);
    return k;
  }
  // Cash Book lines [{date, type, category, amount, ...}] -> money in / out of a window (transfers moved, not counted)
  function cashSum(cash, from, to) {
    var r = { inc: 0, exp: 0, list: [], cats: [] }, cats = {};
    (cash || []).forEach(function (c) {
      if (c.date < from || c.date > to) return;
      r.list.push(c);
      if (c.type !== 'Income' && c.type !== 'Expense') return;
      if (c.type === 'Income') r.inc += c.amount; else r.exp += c.amount;
      var x = cats[c.type + '|' + c.category] = cats[c.type + '|' + c.category] || { category: c.category, type: c.type, amount: 0, n: 0 };
      x.amount += c.amount; x.n++;
    });
    r.net = r.inc - r.exp;
    r.cats = Object.keys(cats).map(function (k) { return cats[k]; }).sort(function (x, y) { return y.amount - x.amount; });
    return r;
  }
  return { money: money, int: int, pct: pct, ratio: ratio, value: value, delta: delta, when: when, day: day, esc: esc, matches: matches, grid: grid,
    period: period, sumDays: sumDays, cashSum: cashSum, addDays: addDays, localKey: localKey };
});

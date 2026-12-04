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
  return { money: money, int: int, pct: pct, ratio: ratio, value: value, delta: delta, when: when, day: day, esc: esc, matches: matches, grid: grid };
});

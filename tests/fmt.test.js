// node tests/fmt.test.js
'use strict';
const assert = require('assert');
const F = require('../app/fmt.js');
const t = [];
const test = (n, f) => t.push([n, f]);
test('money / pct / int', () => {
  assert.strictEqual(F.money(1234.4), '1 234 DH');
  assert.strictEqual(F.money(-50), '−50 DH');
  assert.strictEqual(F.money(null), '—');
  assert.strictEqual(F.pct(0.8013), '80 %');
  assert.strictEqual(F.ratio(3.456), '3.5×');
});
test('delta: % change, points for rates, colour by good/bad', () => {
  assert.deepStrictEqual(F.delta('int', 120, 100, true), { text: '+20 %', cls: 'up' });
  assert.deepStrictEqual(F.delta('pct', 0.7, 0.8, true), { text: '−10 pt', cls: 'down' });
  assert.deepStrictEqual(F.delta('mad', 50, 0, false), { text: '+50 DH', cls: 'down' });
  assert.strictEqual(F.delta('int', null, 3, true).text, '');
});
test('esc blocks HTML', () => assert.strictEqual(F.esc('<b a="x">&\''), '&lt;b a=&quot;x&quot;&gt;&amp;&#39;'));
test('search ignores case and accents, needs every word', () => {
  assert.ok(F.matches('Jupe Plissée Noir', 'plissee noir'));
  assert.ok(!F.matches('Jupe Plissée Noir', 'plissee beige'));
});
test('stock grid sorts sizes S..XL', () => {
  const g = F.grid([{ p: 'A', s: 'XL', c: 'Noir', a: 1 }, { p: 'A', s: 'S', c: 'Beige', a: 2 }, { p: 'A', s: 'M', c: 'Noir', a: 0 }]);
  assert.deepStrictEqual(g.sizes, ['S', 'M', 'XL']); assert.deepStrictEqual(g.colors, ['Beige', 'Noir']);
  assert.strictEqual(g.cell('S', 'Beige').a, 2); assert.strictEqual(g.cell('S', 'Noir'), null);
});
test('period: today / yesterday / 7 days / month / custom, with the previous window (same as the API)', () => {
  const t = '2026-12-04';
  const q = (k, a, b) => { const r = F.period(k, t, a, b); return [r.from, r.to, r.pfrom, r.pto, r.label].join(' '); };
  assert.strictEqual(q('today'), "2026-12-04 2026-12-04 2026-12-03 2026-12-03 Aujourd'hui");
  assert.strictEqual(q('yesterday'), '2026-12-03 2026-12-03 2026-12-02 2026-12-02 Hier');
  assert.strictEqual(q('week'), '2026-11-28 2026-12-04 2026-11-21 2026-11-27 7 derniers jours');
  assert.strictEqual(q('month'), '2026-12-01 2026-12-04 2026-11-01 2026-11-04 Ce mois');
  assert.strictEqual(F.period('month', '2026-03-31').pto, '2026-02-28');
  assert.strictEqual(F.period('month', '2026-01-15').pfrom, '2025-12-01');
  assert.strictEqual(q('custom', '2026-11-30', '2026-11-21'), '2026-11-21 2026-11-30 2026-11-11 2026-11-20 21/11 → 30/11');
  assert.strictEqual(q('custom', '2026-11-30', '2026-11-30'), '2026-11-30 2026-11-30 2026-11-29 2026-11-29 30/11');
  assert.strictEqual(F.addDays('2026-03-01', -1), '2026-02-28');
});
test('sumDays: sums, rates, conf chips, top products; null outside the data', () => {
  const z = (a) => a;
  const days = { from: '2026-12-01', to: '2026-12-03', n: 3,
    m: { orders: [2, 0, 3], confirmed: [1, 0, 2], confirmedCnf: [0, 1, 2], sent: [0, 0, 1], delivered: [1, 0, 1], revenue: [300, 0, 250], cogs: [0, 0, 100],
      noCost: [1, 0, 0], ship: [18, 0, 25], failed: [0, 0, 1], ads: [0, 0, 100], other: [50, 0, 0], collected: [0, 0, 0] },
    conf: { Confirmed: [1, 0, 2], Cancelled: [1, 0, 1] }, products: ['Abaya', 'Jupe'], prod: [[0, 0, 1, 300, null, 0], [2, 1, 1, 250, 125, 0], [2, 0, 0, 0, 0, 1]] };
  const k = F.sumDays(days, '2026-12-01', '2026-12-03');
  assert.strictEqual(k.orders, 5); assert.strictEqual(k.revenue, 550); assert.strictEqual(k.gross, 550 - 100 - 43); assert.strictEqual(k.net, 407 - 150);
  assert.strictEqual(k.delRate, 2 / 3); assert.strictEqual(k.roas, 5.5); assert.strictEqual(k.partial, false);
  assert.deepStrictEqual(k.conf, [{ label: 'Confirmed', count: 3 }, { label: 'Cancelled', count: 2 }]);
  assert.deepStrictEqual(k.top.map((x) => [x.p, x.del, x.rev, x.gross, x.fail]), [['Abaya', 1, 300, null, 1], ['Jupe', 1, 250, 125, 0]]);
  const y = F.sumDays(days, '2026-11-25', '2026-12-01');
  assert.strictEqual(y.orders, 2); assert.strictEqual(y.partial, true);
  assert.strictEqual(F.sumDays(days, '2026-11-01', '2026-11-30'), null);
  assert.strictEqual(F.sumDays(null, '2026-12-01', '2026-12-01'), null);
  z();
});
test('cashSum: in / out / net per period, transfers listed but not counted', () => {
  const c = [{ date: '2026-12-03', type: 'Expense', category: 'FB Ads', amount: 100 }, { date: '2026-12-02', type: 'Income', category: 'LIVCASH payout', amount: 900 },
    { date: '2026-12-02', type: 'Transfer', category: 'Transfer', amount: 500 }, { date: '2026-11-30', type: 'Expense', category: 'FB Ads', amount: 70 }];
  const r = F.cashSum(c, '2026-12-01', '2026-12-04');
  assert.deepStrictEqual([r.inc, r.exp, r.net, r.list.length, r.cats.length], [900, 100, 800, 3, 2]);
  assert.strictEqual(r.cats[0].category, 'LIVCASH payout');
});
test('repo holds no secret: no script URL or key in app files', () => {
  const fs = require('fs'), path = require('path'), dir = path.join(__dirname, '..', 'app');
  fs.readdirSync(dir).filter((f) => /\.(js|html|json|webmanifest)$/.test(f)).forEach((f) => {
    const s = fs.readFileSync(path.join(dir, f), 'utf8');
    assert.ok(!/script\.google\.com\/macros\/s\/AKfy/.test(s), f + ' has a script URL');
    assert.ok(!/[0-9a-f]{32,}/i.test(s), f + ' has something like a key');
  });
});
test('app scripts parse (a syntax error = blank app on the phone)', () => {
  const fs = require('fs'), path = require('path'), vm = require('vm'), dir = path.join(__dirname, '..', 'app');
  ['app.js', 'fmt.js', 'sw.js'].forEach((f) => { new vm.Script(fs.readFileSync(path.join(dir, f), 'utf8'), { filename: f }); });
});
let fail = 0;
t.forEach(([n, f]) => { try { f(); console.log('ok  ' + n); } catch (e) { fail++; console.log('FAIL ' + n + ': ' + e.message); } });
process.exit(fail ? 1 : 0);

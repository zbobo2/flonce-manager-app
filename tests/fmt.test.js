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

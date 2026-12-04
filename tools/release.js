#!/usr/bin/env node
/* Release the PWA in ONE command (zero agent credit).
 *
 *   node tools/release.js "Confirmées card"            patch bump (2.1.1 -> 2.1.2), test, commit, push, wait until live
 *   node tools/release.js minor "date picker"          minor bump (2.1.1 -> 2.2.0)   ·  major / 3.0.0 also work
 *   node tools/release.js --dry-run                    every check, nothing written
 *   node tools/release.js --fix-eol                    put back the line endings of changed files (as in HEAD), drop added BOMs
 *
 * Steps: guards (no BOM added, line endings as in git) -> tests -> bump VERSION (app.js) and CACHE (sw.js) together ->
 * git commit + push -> poll the live app.js until GitHub Pages serves the new VERSION (Pages caches ~10 min).
 * Config: tools/release.config.json (no secrets: this repo is public).
 */
'use strict';
const fs = require('fs'), path = require('path'), cp = require('child_process'), https = require('https');
const ROOT = path.resolve(__dirname, '..');
const cfg = JSON.parse(fs.readFileSync(path.join(__dirname, 'release.config.json'), 'utf8'));
const args = process.argv.slice(2), DRY = args.includes('--dry-run');
const C = { red: (s) => '\x1b[31m' + s + '\x1b[0m', green: (s) => '\x1b[32m' + s + '\x1b[0m', dim: (s) => '\x1b[2m' + s + '\x1b[0m' };
const ok = (m) => console.log(C.green('✔ ') + m);
const fail = (m, hint) => { console.error(C.red('✘ ' + m)); if (hint) console.error('  → ' + hint); process.exit(1); };
const sh = (cmd) => cp.execSync(cmd, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const run = (cmd) => cp.spawnSync(cmd, { cwd: ROOT, shell: true, stdio: 'inherit' }).status === 0;
const TEXT_EXT = /\.(js|json|md|html|css|webmanifest|txt|yml)$/i;

function hasBom(b) { return b.length >= 3 && b[0] === 0xEF && b[1] === 0xBB && b[2] === 0xBF; }
function eolOf(t) { const crlf = (t.match(/\r\n/g) || []).length, lf = (t.match(/\n/g) || []).length - crlf; return !crlf && !lf ? 'none' : crlf >= lf ? 'crlf' : 'lf'; }
function toEol(t, e) { const lf = t.replace(/\r\n/g, '\n'); return e === 'crlf' ? lf.replace(/\n/g, '\r\n') : lf; }
function list(cmd) { try { return sh(cmd).split(/\r?\n/).filter((f) => f && TEXT_EXT.test(f) && fs.existsSync(path.join(ROOT, f))); } catch (e) { return []; } }
function head(f) { try { return sh('git show "HEAD:' + f + '"'); } catch (e) { return null; } }
function autoCrlf() { try { return sh('git config core.autocrlf').trim() === 'true'; } catch (e) { return false; } }
function issues() {
  const norm = autoCrlf(); // git converts line endings itself: a CRLF/LF difference cannot reach the repo
  const changed = list('git diff --name-only HEAD'), fresh = list('git ls-files --others --exclude-standard'), out = { bom: [], eol: [] };
  changed.concat(fresh).forEach((f) => {
    const buf = fs.readFileSync(path.join(ROOT, f)), h = head(f);
    if (hasBom(buf) && !(h !== null && h.charCodeAt(0) === 0xFEFF)) out.bom.push(f);
    if (h !== null && !norm) { const a = eolOf(h), b = eolOf(buf.toString('utf8')); if (a !== 'none' && b !== 'none' && a !== b) out.eol.push({ f, was: a, now: b }); }
  });
  return out;
}
// '2.1.1' + 'patch' | 'minor' | 'major' | 'x.y.z' -> next version
function bump(v, how) {
  if (/^\d+\.\d+\.\d+$/.test(how || '')) return how;
  const p = v.split('.').map(Number);
  if (how === 'major') return (p[0] + 1) + '.0.0';
  if (how === 'minor') return p[0] + '.' + (p[1] + 1) + '.0';
  return p[0] + '.' + p[1] + '.' + (p[2] + 1);
}
function get(url) {
  return new Promise((res) => https.get(url, { headers: { 'Cache-Control': 'no-cache' } }, (r) => { let s = ''; r.on('data', (c) => { s += c; }); r.on('end', () => res(s)); }).on('error', () => res('')));
}

async function main() {
  if (args.includes('--fix-eol')) {
    const x = issues();
    x.eol.forEach((e) => { const p = path.join(ROOT, e.f); fs.writeFileSync(p, toEol(fs.readFileSync(p, 'utf8'), e.was)); console.log('  ' + e.f + ': ' + e.now + ' → ' + e.was); });
    x.bom.forEach((f) => { const p = path.join(ROOT, f); fs.writeFileSync(p, fs.readFileSync(p).slice(3)); console.log('  ' + f + ': BOM removed'); });
    return ok('fixed ' + (x.eol.length + x.bom.length) + ' file(s)');
  }
  const words = args.filter((a) => !a.startsWith('--'));
  const how = /^(patch|minor|major|\d+\.\d+\.\d+)$/.test(words[0] || '') ? words.shift() : 'patch';
  const desc = words.join(' ').trim();
  if (!desc && !DRY) fail('say what changed', 'node tools/release.js "what changed"');

  const x = issues();
  if (x.bom.length) fail('BOM added at the start of: ' + x.bom.join(', '), 'node tools/release.js --fix-eol');
  if (x.eol.length) fail('line endings changed: ' + x.eol.map((e) => e.f + ' ' + e.was + '→' + e.now).join(', '), 'node tools/release.js --fix-eol');
  ok('no BOM, line endings as in git');

  for (const t of cfg.tests) if (!run(t)) fail('tests failed: ' + t);
  ok('tests green');

  const appP = path.join(ROOT, cfg.appJs), swP = path.join(ROOT, cfg.swJs);
  const app = fs.readFileSync(appP, 'utf8'), sw = fs.readFileSync(swP, 'utf8');
  const vm = /VERSION = '(\d+\.\d+\.\d+)'/.exec(app), cm = new RegExp("CACHE = '" + cfg.cachePrefix + "(\\d+\\.\\d+\\.\\d+)'").exec(sw);
  if (!vm || !cm) fail('VERSION in ' + cfg.appJs + ' or CACHE in ' + cfg.swJs + ' not found');
  if (vm[1] !== cm[1]) console.log(C.dim('  note: VERSION ' + vm[1] + ' and CACHE ' + cm[1] + ' differed; both set now'));
  const next = bump(vm[1], how);
  if (DRY) return ok('dry run: would release ' + vm[1] + ' → ' + next);

  fs.writeFileSync(appP, app.replace(vm[0], "VERSION = '" + next + "'"));
  fs.writeFileSync(swP, sw.replace(cm[0], "CACHE = '" + cfg.cachePrefix + next + "'"));
  ok('version ' + vm[1] + ' → ' + next + ' (app.js + sw.js)');

  const msgFile = path.join(require('os').tmpdir(), 'release-msg-' + process.pid + '.txt');
  fs.writeFileSync(msgFile, 'v' + next + ': ' + desc + (cfg.commitTrailer ? '\n\n' + cfg.commitTrailer : '') + '\n');
  if (!run('git add -A ' + cfg.commitPaths.join(' ')) || !run('git commit -q -F "' + msgFile + '"')) fail('git commit failed');
  fs.unlinkSync(msgFile);
  if (!run('git push -q')) fail('git push failed (nothing is live yet)', 'fix the network/login, then: git push');
  ok('pushed ' + sh('git rev-parse --short HEAD').trim());

  const t0 = Date.now(), limit = (cfg.pollMinutes || 8) * 60000;
  process.stdout.write('  waiting for GitHub Pages');
  while (Date.now() - t0 < limit) {
    const body = await get(cfg.liveAppJs + '?x=' + Date.now());
    if (body.indexOf("VERSION = '" + next + "'") >= 0) { console.log(''); return ok('LIVE: v' + next + ' after ' + Math.round((Date.now() - t0) / 1000) + ' s — close and reopen the app'); }
    process.stdout.write('.'); await new Promise((r) => setTimeout(r, 15000));
  }
  console.log(''); fail('not live after ' + (cfg.pollMinutes || 8) + ' min', 'check the Pages build in the repo Actions/Settings');
}
if (require.main === module) main();
module.exports = { bump, eolOf, hasBom };

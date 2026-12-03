#!/usr/bin/env node
'use strict';
/**
 * Stage the extension for signing:  npm run build   ->  dist/Gradia/
 *
 * Copies only what the panel needs at runtime: CSXS manifest, host script, UI (without ui/dev), core, the
 * Starter pack (if starter-gradients/*.gradia-pack exists locally) and the notices. Then run tools/sign.bat
 * (Windows) or tools/sign.sh (macOS) to produce dist/Gradia-<version>.zxp.
 */
var fs = require('fs');
var path = require('path');

var ROOT = path.join(__dirname, '..');
var OUT = path.join(ROOT, 'dist', 'Gradia');
var EXCLUDE = [/^ui[\\/]dev([\\/]|$)/, /(^|[\\/])\.debug$/, /(^|[\\/])\.DS_Store$/, /(^|[\\/])Thumbs\.db$/, /\.tmp$/, /^ui[\\/]assets[\\/]icon-256\.png$/];

function copyDir(rel) {
  var src = path.join(ROOT, rel);
  fs.readdirSync(src, { withFileTypes: true }).forEach(function (e) {
    var r = path.join(rel, e.name);
    if (EXCLUDE.some(function (x) { return x.test(r); })) return;
    if (e.isDirectory()) return copyDir(r);
    fs.mkdirSync(path.join(OUT, rel), { recursive: true });
    fs.copyFileSync(path.join(ROOT, r), path.join(OUT, r));
  });
}

function manifestVersion() {
  var m = /ExtensionBundleVersion="([^"]+)"/.exec(fs.readFileSync(path.join(ROOT, 'CSXS', 'manifest.xml'), 'utf8'));
  return m ? m[1] : '0.0.0';
}

function main() {
  var pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  var mv = manifestVersion();
  if (mv !== pkg.version) throw new Error('Version mismatch: manifest ' + mv + ' vs package.json ' + pkg.version);
  var ui = fs.readFileSync(path.join(ROOT, 'ui', 'js', 'license.js'), 'utf8');
  if (ui.indexOf("G.VERSION = '" + pkg.version + "'") < 0) throw new Error('ui/js/license.js G.VERSION does not match package.json ' + pkg.version);

  fs.rmSync(OUT, { recursive: true, force: true });
  ['CSXS', 'host', 'ui', 'core'].forEach(copyDir);
  ['THIRD_PARTY_NOTICES.md', 'LICENSE'].forEach(function (f) {
    if (fs.existsSync(path.join(ROOT, f))) fs.copyFileSync(path.join(ROOT, f), path.join(OUT, f));
  });
  var starterDir = path.join(ROOT, 'starter-gradients'), packs = [];
  if (fs.existsSync(starterDir)) packs = fs.readdirSync(starterDir).filter(function (f) { return /\.gradia-pack$/.test(f); });
  if (packs.length) {
    fs.mkdirSync(path.join(OUT, 'starter'), { recursive: true });
    packs.forEach(function (f) { fs.copyFileSync(path.join(starterDir, f), path.join(OUT, 'starter', f)); });
  }
  // the dev shim must never ship: the panel would run against an in-memory file system
  if (fs.existsSync(path.join(OUT, 'ui', 'dev'))) throw new Error('ui/dev leaked into the build');

  var count = 0, bytes = 0;
  (function walk(d) { fs.readdirSync(d, { withFileTypes: true }).forEach(function (e) { var f = path.join(d, e.name); if (e.isDirectory()) walk(f); else { count++; bytes += fs.statSync(f).size; } }); })(OUT);
  console.log('Staged Gradia ' + pkg.version + ' in ' + path.relative(ROOT, OUT) + ': ' + count + ' files, ' + (bytes / 1024 / 1024).toFixed(2) + ' MB');
  console.log(packs.length ? 'Starter pack included: ' + packs.join(', ') : 'No starter pack found in starter-gradients/ (run npm run starter first to include one).');
  console.log('Next: tools\\sign.bat (Windows) or tools/sign.sh (macOS) to make the .zxp');
}

main();

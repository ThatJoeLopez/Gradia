'use strict';
var test = require('node:test');
var assert = require('node:assert');
var fs = require('fs');
var os = require('os');
var path = require('path');
var L = require('../core/library');
var G = require('../core/gradient');
var T = require('../core/thumbnail');

function tmpdir() { return fs.mkdtempSync(path.join(os.tmpdir(), 'gradia-test-')); }

function lib(dirs) {
  var l = L.createLibrary({ fs: fs, path: path, stateFile: path.join(dirs.state, 'state.json') });
  l.setSources([
    { id: 'personal', label: 'My Library', dir: dirs.personal, writable: true },
    { id: 'team', label: 'Team', dir: dirs.team, writable: dirs.teamWritable !== false },
    { id: 'starter', label: 'Starter', presets: [G.normalize({ name: 'Gold', category: 'Metallic' })] }
  ]);
  return l;
}

test('library: save, reload, folders from disk, rename, move, duplicate, delete to trash', async function () {
  var root = tmpdir(), dirs = { personal: path.join(root, 'me'), team: path.join(root, 'team'), state: root };
  var a = lib(dirs);
  await a.load();
  assert.strictEqual(a.entries().length, 1);   // starter only
  var s = await a.save(G.normalize({ name: 'Sunset', category: 'Warm/Evening' }), { sourceId: 'personal' });
  assert.ok(fs.existsSync(s.entry.file));
  assert.ok(s.entry.file.indexOf(path.join('Warm', 'Evening')) > 0);
  var b = lib(dirs); await b.load();
  assert.strictEqual(b.entries().length, 2);
  assert.deepStrictEqual(b.folders('personal'), ['Warm', 'Warm/Evening']);
  var key = s.entry.key;
  var r = await b.rename(key, 'Sunset Glow');
  assert.strictEqual(r.entry.preset.name, 'Sunset Glow');
  assert.ok(!fs.existsSync(s.entry.file));
  var m = await b.move(r.entry.key, 'Cool');
  assert.strictEqual(m.entry.preset.category, 'Cool');
  var d = await b.duplicate(m.entry.key);
  assert.strictEqual(d.entry.preset.name, 'Sunset Glow copy');
  await b.remove(d.entry.key);
  assert.strictEqual(fs.readdirSync(path.join(dirs.personal, '.gradia-trash')).length, 1);
  assert.strictEqual(b.uniqueName('personal', 'Cool', 'Sunset Glow'), 'Sunset Glow 2');
  // no temp files left behind
  var leftovers = [];
  (function walk(d) { fs.readdirSync(d, { withFileTypes: true }).forEach(function (e) { if (e.isDirectory()) walk(path.join(d, e.name)); else if (/\.tmp$/.test(e.name)) leftovers.push(e.name); }); })(root);
  assert.deepStrictEqual(leftovers, []);
});

test('library: team folder concurrent edit keeps both versions; same names never collide', async function () {
  var root = tmpdir(), dirs = { personal: path.join(root, 'me'), team: path.join(root, 'team'), state: root };
  var alice = lib(dirs), bob = lib(dirs);
  await alice.load();
  var saved = await alice.save(G.normalize({ name: 'Brand Blue' }), { sourceId: 'team' });
  await bob.load();
  var bobKey = saved.entry.key;
  // alice edits; later bob saves his stale copy
  await new Promise(function (r) { setTimeout(r, 20); });
  await alice.update(saved.entry.key, { colorStops: [{ pos: 0, color: [0, 0, 1] }, { pos: 1, color: [0, 1, 1] }] });
  var res = await bob.update(bobKey, { colorStops: [{ pos: 0, color: [1, 0, 0] }, { pos: 1, color: [1, 1, 0] }] });
  assert.strictEqual(res.conflict, true);
  assert.match(res.entry.preset.name, /conflict copy/);
  var c = lib(dirs); await c.load();
  assert.strictEqual(c.entries().filter(function (e) { return e.sourceId === 'team'; }).length, 2);
  // two different people saving the same name in the same folder
  await alice.save(G.normalize({ name: 'Same' }), { sourceId: 'team' });
  await bob.save(G.normalize({ name: 'Same' }), { sourceId: 'team' });
  var d = lib(dirs); await d.load();
  assert.strictEqual(d.entries().filter(function (e) { return e.preset.name === 'Same'; }).length, 2);
});

test('library: read-only sources refuse writes; favorites and recents persist', async function () {
  var root = tmpdir(), dirs = { personal: path.join(root, 'me'), team: path.join(root, 'team'), state: root, teamWritable: false };
  var a = lib(dirs); await a.load();
  await assert.rejects(a.save(G.create({}), { sourceId: 'team' }), /read-only/);
  await assert.rejects(a.save(G.create({}), { sourceId: 'starter' }), /read-only/);
  var gold = a.entries()[0].key;
  await a.toggleFavorite(gold); await a.touchRecent(gold);
  var b = lib(dirs); await b.load();
  assert.ok(b.state().favorites[gold]);
  assert.deepStrictEqual(b.state().recents, [gold]);
});

test('library: a corrupt file is reported, the rest still load', async function () {
  var root = tmpdir(), dirs = { personal: path.join(root, 'me'), team: path.join(root, 'team'), state: root };
  fs.mkdirSync(dirs.personal, { recursive: true });
  fs.writeFileSync(path.join(dirs.personal, 'broken.gradia'), '{ not json');
  var a = lib(dirs); await a.load();
  await a.save(G.create({ name: 'ok' }), { sourceId: 'personal' });
  var b = lib(dirs); await b.load();
  assert.strictEqual(b.entries().filter(function (e) { return e.sourceId === 'personal'; }).length, 1);
  assert.strictEqual(b.problems().length, 1);
});

test('thumbnail: disk is round, transparent outside, conic starts at 12 o\'clock clockwise', function () {
  var g = G.normalize({ colorStops: [{ pos: 0, color: [1, 0, 0] }, { pos: 0.5, color: [0, 1, 0] }, { pos: 1, color: [0, 0, 1] }] });
  var size = 64, px = T.renderDisk(g, size, { hole: 0, ring: 0 });
  function at(x, y) { var o = (y * size + x) * 4; return [px[o], px[o + 1], px[o + 2], px[o + 3]]; }
  assert.strictEqual(at(0, 0)[3], 0);                 // corner outside the disk
  assert.strictEqual(at(32, 32)[3], 255);
  assert.ok(at(33, 4)[0] > 200);                      // just right of 12 o'clock: start of the gradient (red)
  assert.ok(at(32, 60)[1] > 200);                     // 6 o'clock: middle (green)
  assert.ok(at(29, 4)[2] > 200);                      // just left of 12 o'clock: end (blue)
  var lin = T.renderDisk(g, size, { mode: 'linear', hole: 0, ring: 0 });
  assert.ok(lin[(32 * size + 2) * 4] > 200);          // left edge red
  var holed = T.renderDisk(g, size, { hole: 0.3 });
  assert.strictEqual(holed[(32 * size + 32) * 4 + 3], 0);
  // speed: a 256 px disk renders fast enough for instant resizing
  var t0 = Date.now(); for (var i = 0; i < 10; i++) T.renderDisk(g, 256); assert.ok((Date.now() - t0) / 10 < 40);
});

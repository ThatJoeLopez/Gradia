'use strict';
var test = require('node:test');
var assert = require('node:assert');
var fs = require('fs');
var path = require('path');
var codecs = require('../core/codecs');
var css = require('../core/codecs/css');
var svg = require('../core/codecs/svg');
var grd = require('../core/codecs/grd');
var gradia = require('../core/codecs/gradia');
var G = require('../core/gradient');
var ffx = require('../core/ae/ffx');

var FX = path.join(__dirname, 'fixtures');
function near(a, b, eps) { assert.ok(Math.abs(a - b) < (eps || 1e-3), a + ' != ' + b); }
function rd(p) { return fs.readFileSync(path.join(FX, p)); }

test('detect formats by content', function () {
  assert.strictEqual(codecs.detect('x.grd', rd('grd/kiwi.grd')), 'grd');
  assert.strictEqual(codecs.detect('x.txt', rd('css/sample.css')), 'css');
  assert.strictEqual(codecs.detect('noext', rd('svg/inkscape.svg')), 'svg');
  assert.strictEqual(codecs.detect('a.json', gradia.exportPreset(G.create({ name: 'A' }))), 'gradia');
  assert.strictEqual(codecs.detect('p.ffx', ffx.coloramaPreset(G.create({}))), 'ffx');
  assert.strictEqual(codecs.detect('readme.md', 'hello'), null);
});

test('CSS import: forms, names, hints, alpha, interpolation, and clear skip reasons', function () {
  var r = codecs.importFile('sample.css', rd('css/sample.css'));
  var names = r.presets.map(function (p) { return p.name; });
  assert.deepStrictEqual(names, ['hero', 'Ocean Breeze', 'fade', 'wheel', 'perceptual']);
  assert.strictEqual(r.skipped.length, 2);
  assert.match(r.skipped[0].reason, /notacolor/);
  assert.match(r.skipped[1].reason, /px/);
  var ocean = r.presets[1];
  near(ocean.colorStops[0].mid, 0.5);         // hint 30% between 0% and 60%
  assert.strictEqual(ocean.colorStops.length, 4);   // 2-position stop becomes two stops
  near(ocean.colorStops[1].pos, 0.6); near(ocean.colorStops[2].pos, 0.8);
  var fade = r.presets[2];
  near(G.sample(fade, 0.5)[3], 0.5);
  assert.deepStrictEqual(fade.colorStops[0].color, [1, 0, 0]);
  var wheel = r.presets[3];
  near(wheel.colorStops[1].pos, 60 / 360); near(wheel.colorStops[6].pos, 1);
  assert.strictEqual(r.presets[4].interpolation, 'oklab');
});

test('CSS export round trip keeps stops, midpoints and names', function () {
  var g = G.normalize({ name: 'Peach Fizz', colorStops: [{ pos: 0, color: [1, 0.5, 0.25], mid: 0.3 }, { pos: 0.7, color: [0.2, 0.4, 1] }, { pos: 1, color: [0, 0, 0] }] });
  var text = css.exportFile([g, G.normalize({ name: 'Peach Fizz' })]);
  var back = css.parse(text).presets;
  assert.strictEqual(back[0].name, 'Peach Fizz');
  assert.ok(G.equalsApprox(back[0], g, 2 / 255));
  var alpha = G.normalize({ colorStops: [{ pos: 0, color: [1, 0, 0] }], alphaStops: [{ pos: 0, alpha: 0 }, { pos: 1, alpha: 1 }] });
  assert.ok(G.equalsApprox(css.parse(css.toCss(alpha)).presets[0], alpha, 3 / 255));
});

test('SVG import: style attributes, href inheritance, opacity, percent offsets', function () {
  var r = codecs.importFile('inkscape.svg', rd('svg/inkscape.svg'));
  var names = r.presets.map(function (p) { return p.name; });
  assert.deepStrictEqual(names, ['Sunset Strip', 'linearGradient4', 'glow']);
  assert.strictEqual(r.skipped.length, 1);
  assert.match(r.skipped[0].reason, /no stops/);
  near(G.sample(r.presets[0], 0.5)[3], 0.5);
  near(G.sample(r.presets[2], 1)[3], 0.2);
  assert.ok(G.equalsApprox(r.presets[0], r.presets[1]));
});

test('SVG export round trip (midpoints and alpha baked into stops)', function () {
  var g = G.normalize({ name: 'Mid & Alpha', interpolation: 'oklab', colorStops: [{ pos: 0, color: [0, 0, 1], mid: 0.25 }, { pos: 1, color: [1, 1, 0] }], alphaStops: [{ pos: 0, alpha: 1 }, { pos: 1, alpha: 0.3 }] });
  var back = svg.parse(svg.exportFile([g])).presets[0];
  assert.strictEqual(back.name, 'Mid & Alpha');
  assert.ok(G.equalsApprox(back, g, 3 / 255));
});

test('GRD import: real Photoshop file (kiwi.grd, MIT, from the "gradient" Ruby gem)', function () {
  var r = codecs.importFile('kiwi.grd', rd('grd/kiwi.grd'));
  assert.strictEqual(r.presets.length, 1);
  assert.strictEqual(r.skipped.length, 0);
  var k = r.presets[0];
  assert.strictEqual(k.name, 'Kiwi');
  assert.ok(k.colorStops.length >= 3);
  k.colorStops.forEach(function (s) { assert.ok(s.pos >= 0 && s.pos <= 1 && s.mid > 0 && s.mid < 1); });
});

test('GRD export round trip (v5, midpoints and opacity stops)', function () {
  var list = [
    G.normalize({ name: 'Ünïcode name', colorStops: [{ pos: 0, color: [1, 0, 0], mid: 0.3 }, { pos: 0.5, color: [0, 1, 0] }, { pos: 1, color: [0, 0, 1] }], alphaStops: [{ pos: 0, alpha: 1, mid: 0.7 }, { pos: 1, alpha: 0.25 }] }),
    G.normalize({ name: 'Second' })
  ];
  var back = grd.parse(grd.exportFile(list)).presets;
  assert.strictEqual(back.length, 2);
  assert.strictEqual(back[0].name, 'Ünïcode name');
  assert.ok(G.equalsApprox(back[0], list[0], 3 / 255));   // positions quantized to 1/4096, midpoints to 1%
  near(back[0].alphaStops[0].mid, 0.7);
});

test('GRD: real noise gradients and book colors are skipped with reasons (large library, if present)', function (t) {
  var big = process.env.GRADIA_NINE_GRD;
  if (!big || !fs.existsSync(big)) { t.skip('set GRADIA_NINE_GRD to the 4.6 MB nine.grd corpus to run'); return; }
  var r = grd.parse(fs.readFileSync(big));
  assert.strictEqual(r.presets.length + r.skipped.length, 3397);
  assert.ok(r.skipped.every(function (s) { return /noise|book color/.test(s.reason); }));
});

test('gradia pack: export/import keeps every field; bad entries are reported', function () {
  var list = [G.normalize({ name: 'One', category: 'Starter/Metal', tags: ['gold'], credit: 'Me', interpolation: 'oklch' }), G.normalize({ name: 'Two' })];
  var r = gradia.parse(gradia.exportPack(list, { name: 'Pack', author: 'Team' }));
  assert.strictEqual(r.presets.length, 2);
  assert.strictEqual(r.presets[0].category, 'Starter/Metal');
  assert.deepStrictEqual(r.presets[0].tags, ['gold']);
  assert.strictEqual(r.presets[0].interpolation, 'oklch');
  assert.strictEqual(r.presets[1].credit, 'Team');
  assert.strictEqual(r.presets[0].id, list[0].id);
  var bad = gradia.parse(JSON.stringify({ format: 'gradia-pack', version: 1, presets: [{ name: 'X' }, list[1]] }));
  assert.strictEqual(bad.presets.length, 1);
  assert.match(bad.skipped[0].reason, /colorStops/);
  assert.match(gradia.parse('{nope').skipped[0].reason, /JSON/);
});

test('ffx import: Colorama preset written by Gradia reads back', function () {
  var g = G.normalize({ name: 'x', colorStops: [{ pos: 0, color: [0.2, 0.4, 0.6] }, { pos: 1, color: [1, 1, 1] }] });
  var r = codecs.importFile('My Wheel.ffx', ffx.coloramaPreset(g));
  assert.strictEqual(r.presets.length, 1);
  assert.strictEqual(r.presets[0].name, 'My Wheel');
  assert.ok(G.equalsApprox(r.presets[0], g, 3 / 255));
});

test('every export format re-imports', function () {
  var list = [G.normalize({ name: 'A', colorStops: [{ pos: 0, color: [1, 0, 0] }, { pos: 1, color: [0, 0, 1] }] })];
  ['gradia', 'gradia-pack', 'css', 'svg', 'grd'].forEach(function (f) {
    var out = codecs.exportAs(f, list);
    var r = codecs.importFile('x.' + out.ext, out.data);
    assert.strictEqual(r.presets.length, 1, f);
    assert.ok(G.equalsApprox(r.presets[0], list[0], 3 / 255), f);
  });
});

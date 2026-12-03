'use strict';
var test = require('node:test');
var assert = require('node:assert');
var G = require('../core/gradient');

function near(a, b, eps) { assert.ok(Math.abs(a - b) < (eps || 1e-6), a + ' != ' + b); }

var bw = G.create({ name: 'BW', colorStops: [{ pos: 0, color: [0, 0, 0] }, { pos: 1, color: [1, 1, 1] }] });

test('normalize fills defaults and sorts stops', function () {
  var g = G.normalize({ colorStops: [{ pos: 1, color: [1, 0, 0] }, { pos: 0, color: [0, 0, 1] }] });
  assert.strictEqual(g.colorStops[0].pos, 0);
  assert.strictEqual(g.alphaStops.length, 2);
  assert.strictEqual(g.interpolation, 'srgb');
  assert.ok(g.id && g.created);
});

test('sampling with midpoints follows the Photoshop curve', function () {
  near(G.sample(bw, 0.5)[0], 0.5);
  var shifted = G.normalize(Object.assign(G.clone(bw), { colorStops: [{ pos: 0, color: [0, 0, 0], mid: 0.25 }, { pos: 1, color: [1, 1, 1] }] }));
  near(G.sample(shifted, 0.25)[0], 0.5, 1e-9);   // at the midpoint the blend is exactly 50%
  near(G.sample(shifted, 1)[0], 1);
});

test('alpha stops are independent of color stops', function () {
  var g = G.normalize({ colorStops: [{ pos: 0, color: [1, 0, 0] }], alphaStops: [{ pos: 0, alpha: 0 }, { pos: 1, alpha: 1 }] });
  var s = G.sample(g, 0.5);
  near(s[0], 1); near(s[3], 0.5);
  assert.ok(G.hasAlpha(g));
});

test('reverse mirrors positions and midpoints', function () {
  var g = G.normalize({ colorStops: [{ pos: 0, color: [1, 0, 0], mid: 0.2 }, { pos: 0.3, color: [0, 1, 0] }, { pos: 1, color: [0, 0, 1] }] });
  var r = G.reverse(g);
  assert.deepStrictEqual(r.colorStops.map(function (s) { return +s.pos.toFixed(6); }), [0, 0.7, 1]);
  near(r.colorStops[1].mid, 0.8);
  // the midpoint curve is not mirror-symmetric (same in Photoshop/AE), but the 50% point mirrors exactly
  var g50 = G.sample(g, 0.3 * 0.2), r50 = G.sample(r, 1 - 0.3 * 0.2);
  for (var c = 0; c < 3; c++) near(g50[c], r50[c], 1e-9);
  // without shifted midpoints the reverse is an exact mirror
  var even = G.normalize(Object.assign(G.clone(g), { colorStops: g.colorStops.map(function (s) { return Object.assign({}, s, { mid: 0.5 }); }) }));
  var rev = G.reverse(even);
  for (var i = 0; i <= 20; i++) {
    var a = G.sample(even, i / 20), b = G.sample(rev, 1 - i / 20);
    for (var k = 0; k < 4; k++) near(a[k], b[k], 1e-9);
  }
  assert.ok(G.equalsApprox(G.reverse(r), g));
});

test('spreadEvenly, rotateHue, randomize keep stop counts', function () {
  var g = G.normalize({ colorStops: [{ pos: 0, color: [1, 0, 0] }, { pos: 0.1, color: [0, 1, 0] }, { pos: 0.9, color: [0, 0, 1] }] });
  assert.deepStrictEqual(G.spreadEvenly(g).colorStops.map(function (s) { return s.pos; }), [0, 0.5, 1]);
  assert.strictEqual(G.rotateHue(g, 30).colorStops.length, 3);
  var seed = 1; function rng() { seed = (seed * 16807) % 2147483647; return seed / 2147483647; }
  assert.strictEqual(G.randomize(g, rng).colorStops.length, 3);
});

test('bake reproduces a gradient within tolerance and honours maxStops', function () {
  var g = G.normalize({
    interpolation: 'oklab',
    colorStops: [{ pos: 0, color: [0, 0, 1], mid: 0.3 }, { pos: 0.5, color: [1, 1, 0] }, { pos: 1, color: [1, 0, 0.5] }],
    alphaStops: [{ pos: 0, alpha: 1 }, { pos: 1, alpha: 0.2 }]
  });
  var b = G.bake(g, { maxStops: 64 });
  assert.ok(b.length <= 64 && b.length >= 3);
  var back = G.fromRgbaStops(b);
  assert.ok(G.equalsApprox(back, g, 4 / 255), 'baked gradient matches');
  assert.ok(G.bake(g, { maxStops: 8 }).length <= 8);
});

test('bake keeps hard edges', function () {
  var g = G.normalize({ colorStops: [{ pos: 0, color: [1, 0, 0] }, { pos: 0.5, color: [1, 0, 0] }, { pos: 0.5, color: [0, 0, 1] }, { pos: 1, color: [0, 0, 1] }] });
  var back = G.fromRgbaStops(G.bake(g, { maxStops: 16 }));
  near(G.sample(back, 0.45)[0], 1, 0.02);
  near(G.sample(back, 0.55)[2], 1, 0.02);
});

test('lut size and endpoints', function () {
  var l = G.lut(bw, 16);
  assert.strictEqual(l.length, 64);
  assert.strictEqual(l[0], 0); assert.strictEqual(l[60], 255); assert.strictEqual(l[63], 255);
});

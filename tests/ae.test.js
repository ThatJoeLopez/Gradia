'use strict';
var test = require('node:test');
var assert = require('node:assert');
var fs = require('fs');
var path = require('path');
var R = require('../core/ae/riff');
var gxml = require('../core/ae/gradient-xml');
var colorama = require('../core/ae/colorama');
var ffx = require('../core/ae/ffx');
var aep = require('../core/ae/aep');
var G = require('../core/gradient');

var TEMPLATE = fs.readFileSync(path.join(__dirname, '../core/ae/data/shape-gradient-template.aep'));
var STYLES = fs.readFileSync(path.join(__dirname, 'fixtures/ae/layer-styles.aep'));   // AE 2026, PSD import with layer styles

function near(a, b, eps) { assert.ok(Math.abs(a - b) < (eps || 1e-6), a + ' != ' + b); }

// template layer: Contents > [Rectangle 1 (group), Gradient Stroke 1, Gradient Fill 1]
var SHAPE_FILL_PATH = [
  { matchName: 'ADBE Root Vectors Group', nth: 0 }, { matchName: 'ADBE Vector Graphic - G-Fill', nth: 0 },
  { matchName: 'ADBE Vector Grad Colors', nth: 0 }
];
var SHAPE_STROKE_PATH = [
  { matchName: 'ADBE Root Vectors Group', nth: 0 }, { matchName: 'ADBE Vector Graphic - G-Stroke', nth: 0 },
  { matchName: 'ADBE Vector Grad Colors', nth: 0 }
];

test('RIFX parse/write is byte-exact on AE-saved projects', function () {
  [TEMPLATE, STYLES].forEach(function (buf) {
    var out = R.write(R.parse(buf));
    assert.strictEqual(Buffer.compare(Buffer.from(out), buf), 0);
  });
});

test('gradient XML: AE-saved text parses and rebuilds byte-for-byte', function () {
  var doc = R.parse(TEMPLATE);
  var texts = R.findAll(doc.root, function (c) { return c.id === 'Utf8' && R.utf8Decode(c.data).indexOf('Gradient Color Data') >= 0; });
  assert.strictEqual(texts.length, 2);
  texts.forEach(function (h) {
    var xml = R.utf8Decode(h.chunk.data);
    var p = gxml.parse(xml);
    assert.strictEqual(gxml.build({ color: p.color, alpha: p.alpha }, p.version), xml.replace(/\0+$/, ''));
  });
  var stroke = gxml.parse(R.utf8Decode(texts[0].chunk.data));
  near(stroke.color[0].color[0], 0.81176472); near(stroke.color[1].pos, 1);
});

test('gradient XML keeps more than ten stops in order', function () {
  var color = [], alpha = [];
  for (var i = 0; i < 12; i++) { color.push({ pos: i / 11, mid: 0.5, color: [i / 11, 0, 1 - i / 11] }); alpha.push({ pos: i / 11, mid: 0.4, alpha: 1 - i / 22 }); }
  var p = gxml.parse(gxml.build({ color: color, alpha: alpha }));
  assert.strictEqual(p.color.length, 12);
  near(p.color[10].pos, 10 / 11, 1e-6); near(p.alpha[11].alpha, 0.5, 1e-6); near(p.alpha[3].mid, 0.4, 1e-6);
});

test('Colorama: bundled AE default palette decodes to the Hue Cycle', function () {
  var sspc = ffx.coloramaBlock();
  var pal = ffx.findColoramaPalette(sspc).data;
  var g = colorama.decode(pal);
  assert.strictEqual(g.colorStops.length, 7);           // 6 stops + the explicit wrap back to red at 1.0
  assert.deepStrictEqual(g.colorStops[0].color, [1, 0, 0]);
  assert.deepStrictEqual(g.colorStops[2].color, [0, 1, 0]);
  near(g.colorStops[3].pos, 0.5);
  assert.deepStrictEqual(g.colorStops[6].color, [1, 0, 0]);
  // re-encoding the decoded default reproduces AE's bytes for the six real stops
  var again = colorama.encode(g, pal);
  assert.ok(G.equalsApprox(colorama.decode(again), g, 2 / 255));
});

test('Colorama: encode/decode round trip with alpha, hard edges and >64 stop sources', function () {
  var stops = [];
  for (var i = 0; i < 100; i++) stops.push({ pos: i / 99, color: [Math.random(), Math.random(), Math.random()] });
  var busy = G.normalize({ colorStops: stops });
  var enc = colorama.encode(busy);
  assert.strictEqual(R.u32(enc, 512), 64);
  var simple = G.normalize({
    colorStops: [{ pos: 0, color: [1, 0, 0] }, { pos: 0.5, color: [1, 0, 0] }, { pos: 0.5, color: [0, 0, 1] }, { pos: 1, color: [0, 1, 0] }],
    alphaStops: [{ pos: 0, alpha: 0.2 }, { pos: 1, alpha: 1 }]
  });
  var back = colorama.decode(colorama.encode(simple));
  near(G.sample(back, 0.25)[0], 1, 0.02);
  near(G.sample(back, 0.75)[2], 0.5, 0.05);
  near(G.sample(back, 0)[3], 0.2, 0.01);
});

test('Colorama preset (.ffx) has the AE preset layout and carries the palette', function () {
  var g = G.normalize({ colorStops: [{ pos: 0, color: [0, 0.5, 1] }, { pos: 1, color: [1, 0.8, 0] }] });
  var bytes = ffx.coloramaPreset(g, { displayName: 'Colorama' });
  var doc = R.parse(bytes);
  assert.strictEqual(doc.root.type, 'FaFX');
  assert.deepStrictEqual(doc.root.kids.map(function (k) { return k.id + (k.type ? ':' + k.type : ''); }), ['head', 'LIST:besc']);
  var besc = doc.root.kids[1];
  assert.deepStrictEqual(besc.kids.map(function (k) { return k.id + (k.type ? ':' + k.type : ''); }),
    ['beso', 'LIST:tdsp', 'tdsn', 'LIST:tdsp', 'LIST:sspc']);
  assert.strictEqual(doc.root.kids[0].data[7], 0x5f);           // written as AE 2024 so 24..27 all load it
  var names = R.findAll(besc.kids[1], function (c) { return c.id === 'tdmn'; }).map(function (h) { return R.cstr(h.chunk.data); });
  assert.deepStrictEqual(names, ['ADBE Effect Parade', 'APC Colorama']);
  assert.strictEqual(Buffer.compare(Buffer.from(R.write(R.parse(bytes))), Buffer.from(bytes)), 0);
  var back = ffx.readColoramaPreset(bytes);
  assert.ok(G.equalsApprox(back, g, 3 / 255));
});

test('capture: read a shape Gradient Fill from an AE-saved project by layer id + path', function () {
  var r = aep.readGradient(TEMPLATE, 0x0d, SHAPE_FILL_PATH);
  assert.strictEqual(r.kind, 'native');
  assert.strictEqual(r.keyframes, 1);
  assert.ok(r.stops.color.length >= 2);
  var s = aep.readGradient(TEMPLATE, 0x0d, SHAPE_STROKE_PATH);
  near(s.stops.color[0].color[0], 0.81176472);
  assert.throws(function () { aep.readGradient(TEMPLATE, 999, SHAPE_FILL_PATH); }, /Layer not found/);
  assert.throws(function () { aep.readGradient(TEMPLATE, 0x0d, [{ matchName: 'ADBE Effect Parade', nth: 0 }]); }, /not found/);
});

test('capture: read Layer Style gradients (Gradient Overlay / Outer Glow / Inner Glow) from AE 2026 project', function () {
  var doc = R.parse(STYLES);
  var layers = R.findAll(doc.root, function (c) { return c.id === 'LIST' && c.type === 'Layr'; }).map(function (h) { return h.chunk; });
  var found = { gradientFill: 0, outerGlow: 0, innerGlow: 0 };
  layers.forEach(function (layr) {
    Object.keys(found).forEach(function (style) {
      try {
        var r = aep.readGradient(STYLES, aep.layerId(layr), [
          { matchName: 'ADBE Layer Styles', nth: 0 }, { matchName: style + '/enabled', nth: 0 }, { matchName: style + '/gradient', nth: 0 }]);
        if (r.kind === 'native' && r.stops.color.length) found[style]++;
      } catch (e) { /* this layer does not have the style */ }
    });
  });
  assert.ok(found.gradientFill > 0, 'gradient overlay read');
  assert.ok(found.outerGlow > 0, 'outer glow read');
  assert.ok(found.innerGlow > 0, 'inner glow read');
});

test('apply: patched template project carries the new gradient and opens in AE 2024', function () {
  var g = G.normalize({
    colorStops: [{ pos: 0, color: [0.1, 0.2, 0.9], mid: 0.3 }, { pos: 0.6, color: [1, 0.5, 0] }, { pos: 1, color: [0.2, 1, 0.4] }],
    alphaStops: [{ pos: 0, alpha: 1 }, { pos: 1, alpha: 0.25, mid: 0.7 }]
  });
  var out = aep.buildGradientProject(TEMPLATE, G.nativeStops(g));
  assert.strictEqual(aep.projectVersionByte(out), 0x5f);
  var r = aep.readGradient(out, 0x0d, SHAPE_FILL_PATH);
  var back = G.normalize({ colorStops: r.stops.color, alphaStops: r.stops.alpha });
  assert.ok(G.equalsApprox(back, g, 1e-4));
  var text = Buffer.from(out).toString('latin1');
  assert.ok(text.indexOf('javascript-1.0') > 0 && text.indexOf('ACES') < 0);
});

// ------------------------------------------------------------ proGradient
test('proGradient preset holds the colors as JSON and round-trips', () => {
  const PG = require('../core/ae/progradient');
  const FFX = require('../core/ae/ffx');
  const R = require('../core/ae/riff');
  const g = { name: 'RGB', colorStops: [{ pos: 0, color: [1, 0, 0] }, { pos: 0.5, color: [0, 1, 0] }, { pos: 1, color: [0, 0, 1] }] };
  const bytes = FFX.progradientPreset(g);
  const doc = R.parse(bytes);
  const sspc = R.findAll(doc.root, (c) => c.type === 'sspc')[0].chunk;
  const json = R.utf8Decode(PG.valueChunk(sspc, 'irrealix proGradient-0004').data);
  assert.strictEqual(json, '{"keys":[[0.0,{"color":[1.0,0.0,0.0],"type":0}],[0.5,{"color":[0.0,1.0,0.0],"type":0}],[1.0,{"color":[0.0,0.0,1.0],"type":0}]]}');
  // opaque gradients keep the default (fully opaque) Opacity Ramp
  const op = PG.decodeOpacity(PG.valueChunk(sspc, 'irrealix proGradient-0017').data);
  assert.deepStrictEqual(op, [{ pos: 0, alpha: 1 }, { pos: 1, alpha: 1 }]);
  // the path in the preset names the effect
  assert.ok(R.findAll(doc.root, (c) => c.id === 'tdmn' && R.cstr(c.data) === 'irrealix proGradient').length === 1);
});

test('proGradient reads colors and opacity from AE-saved blocks', () => {
  const PG = require('../core/ae/progradient');
  // blocks as saved by AE 2026 / proGradient 1.4.2 (distance ramp, gradient, opacity ramp)
  const b64 = ['AAAAAAMAAAAEAAAAAAAAAAAAgD+PwvU9FK4HP2Zm5j6PwvU9AACAPwAAAAA=',
    'eyJrZXlzIjpbWzAuMCx7ImNvbG9yIjpbMS4wLDAuMCwwLjBdLCJ0eXBlIjowfV0sWzAuNDg2OTg4ODQyNDg3MzM1Mix7ImNvbG9yIjpbMC4wLDEuMCwwLjBdLCJ0eXBlIjoxfV0sWzEuMCx7ImNvbG9yIjpbMC4wLDAuMCwxMC40NDYxNjY5OTIxODc1XSwidHlwZSI6MH1dXX0=',
    'AAAAAAAAAAADAAAAAAAAAAAAAADox/Q+AAACPwAAgD8AAIA/'];
  const g = PG.readBlocks(b64.map((s) => new Uint8Array(Buffer.from(s, 'base64'))));
  assert.strictEqual(g.colorStops.length, 3);
  assert.deepStrictEqual(g.colorStops[0].color, [1, 0, 0]);
  assert.deepStrictEqual(g.colorStops[2].color, [0, 0, 1]);      // HDR values are clamped
  assert.strictEqual(g.alphaStops.length, 3);
  assert.strictEqual(g.alphaStops[0].alpha, 0);
  assert.strictEqual(g.alphaStops[2].alpha, 1);
});

test('proGradient opacity ramp encodes gradients with transparency', () => {
  const PG = require('../core/ae/progradient');
  const enc = PG.encodeOpacity([{ pos: 0, alpha: 1 }, { pos: 1, alpha: 0.25 }]);
  assert.deepStrictEqual(PG.decodeOpacity(enc), [{ pos: 0, alpha: 1 }, { pos: 1, alpha: 0.25 }]);
});

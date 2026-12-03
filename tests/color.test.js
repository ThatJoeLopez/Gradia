'use strict';
var test = require('node:test');
var assert = require('node:assert');
var C = require('../core/color');

function near(a, b, eps) {
  eps = eps || 1e-4;
  if (Array.isArray(a)) a.forEach(function (v, i) { assert.ok(Math.abs(v - b[i]) < eps, a + ' != ' + b); });
  else assert.ok(Math.abs(a - b) < eps, a + ' != ' + b);
}

test('sRGB <-> linear round trip', function () {
  [0, 0.02, 0.5, 0.9, 1].forEach(function (v) { near(C.linearToSrgb(C.srgbToLinear([v, v, v]))[0], v); });
  near(C.srgbToLinear([0.5, 0.5, 0.5])[0], 0.21404, 1e-4);
});

test('OkLab reference values (Ottosson)', function () {
  // white is L=1 a=b=0; pure sRGB red is (0.6279, 0.2249, 0.1258)
  near(C.srgbToOklab([1, 1, 1]), [1, 0, 0], 1e-3);
  near(C.srgbToOklab([1, 0, 0]), [0.62796, 0.22486, 0.12585], 1e-3);
  near(C.oklabToSrgb(C.srgbToOklab([0.2, 0.6, 0.9])), [0.2, 0.6, 0.9], 1e-4);
});

test('HSL / HSV round trips', function () {
  [[1, 0, 0], [0.2, 0.4, 0.6], [0.5, 0.5, 0.5], [0, 1, 0.5]].forEach(function (c) {
    near(C.hslToRgb(C.rgbToHsl(c)), c);
    near(C.hsvToRgb(C.rgbToHsv(c)), c);
  });
});

test('hex parse and format', function () {
  assert.strictEqual(C.toHex([1, 0.5, 0]), '#ff8000');
  near(C.parseHex('#f80').rgb, [1, 0x88 / 255, 0]);
  assert.strictEqual(Math.round(C.parseHex('ff000080').alpha * 255), 128);
  assert.strictEqual(C.parseHex('zz'), null);
});

test('mix endpoints are exact in every space; OkLab middle is not muddy', function () {
  var blue = [0, 0, 1], yellow = [1, 1, 0];
  C.SPACES.forEach(function (sp) {
    near(C.mix(blue, yellow, 0, sp), blue, 2e-3);
    near(C.mix(blue, yellow, 1, sp), yellow, 2e-3);
  });
  var mSrgb = C.mix(blue, yellow, 0.5, 'srgb');     // grey 0.5
  var mOk = C.mix(blue, yellow, 0.5, 'oklab');
  near(mSrgb, [0.5, 0.5, 0.5]);
  // perceptual lightness of the OkLab middle sits between the endpoints' lightness, unlike the sRGB grey
  var L = function (c) { return C.srgbToOklab(c)[0]; };
  assert.ok(Math.abs(L(mOk) - (L(blue) + L(yellow)) / 2) < 0.01);
});

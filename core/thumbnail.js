'use strict';
/**
 * Circular gradient thumbnails ("disks"), rasterised at any size straight from the gradient, so resizing is
 * instant and crisp: no stored images, no regeneration step.
 *
 *   mode 'conic'  : the gradient sweeps clockwise from 12 o'clock, like Colorama's Output Cycle wheel (default)
 *   mode 'linear' : the gradient runs left to right across the disk
 *
 * Returns RGBA Uint8ClampedArray(size * size * 4) with anti-aliased edges and a checkerboard under transparency.
 * Usable in a browser (ImageData), in Node (tests, PNG export) or UXP.
 */
var G = require('./gradient');

var LUT_SIZE = 512;

function makeLut(gradient) { return G.lut(gradient, LUT_SIZE); }

/**
 * opts: { mode, hole (0..0.9 of radius, default 0.3), ring (px, default ~4% of size), background [r,g,b] or null,
 *         lut (precomputed) }
 */
function renderDisk(gradient, size, opts) {
  opts = opts || {};
  size = Math.max(4, Math.round(size));
  var lut = opts.lut || makeLut(gradient);
  var out = new Uint8ClampedArray(size * size * 4);
  var c = size / 2, R = size / 2 - 0.5;
  var hole = (opts.hole == null ? 0.3 : opts.hole) * R;
  var ring = opts.ring == null ? Math.max(1, size * 0.035) : opts.ring;     // dark rim like the AE wheel
  var rimColor = opts.rimColor || [38, 38, 40];
  var cell = Math.max(3, Math.round(size / 14));
  var conic = opts.mode !== 'linear';
  var TWO_PI = Math.PI * 2, last = LUT_SIZE - 1;
  for (var y = 0; y < size; y++) {
    var dy = y + 0.5 - c;
    for (var x = 0; x < size; x++) {
      var dx = x + 0.5 - c, d = Math.sqrt(dx * dx + dy * dy), o = (y * size + x) * 4;
      var outer = R - d + 0.5;                       // coverage of the outer edge
      if (outer <= 0) continue;
      var cover = outer >= 1 ? 1 : outer;
      var inner = d - hole + 0.5;                    // coverage of the center hole
      if (hole > 0 && inner <= 0) continue;
      if (hole > 0 && inner < 1) cover *= inner;
      var t = conic ? (Math.atan2(dx, -dy) + TWO_PI) % TWO_PI / TWO_PI : (x + 0.5 - (c - R)) / (2 * R);
      var li = Math.max(0, Math.min(last, Math.round(t * last))) * 4;
      var a = lut[li + 3] / 255;
      // checkerboard under transparent parts
      var chk = ((Math.floor(x / cell) + Math.floor(y / cell)) & 1) ? 200 : 140;
      var r = lut[li] * a + chk * (1 - a), g = lut[li + 1] * a + chk * (1 - a), b = lut[li + 2] * a + chk * (1 - a);
      // rim
      var rim = ring > 0 ? Math.max(0, Math.min(1, ring - (R - d) + 0.5)) : 0;
      if (rim > 0) { r = r * (1 - rim) + rimColor[0] * rim; g = g * (1 - rim) + rimColor[1] * rim; b = b * (1 - rim) + rimColor[2] * rim; }
      out[o] = r; out[o + 1] = g; out[o + 2] = b; out[o + 3] = cover * 255;
    }
  }
  return out;
}

/** Horizontal bar preview (editor), height h, over a checkerboard. */
function renderBar(gradient, w, h, opts) {
  opts = opts || {};
  var lut = opts.lut || makeLut(gradient);
  var out = new Uint8ClampedArray(w * h * 4), cell = Math.max(4, Math.round(h / 3)), last = LUT_SIZE - 1;
  for (var x = 0; x < w; x++) {
    var li = Math.round((w === 1 ? 0 : x / (w - 1)) * last) * 4, a = lut[li + 3] / 255;
    for (var y = 0; y < h; y++) {
      var o = (y * w + x) * 4, chk = ((Math.floor(x / cell) + Math.floor(y / cell)) & 1) ? 200 : 140;
      out[o] = lut[li] * a + chk * (1 - a); out[o + 1] = lut[li + 1] * a + chk * (1 - a);
      out[o + 2] = lut[li + 2] * a + chk * (1 - a); out[o + 3] = 255;
    }
  }
  return out;
}

module.exports = { renderDisk: renderDisk, renderBar: renderBar, makeLut: makeLut, LUT_SIZE: LUT_SIZE };

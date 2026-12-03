'use strict';
/**
 * Colorama "Output Cycle" palette (the effect's arbitrary data, chunk 'aRbp', 520 bytes, big-endian).
 *
 * Verified against the AE-saved default (Hue Cycle):
 *   bytes 0..511   64 slots of 8 bytes: u32 position (0x10000 == 1.0), then A R G B
 *   bytes 512..515 u32 number of used slots (1..64)
 *   bytes 516..519 reserved (0 in every sample seen; preserved from the template)
 * The cycle wraps: after the last stop the colors blend back into the first stop at 1.0.
 */
var G = require('../gradient');
var color = require('../color');

var SIZE = 520, MAX_STOPS = 64, ONE = 0x10000;

function u32(b, o) { return ((b[o] << 24) >>> 0) + (b[o + 1] << 16) + (b[o + 2] << 8) + b[o + 3]; }
function put32(b, o, v) { b[o] = v >>> 24; b[o + 1] = (v >>> 16) & 255; b[o + 2] = (v >>> 8) & 255; b[o + 3] = v & 255; }

/** Gradia gradient -> 520-byte aRbp. `template` (optional) supplies the reserved tail bytes. */
function encode(g, template) {
  var stops = G.bake(G.normalize(g), { maxStops: MAX_STOPS });
  var out = new Uint8Array(SIZE);
  if (template && template.length === SIZE) out.set(template.subarray(516, 520), 516);
  var last = -1;
  stops.forEach(function (s, i) {
    var p = Math.round(s.pos * ONE);
    if (p >= ONE) p = ONE - 1;               // 1.0 is the same point as 0.0 on the wheel
    if (p <= last) p = last + 1;             // hard edges: keep order, one unit apart
    last = p;
    var o = i * 8;
    put32(out, o, p);
    out[o + 4] = color.to255(s.alpha);
    out[o + 5] = color.to255(s.color[0]); out[o + 6] = color.to255(s.color[1]); out[o + 7] = color.to255(s.color[2]);
  });
  put32(out, 512, stops.length);
  return out;
}

/** 520-byte aRbp -> Gradia gradient (wrap segment made explicit with stops at 0 and 1). */
function decode(bytes, props) {
  if (!bytes || bytes.length < 516) throw new Error('Colorama palette data is truncated');
  var n = u32(bytes, 512);
  if (n < 1 || n > MAX_STOPS) throw new Error('Colorama palette has an invalid stop count (' + n + ')');
  var stops = [];
  for (var i = 0; i < n; i++) {
    var o = i * 8, p = u32(bytes, o);
    if (p > ONE) throw new Error('Colorama palette has an invalid stop position');
    stops.push({ pos: p / ONE, alpha: bytes[o + 4] / 255, color: [bytes[o + 5] / 255, bytes[o + 6] / 255, bytes[o + 7] / 255] });
  }
  stops.sort(function (a, b) { return a.pos - b.pos; });
  var first = stops[0], lastS = stops[stops.length - 1];
  // a stop within 0.2% of either end is the gradient's end (Gradia writes 1.0 as 0xFFFF): no wrap segment
  var SNAP = 0.002;
  if (1 - lastS.pos < SNAP && stops.length > 1) lastS.pos = 1;
  if (first.pos < SNAP) first.pos = 0;
  var gap = (1 - lastS.pos) + first.pos;     // the wrap-around segment
  if (gap > 1e-6) {
    var t = (1 - lastS.pos) / gap;
    var wrap = {
      color: color.mix(lastS.color, first.color, t, 'srgb'),
      alpha: lastS.alpha + (first.alpha - lastS.alpha) * t
    };
    if (lastS.pos < 1 - 1e-6) stops.push({ pos: 1, color: wrap.color, alpha: wrap.alpha });
    if (first.pos > 1e-6) stops.unshift({ pos: 0, color: wrap.color.slice(), alpha: wrap.alpha });
  }
  return G.fromRgbaStops(stops, props);
}

module.exports = { encode: encode, decode: decode, SIZE: SIZE, MAX_STOPS: MAX_STOPS };

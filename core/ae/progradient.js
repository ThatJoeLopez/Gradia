'use strict';
/**
 * proGradient (irrealix) support. Scripting cannot set its gradient, so Gradia applies it as a preset, like
 * Colorama. Two of the effect's arbitrary-data settings ('aRbp') matter:
 *
 *   Gradient (irrealix proGradient-0004): UTF-8 JSON, no terminator:
 *     {"keys":[[0.0,{"color":[1.0,0.0,0.0],"type":0}],[1.0,{"color":[0.0,0.0,1.0],"type":0}]]}
 *     pos 0..1, color 0..1 RGB (values above 1 are allowed for HDR). type 0 is a plain stop.
 *
 *   Opacity Ramp (irrealix proGradient-0017): little-endian
 *     u32 0, u32 curve type (0 = straight lines), u32 point count, then count x (f32 pos, f32 opacity)
 *     The default is fully opaque: 2 points (0,1) (1,1).
 *
 * Verified against a preset and a project saved by AE 2026 with proGradient 1.4.2.
 */
var G = require('../gradient');
var R = require('./riff');
var SSPC_B64 = require('./data/progradient-sspc');

var MATCH = 'irrealix proGradient';
var GRADIENT = MATCH + '-0004', OPACITY = MATCH + '-0017';
var MAX_STOPS = 64;

function base64ToBytes(b64) {
  if (typeof Buffer !== 'undefined') return new Uint8Array(Buffer.from(b64, 'base64'));
  var s = atob(b64), out = new Uint8Array(s.length);
  for (var i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}
function u32be(v) { return new Uint8Array([v >>> 24, (v >>> 16) & 255, (v >>> 8) & 255, v & 255]); }

/** A number the way proGradient writes it: always with a decimal point. */
function num(v) {
  var s = String(Math.round(v * 1e6) / 1e6);
  return /[.eE]/.test(s) ? s : s + '.0';
}

/** Baked RGBA stops (straight sRGB, no midpoints) for a gradient. */
function stopsFor(g) {
  return G.bake(G.normalize(g), { maxStops: MAX_STOPS });
}

function encodeColors(stops) {
  return R.utf8Encode('{"keys":[' + stops.map(function (s) {
    return '[' + num(s.pos) + ',{"color":[' + s.color.map(num).join(',') + '],"type":0}]';
  }).join(',') + ']}');
}

function encodeOpacity(stops) {
  var pts = stops.map(function (s) { return [s.pos, s.alpha]; });
  if (pts.length < 2) pts = [[0, 1], [1, 1]];
  var buf = new ArrayBuffer(12 + pts.length * 8), v = new DataView(buf);
  v.setUint32(0, 0, true); v.setUint32(4, 0, true); v.setUint32(8, pts.length, true);
  pts.forEach(function (p, i) { v.setFloat32(12 + i * 8, p[0], true); v.setFloat32(16 + i * 8, p[1], true); });
  return new Uint8Array(buf);
}

function decodeColors(bytes) {
  var doc = JSON.parse(R.utf8Decode(bytes));
  if (!doc || !doc.keys || !doc.keys.length) throw new Error('proGradient: no colors in the gradient');
  return doc.keys.map(function (k) {
    var c = (k[1] && k[1].color) || [0, 0, 0];
    return { pos: +k[0], color: [c[0], c[1], c[2]].map(function (x) { return Math.max(0, Math.min(1, +x || 0)); }) };
  });
}

function decodeOpacity(bytes) {
  if (!bytes || bytes.length < 12) return [];
  var v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), n = v.getUint32(8, true), out = [];
  for (var i = 0; i < n && 12 + i * 8 + 8 <= bytes.length; i++) out.push({ pos: v.getFloat32(12 + i * 8, true), alpha: v.getFloat32(16 + i * 8, true) });
  return out;
}

/** The current value ('aRbp' inside LIST 'tdgp') of an arbitrary-data setting. */
function valueChunk(sspc, matchName) {
  var tdgp = sspc.kids.filter(function (k) { return k.id === 'LIST' && k.type === 'tdgp'; })[0];
  if (!tdgp) throw new Error('proGradient template: no values');
  for (var i = 0; i < tdgp.kids.length; i++) {
    var k = tdgp.kids[i];
    if (k.id !== 'tdmn' || R.cstr(k.data) !== matchName) continue;
    for (var j = i + 1; j < tdgp.kids.length && tdgp.kids[j].id !== 'tdmn'; j++) {
      var hit = R.findAll(tdgp.kids[j], function (c) { return c.id === 'aRbp'; });
      if (hit.length) return hit[0].chunk;
    }
  }
  throw new Error('proGradient template: no value for ' + matchName);
}

function block() {
  var bytes = base64ToBytes(SSPC_B64);
  var wrapped = new Uint8Array(12 + bytes.length + (bytes.length & 1));
  wrapped.set([82, 73, 70, 88], 0); wrapped.set(u32be(4 + bytes.length + (bytes.length & 1)), 4);
  wrapped.set([84, 77, 80, 32], 8); wrapped.set(bytes, 12);
  return R.parse(wrapped).root.kids[0];
}

/** The effect block with the gradient written in. Returns the parsed LIST 'sspc' chunk. */
function effectBlock(g) {
  var sspc = block(), stops = stopsFor(g);
  valueChunk(sspc, GRADIENT).data = encodeColors(stops);
  if (G.hasAlpha(G.normalize(g))) valueChunk(sspc, OPACITY).data = encodeOpacity(stops);
  return sspc;
}

/** Gradia gradient from the raw 'aRbp' blocks of a proGradient (as AEP.rawBlocks returns them). */
function readBlocks(blocks) {
  var colors = null, opacity = [];
  blocks.forEach(function (b) {
    if (b.length && b[0] === 0x7b) colors = decodeColors(b);       // '{'
  });
  if (!colors) throw new Error('No proGradient colors found in the saved project');
  // the Opacity Ramp is the arbitrary-data setting after the Gradient
  var after = false;
  blocks.forEach(function (b) {
    if (b.length && b[0] === 0x7b) { after = true; return; }
    if (after && !opacity.length) opacity = decodeOpacity(b);
  });
  var alpha = opacity.filter(function (p) { return isFinite(p.pos) && isFinite(p.alpha); })
    .map(function (p) { return { pos: Math.max(0, Math.min(1, p.pos)), alpha: Math.max(0, Math.min(1, p.alpha)) }; });
  var opaque = alpha.every(function (p) { return p.alpha > 0.999; });
  return G.normalize({ colorStops: colors, alphaStops: alpha.length && !opaque ? alpha : undefined });
}

module.exports = {
  MATCH: MATCH, effectBlock: effectBlock, readBlocks: readBlocks,
  encodeColors: encodeColors, encodeOpacity: encodeOpacity, decodeColors: decodeColors, decodeOpacity: decodeOpacity, valueChunk: valueChunk
};

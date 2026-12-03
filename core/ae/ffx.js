'use strict';
/**
 * Animation preset (.ffx) generation.
 *
 * An effect preset is a RIFX 'FaFX' file: a 'head', then LIST 'besc' holding a stamp ('beso'), the property path
 * the preset was saved from (LIST 'tdsp': Effect Parade > effect), the display name, an end-of-path sentinel and
 * the effect block itself (LIST 'sspc', the same block a project stores). Layout taken from presets saved by
 * AE 2026; the effect block comes from AE-saved data (see data/).
 *
 * The 'head' carries the AE version that wrote the file (2nd word: 0x61 = AE 2026). Gradia writes AE 2024's
 * value (0x5f) so one preset loads in AE 2024 and every later version.
 */
var R = require('./riff');
var colorama = require('./colorama');
var progradient = require('./progradient');
var COLORAMA_SSPC_B64 = require('./data/colorama-sspc');

var AE_VERSION_BYTE = { 2024: 0x5f, 2025: 0x60, 2026: 0x61 };

// 'beso' stamp from an AE-saved effect preset (composition defaults; AE does not depend on it when applying)
var BESO_HEX = '00000001000000010000000000006400001900000000000007801388078013883ff00000000000003ff000000000000000000000ffffffff';

function hexBytes(h) {
  var b = new Uint8Array(h.length / 2);
  for (var i = 0; i < b.length; i++) b[i] = parseInt(h.substr(i * 2, 2), 16);
  return b;
}
function u32be(v) { return new Uint8Array([v >>> 24, (v >>> 16) & 255, (v >>> 8) & 255, v & 255]); }

function base64ToBytes(b64) {
  if (typeof Buffer !== 'undefined') return new Uint8Array(Buffer.from(b64, 'base64'));
  var s = atob(b64), out = new Uint8Array(s.length);
  for (var i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

function tdsi(index, matchName) {
  return R.list('tdsi', [R.leaf('tdix', u32be(index)), R.tdmn(matchName)]);
}

/** Wrap an effect block (parsed LIST 'sspc' chunk) into a preset. */
function buildEffectPreset(opts) {
  var head = new Uint8Array(16);
  head.set(u32be(3), 0);
  head.set(u32be(AE_VERSION_BYTE[opts.aeVersion || 2024] || 0x5f), 4);
  head.set(u32be(7), 8);
  if (opts.head) head.set(hexBytes(opts.head), 0);
  var besc = R.list('besc', [
    R.leaf('beso', hexBytes(BESO_HEX)),
    R.list('tdsp', [R.leaf('tdot', u32be(0xffffffff)), R.leaf('tdpl', u32be(2)),
      tdsi(0xffffffff, 'ADBE Effect Parade'), tdsi(0, opts.matchName)]),
    R.wrappedUtf8('tdsn', opts.displayName),
    R.list('tdsp', [R.leaf('tdot', u32be(0xffffffff)), R.leaf('tdpl', u32be(1)),
      tdsi(0xffffffff, 'ADBE End of path sentinel')]),
    opts.sspc
  ]);
  return R.write({ root: { id: 'RIFX', type: 'FaFX', kids: [R.leaf('head', head), besc] } });
}

/** Parse the bundled Colorama effect block. */
function coloramaBlock() {
  var bytes = base64ToBytes(COLORAMA_SSPC_B64);
  // the data file is a bare LIST chunk: wrap it so the RIFX parser accepts it
  var wrapped = new Uint8Array(12 + bytes.length + (bytes.length & 1));
  wrapped.set([82, 73, 70, 88], 0); wrapped.set(u32be(4 + bytes.length + (bytes.length & 1)), 4);
  wrapped.set([84, 77, 80, 32], 8); wrapped.set(bytes, 12);
  return R.parse(wrapped).root.kids[0];
}

/**
 * The palette value inside a Colorama effect block. AE stores the palette twice: as the parameter's default in
 * the parameter table (LIST 'parT') and as the current value in LIST 'tdgp' > LIST 'aRbs'. Only the value is set.
 */
function findColoramaPalette(sspc) {
  var values = sspc.kids.filter(function (k) { return k.id === 'LIST' && k.type === 'tdgp'; });
  var hit = values.length ? R.findAll(values[0], function (c) { return c.id === 'aRbp'; }) : [];
  if (hit.length !== 1) throw new Error('Colorama template: expected one palette value, found ' + hit.length);
  return hit[0].chunk;
}

/** A Colorama preset whose Output Cycle is the gradient. Returns Uint8Array (.ffx bytes). */
function coloramaPreset(gradient, opts) {
  opts = opts || {};
  var sspc = coloramaBlock();
  var pal = findColoramaPalette(sspc);
  pal.data = colorama.encode(gradient, pal.data);
  // AE 2026 ends an effect block in a preset with 'elab' (label: 0xff = none); the project copy omits it
  if (!sspc.kids.some(function (k) { return k.id === 'elab'; })) sspc.kids.push(R.leaf('elab', new Uint8Array([0xff])));
  return buildEffectPreset({ matchName: 'APC Colorama', displayName: opts.displayName || 'Colorama', sspc: sspc, aeVersion: opts.aeVersion });
}

// header of the AE 2026 preset the proGradient block came from; the block uses AE 2026's layout
var PROGRADIENT_HEAD = '00000003000000610000000a01000000';

/** A proGradient preset holding the gradient (colors, and opacity when the gradient has transparency). */
function progradientPreset(gradient, opts) {
  opts = opts || {};
  var sspc = progradient.effectBlock(gradient);
  if (!sspc.kids.some(function (k) { return k.id === 'elab'; })) sspc.kids.push(R.leaf('elab', new Uint8Array([0xff])));
  return buildEffectPreset({ matchName: progradient.MATCH, displayName: opts.displayName || 'proGradient', sspc: sspc, head: PROGRADIENT_HEAD });
}

/** Read the Colorama palette back out of preset bytes (used by tests and by preset import). */
function readColoramaPreset(bytes) {
  var doc = R.parse(bytes);
  var sspc = R.findAll(doc.root, function (c) { return c.id === 'LIST' && c.type === 'sspc'; });
  if (!sspc.length) throw new Error('Not an effect preset');
  return colorama.decode(findColoramaPalette(sspc[0].chunk).data);
}

module.exports = {
  buildEffectPreset: buildEffectPreset, coloramaPreset: coloramaPreset, progradientPreset: progradientPreset, readColoramaPreset: readColoramaPreset,
  coloramaBlock: coloramaBlock, findColoramaPalette: findColoramaPalette, AE_VERSION_BYTE: AE_VERSION_BYTE
};

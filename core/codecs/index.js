'use strict';
/**
 * Format detection and the import/export entry points used by the panel.
 *
 *   importFile(fileName, bytes) -> { format, presets, skipped: [{ name, reason }] }
 *   exportAs(format, presets, meta) -> { ext, data (string | Uint8Array), binary }
 *
 * Detection looks at the content first (magic bytes / markers) and only then at the extension, so mislabelled
 * files still import. Formats: gradia, gradia-pack, css, svg, grd, plus After Effects presets (.ffx) holding a
 * Colorama palette or shape / Layer Style gradients.
 */
var css = require('./css');
var svg = require('./svg');
var grd = require('./grd');
var gradia = require('./gradia');
var R = require('../ae/riff');
var gxml = require('../ae/gradient-xml');
var colorama = require('../ae/colorama');
var G = require('../gradient');

function toBytes(data) {
  if (data instanceof Uint8Array) return data;
  if (typeof data === 'string') return R.utf8Encode(data);
  return new Uint8Array(data);
}

function baseName(fileName) {
  var b = String(fileName || '').split(/[\\/]/).pop();
  return b.replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ').trim() || 'Imported';
}

function ext(fileName) { var m = /\.([^.\\/]+)$/.exec(String(fileName || '')); return m ? m[1].toLowerCase() : ''; }

function isRifx(b) { return b.length > 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x58; }

function detect(fileName, data) {
  var b = toBytes(data);
  if (grd.sniff(b)) return 'grd';
  if (isRifx(b)) return 'ffx';
  var head = R.utf8Decode(b.subarray(0, Math.min(b.length, 4096)));
  if (gradia.sniff(head)) return 'gradia';
  if (svg.sniff(head) || (ext(fileName) === 'svg' && svg.sniff(R.utf8Decode(b)))) return 'svg';
  var e = ext(fileName);
  if (e === 'gradia' || e === 'gradia-pack' || e === 'json') return 'gradia';
  var text = R.utf8Decode(b);
  if (svg.sniff(text)) return 'svg';
  if (css.sniff(text)) return 'css';
  return null;
}

/** AE preset (.ffx) holding a Colorama palette and/or native gradients. */
function parseFfx(b, name) {
  var doc = R.parse(b), presets = [], skipped = [];
  var sspcs = R.findAll(doc.root, function (c) { return c.id === 'LIST' && c.type === 'sspc'; });
  sspcs.forEach(function (h, i) {
    var fnam = h.chunk.kids.filter(function (k) { return k.id === 'fnam'; })[0];
    var effect = fnam ? R.utf8Decode(fnam.data.subarray(8)).replace(/\0+$/, '') : 'effect';
    if (!/Colorama/i.test(effect)) return;
    var vals = h.chunk.kids.filter(function (k) { return k.id === 'LIST' && k.type === 'tdgp'; })[0];
    var arb = vals ? R.findAll(vals, function (c) { return c.id === 'aRbp'; })[0] : null;
    if (!arb) { skipped.push({ name: name, reason: 'Colorama palette not found' }); return; }
    try { presets.push(G.normalize(Object.assign(colorama.decode(arb.chunk.data), { name: sspcs.length > 1 ? name + ' ' + (i + 1) : name, source: { format: 'ffx', target: 'colorama' } }))); }
    catch (e) { skipped.push({ name: name, reason: e.message }); }
  });
  var xmls = R.findAll(doc.root, function (c) { return c.id === 'Utf8' && R.utf8Decode(c.data.subarray(0, 120)).indexOf('Gradient Color Data') >= 0; });
  xmls.forEach(function (h, i) {
    try {
      var p = gxml.parse(R.utf8Decode(h.chunk.data));
      presets.push(G.normalize({ name: name + (xmls.length > 1 ? ' ' + (i + 1) : ''), colorStops: p.color, alphaStops: p.alpha.length ? p.alpha : undefined, source: { format: 'ffx', target: 'native' } }));
    } catch (e) { skipped.push({ name: name, reason: e.message }); }
  });
  if (!presets.length && !skipped.length) skipped.push({ name: name, reason: 'this preset has no gradient Gradia can read (Colorama, shape or Layer Style gradients)' });
  return { presets: presets, skipped: skipped };
}

function importFile(fileName, data) {
  var b = toBytes(data), name = baseName(fileName), format = detect(fileName, b);
  var res;
  try {
    if (format === 'grd') res = grd.parse(b, { baseName: name });
    else if (format === 'ffx') res = parseFfx(b, name);
    else if (format === 'gradia') res = gradia.parse(R.utf8Decode(b), { baseName: name });
    else if (format === 'svg') res = svg.parse(R.utf8Decode(b), { baseName: name });
    else if (format === 'css') res = css.parse(R.utf8Decode(b), { baseName: name });
    else return { format: null, presets: [], skipped: [{ name: String(fileName).split(/[\\/]/).pop(), reason: 'not a gradient file Gradia recognizes (CSS, SVG, GRD, .gradia, .ffx)' }] };
  } catch (e) {
    return { format: format, presets: [], skipped: [{ name: String(fileName).split(/[\\/]/).pop(), reason: e.message }] };
  }
  res.presets.forEach(function (p) {
    p.source = Object.assign({ file: String(fileName).split(/[\\/]/).pop() }, p.source || {}, { format: (p.source && p.source.format) || format });
  });
  res.format = format;
  return res;
}

var EXPORTS = {
  gradia: { ext: 'gradia', fn: function (list) { return list.length === 1 ? gradia.exportPreset(list[0]) : gradia.exportPack(list); } },
  'gradia-pack': { ext: 'gradia-pack', fn: function (list, meta) { return gradia.exportPack(list, meta); } },
  css: { ext: 'css', fn: function (list, meta) { return css.exportFile(list, meta && meta.cssKind); } },
  svg: { ext: 'svg', fn: function (list) { return svg.exportFile(list); } },
  grd: { ext: 'grd', binary: true, fn: function (list) { return grd.exportFile(list); } }
};

function exportAs(format, list, meta) {
  var e = EXPORTS[format];
  if (!e) throw new Error('Unknown export format ' + format);
  if (format === 'gradia' && list.length > 1) return { ext: 'gradia-pack', data: gradia.exportPack(list, meta), binary: false };
  return { ext: e.ext, data: e.fn(list, meta), binary: !!e.binary };
}

var IMPORT_EXTENSIONS = ['gradia', 'gradia-pack', 'json', 'css', 'svg', 'grd', 'ffx', 'txt'];

module.exports = { detect: detect, importFile: importFile, exportAs: exportAs, IMPORT_EXTENSIONS: IMPORT_EXTENSIONS, baseName: baseName };

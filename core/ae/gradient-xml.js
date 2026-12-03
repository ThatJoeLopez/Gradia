'use strict';
/**
 * After Effects' native gradient data ("Gradient Color Data" XML).
 *
 * AE stores shape-layer Gradient Fill/Stroke colors and Layer Style gradients (Gradient Overlay, Outer Glow,
 * Inner Glow) as this XML inside LIST 'GCst' > LIST 'GCky' > 'Utf8' (one Utf8 per keyframe). Layout verified
 * against projects saved by AE 2025 and 2026:
 *   Alpha stop: [position, midpoint, alpha]
 *   Color stop: [position, midpoint, r, g, b, 1]
 * Stop keys are strings and AE writes them in string order (Stop-0, Stop-1, Stop-10, Stop-2, ...).
 */

function f32(v) {
  var a = new Float32Array(1); a[0] = +v || 0;
  var s = String(+a[0].toPrecision(8));
  return s === '-0' ? '0' : s;
}

function stopsBlock(kind, rows) {
  var out = ['<prop.pair>', '<key>' + kind + ' Stops</key>', '<prop.list>', '<prop.pair>', '<key>Stops List</key>', '<prop.list>'];
  var order = rows.map(function (_, i) { return i; }).sort(function (a, b) { return String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0; });
  order.forEach(function (i) {
    out.push('<prop.pair>', '<key>Stop-' + i + '</key>', '<prop.list>', '<prop.pair>', '<key>Stops ' + kind + '</key>',
      '<array>', '<array.type><float/></array.type>');
    rows[i].forEach(function (v) { out.push('<float>' + f32(v) + '</float>'); });
    out.push('</array>', '</prop.pair>', '</prop.list>', '</prop.pair>');
  });
  out.push('</prop.list>', '</prop.pair>', '<prop.pair>', '<key>Stops Size</key>',
    "<int type='unsigned' size='32'>" + rows.length + '</int>', '</prop.pair>', '</prop.list>', '</prop.pair>');
  return out;
}

/**
 * native: { color: [{pos, color:[r,g,b], mid}], alpha: [{pos, alpha, mid}] } (see gradient.nativeStops)
 */
function build(native, version) {
  var alpha = native.alpha.map(function (s) { return [s.pos, s.mid == null ? 0.5 : s.mid, s.alpha]; });
  var col = native.color.map(function (s) { return [s.pos, s.mid == null ? 0.5 : s.mid, s.color[0], s.color[1], s.color[2], 1]; });
  var lines = ["<?xml version='1.0'?>", "<prop.map version='4'>", '<prop.list>', '<prop.pair>', '<key>Gradient Color Data</key>', '<prop.list>'];
  lines = lines.concat(stopsBlock('Alpha', alpha), stopsBlock('Color', col));
  lines.push('</prop.list>', '</prop.pair>', '<prop.pair>', '<key>Gradient Colors</key>', '<string>' + (version || '1.0') + '</string>',
    '</prop.pair>', '</prop.list>', '</prop.map>');
  return lines.join('\n') + '\n';
}

function section(xml, key) {
  var at = xml.indexOf('<key>' + key + '</key>');
  if (at < 0) return null;
  var nextKey = key === 'Alpha Stops' ? xml.indexOf('<key>Color Stops</key>', at) : -1;
  return xml.slice(at, nextKey > 0 ? nextKey : xml.length);
}

function parseStops(block, kind) {
  var rows = [];
  var re = new RegExp('<key>Stop-(\\d+)</key>[\\s\\S]*?<key>Stops ' + kind + '</key>\\s*<array>([\\s\\S]*?)</array>', 'g');
  var m;
  while ((m = re.exec(block))) {
    var floats = [], fr = /<float>([^<]*)<\/float>/g, f;
    while ((f = fr.exec(m[2]))) floats.push(parseFloat(f[1]));
    rows[+m[1]] = floats;
  }
  return rows.filter(Boolean);
}

/** Parse AE gradient XML. Returns { color: [...], alpha: [...], version } or throws. */
function parse(xml) {
  if (typeof xml !== 'string') xml = String(xml);
  xml = xml.replace(/\0+$/, '');
  if (xml.indexOf('Gradient Color Data') < 0) throw new Error('Not After Effects gradient data');
  var a = section(xml, 'Alpha Stops'), c = section(xml, 'Color Stops');
  if (!c) throw new Error('Gradient data has no color stops');
  var alpha = a ? parseStops(a, 'Alpha').map(function (r) { return { pos: r[0], mid: r[1], alpha: r[2] }; }) : [];
  var color = parseStops(c, 'Color').map(function (r) { return { pos: r[0], mid: r[1], color: [r[2], r[3], r[4]] }; });
  if (!color.length) throw new Error('Gradient data has no color stops');
  var vm = /<key>Gradient Colors<\/key>\s*<string>([^<]*)<\/string>/.exec(xml);
  var byPos = function (x, y) { return x.pos - y.pos; };
  return { color: color.sort(byPos), alpha: alpha.sort(byPos), version: vm ? vm[1] : '1.0' };
}

module.exports = { build: build, parse: parse };

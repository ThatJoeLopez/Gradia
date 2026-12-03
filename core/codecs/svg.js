'use strict';
/**
 * SVG gradients: <linearGradient> and <radialGradient> with <stop offset stop-color stop-opacity> (attributes or
 * style), href / xlink:href stop inheritance, namespaced prefixes. SVG has no midpoints and no separate opacity
 * stops, so export bakes those into extra stops.
 */
var G = require('../gradient');
var C = require('./css-color');

function attrs(s) {
  var out = {}, re = /([\w:.-]+)\s*=\s*("([^"]*)"|'([^']*)')/g, m;
  while ((m = re.exec(s))) out[m[1]] = m[3] != null ? m[3] : m[4];
  if (out.style) {
    out.style.split(';').forEach(function (d) {
      var kv = d.split(':');
      if (kv.length >= 2) out[kv[0].trim()] = kv.slice(1).join(':').trim();
    });
  }
  return out;
}

function decodeEntities(s) {
  return String(s).replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
}

function offset(v) {
  if (v == null) return 0;
  v = String(v).trim();
  var n = parseFloat(v);
  if (isNaN(n)) return 0;
  if (/%$/.test(v)) n /= 100;
  return Math.max(0, Math.min(1, n));
}

function prettyId(id) { return decodeEntities(id).replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim(); }

/** Parse all gradients in an SVG document. Returns { presets, skipped }. */
function parse(text, opts) {
  opts = opts || {};
  var re = /<((?:[\w-]+:)?(linearGradient|radialGradient))\b([^>]*?)(\/>|>([\s\S]*?)<\/\1\s*>)/g, m;
  var defs = [], byId = {};
  while ((m = re.exec(text))) {
    var a = attrs(m[3]);
    var stops = [], sm, sre = /<(?:[\w-]+:)?stop\b([^>]*?)\/?>/g, body = m[5] || '';
    while ((sm = sre.exec(body))) stops.push(attrs(sm[1]));
    var d = { kind: m[2] === 'radialGradient' ? 'radial' : 'linear', attrs: a, stops: stops };
    defs.push(d);
    if (a.id) byId[a.id] = d;
  }
  var presets = [], skipped = [];
  defs.forEach(function (d, i) {
    var name = d.attrs['inkscape:label'] ? decodeEntities(d.attrs['inkscape:label']) :(d.attrs.id ? prettyId(d.attrs.id) : (opts.baseName || 'SVG gradient') + ' ' + (i + 1));
    var stops = d.stops, guard = 0, ref = d;
    while (!stops.length && guard++ < 10) {
      var href = (ref.attrs.href || ref.attrs['xlink:href'] || '').replace(/^#/, '');
      ref = byId[href];
      if (!ref) break;
      stops = ref.stops;
    }
    if (!stops.length) {
      // a gradient that only exists to be referenced by others is not worth reporting
      var referenced = defs.some(function (o) { return (o.attrs.href || o.attrs['xlink:href'] || '') === '#' + d.attrs.id; });
      if (!referenced) skipped.push({ name: name, reason: 'gradient has no stops' });
      return;
    }
    // a template gradient (only stops, referenced by others) still becomes a preset
    try {
      var last = 0, rgba = stops.map(function (s) {
        var col = C.parseColor(decodeEntities(s['stop-color'] || 'black'));
        if (!col) throw new Error('unreadable stop-color "' + s['stop-color'] + '"');
        var op = s['stop-opacity'] != null ? parseFloat(s['stop-opacity']) : 1;
        var pos = Math.max(last, offset(s.offset)); last = pos;
        return { pos: pos, color: col.rgb, alpha: col.alpha * (isNaN(op) ? 1 : Math.max(0, Math.min(1, op))) };
      });
      if (rgba.length === 1) rgba.push({ pos: 1, color: rgba[0].color, alpha: rgba[0].alpha });
      presets.push(G.fromRgbaStops(rgba, { name: name, source: { format: 'svg', kind: d.kind } }));
    } catch (e) {
      skipped.push({ name: name, reason: e.message });
    }
  });
  // drop exact duplicates created by href chains that only change geometry
  return { presets: presets, skipped: skipped };
}

function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;'); }
function idOf(name, used) {
  var base = String(name).replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '') || 'gradient';
  if (/^[0-9-]/.test(base)) base = 'g-' + base;
  var id = base, i = 2;
  while (used[id]) id = base + '-' + i++;
  used[id] = 1;
  return id;
}

/** Export one or more gradients as an SVG document with a swatch per gradient. */
function exportFile(list) {
  var used = {}, W = 512, H = 64;
  var defs = [], rects = [];
  list.forEach(function (g, i) {
    g = G.normalize(g);
    var id = idOf(g.name, used);
    var stops = G.bake(g, { maxStops: 256, tolerance: 1 / 255 }).map(function (s) {
      var op = +s.alpha.toFixed(4);
      return '      <stop offset="' + (+s.pos.toFixed(5)) + '" stop-color="' + C.cssRgba(s.color, 1) + '"' + (op < 1 ? ' stop-opacity="' + op + '"' : '') + '/>';
    });
    defs.push('    <linearGradient id="' + esc(id) + '" inkscape:label="' + esc(g.name) + '" x1="0" y1="0" x2="1" y2="0">\n' + stops.join('\n') + '\n    </linearGradient>');
    rects.push('  <rect x="0" y="' + i * H + '" width="' + W + '" height="' + H + '" fill="url(#' + esc(id) + ')"/>');
  });
  return '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<svg xmlns="http://www.w3.org/2000/svg" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" width="' + W + '" height="' + (H * list.length) + '" viewBox="0 0 ' + W + ' ' + (H * list.length) + '">\n' +
    '  <!-- Exported from Gradia -->\n  <defs>\n' + defs.join('\n') + '\n  </defs>\n' + rects.join('\n') + '\n</svg>\n';
}

function sniff(text) { return /<(?:[\w-]+:)?(?:linear|radial)Gradient\b/.test(text); }

module.exports = { parse: parse, exportFile: exportFile, sniff: sniff };

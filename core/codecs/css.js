'use strict';
/**
 * CSS gradients: linear-, radial-, conic- and their repeating- forms (CSS Images Level 3/4).
 *  - color stops with 0, 1 or 2 positions; missing positions fixed up as the spec says
 *  - color hints (a lone position between two stops) become Gradia midpoints (same curve)
 *  - `in <space>` interpolation (oklab, oklch, srgb, srgb-linear, hsl) is kept
 *  - names come from a comment before the declaration, a custom property or the selector
 */
var G = require('../gradient');
var C = require('./css-color');

var FN_RE = /(?:repeating-)?(?:linear|radial|conic)-gradient\s*\(/gi;

function splitTop(s, sepRe) {
  var out = [], depth = 0, cur = '';
  for (var i = 0; i < s.length; i++) {
    var ch = s[i];
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    if (depth === 0 && sepRe.test(ch)) { if (cur.trim()) out.push(cur.trim()); cur = ''; continue; }
    cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

function closeParen(text, open) {
  var depth = 0;
  for (var i = open; i < text.length; i++) {
    if (text[i] === '(') depth++;
    else if (text[i] === ')' && --depth === 0) return i;
  }
  return -1;
}

function position(tok, conic) {
  var t = tok.trim().toLowerCase(), v = parseFloat(t);
  if (isNaN(v)) return undefined;
  if (/%$/.test(t)) return v / 100;
  if (conic && /deg$/.test(t)) return v / 360;
  if (conic && /turn$/.test(t)) return v;
  if (conic && /rad$/.test(t)) return v / (2 * Math.PI);
  if (v === 0) return 0;
  return null;   // px/em: not resolvable without a box size
}

var SPACE_MAP = { oklab: 'oklab', oklch: 'oklch', srgb: 'srgb', 'srgb-linear': 'linear', hsl: 'hsl', lab: 'oklab', lch: 'oklch' };

function parseFunction(fnName, body) {
  var conic = /conic/.test(fnName);
  var parts = splitTop(body, /,/);
  var meta = { kind: fnName.replace(/-gradient$/, '') }, interpolation = 'srgb';
  var first = splitTop(parts[0] || '', /\s/);
  if (first.length && !C.looksLikeColor(first[0])) {
    var inAt = first.indexOf('in');
    if (inAt >= 0 && SPACE_MAP[first[inAt + 1]]) interpolation = SPACE_MAP[first[inAt + 1]];
    var ang = first.filter(function (t) { return /deg|turn|rad$/.test(t); })[0];
    if (ang) meta.angle = ang;
    var to = parts[0].match(/to\s+[a-z ]+/);
    if (to) meta.direction = to[0].trim();
    parts.shift();
  }
  // entries: {color, alpha, pos} or {hint}
  var entries = [];
  for (var i = 0; i < parts.length; i++) {
    var toks = splitTop(parts[i], /\s/);
    if (!toks.length) continue;
    if (C.looksLikeColor(toks[0]) || (toks[1] && C.looksLikeColor(toks[toks.length - 1]))) {
      var ci = C.looksLikeColor(toks[0]) ? 0 : toks.length - 1;
      var col = C.parseColor(toks[ci]);
      if (!col) throw new Error('Unreadable color "' + toks[ci] + '"');
      var posToks = toks.filter(function (_, k) { return k !== ci; });
      var p1 = posToks.length ? position(posToks[0], conic) : undefined;
      var p2 = posToks.length > 1 ? position(posToks[1], conic) : undefined;
      if (p1 === null || p2 === null) throw new Error('Stop positions in px/em cannot be converted (' + parts[i] + ')');
      entries.push({ color: col.rgb, alpha: col.alpha, transparent: col.transparent, pos: p1 });
      if (p2 !== undefined) entries.push({ color: col.rgb, alpha: col.alpha, transparent: col.transparent, pos: p2 });
    } else if (toks.length === 1 && position(toks[0], conic) != null) {
      entries.push({ hint: position(toks[0], conic) });
    } else {
      throw new Error('Unexpected gradient part "' + parts[i] + '"');
    }
  }
  var stops = entries.filter(function (e) { return e.hint === undefined; });
  if (stops.length < 1) throw new Error('No color stops');
  // spec fix-up: first 0, last 1, monotonic, distribute missing
  if (stops[0].pos === undefined) stops[0].pos = 0;
  if (stops[stops.length - 1].pos === undefined) stops[stops.length - 1].pos = 1;
  var maxSoFar = stops[0].pos;
  stops.forEach(function (s) { if (s.pos !== undefined) { if (s.pos < maxSoFar) s.pos = maxSoFar; maxSoFar = s.pos; } });
  for (var a = 0; a < stops.length; a++) {
    if (stops[a].pos !== undefined) continue;
    var b = a; while (stops[b].pos === undefined) b++;
    var from = stops[a - 1].pos, to2 = stops[b].pos;
    for (var k = a; k < b; k++) stops[k].pos = from + (to2 - from) * (k - a + 1) / (b - a + 1);
  }
  // 'transparent' takes its neighbour's color (what premultiplied interpolation looks like)
  stops.forEach(function (s, idx) {
    if (!s.transparent) return;
    var n = stops[idx + 1] && !stops[idx + 1].transparent ? stops[idx + 1] : stops[idx - 1];
    if (n && !n.transparent) s.color = n.color.slice();
  });
  // hints -> midpoints of the segment they sit in
  var mids = [];
  for (var e = 0, si = -1; e < entries.length; e++) {
    if (entries[e].hint === undefined) { si++; continue; }
    if (si >= 0 && si < stops.length - 1) {
      var s0 = stops[si], s1 = stops[si + 1], span = s1.pos - s0.pos;
      mids[si] = span > 0 ? (entries[e].hint - s0.pos) / span : 0.5;
    }
  }
  var anyAlpha = stops.some(function (s) { return s.alpha < 0.999; });
  var colorStops = stops.map(function (s, k) { return { pos: s.pos, color: s.color, mid: mids[k] == null ? 0.5 : mids[k] }; });
  var alphaStops = anyAlpha ? stops.map(function (s, k) { return { pos: s.pos, alpha: s.alpha, mid: mids[k] == null ? 0.5 : mids[k] }; }) : null;
  if (/^repeating/.test(fnName)) meta.repeating = true;
  return { colorStops: colorStops, alphaStops: alphaStops, interpolation: interpolation, meta: meta };
}

function nameBefore(text, at) {
  var before = text.slice(Math.max(0, at - 400), at);
  var cm = /\/\*\s*([^*]{1,80}?)\s*\*\/\s*(?:--[\w-]+\s*:|[\w-]+\s*:)?\s*$/.exec(before);
  if (cm) return cm[1].trim();
  var stmt = before.split(/[;{}]/).pop();
  var vm = /--([\w-]+)\s*:\s*$/.exec(stmt);
  if (vm) return vm[1].replace(/^gradia-/, '').replace(/[-_]+/g, ' ').trim();
  var lastBrace = before.lastIndexOf('{'), lastClose = before.lastIndexOf('}');
  if (lastBrace > lastClose) {
    var sel = before.slice(0, lastBrace).split(/[;}]/).pop().replace(/\/\*[\s\S]*?\*\//g, '').trim();
    if (sel && sel.length < 80) return sel.replace(/^[.#]/, '').replace(/[-_]+/g, ' ').trim();
  }
  return null;
}

/** Parse every gradient in a CSS text. Returns { presets, skipped: [{name, reason}] }. */
function parse(text, opts) {
  opts = opts || {};
  var presets = [], skipped = [], m, n = 0;
  var clean = text.replace(/\/\*[\s\S]*?\*\//g, function (c) { return c.length < 90 ? c : ''; });
  FN_RE.lastIndex = 0;
  while ((m = FN_RE.exec(clean))) {
    var open = m.index + m[0].length - 1, close = closeParen(clean, open);
    if (close < 0) { skipped.push({ name: 'gradient ' + (n + 1), reason: 'unbalanced parentheses' }); break; }
    n++;
    var fnName = m[0].replace(/\s*\($/, '').toLowerCase();
    var name = nameBefore(clean, m.index) || ((opts.baseName || 'CSS gradient') + (n > 1 || opts.numbered ? ' ' + n : ''));
    try {
      var p = parseFunction(fnName, clean.slice(open + 1, close));
      var g = { name: name, interpolation: p.interpolation, colorStops: p.colorStops, source: { format: 'css', kind: p.meta.kind } };
      if (p.alphaStops) g.alphaStops = p.alphaStops;
      presets.push(G.normalize(g));
    } catch (e) {
      skipped.push({ name: name, reason: e.message });
    }
    FN_RE.lastIndex = close + 1;
  }
  return { presets: presets, skipped: skipped };
}

function pct(v) { return (+(v * 100).toFixed(2)) + '%'; }

/** One gradient as a CSS function. kind: 'linear' (default, 90deg), 'conic' (matches Gradia disks) or 'radial'. */
function toCss(g, kind) {
  g = G.normalize(g);
  var head = kind === 'conic' ? 'conic-gradient(from 0deg, ' : kind === 'radial' ? 'radial-gradient(circle, ' : 'linear-gradient(90deg, ';
  var parts = [];
  var exact = G.isNativeSrgb(g) && !G.hasAlpha(g);
  if (exact) {
    g.colorStops.forEach(function (s, i) {
      parts.push(C.cssRgba(s.color, 1) + ' ' + pct(s.pos));
      var nx = g.colorStops[i + 1];
      if (nx && Math.abs(s.mid - 0.5) > 1e-4 && nx.pos > s.pos) parts.push(pct(s.pos + (nx.pos - s.pos) * s.mid));
    });
  } else {
    G.bake(g, { maxStops: 64 }).forEach(function (s) { parts.push(C.cssRgba(s.color, s.alpha) + ' ' + pct(s.pos)); });
  }
  return head + parts.join(', ') + ')';
}

function slug(s) { return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'gradient'; }

/** A stylesheet of custom properties (names survive a round trip through the comments). */
function exportFile(list, kind) {
  var used = {};
  var lines = ['/* Exported from Gradia */', ':root {'];
  list.forEach(function (g) {
    var s = slug(g.name), k = s, i = 2;
    while (used[k]) k = s + '-' + i++;
    used[k] = 1;
    lines.push('  /* ' + String(g.name).replace(/\*\//g, '') + ' */ --gradia-' + k + ': ' + toCss(g, kind) + ';');
  });
  lines.push('}');
  return lines.join('\n') + '\n';
}

function sniff(text) { return /(?:linear|radial|conic)-gradient\s*\(/i.test(text); }

module.exports = { parse: parse, toCss: toCss, exportFile: exportFile, sniff: sniff };

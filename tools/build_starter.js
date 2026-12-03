#!/usr/bin/env node
'use strict';
/**
 * Turn the color samples from extract_starter.py into a .gradia-pack.
 *   node tools/build_starter.js starter-gradients/samples.json starter-gradients/starter.gradia-pack
 *
 * Each gradient's 128 samples (clockwise from 12 o'clock) are reduced to as few stops as keep every channel
 * within TOLERANCE of the samples (Ramer-Douglas-Peucker on the color curve); sudden jumps stay hard edges.
 * Ids are derived from category + name, so favorites survive rebuilding the pack.
 */
var fs = require('fs');
var path = require('path');
var G = require('../core/gradient');
var gradia = require('../core/codecs/gradia');

var TOLERANCE = 0.03;     // per channel, 0..1 (JPEG noise in screenshots is about 0.01-0.02)
var MAX_STOPS = 24;
var JUMP = 0.22;          // a larger change between neighbouring samples is treated as a hard edge

function rdp(pts, tol) {
  var keep = new Array(pts.length).fill(false);
  keep[0] = keep[pts.length - 1] = true;
  for (var i = 1; i < pts.length; i++) {
    var d = 0;
    for (var c = 0; c < 3; c++) d = Math.max(d, Math.abs(pts[i].color[c] - pts[i - 1].color[c]));
    if (d > JUMP) { keep[i - 1] = keep[i] = true; }
  }
  function err(i0, i1) {
    var worst = -1, at = -1, a = pts[i0], b = pts[i1];
    for (var k = i0 + 1; k < i1; k++) {
      var t = (pts[k].pos - a.pos) / (b.pos - a.pos), e = 0;
      for (var c = 0; c < 3; c++) e = Math.max(e, Math.abs(a.color[c] + (b.color[c] - a.color[c]) * t - pts[k].color[c]));
      if (e > worst) { worst = e; at = k; }
    }
    return [worst, at];
  }
  var anchors = [];
  keep.forEach(function (k, i) { if (k) anchors.push(i); });
  var out = {};
  anchors.forEach(function (i) { out[i] = true; });
  for (var s = 0; s < anchors.length - 1; s++) {
    (function rec(i0, i1) {
      var e = err(i0, i1);
      if (e[0] > tol && e[1] > i0) { out[e[1]] = true; rec(i0, e[1]); rec(e[1], i1); }
    })(anchors[s], anchors[s + 1]);
  }
  return Object.keys(out).map(Number).sort(function (a, b) { return a - b; }).map(function (i) { return pts[i]; });
}

function slug(s) { return String(s).toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''); }

function main() {
  var src = process.argv[2] || 'starter-gradients/samples.json';
  var out = process.argv[3] || 'starter-gradients/starter.gradia-pack';
  var data = JSON.parse(fs.readFileSync(src, 'utf8'));
  var seen = {}, presets = [], stopsTotal = 0;
  var order = data.categoryOrder || [];
  data.gradients.forEach(function (g) {
    var id = 'starter-' + slug(g.category) + '--' + slug(g.name);
    if (seen[id]) { console.warn('duplicate skipped: ' + g.category + ' / ' + g.name); return; }
    seen[id] = true;
    var n = g.samples.length;
    var pts = g.samples.map(function (c, k) { return { pos: (k + 0.5) / n, color: c }; });
    pts.unshift({ pos: 0, color: g.samples[0] });
    pts.push({ pos: 1, color: g.samples[n - 1] });
    var tol = TOLERANCE, stops = rdp(pts, tol);
    // hard edges are always kept, so a striped gradient may legitimately need more than MAX_STOPS
    for (var guard = 0; stops.length > MAX_STOPS && guard < 12; guard++) { tol *= 1.25; stops = rdp(pts, tol); }
    stopsTotal += stops.length;
    var p = G.normalize(Object.assign({
      id: id, name: g.name, category: g.category, credit: (data.credits || {})[g.category] || '',
      tags: [], interpolation: 'srgb',
      colorStops: stops.map(function (s) { return { pos: Math.round(s.pos * 1000) / 1000, color: s.color, mid: 0.5 }; }),
      created: '2026-12-03T00:00:00.000Z', modified: '2026-12-03T00:00:00.000Z'
    }, (data.overrides || {})[g.name] || {}));
    presets.push(p);
  });
  presets.sort(function (a, b) {
    var x = order.indexOf(a.category), y = order.indexOf(b.category);
    return (x < 0 ? 999 : x) - (y < 0 ? 999 : y);
  });
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, gradia.exportPack(presets, { name: 'Gradia Starter', description: 'Starter gradients bundled with Gradia.' }));
  console.log('wrote ' + presets.length + ' presets (' + (stopsTotal / presets.length).toFixed(1) + ' stops on average) to ' + out);
}

main();

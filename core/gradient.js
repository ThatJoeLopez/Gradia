'use strict';
/**
 * Gradia gradient model.
 *
 * A gradient has independent color stops and opacity stops (like After Effects and Photoshop), each with a
 * midpoint to the next stop. Positions are 0..1. Colors are sRGB-encoded floats 0..1.
 *
 *   {
 *     format: 'gradia', version: 1,
 *     id, name, category: 'Folder/Sub', tags: [], credit, author,
 *     interpolation: 'srgb' | 'linear' | 'oklab' | 'oklch' | 'hsl',
 *     colorStops: [{ pos, color: [r, g, b], mid }],   // mid: 0..1 within the segment to the next stop (0.5 = even)
 *     alphaStops: [{ pos, alpha, mid }],
 *     created, modified                                // ISO strings
 *   }
 *
 * Midpoints follow the Photoshop / AE / CSS color-hint curve: blend = t ^ (ln 0.5 / ln mid).
 */
var color = require('./color');

var FORMAT = 'gradia';
var VERSION = 1;

function clamp01(v) { v = +v; return !(v > 0) ? 0 : v > 1 ? 1 : v; }
function clampMid(v) { v = v == null ? 0.5 : +v; return !(v > 0.01) ? 0.01 : v > 0.99 ? 0.99 : v; }

function newId() {
  return 'g' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

function nowIso() { return new Date().toISOString(); }

function normalize(g) {
  g = g || {};
  var out = {
    format: FORMAT,
    version: VERSION,
    id: g.id || newId(),
    name: String(g.name || 'Untitled').trim() || 'Untitled',
    category: String(g.category || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, ''),
    tags: Array.isArray(g.tags) ? g.tags.map(String).filter(Boolean) : [],
    credit: g.credit ? String(g.credit) : '',
    author: g.author ? String(g.author) : '',
    interpolation: color.SPACES.indexOf(g.interpolation) >= 0 ? g.interpolation : 'srgb',
    colorStops: (g.colorStops || []).map(function (s) {
      var c = s.color || [0, 0, 0];
      return { pos: clamp01(s.pos), color: [clamp01(c[0]), clamp01(c[1]), clamp01(c[2])], mid: clampMid(s.mid) };
    }),
    alphaStops: (g.alphaStops || []).map(function (s) {
      return { pos: clamp01(s.pos), alpha: clamp01(s.alpha == null ? 1 : s.alpha), mid: clampMid(s.mid) };
    }),
    created: g.created || nowIso(),
    modified: g.modified || g.created || nowIso()
  };
  if (g.source) out.source = g.source;           // where it came from (import file, capture target)
  if (g.license) out.license = String(g.license);
  out.colorStops.sort(byPos);
  out.alphaStops.sort(byPos);
  if (!out.colorStops.length) out.colorStops = [{ pos: 0, color: [0, 0, 0], mid: 0.5 }, { pos: 1, color: [1, 1, 1], mid: 0.5 }];
  if (!out.alphaStops.length) out.alphaStops = [{ pos: 0, alpha: 1, mid: 0.5 }, { pos: 1, alpha: 1, mid: 0.5 }];
  return out;
}

function byPos(a, b) { return a.pos - b.pos; }

function create(opts) { return normalize(opts || {}); }

function clone(g) { return JSON.parse(JSON.stringify(g)); }

/** Shape the local segment parameter by a midpoint. */
function midCurve(t, mid) {
  if (mid === 0.5 || mid == null) return t;
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  return Math.pow(t, Math.log(0.5) / Math.log(mid));
}

/** Locate the segment for t in a sorted stop list. Returns [i, localT] with i the left stop, or [-1|n-1, 0]. */
function locate(stops, t) {
  var n = stops.length;
  if (t <= stops[0].pos) return [0, 0, true];
  if (t >= stops[n - 1].pos) return [n - 1, 0, true];
  for (var i = 0; i < n - 1; i++) {
    var a = stops[i], b = stops[i + 1];
    if (t >= a.pos && t <= b.pos) {
      var span = b.pos - a.pos;
      return [i, span <= 1e-9 ? 1 : (t - a.pos) / span, false];
    }
  }
  return [n - 1, 0, true];
}

function sampleColor(g, t) {
  var s = g.colorStops, L = locate(s, t);
  if (L[2]) return s[L[0]].color.slice();
  return color.mix(s[L[0]].color, s[L[0] + 1].color, midCurve(L[1], s[L[0]].mid), g.interpolation);
}

function sampleAlpha(g, t) {
  var s = g.alphaStops, L = locate(s, t);
  if (L[2]) return s[L[0]].alpha;
  var a = s[L[0]], b = s[L[0] + 1];
  return a.alpha + (b.alpha - a.alpha) * midCurve(L[1], a.mid);
}

function sample(g, t) { var c = sampleColor(g, t); return [c[0], c[1], c[2], sampleAlpha(g, t)]; }

/** RGBA lookup table with n entries, Uint8ClampedArray (for thumbnails and previews). */
function lut(g, n) {
  n = n || 256;
  var out = new Uint8ClampedArray(n * 4);
  for (var i = 0; i < n; i++) {
    var c = sample(g, n === 1 ? 0 : i / (n - 1));
    out[i * 4] = c[0] * 255 + 0.5; out[i * 4 + 1] = c[1] * 255 + 0.5;
    out[i * 4 + 2] = c[2] * 255 + 0.5; out[i * 4 + 3] = c[3] * 255 + 0.5;
  }
  return out;
}

/** True when the gradient has any transparency. */
function hasAlpha(g) { return g.alphaStops.some(function (s) { return s.alpha < 0.999; }); }

/** True when a target that blends straight sRGB with midpoints can show this gradient exactly. */
function isNativeSrgb(g) { return g.interpolation === 'srgb'; }

/**
 * Approximate the gradient with straight-sRGB RGBA stops (no midpoints), for targets that cannot do midpoints,
 * separate alpha stops or other interpolation spaces (Colorama, SVG, legacy GRD readers).
 *   opts.maxStops  : cap (Colorama: 64)
 *   opts.tolerance : max per-channel error 0..1 (default 1/255 * 2)
 *   opts.samples   : resolution of the reference curve
 * Returns [{ pos, color: [r,g,b], alpha }].
 */
function bake(g, opts) {
  opts = opts || {};
  var maxStops = Math.max(2, opts.maxStops || 256);
  var n = opts.samples || 513;
  var ref = new Array(n);
  for (var i = 0; i < n; i++) ref[i] = sample(g, i / (n - 1));

  // hard edges: two stops at (almost) the same position must survive as a pair
  var keep = {};
  keep[0] = true; keep[n - 1] = true;
  [g.colorStops, g.alphaStops].forEach(function (stops) {
    stops.forEach(function (s) { keep[Math.round(s.pos * (n - 1))] = true; });
  });

  function err(i0, i1) {
    var worst = -1, at = -1;
    for (var k = i0 + 1; k < i1; k++) {
      var t = (k - i0) / (i1 - i0), a = ref[i0], b = ref[i1], c = ref[k], e = 0;
      for (var ch = 0; ch < 4; ch++) {
        var d = Math.abs(a[ch] + (b[ch] - a[ch]) * t - c[ch]);
        if (d > e) e = d;
      }
      if (e > worst) { worst = e; at = k; }
    }
    return [worst, at];
  }

  function simplify(tol) {
    var anchors = Object.keys(keep).map(Number).sort(function (a, b) { return a - b; });
    var result = [];
    for (var a = 0; a < anchors.length - 1; a++) {
      var seg = [anchors[a]];
      (function rec(i0, i1) {
        var e = err(i0, i1);
        if (e[0] > tol && e[1] > i0) { rec(i0, e[1]); seg.push(e[1]); rec(e[1], i1); }
      })(anchors[a], anchors[a + 1]);
      result = result.concat(seg);
    }
    result.push(anchors[anchors.length - 1]);
    return result;
  }

  var tol = opts.tolerance != null ? opts.tolerance : 2 / 255;
  var idx = simplify(tol);
  var guard = 0;
  while (idx.length > maxStops && guard++ < 30) { tol *= 1.5; idx = simplify(tol); }
  if (idx.length > maxStops) {          // too many hard edges: keep evenly spread ones
    var picked = [];
    for (var p = 0; p < maxStops; p++) picked.push(idx[Math.round(p * (idx.length - 1) / (maxStops - 1))]);
    idx = picked;
  }

  // a hard edge in the source (two stops at one position) needs two stops one sample apart
  var out = [];
  idx.forEach(function (k) {
    var c = ref[k];
    out.push({ pos: k / (n - 1), color: [c[0], c[1], c[2]], alpha: c[3] });
  });
  return out;
}

/**
 * Stops for targets with native AE/Photoshop semantics (separate color/alpha stops + midpoints).
 * Exact for 'srgb' gradients; other spaces are baked into extra color stops.
 */
function nativeStops(g, maxStops) {
  if (isNativeSrgb(g)) {
    return {
      color: g.colorStops.map(function (s) { return { pos: s.pos, color: s.color.slice(), mid: s.mid }; }),
      alpha: g.alphaStops.map(function (s) { return { pos: s.pos, alpha: s.alpha, mid: s.mid }; })
    };
  }
  var b = bake(g, { maxStops: maxStops || 128 });
  return {
    color: b.map(function (s) { return { pos: s.pos, color: s.color, mid: 0.5 }; }),
    alpha: g.alphaStops.map(function (s) { return { pos: s.pos, alpha: s.alpha, mid: s.mid }; })
  };
}

/** Build a gradient from combined RGBA stops (e.g. Colorama, SVG): separate alpha stops only if needed. */
function fromRgbaStops(stops, props) {
  stops = stops.slice().sort(byPos);
  var g = Object.assign({}, props || {});
  g.colorStops = stops.map(function (s) { return { pos: s.pos, color: s.color, mid: s.mid == null ? 0.5 : s.mid }; });
  var anyAlpha = stops.some(function (s) { return s.alpha != null && s.alpha < 0.999; });
  g.alphaStops = anyAlpha
    ? stops.map(function (s) { return { pos: s.pos, alpha: s.alpha == null ? 1 : s.alpha, mid: 0.5 }; })
    : [{ pos: 0, alpha: 1, mid: 0.5 }, { pos: 1, alpha: 1, mid: 0.5 }];
  return normalize(g);
}

// ---- editing operations (return new gradients; the editor keeps an undo stack of them) ----

function touch(g) { g.modified = nowIso(); return g; }

function reverse(g) {
  var r = clone(g);
  function rev(stops) {
    // the midpoint belongs to the segment to the right, so after mirroring it moves to the stop on the left
    var mids = stops.map(function (s) { return s.mid; });
    var out = stops.map(function (s) { return Object.assign({}, s, { pos: 1 - s.pos }); }).reverse();
    for (var i = 0; i < out.length; i++) out[i].mid = i < out.length - 1 ? 1 - mids[out.length - 2 - i] : 0.5;
    return out;
  }
  r.colorStops = rev(r.colorStops);
  r.alphaStops = rev(r.alphaStops);
  return touch(r);
}

function spreadEvenly(g, which) {
  var r = clone(g);
  ['colorStops', 'alphaStops'].forEach(function (k) {
    if (which && which !== k) return;
    var s = r[k], n = s.length;
    s.forEach(function (st, i) { st.pos = n === 1 ? 0 : i / (n - 1); });
  });
  return touch(r);
}

function rotateHue(g, degrees) {
  var r = clone(g);
  r.colorStops.forEach(function (s) {
    var lch = color.oklabToOklch(color.srgbToOklab(s.color));
    lch[2] = (lch[2] + degrees + 360) % 360;
    s.color = color.oklabToSrgb(color.oklchToOklab(lch));
  });
  return touch(r);
}

/** Deterministic when given a seeded rng. Keeps stop count and positions, picks a harmonious palette. */
function randomize(g, rng) {
  rng = rng || Math.random;
  var r = clone(g);
  var baseHue = rng() * 360, step = 20 + rng() * 60, l0 = 0.35 + rng() * 0.3;
  r.colorStops.forEach(function (s, i) {
    var lch = [Math.min(0.95, l0 + (rng() - 0.5) * 0.4 + i * 0.04), 0.06 + rng() * 0.12, (baseHue + i * step) % 360];
    s.color = color.oklabToSrgb(color.oklchToOklab(lch));
  });
  return touch(r);
}

function addColorStop(g, pos) {
  var r = clone(g);
  r.colorStops.push({ pos: clamp01(pos), color: sampleColor(g, pos), mid: 0.5 });
  r.colorStops.sort(byPos);
  return touch(r);
}

function addAlphaStop(g, pos) {
  var r = clone(g);
  r.alphaStops.push({ pos: clamp01(pos), alpha: sampleAlpha(g, pos), mid: 0.5 });
  r.alphaStops.sort(byPos);
  return touch(r);
}

/** Remove a stop by index; refuses to leave fewer than one stop. */
function removeStop(g, kind, index) {
  var r = clone(g), list = r[kind];
  if (list.length <= 1) return r;
  list.splice(index, 1);
  return touch(r);
}

function equalsApprox(a, b, tol) {
  tol = tol == null ? 1 / 255 : tol;
  for (var i = 0; i <= 64; i++) {
    var x = sample(a, i / 64), y = sample(b, i / 64);
    for (var c = 0; c < 4; c++) if (Math.abs(x[c] - y[c]) > tol) return false;
  }
  return true;
}

module.exports = {
  FORMAT: FORMAT, VERSION: VERSION,
  create: create, normalize: normalize, clone: clone, newId: newId,
  sample: sample, sampleColor: sampleColor, sampleAlpha: sampleAlpha, lut: lut, midCurve: midCurve,
  hasAlpha: hasAlpha, isNativeSrgb: isNativeSrgb, bake: bake, nativeStops: nativeStops, fromRgbaStops: fromRgbaStops,
  reverse: reverse, spreadEvenly: spreadEvenly, rotateHue: rotateHue, randomize: randomize,
  addColorStop: addColorStop, addAlphaStop: addAlphaStop, removeStop: removeStop,
  equalsApprox: equalsApprox
};

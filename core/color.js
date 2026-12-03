'use strict';
/**
 * Color math for Gradia. Pure functions, no host or DOM dependencies.
 *
 * Canonical color: sRGB-encoded floats [r, g, b] in 0..1 (what AE, CSS, SVG and GRD store).
 * Interpolation spaces:
 *   - 'srgb'   : straight blend of encoded values (what After Effects, CSS and Photoshop do natively)
 *   - 'linear' : blend in linear-light RGB (physically correct light mixing; brighter middles)
 *   - 'oklab'  : perceptual blend (Ottosson 2020); avoids the grey/muddy middle of complementary pairs
 *   - 'oklch'  : polar OkLab, shortest hue path; keeps chroma up through the middle (vivid sweeps)
 *   - 'hsl'    : classic hue sweep, shortest hue path; can dip in perceived lightness
 */

function clamp01(v) { return v < 0 ? 0 : v > 1 ? 1 : v; }

function srgbToLinear1(c) {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}
function linearToSrgb1(c) {
  if (c <= 0.0031308) return 12.92 * c;
  return 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
}
function srgbToLinear(rgb) { return [srgbToLinear1(rgb[0]), srgbToLinear1(rgb[1]), srgbToLinear1(rgb[2])]; }
function linearToSrgb(rgb) { return [linearToSrgb1(rgb[0]), linearToSrgb1(rgb[1]), linearToSrgb1(rgb[2])]; }

// OkLab, https://bottosson.github.io/posts/oklab/
function linearToOklab(c) {
  var l = 0.4122214708 * c[0] + 0.5363325363 * c[1] + 0.0514459929 * c[2];
  var m = 0.2119034982 * c[0] + 0.6806995451 * c[1] + 0.1073969566 * c[2];
  var s = 0.0883024619 * c[0] + 0.2817188376 * c[1] + 0.6299787005 * c[2];
  l = Math.cbrt(l); m = Math.cbrt(m); s = Math.cbrt(s);
  return [
    0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s
  ];
}
function oklabToLinear(lab) {
  var l = lab[0] + 0.3963377774 * lab[1] + 0.2158037573 * lab[2];
  var m = lab[0] - 0.1055613458 * lab[1] - 0.0638541728 * lab[2];
  var s = lab[0] - 0.0894841775 * lab[1] - 1.2914855480 * lab[2];
  l = l * l * l; m = m * m * m; s = s * s * s;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s
  ];
}
function srgbToOklab(rgb) { return linearToOklab(srgbToLinear(rgb)); }
function oklabToSrgb(lab) {
  var lin = oklabToLinear(lab);
  return [clamp01(linearToSrgb1(lin[0])), clamp01(linearToSrgb1(lin[1])), clamp01(linearToSrgb1(lin[2]))];
}
function oklabToOklch(lab) {
  var c = Math.sqrt(lab[1] * lab[1] + lab[2] * lab[2]);
  var h = Math.atan2(lab[2], lab[1]) * 180 / Math.PI;
  if (h < 0) h += 360;
  return [lab[0], c, h];
}
function oklchToOklab(lch) {
  var r = lch[2] * Math.PI / 180;
  return [lch[0], lch[1] * Math.cos(r), lch[1] * Math.sin(r)];
}

function rgbToHsl(rgb) {
  var r = rgb[0], g = rgb[1], b = rgb[2];
  var max = Math.max(r, g, b), min = Math.min(r, g, b);
  var l = (max + min) / 2, h = 0, s = 0, d = max - min;
  if (d > 1e-12) {
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
  }
  return [h, s, l];
}
function hslToRgb(hsl) {
  var h = ((hsl[0] % 360) + 360) % 360 / 360, s = clamp01(hsl[1]), l = clamp01(hsl[2]);
  if (s === 0) return [l, l, l];
  var q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q;
  function hue(t) {
    if (t < 0) t += 1; if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  }
  return [hue(h + 1 / 3), hue(h), hue(h - 1 / 3)];
}
function rgbToHsv(rgb) {
  var hsl = rgbToHsl(rgb), max = Math.max(rgb[0], rgb[1], rgb[2]), min = Math.min(rgb[0], rgb[1], rgb[2]);
  return [hsl[0], max === 0 ? 0 : (max - min) / max, max];
}
function hsvToRgb(hsv) {
  var h = ((hsv[0] % 360) + 360) % 360 / 60, s = clamp01(hsv[1]), v = clamp01(hsv[2]);
  var i = Math.floor(h), f = h - i, p = v * (1 - s), q = v * (1 - s * f), t = v * (1 - s * (1 - f));
  switch (i % 6) {
    case 0: return [v, t, p];
    case 1: return [q, v, p];
    case 2: return [p, v, t];
    case 3: return [p, q, v];
    case 4: return [t, p, v];
    default: return [v, p, q];
  }
}

function lerp(a, b, t) { return a + (b - a) * t; }
function lerpHue(a, b, t) {
  var d = ((b - a) % 360 + 540) % 360 - 180; // shortest path
  return (a + d * t + 360) % 360;
}

var SPACES = ['srgb', 'linear', 'oklab', 'oklch', 'hsl'];

/** Mix two sRGB colors at t (0..1) in the given interpolation space. */
function mix(a, b, t, space) {
  switch (space) {
    case 'linear': {
      var la = srgbToLinear(a), lb = srgbToLinear(b);
      return linearToSrgb([lerp(la[0], lb[0], t), lerp(la[1], lb[1], t), lerp(la[2], lb[2], t)]).map(clamp01);
    }
    case 'oklab': {
      var oa = srgbToOklab(a), ob = srgbToOklab(b);
      return oklabToSrgb([lerp(oa[0], ob[0], t), lerp(oa[1], ob[1], t), lerp(oa[2], ob[2], t)]);
    }
    case 'oklch': {
      var ca = oklabToOklch(srgbToOklab(a)), cb = oklabToOklch(srgbToOklab(b));
      // achromatic endpoints have no meaningful hue: borrow the other one's
      if (ca[1] < 1e-4) ca[2] = cb[2];
      if (cb[1] < 1e-4) cb[2] = ca[2];
      return oklabToSrgb(oklchToOklab([lerp(ca[0], cb[0], t), lerp(ca[1], cb[1], t), lerpHue(ca[2], cb[2], t)]));
    }
    case 'hsl': {
      var ha = rgbToHsl(a), hb = rgbToHsl(b);
      if (ha[1] < 1e-4) ha[0] = hb[0];
      if (hb[1] < 1e-4) hb[0] = ha[0];
      return hslToRgb([lerpHue(ha[0], hb[0], t), lerp(ha[1], hb[1], t), lerp(ha[2], hb[2], t)]);
    }
    default:
      return [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
  }
}

function to255(v) { return Math.round(clamp01(v) * 255); }
function hex2(n) { var s = n.toString(16); return s.length < 2 ? '0' + s : s; }
function toHex(rgb) { return '#' + hex2(to255(rgb[0])) + hex2(to255(rgb[1])) + hex2(to255(rgb[2])); }
/** Parse #rgb, #rgba, #rrggbb, #rrggbbaa (with or without #). Returns {rgb, alpha} or null. */
function parseHex(s) {
  s = String(s).trim().replace(/^#/, '');
  if (!/^[0-9a-f]+$/i.test(s)) return null;
  if (s.length === 3 || s.length === 4) s = s.split('').map(function (c) { return c + c; }).join('');
  if (s.length !== 6 && s.length !== 8) return null;
  var n = function (i) { return parseInt(s.substr(i, 2), 16) / 255; };
  return { rgb: [n(0), n(2), n(4)], alpha: s.length === 8 ? n(6) : 1 };
}

/** Euclidean distance in OkLab: ~0.02 is a just-noticeable difference. */
function deltaE(a, b) {
  var x = srgbToOklab(a), y = srgbToOklab(b);
  var d0 = x[0] - y[0], d1 = x[1] - y[1], d2 = x[2] - y[2];
  return Math.sqrt(d0 * d0 + d1 * d1 + d2 * d2);
}

module.exports = {
  SPACES: SPACES,
  clamp01: clamp01,
  srgbToLinear: srgbToLinear, linearToSrgb: linearToSrgb,
  srgbToOklab: srgbToOklab, oklabToSrgb: oklabToSrgb, oklabToOklch: oklabToOklch, oklchToOklab: oklchToOklab,
  rgbToHsl: rgbToHsl, hslToRgb: hslToRgb, rgbToHsv: rgbToHsv, hsvToRgb: hsvToRgb,
  mix: mix, toHex: toHex, parseHex: parseHex, to255: to255, deltaE: deltaE
};

'use strict';
/** CSS color parsing shared by the CSS and SVG codecs. Returns { rgb: [r,g,b] 0..1, alpha } or null. */
var color = require('../color');

// CSS Color Module Level 4 named colors
var NAMED = ('aliceblue f0f8ff antiquewhite faebd7 aqua 00ffff aquamarine 7fffd4 azure f0ffff beige f5f5dc bisque ffe4c4 ' +
  'black 000000 blanchedalmond ffebcd blue 0000ff blueviolet 8a2be2 brown a52a2a burlywood deb887 cadetblue 5f9ea0 ' +
  'chartreuse 7fff00 chocolate d2691e coral ff7f50 cornflowerblue 6495ed cornsilk fff8dc crimson dc143c cyan 00ffff ' +
  'darkblue 00008b darkcyan 008b8b darkgoldenrod b8860b darkgray a9a9a9 darkgreen 006400 darkgrey a9a9a9 darkkhaki bdb76b ' +
  'darkmagenta 8b008b darkolivegreen 556b2f darkorange ff8c00 darkorchid 9932cc darkred 8b0000 darksalmon e9967a ' +
  'darkseagreen 8fbc8f darkslateblue 483d8b darkslategray 2f4f4f darkslategrey 2f4f4f darkturquoise 00ced1 darkviolet 9400d3 ' +
  'deeppink ff1493 deepskyblue 00bfff dimgray 696969 dimgrey 696969 dodgerblue 1e90ff firebrick b22222 floralwhite fffaf0 ' +
  'forestgreen 228b22 fuchsia ff00ff gainsboro dcdcdc ghostwhite f8f8ff gold ffd700 goldenrod daa520 gray 808080 green 008000 ' +
  'greenyellow adff2f grey 808080 honeydew f0fff0 hotpink ff69b4 indianred cd5c5c indigo 4b0082 ivory fffff0 khaki f0e68c ' +
  'lavender e6e6fa lavenderblush fff0f5 lawngreen 7cfc00 lemonchiffon fffacd lightblue add8e6 lightcoral f08080 lightcyan e0ffff ' +
  'lightgoldenrodyellow fafad2 lightgray d3d3d3 lightgreen 90ee90 lightgrey d3d3d3 lightpink ffb6c1 lightsalmon ffa07a ' +
  'lightseagreen 20b2aa lightskyblue 87cefa lightslategray 778899 lightslategrey 778899 lightsteelblue b0c4de lightyellow ffffe0 ' +
  'lime 00ff00 limegreen 32cd32 linen faf0e6 magenta ff00ff maroon 800000 mediumaquamarine 66cdaa mediumblue 0000cd ' +
  'mediumorchid ba55d3 mediumpurple 9370db mediumseagreen 3cb371 mediumslateblue 7b68ee mediumspringgreen 00fa9a ' +
  'mediumturquoise 48d1cc mediumvioletred c71585 midnightblue 191970 mintcream f5fffa mistyrose ffe4e1 moccasin ffe4b5 ' +
  'navajowhite ffdead navy 000080 oldlace fdf5e6 olive 808000 olivedrab 6b8e23 orange ffa500 orangered ff4500 orchid da70d6 ' +
  'palegoldenrod eee8aa palegreen 98fb98 paleturquoise afeeee palevioletred db7093 papayawhip ffefd5 peachpuff ffdab9 ' +
  'peru cd853f pink ffc0cb plum dda0dd powderblue b0e0e6 purple 800080 rebeccapurple 663399 red ff0000 rosybrown bc8f8f ' +
  'royalblue 4169e1 saddlebrown 8b4513 salmon fa8072 sandybrown f4a460 seagreen 2e8b57 seashell fff5ee sienna a0522d ' +
  'silver c0c0c0 skyblue 87ceeb slateblue 6a5acd slategray 708090 slategrey 708090 snow fffafa springgreen 00ff7f ' +
  'steelblue 4682b4 tan d2b48c teal 008080 thistle d8bfd8 tomato ff6347 turquoise 40e0d0 violet ee82ee wheat f5deb3 ' +
  'white ffffff whitesmoke f5f5f5 yellow ffff00 yellowgreen 9acd32').split(' ');
var NAMED_MAP = {};
for (var i = 0; i < NAMED.length; i += 2) NAMED_MAP[NAMED[i]] = NAMED[i + 1];

function num(s, scale) {
  s = String(s).trim();
  if (/%$/.test(s)) return parseFloat(s) / 100;
  return parseFloat(s) / (scale || 1);
}
function hueDeg(s) {
  s = String(s).trim();
  var v = parseFloat(s);
  if (/turn$/.test(s)) return v * 360;
  if (/grad$/.test(s)) return v * 0.9;
  if (/rad$/.test(s)) return v * 180 / Math.PI;
  return v;
}
function args(inner) {
  // supports "1, 2, 3, 0.5", "1 2 3 / 50%"
  var parts = inner.replace(/\//g, ' / ').split(/[\s,]+/).filter(Boolean);
  var slash = parts.indexOf('/');
  var alpha = null;
  if (slash >= 0) { alpha = parts[slash + 1]; parts = parts.slice(0, slash); }
  else if (parts.length === 4) { alpha = parts[3]; parts = parts.slice(0, 3); }
  return { p: parts, a: alpha == null ? 1 : num(alpha, 1) };
}

function parseColor(s) {
  if (!s) return null;
  s = String(s).trim();
  var low = s.toLowerCase();
  if (low === 'transparent') return { rgb: [0, 0, 0], alpha: 0, transparent: true };
  if (low[0] === '#') return color.parseHex(low);
  if (NAMED_MAP[low]) return color.parseHex(NAMED_MAP[low]);
  var m = /^(rgba?|hsla?|hwb|oklab|oklch)\(([^)]*)\)$/i.exec(low);
  if (!m) return null;
  var A = args(m[2]), p = A.p, fn = m[1];
  if (p.length < 3) return null;
  var rgb;
  if (fn === 'rgb' || fn === 'rgba') rgb = [num(p[0], 255), num(p[1], 255), num(p[2], 255)];
  else if (fn === 'hsl' || fn === 'hsla') rgb = color.hslToRgb([hueDeg(p[0]), num(p[1], 100), num(p[2], 100)]);
  else if (fn === 'hwb') {
    var w = num(p[1], 100), bl = num(p[2], 100), base = color.hslToRgb([hueDeg(p[0]), 1, 0.5]);
    if (w + bl >= 1) { var gr = w / (w + bl); rgb = [gr, gr, gr]; }
    else rgb = base.map(function (c) { return c * (1 - w - bl) + w; });
  } else if (fn === 'oklab') rgb = color.oklabToSrgb([num(p[0], 1), parseFloat(p[1]), parseFloat(p[2])]);
  else rgb = color.oklabToSrgb(color.oklchToOklab([num(p[0], 1), parseFloat(p[1]), hueDeg(p[2])]));
  if (rgb.some(function (v) { return isNaN(v); }) || isNaN(A.a)) return null;
  return { rgb: rgb.map(color.clamp01), alpha: color.clamp01(A.a) };
}

/** Is this token the start of a color? */
function looksLikeColor(tok) {
  var low = tok.toLowerCase();
  return low[0] === '#' || /^(rgba?|hsla?|hwb|oklab|oklch)\(/.test(low) || low === 'transparent' || !!NAMED_MAP[low];
}

function cssRgba(rgb, a) {
  var r = color.to255(rgb[0]), g = color.to255(rgb[1]), b = color.to255(rgb[2]);
  if (a >= 0.9995) return color.toHex(rgb);
  return 'rgba(' + r + ', ' + g + ', ' + b + ', ' + (+a.toFixed(3)) + ')';
}

module.exports = { parseColor: parseColor, looksLikeColor: looksLikeColor, cssRgba: cssRgba };

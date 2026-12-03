'use strict';
/**
 * Photoshop gradient libraries (.grd).
 *
 * Version 5 (Photoshop 6 and later): '8BGR', u16 5, u32 16, then an Action Descriptor whose 'GrdL' list holds
 * 'Grdn' objects; each has a 'Grad' object with 'Nm  ' (name), 'GrdF' ('CstS' custom / 'ClNs' noise),
 * 'Intr' (smoothness 0..4096), 'Clrs' (color stops: 'Clr ', 'Type', 'Lctn' 0..4096, 'Mdpn' 0..100) and
 * 'Trns' (opacity stops: 'Opct' percent, 'Lctn', 'Mdpn').
 * Version 3 (Photoshop 5.x): fixed records (see readV3). Big-endian throughout.
 *
 * Supported: custom-stop gradients in RGB, HSB, CMYK (naive), Grayscale and Lab colors; foreground/background
 * stops use the stop's stored color. Not supported (reported as skipped): noise gradients and book colors
 * (Pantone etc., the library values are not in the file).
 * Export always writes version 5 with RGB stops, keeping midpoints and opacity stops.
 */
var G = require('../gradient');
var color = require('../color');

// ---------------- reader ----------------

function Reader(bytes) {
  this.b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  this.dv = new DataView(this.b.buffer, this.b.byteOffset, this.b.byteLength);
  this.o = 0;
}
Reader.prototype.need = function (n) { if (this.o + n > this.b.length) throw new Error('GRD file is truncated'); };
Reader.prototype.u8 = function () { this.need(1); return this.b[this.o++]; };
Reader.prototype.u16 = function () { this.need(2); var v = this.dv.getUint16(this.o); this.o += 2; return v; };
Reader.prototype.u32 = function () { this.need(4); var v = this.dv.getUint32(this.o); this.o += 4; return v; };
Reader.prototype.i32 = function () { this.need(4); var v = this.dv.getInt32(this.o); this.o += 4; return v; };
Reader.prototype.f64 = function () { this.need(8); var v = this.dv.getFloat64(this.o); this.o += 8; return v; };
Reader.prototype.str4 = function () { this.need(4); var s = String.fromCharCode(this.b[this.o], this.b[this.o + 1], this.b[this.o + 2], this.b[this.o + 3]); this.o += 4; return s; };
Reader.prototype.skip = function (n) { this.need(n); this.o += n; };
Reader.prototype.key = function () {   // length-prefixed id; length 0 means a 4-char code
  var n = this.u32();
  if (n === 0) return this.str4();
  if (n > 1e5) throw new Error('GRD: bad key length');
  this.need(n);
  var s = ''; for (var i = 0; i < n; i++) s += String.fromCharCode(this.b[this.o + i]);
  this.o += n;
  return s;
};
Reader.prototype.unicode = function () {
  var n = this.u32();
  if (n > 1e6) throw new Error('GRD: bad string length');
  var s = '';
  for (var i = 0; i < n; i++) s += String.fromCharCode(this.u16());
  return s.replace(/\0+$/, '');
};

function readDescriptor(r) {
  var d = { name: r.unicode(), cls: r.key(), items: {} };
  var n = r.u32();
  if (n > 1e5) throw new Error('GRD: bad item count');
  for (var i = 0; i < n; i++) {
    var k = r.key();
    d.items[k] = readValue(r, r.str4());
  }
  return d;
}

function readReference(r) {
  var n = r.u32(), out = [];
  for (var i = 0; i < n; i++) {
    var t = r.str4();
    switch (t) {
      case 'prop': out.push({ t: t, name: r.unicode(), cls: r.key(), key: r.key() }); break;
      case 'Clss': out.push({ t: t, name: r.unicode(), cls: r.key() }); break;
      case 'Enmr': out.push({ t: t, name: r.unicode(), cls: r.key(), type: r.key(), val: r.key() }); break;
      case 'rele': out.push({ t: t, name: r.unicode(), cls: r.key(), off: r.i32() }); break;
      case 'Idnt': case 'indx': out.push({ t: t, v: r.u32() }); break;
      case 'name': out.push({ t: t, name: r.unicode(), cls: r.key(), v: r.unicode() }); break;
      default: throw new Error('GRD: unknown reference form ' + t);
    }
  }
  return out;
}

function readValue(r, type) {
  switch (type) {
    case 'Objc': case 'GlbO': return { type: 'Objc', v: readDescriptor(r) };
    case 'VlLs': {
      var n = r.u32(), list = [];
      if (n > 1e6) throw new Error('GRD: bad list length');
      for (var i = 0; i < n; i++) list.push(readValue(r, r.str4()));
      return { type: 'VlLs', v: list };
    }
    case 'doub': return { type: type, v: r.f64() };
    case 'UntF': return { type: type, unit: r.str4(), v: r.f64() };
    case 'UnFl': { var u = r.str4(), c = r.u32(), vals = []; for (var j = 0; j < c; j++) vals.push(r.f64()); return { type: type, unit: u, v: vals }; }
    case 'TEXT': return { type: type, v: r.unicode() };
    case 'enum': return { type: type, enumType: r.key(), v: r.key() };
    case 'long': return { type: type, v: r.i32() };
    case 'comp': { var hi = r.i32(), lo = r.u32(); return { type: type, v: hi * 4294967296 + lo }; }
    case 'bool': return { type: type, v: !!r.u8() };
    case 'type': case 'GlbC': return { type: type, name: r.unicode(), cls: r.key() };
    case 'alis': case 'tdta': case 'Pth ': { var len = r.u32(); var start = r.o; r.skip(len); return { type: type, v: r.b.slice(start, start + len) }; }
    case 'obj ': return { type: type, v: readReference(r) };
    case 'ObAr': {
      // object array: version, name, class, count, then per item key + type + values
      var ver = r.u32(); void ver; r.unicode(); r.key(); var cnt = r.u32();
      for (var q = 0; q < cnt; q++) { r.key(); var t2 = r.str4(); readValue(r, t2); }
      return { type: type };
    }
    default: throw new Error('GRD: unsupported descriptor value type "' + type + '"');
  }
}

function item(d, k) { return d && d.items[k] ? d.items[k] : null; }
function num(d, k) { var it = item(d, k); return it ? +it.v : null; }

// CIE Lab (D50, Photoshop) -> sRGB
function labToSrgb(L, a, b) {
  var fy = (L + 16) / 116, fx = fy + a / 500, fz = fy - b / 200;
  function f(t) { return t * t * t > 0.008856 ? t * t * t : (t - 16 / 116) / 7.787; }
  var X = 0.96422 * f(fx), Y = 1.0 * f(fy), Z = 0.82521 * f(fz);
  // Bradford D50 -> D65, then XYZ -> linear sRGB
  var X65 = 0.9555766 * X - 0.0230393 * Y + 0.0631636 * Z;
  var Y65 = -0.0282895 * X + 1.0099416 * Y + 0.0210077 * Z;
  var Z65 = 0.0122982 * X - 0.0204830 * Y + 1.3299098 * Z;
  var lin = [3.2404542 * X65 - 1.5371385 * Y65 - 0.4985314 * Z65,
    -0.9692660 * X65 + 1.8760108 * Y65 + 0.0415560 * Z65,
    0.0556434 * X65 - 0.2040259 * Y65 + 1.0572252 * Z65];
  return color.linearToSrgb(lin.map(color.clamp01)).map(color.clamp01);
}

/** Descriptor color -> sRGB, or throws with a readable reason. */
function descColor(c) {
  var cls = c.cls;
  if (cls === 'RGBC') {
    if (item(c, 'redFloat')) return [num(c, 'redFloat'), num(c, 'greenFloat'), num(c, 'blueFloat')].map(color.clamp01);
    return [num(c, 'Rd  ') / 255, num(c, 'Grn ') / 255, num(c, 'Bl  ') / 255].map(color.clamp01);
  }
  if (cls === 'HSBC') return color.hsvToRgb([num(c, 'H   '), num(c, 'Strt') / 100, num(c, 'Brgh') / 100]);
  if (cls === 'CMYC') {
    var k = num(c, 'Blck') / 100;
    return [num(c, 'Cyn ') / 100, num(c, 'Mgnt') / 100, num(c, 'Ylw ') / 100].map(function (v) { return color.clamp01((1 - v) * (1 - k)); });
  }
  if (cls === 'Grsc') { var gv = 1 - num(c, 'Gry ') / 100; return [gv, gv, gv]; }
  if (cls === 'LbCl') return labToSrgb(num(c, 'Lmnc'), num(c, 'A   '), num(c, 'B   '));
  if (cls === 'BkCl') throw new Error('uses a book color (' + ((item(c, 'Bk  ') || {}).v || 'color book') + ')');
  throw new Error('uses an unsupported color model (' + cls + ')');
}

function fromGradDescriptor(gd, fallbackName) {
  var name = (item(gd, 'Nm  ') || {}).v || fallbackName;
  name = String(name).replace(/^\$\$\$\/[^=]*=/, '');     // localized preset names: "$$$/Key=Display"
  var form = item(gd, 'GrdF');
  if (form && form.v === 'ClNs') throw Object.assign(new Error('is a noise gradient (random colors; no stops to convert)'), { gname: name });
  var clrs = item(gd, 'Clrs'), trns = item(gd, 'Trns');
  if (!clrs || !clrs.v.length) throw Object.assign(new Error('has no color stops'), { gname: name });
  var warn = [];
  var colorStops = clrs.v.map(function (cv) {
    var s = cv.v;
    var typ = item(s, 'Type');
    if (typ && typ.v !== 'UsrS') warn.push(typ.v === 'FrgC' ? 'foreground' : 'background');
    var cobj = item(s, 'Clr ');
    var rgb;
    try { rgb = cobj ? descColor(cobj.v) : (typ && typ.v === 'BckC' ? [1, 1, 1] : [0, 0, 0]); }
    catch (e) { throw Object.assign(e, { gname: name }); }
    return { pos: num(s, 'Lctn') / 4096, color: rgb, mid: (num(s, 'Mdpn') == null ? 50 : num(s, 'Mdpn')) / 100 };
  });
  var alphaStops = trns && trns.v.length ? trns.v.map(function (tv) {
    var s = tv.v;
    return { pos: num(s, 'Lctn') / 4096, alpha: num(s, 'Opct') / 100, mid: (num(s, 'Mdpn') == null ? 50 : num(s, 'Mdpn')) / 100 };
  }) : null;
  var g = { name: name, colorStops: colorStops, source: { format: 'grd' } };
  if (alphaStops) g.alphaStops = alphaStops;
  var out = G.normalize(g);
  if (warn.length) out.source.note = 'foreground/background stops imported with their stored colors';
  return out;
}

function readV5(r, opts) {
  var dv = r.u32();
  if (dv !== 16) throw new Error('GRD: unsupported descriptor version ' + dv);
  var root = readDescriptor(r);
  var list = item(root, 'GrdL');
  if (!list) throw new Error('GRD: no gradient list');
  var presets = [], skipped = [];
  list.v.forEach(function (entry, i) {
    var fallback = (opts.baseName || 'Gradient') + ' ' + (i + 1);
    try {
      if (entry.type !== 'Objc') throw new Error('is not a gradient object');
      var grad = item(entry.v, 'Grad');
      presets.push(fromGradDescriptor(grad ? grad.v : entry.v, fallback));
    } catch (e) {
      skipped.push({ name: e.gname || fallback, reason: e.message });
    }
  });
  return { presets: presets, skipped: skipped };
}

function v3Color(model, c) {
  switch (model) {
    case 0: return [c[0] / 65535, c[1] / 65535, c[2] / 65535];
    case 1: return color.hsvToRgb([c[0] / 65535 * 360, c[1] / 65535, c[2] / 65535]);
    case 2: { var k = 1 - c[3] / 65535; return [c[0], c[1], c[2]].map(function (v) { return color.clamp01((v / 65535) * k); }); }
    case 7: return labToSrgb(c[0] / 100, ((c[1] << 16) >> 16) / 100, ((c[2] << 16) >> 16) / 100);
    case 8: { var g = c[0] / 10000; return [g, g, g]; }
    default: throw new Error('uses an unsupported color model (' + model + ')');
  }
}

function readV3(r, opts) {
  var count = r.u16(), presets = [], skipped = [];
  for (var i = 0; i < count; i++) {
    var nlen = r.u8(), name = '';
    for (var k = 0; k < nlen; k++) name += String.fromCharCode(r.u8());
    name = name || (opts.baseName || 'Gradient') + ' ' + (i + 1);
    var nc = r.u16(), stops = [], err = null;
    for (var s = 0; s < nc; s++) {
      var loc = r.u32(), mid = r.u32(), model = r.u16(), comp = [r.u16(), r.u16(), r.u16(), r.u16()]; r.u16();
      try { stops.push({ pos: loc / 4096, mid: mid / 100, color: v3Color(model, comp) }); } catch (e) { err = e; }
    }
    var nt = r.u16(), trans = [];
    for (var t = 0; t < nt; t++) { var tl = r.u32(), tm = r.u32(), op = r.u16(); trans.push({ pos: tl / 4096, mid: tm / 100, alpha: op / 255 }); }
    r.skip(6);
    if (err) { skipped.push({ name: name, reason: err.message }); continue; }
    var g = { name: name, colorStops: stops, source: { format: 'grd' } };
    if (trans.length) g.alphaStops = trans;
    presets.push(G.normalize(g));
  }
  return { presets: presets, skipped: skipped };
}

function sniff(bytes) {
  return bytes && bytes.length > 6 && bytes[0] === 0x38 && bytes[1] === 0x42 && bytes[2] === 0x47 && bytes[3] === 0x52;
}

/** Parse a .grd library. Returns { presets, skipped }. */
function parse(bytes, opts) {
  opts = opts || {};
  var r = new Reader(bytes);
  if (r.str4() !== '8BGR') throw new Error('Not a Photoshop gradient file');
  var version = r.u16();
  if (version === 5) return readV5(r, opts);
  if (version === 3) return readV3(r, opts);
  throw new Error('Unsupported GRD version ' + version);
}

// ---------------- writer ----------------

function Writer() { this.parts = []; this.n = 0; }
Writer.prototype.push = function (arr) { this.parts.push(arr); this.n += arr.length; };
Writer.prototype.u8 = function (v) { this.push(new Uint8Array([v & 255])); };
Writer.prototype.u16 = function (v) { this.push(new Uint8Array([(v >>> 8) & 255, v & 255])); };
Writer.prototype.u32 = function (v) { this.push(new Uint8Array([v >>> 24, (v >>> 16) & 255, (v >>> 8) & 255, v & 255])); };
Writer.prototype.f64 = function (v) { var b = new Uint8Array(8); new DataView(b.buffer).setFloat64(0, v); this.push(b); };
Writer.prototype.str4 = function (s) { this.push(new Uint8Array([s.charCodeAt(0), s.charCodeAt(1), s.charCodeAt(2), s.charCodeAt(3)])); };
Writer.prototype.key = function (k) {
  if (k.length === 4) { this.u32(0); this.str4(k); return; }
  this.u32(k.length); for (var i = 0; i < k.length; i++) this.u8(k.charCodeAt(i));
};
Writer.prototype.unicode = function (s) {
  s = String(s) + '\0';
  this.u32(s.length);
  for (var i = 0; i < s.length; i++) this.u16(s.charCodeAt(i));
};
Writer.prototype.bytes = function () {
  var out = new Uint8Array(this.n), o = 0;
  this.parts.forEach(function (p) { out.set(p, o); o += p.length; });
  return out;
};

// descriptor builders: values are [type, payload]
function writeDescriptor(w, name, cls, items) {
  w.unicode(name); w.key(cls); w.u32(items.length);
  items.forEach(function (it) { w.key(it[0]); writeValue(w, it[1]); });
}
function writeValue(w, v) {
  var t = v[0];
  w.str4(t);
  if (t === 'Objc') writeDescriptor(w, v[1], v[2], v[3]);
  else if (t === 'VlLs') { w.u32(v[1].length); v[1].forEach(function (x) { writeValue(w, x); }); }
  else if (t === 'doub') w.f64(v[1]);
  else if (t === 'UntF') { w.str4(v[1]); w.f64(v[2]); }
  else if (t === 'TEXT') w.unicode(v[1]);
  else if (t === 'enum') { w.key(v[1]); w.key(v[2]); }
  else if (t === 'long') w.u32(v[1] >>> 0);
  else throw new Error('writer: type ' + t);
}

function gradDescriptor(g) {
  g = G.normalize(g);
  var nat = G.nativeStops(g, 128);
  var clrs = nat.color.map(function (s) {
    return ['Objc', '', 'Clrt', [
      ['Clr ', ['Objc', '', 'RGBC', [['Rd  ', ['doub', s.color[0] * 255]], ['Grn ', ['doub', s.color[1] * 255]], ['Bl  ', ['doub', s.color[2] * 255]]]]],
      ['Type', ['enum', 'Clry', 'UsrS']],
      ['Lctn', ['long', Math.round(s.pos * 4096)]],
      ['Mdpn', ['long', Math.round(s.mid * 100)]]
    ]];
  });
  var trns = nat.alpha.map(function (s) {
    return ['Objc', '', 'TrnS', [
      ['Opct', ['UntF', '#Prc', s.alpha * 100]],
      ['Lctn', ['long', Math.round(s.pos * 4096)]],
      ['Mdpn', ['long', Math.round(s.mid * 100)]]
    ]];
  });
  return ['Objc', 'Gradient', 'Grdn', [
    ['Nm  ', ['TEXT', g.name]],
    ['GrdF', ['enum', 'GrdF', 'CstS']],
    ['Intr', ['doub', 4096]],
    ['Clrs', ['VlLs', clrs]],
    ['Trns', ['VlLs', trns]]
  ]];
}

/** Write gradients as a version 5 .grd library. */
function exportFile(list) {
  var w = new Writer();
  w.str4('8BGR'); w.u16(5); w.u32(16);
  writeDescriptor(w, '', 'null', [['GrdL', ['VlLs', list.map(function (g) {
    return ['Objc', 'Gradient', 'Grdn', [['Grad', gradDescriptor(g)]]];
  })]]]);
  return w.bytes();
}

module.exports = { parse: parse, exportFile: exportFile, sniff: sniff };

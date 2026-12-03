'use strict';
/**
 * RIFX reader/writer for After Effects files (.aep projects, .ffx presets).
 *
 * RIFX is big-endian RIFF: every chunk is a 4-char id, a u32 BE size and a body padded to an even length.
 * 'RIFX' and 'LIST' chunks carry a 4-char type followed by child chunks. AE appends an XMP packet after the
 * root chunk; it is kept as `trailer` and written back unchanged.
 *
 * Works on Uint8Array so it runs in Node, CEP panels and UXP alike.
 */

var CONTAINERS = { RIFX: 1, LIST: 1 };

function str4(b, o) { return String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3]); }
function u32(b, o) { return ((b[o] << 24) >>> 0) + (b[o + 1] << 16) + (b[o + 2] << 8) + b[o + 3]; }

function parseRange(b, start, end, out) {
  var i = start;
  while (i + 8 <= end) {
    var id = str4(b, i), size = u32(b, i + 4), body = i + 8;
    if (body + size > end) throw new Error('RIFX: chunk ' + id + ' at ' + i + ' overruns its parent');
    if (CONTAINERS[id]) {
      var kids = [];
      parseRange(b, body + 4, body + size, kids);
      out.push({ id: id, type: str4(b, body), kids: kids });
    } else {
      out.push({ id: id, data: b.subarray(body, body + size) });
    }
    i = body + size + (size & 1);
  }
  return i;
}

/** Parse a whole file. Returns { root, trailer }. */
function parse(bytes) {
  if (!(bytes instanceof Uint8Array)) bytes = new Uint8Array(bytes);
  if (bytes.length < 12 || str4(bytes, 0) !== 'RIFX') throw new Error('Not an After Effects RIFX file');
  var out = [];
  var size = u32(bytes, 4);
  var end = Math.min(bytes.length, 8 + size);
  parseRange(bytes, 0, end, out);
  var rootEnd = 8 + size + (size & 1);
  return { root: out[0], trailer: bytes.subarray(Math.min(rootEnd, bytes.length)) };
}

function sizeOf(ch) {
  if (ch.kids) {
    var n = 4;
    for (var i = 0; i < ch.kids.length; i++) { var s = sizeOf(ch.kids[i]); n += 8 + s + (s & 1); }
    return n;
  }
  return ch.data.length;
}

function writeChunk(ch, out, o) {
  var size = sizeOf(ch);
  for (var k = 0; k < 4; k++) out[o + k] = ch.id.charCodeAt(k);
  out[o + 4] = size >>> 24; out[o + 5] = (size >>> 16) & 255; out[o + 6] = (size >>> 8) & 255; out[o + 7] = size & 255;
  var p = o + 8;
  if (ch.kids) {
    for (k = 0; k < 4; k++) out[p + k] = ch.type.charCodeAt(k);
    p += 4;
    for (var i = 0; i < ch.kids.length; i++) p = writeChunk(ch.kids[i], out, p);
  } else {
    out.set(ch.data, p);
    p += size;
  }
  if (size & 1) out[p++] = 0;
  return p;
}

/** Serialize { root, trailer } (or a bare chunk) back to bytes. */
function write(doc) {
  var root = doc.root || doc, trailer = doc.trailer || new Uint8Array(0);
  var size = sizeOf(root);
  var out = new Uint8Array(8 + size + (size & 1) + trailer.length);
  var p = writeChunk(root, out, 0);
  out.set(trailer, p);
  return out;
}

/** Depth-first iteration over every chunk. fn(chunk, parent, index) may return false to stop descending. */
function walk(ch, fn, parent, index) {
  if (fn(ch, parent, index) === false) return;
  if (ch.kids) for (var i = 0; i < ch.kids.length; i++) walk(ch.kids[i], fn, ch, i);
}

function findAll(root, pred) {
  var out = [];
  walk(root, function (c, p, i) { if (pred(c)) out.push({ chunk: c, parent: p, index: i }); });
  return out;
}

/** Text of a fixed-width, NUL-padded field (tdmn match names). */
function cstr(data) {
  var s = '';
  for (var i = 0; i < data.length && data[i]; i++) s += String.fromCharCode(data[i]);
  return s;
}

function leaf(id, data) { return { id: id, data: data instanceof Uint8Array ? data : new Uint8Array(data) }; }
function list(type, kids) { return { id: 'LIST', type: type, kids: kids }; }

function utf8Encode(s) {
  if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(s);
  var esc = unescape(encodeURIComponent(s)), out = new Uint8Array(esc.length);
  for (var i = 0; i < esc.length; i++) out[i] = esc.charCodeAt(i);
  return out;
}
function utf8Decode(b) {
  if (typeof TextDecoder !== 'undefined') return new TextDecoder('utf-8').decode(b);
  var s = '';
  for (var i = 0; i < b.length; i++) s += String.fromCharCode(b[i]);
  return decodeURIComponent(escape(s));
}

/** A fixed 40-byte match-name field (tdmn). */
function tdmn(name) {
  var b = new Uint8Array(40), e = utf8Encode(name);
  if (e.length > 39) throw new Error('match name too long: ' + name);
  b.set(e, 0);
  return leaf('tdmn', b);
}

/** A string wrapped the way AE wraps tdsn/fnam bodies: an inner 'Utf8' chunk. */
function wrappedUtf8(id, text) {
  var inner = write({ root: leaf('Utf8', utf8Encode(text)) });
  return leaf(id, inner);
}

module.exports = {
  parse: parse, write: write, walk: walk, findAll: findAll, sizeOf: sizeOf,
  cstr: cstr, leaf: leaf, list: list, tdmn: tdmn, wrappedUtf8: wrappedUtf8,
  utf8Encode: utf8Encode, utf8Decode: utf8Decode, u32: u32
};

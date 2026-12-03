'use strict';
/**
 * Gradia's open formats (documented in docs/2026-12-03-gradia-format-spec.md):
 *   .gradia       one preset, JSON: { format: 'gradia', version: 1, name, colorStops, alphaStops, ... }
 *   .gradia-pack  many presets, JSON: { format: 'gradia-pack', version: 1, name, author, license, presets: [...] }
 */
var G = require('../gradient');

var PACK = 'gradia-pack';

function validStops(list, key) {
  return Array.isArray(list) && list.length > 0 && list.every(function (s) {
    return s && typeof s.pos === 'number' && isFinite(s.pos) && (key === 'color'
      ? Array.isArray(s.color) && s.color.length >= 3 && s.color.every(function (v) { return typeof v === 'number' && isFinite(v); })
      : typeof s.alpha === 'number' && isFinite(s.alpha));
  });
}

function checkPreset(p) {
  if (!p || typeof p !== 'object') return 'not an object';
  if (!validStops(p.colorStops, 'color')) return 'missing or invalid colorStops';
  if (p.alphaStops != null && !validStops(p.alphaStops, 'alpha')) return 'invalid alphaStops';
  return null;
}

function parse(text, opts) {
  opts = opts || {};
  var data;
  try { data = JSON.parse(String(text).replace(/^﻿/, '')); }
  catch (e) { return { presets: [], skipped: [{ name: opts.baseName || 'file', reason: 'not valid JSON (' + e.message + ')' }] }; }
  var presets = [], skipped = [];
  var list = data && data.format === PACK ? data.presets || [] : [data];
  if (data && data.format === PACK && data.version > 1) skipped.push({ name: data.name || 'pack', reason: 'pack version ' + data.version + ' is newer than this Gradia; read what could be read' });
  list.forEach(function (p, i) {
    var name = (p && p.name) || (opts.baseName || 'Preset') + (list.length > 1 ? ' ' + (i + 1) : '');
    var why = checkPreset(p);
    if (why) { skipped.push({ name: name, reason: why }); return; }
    var g = G.normalize(p);
    if (data.format === PACK && !g.credit && data.author) g.credit = data.author;
    if (data.format === PACK && !g.license && data.license) g.license = data.license;
    presets.push(g);
  });
  return { presets: presets, skipped: skipped, pack: data && data.format === PACK ? { name: data.name, author: data.author, license: data.license, description: data.description } : null };
}

function strip(g) {
  g = G.normalize(g);
  var out = {};
  ['format', 'version', 'id', 'name', 'category', 'tags', 'credit', 'author', 'license', 'interpolation', 'colorStops', 'alphaStops', 'created', 'modified', 'source']
    .forEach(function (k) { if (g[k] !== undefined && g[k] !== '' && !(Array.isArray(g[k]) && !g[k].length && k === 'tags')) out[k] = g[k]; });
  out.colorStops = g.colorStops.map(function (s) { return { pos: round(s.pos), color: s.color.map(round), mid: round(s.mid) }; });
  out.alphaStops = g.alphaStops.map(function (s) { return { pos: round(s.pos), alpha: round(s.alpha), mid: round(s.mid) }; });
  return out;
}
function round(v) { return Math.round(v * 1e6) / 1e6; }

function exportPreset(g) { return JSON.stringify(strip(g), null, 2) + '\n'; }

function exportPack(list, meta) {
  meta = meta || {};
  return JSON.stringify({
    format: PACK, version: 1,
    name: meta.name || 'Gradia pack', author: meta.author || undefined, license: meta.license || undefined,
    description: meta.description || undefined, created: new Date().toISOString(),
    presets: list.map(strip)
  }, null, 1) + '\n';
}

function sniff(text) { return /"format"\s*:\s*"gradia(-pack)?"/.test(String(text).slice(0, 400)); }

module.exports = { parse: parse, exportPreset: exportPreset, exportPack: exportPack, sniff: sniff, PACK: PACK };

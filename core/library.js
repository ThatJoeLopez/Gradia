'use strict';
/**
 * Preset library on disk.
 *
 * Sources are shown together and labelled: the personal library, an optional team folder (shared drive or synced
 * folder, read/write or read-only), and bundled read-only packs (Starter). Every preset is one small .gradia file:
 *
 *   <source dir>/<Folder>/<Sub>/<name-slug>--<id tail>.gradia
 *
 * so folders on disk are the categories, two people saving "Sunset" never collide, backup/sync tools see small
 * independent files, and a bad file only loses one preset. Writes are atomic (temp file + rename). Saving over a
 * preset someone else changed since it was loaded keeps both (the incoming one becomes "(conflict copy)").
 * Deletes go to <source dir>/.gradia-trash, never straight to oblivion.
 *
 * File-system access is injected ({ fs, path } from Node) so the module stays host-agnostic.
 */
var G = require('./gradient');
var gradia = require('./codecs/gradia');

var EXT = '.gradia';
var TRASH = '.gradia-trash';

function slug(s) {
  return String(s).toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'gradient';
}
function safeSegment(s) {
  return String(s).replace(/[<>:"\/\\|?*\x00-\x1f]/g, '_').replace(/[. ]+$/, '').trim().slice(0, 64) || '_';
}
function categoryParts(cat) { return String(cat || '').split('/').map(function (p) { return p.trim(); }).filter(Boolean); }

function createLibrary(opts) {
  var fs = opts.fs, path = opts.path, fsp = fs.promises;
  var sources = [], entries = [], byKey = {}, problems = [];
  var state = { favorites: {}, recents: [] };
  var stateFile = opts.stateFile || null;

  function source(id) { for (var i = 0; i < sources.length; i++) if (sources[i].id === id) return sources[i]; return null; }

  function setSources(list) {
    sources = list.map(function (s) { return Object.assign({ writable: false }, s); });
  }

  function addEntry(e) {
    var key = e.sourceId + ':' + e.preset.id;
    if (byKey[key]) {   // a copied file with the same id: give the copy a new id in memory and on next save
      e.preset.id = G.newId();
      key = e.sourceId + ':' + e.preset.id;
    }
    e.key = key;
    byKey[key] = e;
    entries.push(e);
    return e;
  }

  async function walkDir(src, dir, out) {
    var items;
    try { items = await fsp.readdir(dir, { withFileTypes: true }); }
    catch (e) { if (dir === src.dir) problems.push({ source: src.id, reason: 'Cannot read folder ' + dir + ' (' + e.code + ')' }); return; }
    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      if (it.name[0] === '.') continue;
      var full = path.join(dir, it.name);
      if (it.isDirectory()) { out.dirs.push(full); await walkDir(src, full, out); }
      else if (it.name.toLowerCase().endsWith(EXT)) out.files.push(full);
    }
  }

  async function readPreset(src, file) {
    var st = await fsp.stat(file);
    var text = await fsp.readFile(file, 'utf8');
    var res = gradia.parse(text, { baseName: path.basename(file, EXT) });
    if (!res.presets.length) throw new Error(res.skipped.length ? res.skipped[0].reason : 'empty');
    var p = res.presets[0];
    // the folder on disk is the truth for the category (files may have been moved by hand)
    var rel = path.relative(src.dir, path.dirname(file)).split(path.sep).filter(Boolean).join('/');
    p.category = rel;
    return { sourceId: src.id, file: file, mtime: st.mtimeMs, preset: p };
  }

  async function loadSource(src) {
    if (src.presets) {      // bundled pack
      src.presets.forEach(function (p) { addEntry({ sourceId: src.id, file: null, mtime: 0, preset: G.normalize(p) }); });
      src.folders = uniq(src.presets.map(function (p) { return p.category || ''; }));
      return;
    }
    if (!src.dir) return;
    var found = { dirs: [], files: [] };
    if (src.writable) { try { await fsp.mkdir(src.dir, { recursive: true }); } catch (e) { /* reported by walk */ } }
    await walkDir(src, src.dir, found);
    src.folders = found.dirs.map(function (d) { return path.relative(src.dir, d).split(path.sep).join('/'); });
    var batch = 32;
    for (var i = 0; i < found.files.length; i += batch) {
      var res = await Promise.all(found.files.slice(i, i + batch).map(function (f) {
        return readPreset(src, f).catch(function (e) { problems.push({ source: src.id, file: f, reason: e.message }); return null; });
      }));
      res.forEach(function (e) { if (e) addEntry(e); });
    }
  }

  function uniq(a) { var s = {}; return a.filter(function (x) { if (s[x]) return false; s[x] = 1; return true; }); }

  async function load() {
    entries = []; byKey = {}; problems = [];
    for (var i = 0; i < sources.length; i++) await loadSource(sources[i]);
    await loadState();
    return entries;
  }

  async function loadState() {
    if (!stateFile) return;
    try {
      var s = JSON.parse(await fsp.readFile(stateFile, 'utf8'));
      state.favorites = s.favorites || {};
      state.recents = Array.isArray(s.recents) ? s.recents : [];
    } catch (e) { /* first run */ }
  }
  async function saveState() {
    if (!stateFile) return;
    await atomicWrite(stateFile, JSON.stringify(state));
  }

  async function atomicWrite(file, text) {
    await fsp.mkdir(path.dirname(file), { recursive: true });
    var tmp = path.join(path.dirname(file), '.' + path.basename(file) + '.' + Math.random().toString(36).slice(2) + '.tmp');
    await fsp.writeFile(tmp, text, 'utf8');
    try { await fsp.rename(tmp, file); }
    catch (e) { await fsp.unlink(tmp).catch(function () {}); throw e; }
  }

  function fileFor(src, preset) {
    var dir = path.join.apply(path, [src.dir].concat(categoryParts(preset.category).map(safeSegment)));
    return path.join(dir, slug(preset.name) + '--' + String(preset.id).slice(-6) + EXT);
  }

  function writableSource(id) {
    var src = source(id);
    if (!src) throw new Error('Unknown library ' + id);
    if (!src.writable || !src.dir) throw new Error('"' + src.label + '" is read-only');
    return src;
  }

  /**
   * Save a preset. opts: { sourceId, key (existing entry to overwrite) }.
   * Returns { entry, conflict: bool }.
   */
  async function save(preset, o) {
    o = o || {};
    var existing = o.key ? byKey[o.key] : null;
    var src = writableSource(o.sourceId || (existing && existing.sourceId) || 'personal');
    var p = G.normalize(preset);
    p.modified = new Date().toISOString();
    var conflict = false;
    if (existing && existing.file) {
      var st = null;
      try { st = await fsp.stat(existing.file); } catch (e) { /* deleted by someone else: just write it again */ }
      if (st && Math.abs(st.mtimeMs - existing.mtime) > 1) {
        // someone changed it since we loaded it: keep theirs, save ours as a copy
        conflict = true;
        p.id = G.newId();
        p.name = p.name + ' (conflict copy)';
        existing = null;
      }
    }
    if (!existing) { if (!o.keepId && byKey[src.id + ':' + p.id]) p.id = G.newId(); }
    var file = fileFor(src, p);
    await atomicWrite(file, gradia.exportPreset(p));
    if (existing && existing.file && existing.file !== file) await fsp.unlink(existing.file).catch(function () {});
    var st2 = await fsp.stat(file);
    var entry = { sourceId: src.id, file: file, mtime: st2.mtimeMs, preset: p };
    if (existing) { entries.splice(entries.indexOf(existing), 1); delete byKey[existing.key]; }
    addEntry(entry);
    return { entry: entry, conflict: conflict };
  }

  async function remove(key) {
    var e = byKey[key];
    if (!e) return;
    var src = writableSource(e.sourceId);
    var trash = path.join(src.dir, TRASH);
    await fsp.mkdir(trash, { recursive: true });
    await fsp.rename(e.file, path.join(trash, Date.now() + '-' + path.basename(e.file))).catch(function (err) {
      if (err.code !== 'ENOENT') throw err;
    });
    entries.splice(entries.indexOf(e), 1);
    delete byKey[key];
    delete state.favorites[key];
  }

  async function update(key, changes) {
    var e = byKey[key];
    if (!e) throw new Error('Preset not found');
    var p = Object.assign(G.clone(e.preset), changes);
    var targetSource = changes.sourceId || e.sourceId;
    delete p.sourceId;
    if (targetSource !== e.sourceId) {      // move between libraries = save there, then remove here
      var res = await save(Object.assign(p, { id: G.newId() }), { sourceId: targetSource });
      await remove(key);
      return res;
    }
    var wasFav = state.favorites[key];
    var r = await save(p, { key: key, keepId: true });
    if (wasFav && r.entry.key !== key) { delete state.favorites[key]; state.favorites[r.entry.key] = true; }
    return r;
  }

  function rename(key, name) { return update(key, { name: name }); }
  function move(key, category, sourceId) { return update(key, { category: category, sourceId: sourceId }); }

  async function duplicate(key, sourceId) {
    var e = byKey[key];
    var p = G.clone(e.preset);
    p.id = G.newId();
    p.name = uniqueName(sourceId || (source(e.sourceId).writable ? e.sourceId : 'personal'), p.category, p.name + ' copy');
    p.created = p.modified = new Date().toISOString();
    return save(p, { sourceId: sourceId || (source(e.sourceId).writable ? e.sourceId : 'personal') });
  }

  async function createFolder(sourceId, category) {
    var src = writableSource(sourceId);
    var dir = path.join.apply(path, [src.dir].concat(categoryParts(category).map(safeSegment)));
    await fsp.mkdir(dir, { recursive: true });
    if (src.folders.indexOf(category) < 0) src.folders.push(category);
  }

  function uniqueName(sourceId, category, name) {
    var taken = {};
    entries.forEach(function (e) { if (e.sourceId === sourceId && (e.preset.category || '') === (category || '')) taken[e.preset.name.toLowerCase()] = 1; });
    if (!taken[name.toLowerCase()]) return name;
    var base = name.replace(/\s+\d+$/, ''), n = 2;
    while (taken[(base + ' ' + n).toLowerCase()]) n++;
    return base + ' ' + n;
  }

  /** Re-scan file sources (team folders change underneath us). Returns true when anything changed. */
  async function refresh() {
    var before = entries.map(function (e) { return e.key + '@' + e.mtime; }).sort().join('|');
    var favorites = state.favorites, recents = state.recents;
    await load();
    state.favorites = favorites; state.recents = recents;
    return entries.map(function (e) { return e.key + '@' + e.mtime; }).sort().join('|') !== before;
  }

  function folders(sourceId) {
    var src = source(sourceId);
    var set = {};
    (src && src.folders || []).forEach(function (f) { if (f) set[f] = 1; });
    entries.forEach(function (e) {
      if (e.sourceId !== sourceId) return;
      var parts = categoryParts(e.preset.category);
      for (var i = 1; i <= parts.length; i++) set[parts.slice(0, i).join('/')] = 1;
    });
    return Object.keys(set).sort(function (a, b) { return a.localeCompare(b); });
  }

  function toggleFavorite(key) {
    if (state.favorites[key]) delete state.favorites[key]; else state.favorites[key] = true;
    return saveState();
  }
  function touchRecent(key) {
    state.recents = [key].concat(state.recents.filter(function (k) { return k !== key; })).slice(0, 60);
    return saveState();
  }

  return {
    setSources: setSources, load: load, refresh: refresh, save: save, remove: remove, rename: rename, move: move,
    duplicate: duplicate, update: update, createFolder: createFolder, folders: folders, uniqueName: uniqueName,
    toggleFavorite: toggleFavorite, touchRecent: touchRecent, saveState: saveState,
    entries: function () { return entries; }, get: function (k) { return byKey[k]; }, sources: function () { return sources; },
    source: source, problems: function () { return problems; }, state: function () { return state; }
  };
}

module.exports = { createLibrary: createLibrary, slug: slug, EXT: EXT };

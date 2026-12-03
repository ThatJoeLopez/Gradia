/** User settings, stored as JSON in the user's app-data folder (never inside the extension folder). */
(function (G) {
  'use strict';
  var DEFAULTS = {
    teamDir: '',
    clickToApply: 'double',      // 'single' | 'double'
    target: 'colorama',
    mode: 'replace',             // 'replace' | 'add'
    thumbMode: 'conic',          // 'conic' | 'linear'
    thumbSize: 56,
    askBeforeSaving: true,       // capture and diagnostics: ask before saving the AE project
    sort: 'library',
    collapsed: {},               // section key -> true when folded
    lastImportDir: '',
    lastExportDir: '',
    settingsVersion: 2
  };
  var values = {}, file = null, timer = null, legacyDir = null;

  /** My Library always lives in <Documents>/Gradia Library. */
  function libraryDir() { return G.path.join(G.host.documentsDir(), 'Gradia Library'); }

  function load() {
    file = G.path.join(G.host.userDataDir(), 'settings.json');
    values = JSON.parse(JSON.stringify(DEFAULTS));
    try {
      var saved = JSON.parse(G.fs.readFileSync(file, 'utf8'));
      Object.keys(DEFAULTS).forEach(function (k) { if (saved[k] !== undefined) values[k] = saved[k]; });
      // 1.0.2 made small disks the default; settings saved before that still held the old default look
      if (!(saved.settingsVersion >= 2)) { values.thumbMode = DEFAULTS.thumbMode; values.thumbSize = DEFAULTS.thumbSize; values.settingsVersion = DEFAULTS.settingsVersion; }
      // version 1.0.0 let people pick the library folder; offer once to bring those gradients over
      if (saved.libraryDir && G.path.resolve(saved.libraryDir) !== G.path.resolve(libraryDir())) legacyDir = saved.libraryDir;
    } catch (e) { /* first run or unreadable: defaults */ }
    values.thumbSize = Math.max(32, Math.min(256, +values.thumbSize || DEFAULTS.thumbSize));
    if (!values.collapsed || typeof values.collapsed !== 'object') values.collapsed = {};
    return values;
  }

  function writeNow() {
    clearTimeout(timer);
    try {
      G.fs.mkdirSync(G.path.dirname(file), { recursive: true });
      var tmp = file + '.' + Math.random().toString(36).slice(2) + '.tmp';
      G.fs.writeFileSync(tmp, JSON.stringify(values, null, 2), 'utf8');
      G.fs.renameSync(tmp, file);
    } catch (e) { if (G.ui) G.ui.status('Couldn’t save settings: ' + e.message, 'error'); }
  }

  function set(k, v) {
    values[k] = v;
    clearTimeout(timer);
    timer = setTimeout(writeNow, 250);
  }
  function get(k) { return values[k]; }

  /** Back to the defaults. Gradients are never touched. */
  function reset() {
    values = JSON.parse(JSON.stringify(DEFAULTS));
    writeNow();
  }

  G.settings = {
    load: load, get: get, set: set, flush: writeNow, reset: reset, DEFAULTS: DEFAULTS, libraryDir: libraryDir,
    file: function () { return file; },
    legacyLibraryDir: function () { return legacyDir; },
    clearLegacy: function () { legacyDir = null; writeNow(); }
  };
})(window.Gradia);

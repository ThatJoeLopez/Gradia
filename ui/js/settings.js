/** User settings, stored as JSON in the user's app-data folder (never inside the extension folder). */
(function (G) {
  'use strict';
  var DEFAULTS = {
    libraryDir: null,            // null = <Documents>/Gradia Library
    teamDir: '',
    teamLabel: 'Team',
    teamReadOnly: false,
    clickToApply: 'double',      // 'single' | 'double'
    target: 'colorama',
    mode: 'replace',             // 'replace' | 'add'
    thumbMode: 'conic',          // 'conic' | 'linear'
    thumbSize: 72,
    thumbHole: 0.3,
    hoverPreview: true,
    askBeforeSaving: true,       // capture: ask before saving the AE project
    showStarter: true,
    sort: 'library',
    sidebar: true,
    cssExportKind: 'linear',
    lastImportDir: '',
    lastExportDir: ''
  };
  var values = {}, file = null, timer = null;

  function load() {
    file = G.path.join(G.host.userDataDir(), 'settings.json');
    values = Object.assign({}, DEFAULTS);
    try {
      var saved = JSON.parse(G.fs.readFileSync(file, 'utf8'));
      Object.keys(DEFAULTS).forEach(function (k) { if (saved[k] !== undefined) values[k] = saved[k]; });
    } catch (e) { /* first run or unreadable: defaults */ }
    if (!values.libraryDir) values.libraryDir = G.path.join(G.host.documentsDir(), 'Gradia Library');
    values.thumbSize = Math.max(32, Math.min(256, +values.thumbSize || 72));
    return values;
  }

  function writeNow() {
    try {
      G.fs.mkdirSync(G.path.dirname(file), { recursive: true });
      var tmp = file + '.' + Math.random().toString(36).slice(2) + '.tmp';
      G.fs.writeFileSync(tmp, JSON.stringify(values, null, 2), 'utf8');
      G.fs.renameSync(tmp, file);
    } catch (e) { if (G.ui) G.ui.status('Could not save settings: ' + e.message, 'error'); }
  }

  function set(k, v) {
    values[k] = v;
    clearTimeout(timer);
    timer = setTimeout(writeNow, 250);
  }
  function get(k) { return values[k]; }

  G.settings = { load: load, get: get, set: set, flush: writeNow, DEFAULTS: DEFAULTS, file: function () { return file; } };
})(window.Gradia);

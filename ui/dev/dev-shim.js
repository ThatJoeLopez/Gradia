/**
 * DEVELOPMENT ONLY (never packaged): lets the panel run in a normal browser.
 * Provides an in-memory file system with Node's fs/path/os shapes and a mock After Effects host that answers
 * GradiaHost calls and checks the files the panel hands it (generated .ffx / .aep) with the real core parsers.
 *
 * URL options: ?many=3000 (adds that many generated presets), ?team=1 (adds a shared team folder),
 *              ?empty=1 (no demo presets), ?nohost=1 (simulates no After Effects connection)
 */
(function (G) {
  'use strict';
  var params = new URLSearchParams(location.search);

  // ------------------------------------------------------------ path (posix)
  function normalize(p) {
    var abs = p[0] === '/', out = [];
    p.split('/').forEach(function (s) { if (s === '..') out.pop(); else if (s && s !== '.') out.push(s); });
    return (abs ? '/' : '') + out.join('/');
  }
  var path = {
    sep: '/',
    normalize: normalize,
    join: function () { return normalize(Array.prototype.filter.call(arguments, Boolean).join('/')); },
    resolve: function () { return normalize(Array.prototype.join.call(arguments, '/')); },
    dirname: function (p) { var i = p.replace(/\/+$/, '').lastIndexOf('/'); return i <= 0 ? '/' : p.slice(0, i); },
    basename: function (p, ext) { var b = p.replace(/\/+$/, '').split('/').pop(); return ext && b.slice(-ext.length) === ext ? b.slice(0, -ext.length) : b; },
    extname: function (p) { var b = path.basename(p), i = b.lastIndexOf('.'); return i > 0 ? b.slice(i) : ''; },
    relative: function (from, to) {
      var a = normalize(from).split('/').filter(Boolean), b = normalize(to).split('/').filter(Boolean), i = 0;
      while (i < a.length && i < b.length && a[i] === b[i]) i++;
      return a.slice(i).map(function () { return '..'; }).concat(b.slice(i)).join('/');
    }
  };

  // ------------------------------------------------------------ in-memory fs
  var files = new Map(), dirs = new Map(), clock = 0;
  function now() { clock = Math.max(Date.now(), clock + 2); return clock; }
  function err(code, p) { var e = new Error(code + ': ' + p); e.code = code; return e; }
  function touchDir(d) { if (dirs.has(d)) dirs.set(d, now()); }
  function mkdirp(p) {
    p = normalize(p);
    var parts = p.split('/').filter(Boolean), cur = '';
    if (!dirs.has('/')) dirs.set('/', now());
    parts.forEach(function (s) { var parent = cur || '/'; cur += '/' + s; if (!dirs.has(cur)) { dirs.set(cur, now()); touchDir(parent); } });
  }
  function toBytes(data) {
    if (typeof data === 'string') return new TextEncoder().encode(data);
    if (data instanceof Uint8Array) return new Uint8Array(data);
    return new Uint8Array(data);
  }
  var fsSync = {
    existsSync: function (p) { p = normalize(p); return files.has(p) || dirs.has(p); },
    mkdirSync: function (p) { mkdirp(p); },
    readFileSync: function (p, enc) {
      p = normalize(p);
      if (!files.has(p)) throw err('ENOENT', p);
      var d = files.get(p).data;
      return enc ? new TextDecoder().decode(d) : d;
    },
    writeFileSync: function (p, data) {
      p = normalize(p);
      if (!dirs.has(path.dirname(p))) throw err('ENOENT', p);
      var isNew = !files.has(p);
      files.set(p, { data: toBytes(data), mtime: now() });
      if (isNew) touchDir(path.dirname(p));
    },
    renameSync: function (a, b) {
      a = normalize(a); b = normalize(b);
      if (files.has(a)) {
        if (!dirs.has(path.dirname(b))) throw err('ENOENT', b);
        var f = files.get(a); files.delete(a); f.mtime = now(); files.set(b, f);
        touchDir(path.dirname(a)); touchDir(path.dirname(b));
        return;
      }
      throw err('ENOENT', a);
    },
    unlinkSync: function (p) { p = normalize(p); if (!files.delete(p)) throw err('ENOENT', p); touchDir(path.dirname(p)); },
    statSync: function (p) {
      p = normalize(p);
      if (files.has(p)) { var f = files.get(p); return { mtimeMs: f.mtime, size: f.data.length, isDirectory: function () { return false; }, isFile: function () { return true; } }; }
      if (dirs.has(p)) return { mtimeMs: dirs.get(p), size: 0, isDirectory: function () { return true; }, isFile: function () { return false; } };
      throw err('ENOENT', p);
    },
    readdirSync: function (p, o) {
      p = normalize(p);
      if (!dirs.has(p)) throw err('ENOENT', p);
      var prefix = p === '/' ? '/' : p + '/', out = [];
      function direct(k) { return k.indexOf(prefix) === 0 && k.length > prefix.length && k.slice(prefix.length).indexOf('/') < 0; }
      dirs.forEach(function (_, k) { if (direct(k)) out.push({ name: k.slice(prefix.length), dir: true }); });
      files.forEach(function (_, k) { if (direct(k)) out.push({ name: k.slice(prefix.length), dir: false }); });
      out.sort(function (a, b) { return a.name < b.name ? -1 : 1; });
      if (o && o.withFileTypes) return out.map(function (e) { return { name: e.name, isDirectory: function () { return e.dir; }, isFile: function () { return !e.dir; } }; });
      return out.map(function (e) { return e.name; });
    }
  };
  function later(fn) { return function () { var a = arguments; return new Promise(function (res, rej) { setTimeout(function () { try { res(fn.apply(null, a)); } catch (e) { rej(e); } }, 0); }); }; }
  var fs = Object.assign({}, fsSync, {
    promises: {
      mkdir: later(function (p) { mkdirp(p); }),
      readFile: later(fsSync.readFileSync), writeFile: later(fsSync.writeFileSync), rename: later(fsSync.renameSync),
      unlink: later(fsSync.unlinkSync), stat: later(fsSync.statSync), readdir: later(fsSync.readdirSync),
      copyFile: later(function (a, b) { fsSync.writeFileSync(b, fsSync.readFileSync(a)); })
    }
  });
  G.fs = fs;
  G.path = path;
  G.os = { tmpdir: function () { return '/tmp'; }, homedir: function () { return '/home/dev'; } };
  G.memfs = { files: files, dirs: dirs };

  // ------------------------------------------------------------ seed data
  var Gr = G.core('gradient'), gradia = G.core('codecs/gradia');
  mkdirp('/tmp'); mkdirp('/userdata/Gradia'); mkdirp('/exports'); mkdirp('/projects'); mkdirp('/desktop');
  mkdirp('/fixtures/more');
  [['tests/fixtures/grd/kiwi.grd', '/fixtures/kiwi.grd'], ['tests/fixtures/css/sample.css', '/fixtures/sample.css'],
    ['tests/fixtures/svg/inkscape.svg', '/fixtures/more/inkscape.svg']].forEach(function (f) {
    try { fsSync.writeFileSync(f[1], G.readBinary(f[0])); } catch (e) { console.warn(e); }
  });
  fsSync.writeFileSync('/fixtures/more/readme.txt', 'not a gradient');
  fsSync.writeFileSync('/fixtures/broken.grd', '8BGR garbage');
  fsSync.writeFileSync('/projects/demo.aep', G.readBinary('core/ae/data/shape-gradient-template.aep'));

  function writePreset(dir, p) {
    var full = path.join.apply(path, [dir].concat(p.category.split('/').filter(Boolean)));
    mkdirp(full);
    fsSync.writeFileSync(path.join(full, p.name.toLowerCase().replace(/\W+/g, '-') + '--' + p.id.slice(-6) + '.gradia'), gradia.exportPreset(p));
  }
  var lib = '/documents/Gradia Library';
  mkdirp(lib);
  if (!params.get('empty')) {
    writePreset(lib, Gr.normalize({ name: 'Sunset Strip', category: 'Warm', tags: ['sunset', 'warm'], colorStops: [{ pos: 0, color: [0.2, 0.05, 0.3] }, { pos: 0.45, color: [0.95, 0.3, 0.3] }, { pos: 1, color: [1, 0.85, 0.4] }] }));
    writePreset(lib, Gr.normalize({ name: 'Deep Sea', category: 'Cool/Ocean', tags: ['blue'], interpolation: 'oklab', colorStops: [{ pos: 0, color: [0, 0.05, 0.2] }, { pos: 1, color: [0.1, 0.8, 0.85], mid: 0.3 }] }));
    writePreset(lib, Gr.normalize({ name: 'Fade Out', category: 'Cool', tags: ['alpha'], colorStops: [{ pos: 0, color: [0.3, 0.6, 1] }, { pos: 1, color: [0.9, 0.3, 1] }], alphaStops: [{ pos: 0, alpha: 1 }, { pos: 1, alpha: 0 }] }));
  }
  var many = +params.get('many') || 0;
  for (var i = 0; i < many; i++) {
    var rng = (function (s) { return function () { s = (s * 16807) % 2147483647; return s / 2147483647; }; })(i + 1);
    writePreset(lib, Gr.randomize(Gr.normalize({ name: 'Generated ' + (i + 1), category: 'Generated/Batch ' + (1 + Math.floor(i / 500)),
      colorStops: [0, 0.33, 0.66, 1].slice(0, 2 + (i % 3)).map(function (p) { return { pos: p, color: [0, 0, 0] }; }) }), rng));
  }
  if (params.get('team')) {
    mkdirp('/team');
    writePreset('/team', Gr.normalize({ name: 'Brand Primary', category: 'Brand', tags: ['brand'], colorStops: [{ pos: 0, color: [0.05, 0.3, 0.9] }, { pos: 1, color: [0.1, 0.9, 0.7] }] }));
    fsSync.writeFileSync('/userdata/Gradia/settings.json', JSON.stringify({ teamDir: '/team' }));
  }

  if (params.get('legacy')) {   // settings from 1.0.0 with a custom library folder
    mkdirp('/old library');
    writePreset('/old library', Gr.normalize({ name: 'Old Favorite', category: 'Mine', colorStops: [{ pos: 0, color: [1, 0.2, 0.5] }, { pos: 1, color: [0.2, 0.2, 1] }] }));
    fsSync.writeFileSync('/userdata/Gradia/settings.json', JSON.stringify({ libraryDir: '/old library', thumbSize: 120 }));
  }

  // ------------------------------------------------------------ mock After Effects host
  var FFX = G.core('ae/ffx'), AEP = G.core('ae/aep');
  var GFILL = [{ matchName: 'ADBE Root Vectors Group', nth: 0 }, { matchName: 'ADBE Vector Graphic - G-Fill', nth: 0 }, { matchName: 'ADBE Vector Grad Colors', nth: 0 }];
  var mock = {
    selection: ['Shape Layer 1'],
    log: [],
    lastApply: null,
    nextOpen: null,
    projectDirty: true,
    eval: function (script) {
      if (params.get('nohost')) return 'EvalScript error.';
      var m = /GradiaHost\.(\w+)\(([\s\S]*)\);\}catch/.exec(script);
      if (!m) return JSON.stringify({ ok: false, error: 'mock: bad script' });
      var fn = m[1], args = JSON.parse(m[2]);
      mock.log.push({ fn: fn, args: args });
      try { return JSON.stringify(mock[fn] ? mock[fn](args) : { ok: false, error: 'mock: no ' + fn }); }
      catch (e) { return JSON.stringify({ ok: false, code: 'EXCEPTION', error: e.message }); }
    },
    ping: function () { return { ok: true, aeVersion: '26.0x55', aeMajor: 26, os: 'Windows mock', hasLayerId: true }; },
    status: function () { return { ok: true, comp: 'Comp 1', layers: [] }; },
    apply: function (a) {
      if (!mock.selection.length) return { ok: false, code: 'NO_SELECTION', error: 'Select one or more layers in the timeline first.' };
      var decoded = null;
      if (a.ffxPath && a.target === 'progradient') {
        var R = G.core('ae/riff'), PG = G.core('ae/progradient');
        var sspc = R.findAll(R.parse(fsSync.readFileSync(a.ffxPath)).root, function (c) { return c.type === 'sspc'; })[0].chunk;
        decoded = PG.readBlocks([PG.valueChunk(sspc, 'irrealix proGradient-0004').data, PG.valueChunk(sspc, 'irrealix proGradient-0017').data]);
      } else if (a.ffxPath) decoded = FFX.readColoramaPreset(fsSync.readFileSync(a.ffxPath));
      else if (a.templatePath) decoded = AEP.readGradient(fsSync.readFileSync(a.templatePath), 0x0d, GFILL);
      else if (!a.colors) throw new Error('mock: no gradient data passed');
      mock.lastApply = { args: a, decoded: decoded };
      var applied = mock.selection.map(function (l) { return { layer: l, action: (a.mode === 'add' ? 'added ' : 'replaced ') + a.target }; });
      var skipped = mock.selection.length > 1 ? [{ layer: 'Camera 1', reason: 'a camera layer cannot hold gradients' }] : [];
      return { ok: true, applied: applied, skipped: skipped, warnings: [] };
    },
    scan: function () {
      if (!mock.selection.length) return { ok: false, code: 'NO_SELECTION', error: 'Select a layer, effect or property that has a gradient, then click Save from layer.' };
      return {
        ok: true, projectPath: '/projects/demo.aep', dirty: mock.projectDirty, comp: 'Comp 1',
        candidates: [
          { kind: 'project', target: 'shape-fill', label: 'Gradient Fill 1', path: GFILL, layerId: 0x0d, layerName: 'Shape Layer 1', layerIndex: 1 },
          { kind: 'direct', target: 'ramp', label: 'Gradient Ramp', path: [], colors: [[1, 0.5, 0, 1], [0, 0.2, 1, 1]], layerId: 0x0d, layerName: 'Shape Layer 1', layerIndex: 1 }
        ]
      };
    },
    inspect: function () {
      if (!mock.selection.length) return { ok: false, code: 'NO_SELECTION', error: 'Select the layer that has the effect, then try again.' };
      return {
        ok: true, desktop: '/desktop', projectPath: '/projects/demo.aep', dirty: mock.projectDirty,
        layers: [{ layerId: 0x0d, layerType: 'shape', bounds: { left: 100, top: 80, width: 300, height: 200 }, size: [1920, 1080],
          layerStyles: [{ index: 1, name: 'Gradient Overlay', matchName: 'gradientFill/enabled', children: [{ index: 1, name: 'Scale', matchName: 'gradientFill/scale', type: 'OneD', value: 100 }] }],
          effects: [{ matchName: 'MOCK effect', path: [{ matchName: 'ADBE Effect Parade', nth: 0 }, { matchName: 'MOCK effect', nth: 0 }],
          settings: [{ index: 1, name: 'Color 1', matchName: 'MOCK-0001', type: 'COLOR', value: [1, 0, 0, 1] }, { index: 2, name: 'Position 1', matchName: 'MOCK-0002', type: 'OneD', value: 0.25 }] }] }]
      };
    },
    saveProject: function () { mock.projectDirty = false; return { ok: true, projectPath: '/projects/demo.aep' }; },
    projectInfo: function () { return { ok: true, projectPath: '/projects/demo.aep', dirty: mock.projectDirty }; },
    openDialog: function (o) {
      var r = mock.nextOpen; mock.nextOpen = null;
      return Promise.resolve(r || (o.folder ? ['/fixtures'] : ['/fixtures/kiwi.grd', '/fixtures/sample.css', '/fixtures/broken.grd']));
    },
    saveDialog: function (o) { return Promise.resolve('/exports/' + (o.name || 'export')); }
  };
  G.mockHost = mock;
})(window.Gradia);

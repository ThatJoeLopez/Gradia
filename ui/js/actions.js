/**
 * Actions that touch After Effects or the disk: apply, capture ("Save from layer"), import, export.
 * Every outcome is reported: what worked, and for everything else, what was skipped and why.
 */
(function (G) {
  'use strict';
  var Gr = G.core('gradient'), FFX = G.core('ae/ffx'), AEP = G.core('ae/aep'), codecs = G.core('codecs/index'), gradiaCodec = G.core('codecs/gradia');
  var fsp = G.fs.promises, path = G.path;

  var TARGETS = [
    { id: 'colorama', label: 'Colorama', group: 'Effects' },
    { id: 'ramp', label: 'Gradient Ramp', group: 'Effects', colors: 2 },
    { id: 'fourcolor', label: '4-Color Gradient', group: 'Effects', colors: 4 },
    { id: 'colorshift', label: 'Color Shift (needs a sample)', group: 'Effects', unsupported: true },
    { id: 'progradient', label: 'proGradient (needs a sample)', group: 'Effects', unsupported: true },
    { id: 'shape-fill', label: 'Gradient Fill', group: 'Shape layer' },
    { id: 'shape-stroke', label: 'Gradient Stroke', group: 'Shape layer' },
    { id: 'style-overlay', label: 'Gradient Overlay', group: 'Layer Styles' },
    { id: 'style-outerglow', label: 'Outer Glow', group: 'Layer Styles' },
    { id: 'style-innerglow', label: 'Inner Glow', group: 'Layer Styles' }
  ];
  function target(id) { return TARGETS.filter(function (t) { return t.id === id; })[0]; }

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function rand() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }

  async function tempFile(ext, bytes) {
    var dir = G.host.tempDir();
    await fsp.mkdir(dir, { recursive: true });
    var file = path.join(dir, 'gradia-' + rand() + '.' + ext);
    await fsp.writeFile(file, bytes);
    return file;
  }
  function removeQuietly(file) { if (file) fsp.unlink(file).catch(function () { /* startup cleanup removes leftovers */ }); }

  /** Delete leftovers from earlier sessions (older than an hour, so a second open panel is never disturbed). */
  async function cleanTemp() {
    var dir = G.host.tempDir();
    try {
      var names = await fsp.readdir(dir);
      for (var i = 0; i < names.length; i++) {
        var f = path.join(dir, names[i]);
        try { var s = await fsp.stat(f); if (Date.now() - s.mtimeMs > 3600e3) await fsp.unlink(f); } catch (e) { /* in use */ }
      }
    } catch (e) { /* no temp folder yet */ }
  }

  var templateBytes = null;
  function shapeTemplate() {
    if (!templateBytes) templateBytes = G.readBinary('core/ae/data/shape-gradient-template.aep');
    return templateBytes;
  }

  function colorsFor(g, n) {
    var out = [];
    for (var i = 0; i < n; i++) out.push(Gr.sample(g, n === 1 ? 0 : i / (n - 1)));
    return out;
  }

  // ------------------------------------------------------------ apply
  var applying = false;

  /**
   * Apply a gradient to the selected layers. opts: { target, mode, name, key }
   */
  async function apply(preset, opts) {
    opts = opts || {};
    if (applying) { G.ui.status('Still applying the previous gradient…', 'warn'); return null; }
    var tid = opts.target || G.settings.get('target'), t = target(tid), mode = opts.mode || G.settings.get('mode');
    if (!t) return G.ui.status('Pick where to apply the gradient (Apply to).', 'error');
    if (t.unsupported) {
      G.ui.alert(t.label.replace(/ \(.*/, '') + ' is not supported yet',
        'Gradia cannot write ' + esc(t.label.replace(/ \(.*/, '')) + ' gradients yet, because its data format is undocumented.<br><br>' +
        'To add support, apply that effect to a layer, select it and use <b>⋯ &gt; Report an unsupported gradient</b>. It saves a small diagnostic file you can send to the developer.');
      return null;
    }
    var g = Gr.normalize(preset), args = { target: tid, mode: mode, presetName: g.name }, files = [], warnings = [];
    applying = true;
    G.ui.status('Applying “' + g.name + '” to ' + t.label + '…');
    try {
      if (tid === 'colorama') {
        var stops = Gr.bake(g, { maxStops: 64 });
        if (stops.length >= 64 && (g.colorStops.length + g.alphaStops.length) > 64) warnings.push('Colorama holds at most 64 colors; the gradient was simplified to fit.');
        args.ffxPath = await tempFile('ffx', FFX.coloramaPreset(g, { displayName: 'Colorama' }));
        files.push(args.ffxPath);
      } else if (t.colors) {
        args.colors = colorsFor(g, t.colors);
        var n = g.colorStops.length;
        if (n > t.colors || g.interpolation !== 'srgb' || Gr.hasAlpha(g)) {
          warnings.push(t.label + ' only holds ' + t.colors + ' colors' + (t.colors === 4 ? ' (one per corner point)' : '') + ': Gradia sampled the gradient at ' + t.colors + ' evenly spaced points.');
        }
      } else {
        var native = Gr.nativeStops(g, 128);
        if (!Gr.isNativeSrgb(g)) warnings.push('After Effects blends gradients in RGB only; extra stops were added so the ' + g.interpolation.toUpperCase() + ' blend looks the same.');
        args.templatePath = await tempFile('aep', AEP.buildGradientProject(shapeTemplate(), native));
        files.push(args.templatePath);
      }
      var res = await G.host.call('apply', args);
      files.forEach(removeQuietly);
      reportApply(res, g, t, warnings);
      if (res.ok && opts.key) G.library.touchRecent(opts.key).catch(function () {});
      return res;
    } catch (e) {
      files.forEach(removeQuietly);
      G.ui.status('Could not apply: ' + e.message, 'error');
      return { ok: false, error: e.message };
    } finally {
      applying = false;
    }
  }

  function reportApply(res, g, t, warnings) {
    var skipped = (res && res.skipped) || [];
    warnings = warnings.concat((res && res.warnings) || []);
    if (!res.ok) {
      var msg = res.error || 'Unknown error';
      if (skipped.length) return G.ui.alert('Nothing was applied', esc(msg) + listHtml(skipped.map(function (s) { return '<b>' + esc(s.layer) + '</b>: ' + esc(s.reason); }), 'err'));
      if (res.code === 'NO_SELECTION' || res.code === 'NO_COMP') return G.ui.status(msg, 'error');
      return G.ui.alert('Could not apply “' + esc(g.name) + '”', esc(msg));
    }
    var n = res.applied.length;
    var summary = 'Applied “' + g.name + '” to ' + (n === 1 ? res.applied[0].layer + ' (' + res.applied[0].action + ')' : n + ' layers');
    if (skipped.length || warnings.length) {
      G.ui.status(summary + ', with notes', 'warn');
      G.ui.alert('Applied, with notes',
        listHtml(res.applied.map(function (a) { return '<b>' + esc(a.layer) + '</b>: ' + esc(a.action); }), '') +
        (skipped.length ? '<div class="note">Skipped:</div>' + listHtml(skipped.map(function (s) { return '<b>' + esc(s.layer) + '</b>: ' + esc(s.reason); }), 'skip') : '') +
        (warnings.length ? listHtml(warnings.map(esc), 'note') : ''));
    } else G.ui.status(summary, 'ok');
  }

  function listHtml(rows, cls) {
    if (!rows.length) return '';
    return '<div class="list">' + rows.map(function (r) { return '<div class="li ' + (cls || '') + '"><span>' + r + '</span></div>'; }).join('') + '</div>';
  }

  // ------------------------------------------------------------ capture ("Save from layer")
  async function readCandidates(cands, scan) {
    var needProject = cands.some(function (c) { return c.kind === 'project'; });
    var bytes = null, projectError = null;
    if (needProject) {
      if (!scan.projectPath) {
        projectError = 'Save your project once (File > Save As). Gradia reads these gradients from the saved project file.';
      } else {
        if (scan.dirty) {
          var go = true;
          if (G.settings.get('askBeforeSaving')) {
            var answer = await G.ui.confirm('Save the project?',
              'Gradia reads shape, Layer Style and Colorama gradients from the saved project file, so the project must be saved first.' +
              '<label class="row" style="margin-top:8px"><input type="checkbox" id="dont-ask"> Don’t ask again</label>',
              [{ id: 'cancel', label: 'Cancel' }, { id: 'save', label: 'Save project and continue', cls: 'primary' }],
              function (dlg) { var cb = dlg.querySelector('#dont-ask'); if (cb && cb.checked) G.settings.set('askBeforeSaving', false); });
            go = answer === 'save';
          }
          if (!go) return null;
          var sv = await G.host.call('saveProject');
          if (!sv.ok) projectError = sv.error;
        }
        if (!projectError) {
          try { bytes = new Uint8Array(await fsp.readFile(scan.projectPath)); }
          catch (e) { projectError = 'Could not read the saved project (' + e.message + ').'; }
        }
      }
    }
    return cands.map(function (c) {
      var r = { cand: c, gradient: null, error: null, note: null, raw: null };
      try {
        if (c.kind === 'direct') {
          var cols = c.colors;
          r.gradient = Gr.fromRgbaStops(cols.map(function (col, i) { return { pos: cols.length === 1 ? 0 : i / (cols.length - 1), color: col.slice(0, 3), alpha: col[3] }; }));
          if (c.target === 'fourcolor') r.note = '4-Color Gradient is two-dimensional: its four colors were saved left to right in point order.';
        } else if (target(c.target) && target(c.target).unsupported) {
          if (projectError) throw new Error(projectError);
          try { AEP.readGradient(bytes, c.layerId, c.path); throw new Error('unexpected'); }
          catch (e) { r.raw = e.raw || []; }
          r.error = target(c.target).label.replace(/ \(.*/, '') + ' gradients cannot be read yet. Click “Save diagnostic” and send the file so support can be added.';
        } else {
          if (projectError) throw new Error(projectError);
          var res = AEP.readGradient(bytes, c.layerId, c.path);
          if (res.kind === 'colorama') r.gradient = Gr.normalize(res.gradient);
          else {
            r.gradient = Gr.normalize({ colorStops: res.stops.color, alphaStops: res.stops.alpha.length ? res.stops.alpha : undefined });
            if (res.keyframes > 1) r.note = 'This gradient is animated (' + res.keyframes + ' keyframes); the first keyframe was captured.';
          }
        }
      } catch (e) {
        if (!r.error) r.error = e.message;
      }
      return r;
    });
  }

  function defaultName(c, all) {
    var sameLayer = all.filter(function (x) { return x.cand.layerId === c.layerId; }).length;
    return sameLayer > 1 || c.label !== c.layerName ? c.layerName + ' – ' + c.label : c.layerName;
  }

  async function capture() {
    G.ui.status('Looking for gradients on the selected layers…');
    var scan = await G.host.call('scan');
    if (!scan.ok) {
      if (scan.code === 'NO_SELECTION' || scan.code === 'NO_COMP') return G.ui.status(scan.error, 'error');
      return G.ui.alert('Could not read the selection', esc(scan.error));
    }
    if (!scan.candidates.length) {
      G.ui.alert('No gradient found',
        'The selected layers have no gradient Gradia can capture. Gradia captures:<ul><li>Colorama, Gradient Ramp, 4-Color Gradient effects</li>' +
        '<li>Shape layer Gradient Fill and Gradient Stroke</li><li>Layer Styles: Gradient Overlay, and Outer/Inner Glow set to Gradient</li></ul>');
      G.ui.status('');
      return;
    }
    var results = await readCandidates(scan.candidates, scan);
    if (!results) return G.ui.status('Capture cancelled.');
    G.ui.status('');
    results.forEach(function (r) { r.name = defaultName(r.cand, results); });
    var picked = await G.ui.capturePicker(results);
    if (!picked || !picked.length) return;
    var lib = G.library, saved = [];
    try {
      for (var i = 0; i < picked.length; i++) {
        var r = picked[i];
        var p = Gr.normalize(Object.assign(Gr.clone(r.gradient), {
          id: Gr.newId(), category: 'Captured',
          source: { format: 'after-effects', target: r.cand.target, layer: r.cand.layerName, property: r.cand.label },
          created: new Date().toISOString()
        }));
        p.name = lib.uniqueName('personal', 'Captured', r.name || 'Captured gradient');
        saved.push((await lib.save(p, { sourceId: 'personal' })).entry);
      }
    } catch (e) {
      return G.ui.alert('Could not save', esc(e.message));
    }
    G.ui.status('Saved ' + (saved.length === 1 ? '“' + saved[0].preset.name + '”' : saved.length + ' gradients') + ' to My Library > Captured', 'ok');
    G.app.reload({ reveal: saved[0].key });
    if (picked.openEditor && saved.length) G.editor.open(saved[0].preset, { key: saved[0].key, selectName: true });
  }

  /** Save a diagnostic file for an effect Gradia cannot read yet (raw palette bytes, no project content). */
  async function saveDiagnostic(r) {
    var info = await G.host.call('ping');
    var doc = {
      gradiaDiagnostic: 1, gradiaVersion: G.VERSION, aeVersion: info.ok ? info.aeVersion : null, os: info.ok ? info.os : null,
      effect: r.cand.label, effectMatchName: r.cand.effectMatchName || null, target: r.cand.target,
      note: 'Raw arbitrary-data blocks of the effect. Contains no layer names, file paths or other project content.',
      blocks: (r.raw || []).map(function (b) { var s = ''; for (var i = 0; i < b.length; i++) s += String.fromCharCode(b[i]); return btoa(s); })
    };
    var file = await G.host.saveDialog({ title: 'Save diagnostic', name: 'gradia-diagnostic-' + r.cand.target + '.json', types: ['json'], initial: G.host.documentsDir() });
    if (!file) return;
    if (!/\.json$/i.test(file)) file += '.json';
    await fsp.writeFile(file, JSON.stringify(doc, null, 2), 'utf8');
    G.ui.status('Diagnostic saved: ' + file, 'ok');
  }

  /** ⋯ menu: Report an unsupported gradient. */
  async function reportUnsupported() {
    var scan = await G.host.call('scan');
    if (!scan.ok) return G.ui.status(scan.error, 'error');
    var third = scan.candidates.filter(function (c) { return target(c.target) && target(c.target).unsupported; });
    if (!third.length) return G.ui.alert('Nothing to report', 'Select a layer with a Color Shift or proGradient effect first.');
    var res = await readCandidates(third, scan);
    if (!res) return;
    for (var i = 0; i < res.length; i++) if (res[i].raw && res[i].raw.length) return saveDiagnostic(res[i]);
    G.ui.alert('No data found', 'Gradia found the effect but no gradient data in the saved project.' + (res[0] && res[0].error ? '<br><br>' + esc(res[0].error) : ''));
  }

  // ------------------------------------------------------------ import
  var MAX_FILE = 64 * 1024 * 1024;

  async function collect(dir, base, out, depth) {
    if (depth > 12) return;
    var items;
    try { items = await fsp.readdir(dir, { withFileTypes: true }); } catch (e) { out.errors.push({ name: dir, reason: e.message }); return; }
    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      if (it.name[0] === '.') continue;
      var full = path.join(dir, it.name);
      if (it.isDirectory()) await collect(full, base, out, depth + 1);
      else if (codecs.IMPORT_EXTENSIONS.indexOf((path.extname(it.name).slice(1) || '').toLowerCase()) >= 0) out.files.push({ file: full, rel: path.relative(base, path.dirname(full)) });
      else out.ignored++;
    }
  }

  async function importPaths(paths, opts) {
    opts = opts || {};
    var list = { files: [], errors: [], ignored: 0 };
    for (var i = 0; i < paths.length; i++) {
      var st;
      try { st = await fsp.stat(paths[i]); } catch (e) { list.errors.push({ name: paths[i], reason: 'not found' }); continue; }
      if (st.isDirectory()) await collect(paths[i], path.dirname(paths[i]), list, 0);
      else list.files.push({ file: paths[i], rel: '' });
    }
    var report = { files: list.files.length, imported: 0, skipped: list.errors.slice(), formats: {}, ignored: list.ignored, firstKey: null };
    var lib = G.library;
    // saves are sequential, so the library already knows every earlier name in this import
    function name(cat, n) { return lib.uniqueName('personal', cat, n); }
    for (var f = 0; f < list.files.length; f++) {
      var item = list.files[f], fileName = path.basename(item.file);
      G.ui.status('Importing ' + (f + 1) + ' / ' + list.files.length + ': ' + fileName);
      try {
        var s2 = await fsp.stat(item.file);
        if (s2.size > MAX_FILE) { report.skipped.push({ name: fileName, reason: 'file is larger than 64 MB' }); continue; }
        var bytes = new Uint8Array(await fsp.readFile(item.file));
        var res = codecs.importFile(fileName, bytes);
        res.skipped.forEach(function (s) { report.skipped.push({ name: (s.name && s.name !== fileName ? fileName + ' › ' + s.name : fileName), reason: s.reason }); });
        if (res.format) report.formats[res.format] = (report.formats[res.format] || 0) + res.presets.length;
        var relCat = item.rel ? item.rel.split(path.sep).join('/') : '';
        var fileCat = ['Imported'].concat(relCat ? [relCat] : []).concat(res.presets.length > 1 ? [codecs.baseName(fileName)] : []).join('/');
        for (var k = 0; k < res.presets.length; k++) {
          var p = res.presets[k];
          var cat = res.format === 'gradia' && p.category ? 'Imported/' + p.category : fileCat;
          p.id = Gr.newId();
          p.category = cat;
          p.name = name(cat, p.name);
          var saved = await lib.save(p, { sourceId: 'personal' });
          if (!report.firstKey) report.firstKey = saved.entry.key;
          report.imported++;
          if (report.imported % 100 === 0) G.ui.status('Imported ' + report.imported + ' gradients…');
        }
      } catch (e) {
        report.skipped.push({ name: fileName, reason: e.message });
      }
    }
    G.ui.status('Imported ' + report.imported + ' gradient' + (report.imported === 1 ? '' : 's') + (report.skipped.length ? ', ' + report.skipped.length + ' skipped' : ''), report.skipped.length ? 'warn' : 'ok');
    G.app.reload({ reveal: report.firstKey });
    G.ui.importReport(report);
    return report;
  }

  async function importFiles(folder) {
    var picked = await G.host.openDialog({
      multiple: !folder, folder: !!folder, title: folder ? 'Import a folder of gradients' : 'Import gradients',
      initial: G.settings.get('lastImportDir') || G.host.documentsDir(),
      types: folder ? [] : ['gradia', 'gradia-pack', 'json', 'css', 'svg', 'grd', 'ffx', 'txt']
    });
    if (!picked) return;
    G.settings.set('lastImportDir', folder ? picked[0] : path.dirname(picked[0]));
    return importPaths(picked);
  }

  // ------------------------------------------------------------ export
  var FORMATS = [
    { id: 'gradia-pack', label: 'Gradia pack (.gradia-pack): one file, keeps folders and every detail' },
    { id: 'gradia-files', label: 'Gradia files (.gradia): one file per gradient, in folders' },
    { id: 'css', label: 'CSS (.css): custom properties' },
    { id: 'svg', label: 'SVG (.svg): linear gradients with swatches' },
    { id: 'grd', label: 'Photoshop gradients (.grd)' }
  ];

  async function exportList(list, format, meta) {
    if (!list.length) return G.ui.status('Nothing to export.', 'warn');
    var presets = list.map(function (e) { return e.preset || e; });
    var initial = G.settings.get('lastExportDir') || G.host.documentsDir();
    if (format === 'gradia-files') {
      var dir = await G.host.openDialog({ folder: true, title: 'Export into folder', initial: initial });
      if (!dir) return;
      dir = dir[0];
      var used = {};
      for (var i = 0; i < presets.length; i++) {
        var p = presets[i];
        var sub = path.join.apply(path, [dir].concat((p.category || '').split('/').filter(Boolean).map(function (s) { return s.replace(/[<>:"\\|?*\u0000-\u001f]/g, '_'); })));
        await fsp.mkdir(sub, { recursive: true });
        var base = (p.name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').trim() || 'gradient'), file = path.join(sub, base + '.gradia'), n = 2;
        while (used[file.toLowerCase()] || await exists(file)) file = path.join(sub, base + ' ' + (n++) + '.gradia');
        used[file.toLowerCase()] = 1;
        await fsp.writeFile(file, gradiaCodec.exportPreset(p), 'utf8');
      }
      G.settings.set('lastExportDir', dir);
      G.ui.status('Exported ' + presets.length + ' gradient' + (presets.length === 1 ? '' : 's') + ' to ' + dir, 'ok');
      return;
    }
    var out = codecs.exportAs(format, presets, meta);
    var suggested = (meta && meta.name ? meta.name : presets.length === 1 ? presets[0].name : 'Gradia export').replace(/[<>:"/\\|?*]/g, '_') + '.' + out.ext;
    var file2 = await G.host.saveDialog({ title: 'Export gradients', name: suggested, types: [out.ext], initial: initial });
    if (!file2) return;
    if (path.extname(file2).toLowerCase() !== '.' + out.ext) file2 += '.' + out.ext;
    await fsp.writeFile(file2, out.binary ? out.data : out.data, out.binary ? undefined : 'utf8');
    G.settings.set('lastExportDir', path.dirname(file2));
    G.ui.status('Exported ' + presets.length + ' gradient' + (presets.length === 1 ? '' : 's') + ' to ' + file2, 'ok');
  }
  async function exists(f) { try { await fsp.stat(f); return true; } catch (e) { return false; } }

  G.actions = {
    TARGETS: TARGETS, target: target, FORMATS: FORMATS,
    apply: apply, capture: capture, saveDiagnostic: saveDiagnostic, reportUnsupported: reportUnsupported,
    importFiles: importFiles, importPaths: importPaths, exportList: exportList, cleanTemp: cleanTemp
  };
})(window.Gradia);

/**
 * Actions that touch After Effects or the disk: apply, capture ("Save from layer"), import, export.
 * Every outcome is reported: what worked, and for everything else, what was skipped and why.
 */
(function (G) {
  'use strict';
  var Gr = G.core('gradient'), FFX = G.core('ae/ffx'), AEP = G.core('ae/aep'), codecs = G.core('codecs/index'), gradiaCodec = G.core('codecs/gradia');
  var fsp = G.fs.promises, path = G.path;

  // group: the "Apply to" button; sub: the second-row button inside Shape and Layer Style
  var TARGETS = [
    { id: 'colorama', label: 'Colorama', group: 'Colorama' },
    { id: 'shape-fill', label: 'Shape Gradient Fill', group: 'Shape', sub: 'Fill' },
    { id: 'shape-stroke', label: 'Shape Gradient Stroke', group: 'Shape', sub: 'Stroke' },
    { id: 'style-overlay', label: 'Gradient Overlay', group: 'Layer Style', sub: 'Gradient Overlay' },
    { id: 'style-outerglow', label: 'Outer Glow', group: 'Layer Style', sub: 'Outer Glow' },
    { id: 'style-innerglow', label: 'Inner Glow', group: 'Layer Style', sub: 'Inner Glow' },
    { id: 'ramp', label: 'Gradient Ramp', group: 'Gradient Ramp', colors: 2 },
    { id: 'fourcolor', label: '4-Color Gradient', group: '4-Color', colors: 4 },
    { id: 'progradient', label: 'proGradient', group: 'proGradient', unsupported: true },
    { id: 'colorshift', label: 'Color Shift', group: 'Color Shift', unsupported: true }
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
      G.ui.alert(t.label + ' isn’t supported yet',
        'Gradia can’t write ' + esc(t.label) + ' gradients yet. To help add it, put ' + esc(t.label) + ' on a layer, select the layer, ' +
        'then choose <b>⋯ › Save diagnostic</b>. Send the file it saves to your Desktop to Gradia support.');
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
  /**
   * The saved project's bytes (saving first if it has unsaved changes, after asking).
   * Returns { bytes, error } or null when the user cancels.
   */
  async function projectBytes(info) {
    if (!info.projectPath) return { bytes: null, error: 'Save your project once (File › Save As), then try again. Gradia reads these gradients from the saved project file.' };
    if (info.dirty) {
      if (G.settings.get('askBeforeSaving')) {
        var answer = await G.ui.confirm('Save the project first?',
          'Gradia reads this from the saved project file, so it needs to save your project first.' +
          '<label class="row" style="margin-top:8px"><input type="checkbox" id="dont-ask"> Don’t ask again</label>',
          [{ id: 'cancel', label: 'Cancel' }, { id: 'save', label: 'Save and continue', cls: 'primary' }],
          function (dlg) { var cb = dlg.querySelector('#dont-ask'); if (cb && cb.checked) G.settings.set('askBeforeSaving', false); });
        if (answer !== 'save') return null;
      }
      var sv = await G.host.call('saveProject');
      if (!sv.ok) return { bytes: null, error: sv.error };
    }
    try { return { bytes: new Uint8Array(await fsp.readFile(info.projectPath)), error: null }; }
    catch (e) { return { bytes: null, error: 'Couldn’t read the saved project (' + e.message + ').' }; }
  }

  async function readCandidates(cands, scan) {
    var needProject = cands.some(function (c) { return c.kind === 'project'; });
    var bytes = null, projectError = null;
    if (needProject) {
      var pb = await projectBytes(scan);
      if (!pb) return null;
      bytes = pb.bytes; projectError = pb.error;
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
          r.unsupported = true;
          r.error = 'Gradia can’t read ' + target(c.target).label + ' yet. Click Save diagnostic and send the file to Gradia support.';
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
    return sameLayer > 1 || c.label !== c.layerName ? c.layerName + ' - ' + c.label : c.layerName;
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
        'Gradia found no gradient on the selected layers. It can save gradients from:<ul><li>Colorama, Gradient Ramp and 4-Color Gradient</li>' +
        '<li>Shape layer Gradient Fill and Gradient Stroke</li><li>Layer Styles: Gradient Overlay, and Outer or Inner Glow set to Gradient</li></ul>');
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

  /**
   * ⋯ › Save diagnostic: every effect on the selected layers with all its settings, plus the effect's raw
   * data from the saved project. Saved to the Desktop. No layer, comp or project names are included.
   */
  async function saveDiagnostic() {
    G.ui.status('Reading the selected layer…');
    var info = await G.host.call('inspect');
    if (!info.ok) return G.ui.status(info.error, 'error');
    var nFx = info.layers.reduce(function (n, l) { return n + l.effects.length; }, 0);
    if (!nFx) { G.ui.status(''); return G.ui.alert('No effects found', 'The selected layer has no effects. Add the effect you want supported, select the layer, then try again.'); }
    var pb = await projectBytes(info), note = null;
    if (!pb) return G.ui.status('');
    if (pb.error) note = pb.error;
    var ping = await G.host.call('ping');
    var doc = {
      gradiaDiagnostic: 2, gradiaVersion: G.VERSION, aeVersion: ping.ok ? ping.aeVersion : null, os: ping.ok ? ping.os : null,
      note: 'Effect settings from the selected layers. No layer, comp or project names are included.' + (note ? ' Raw data missing: ' + note : ''),
      layers: info.layers.map(function (l) {
        return {
          layerType: l.layerType,
          effects: l.effects.map(function (fx) {
            var raw = [];
            if (pb.bytes) { try { raw = AEP.rawBlocks(pb.bytes, l.layerId, fx.path); } catch (e) { raw = ['error: ' + e.message]; } }
            return {
              matchName: fx.matchName, settings: fx.settings,
              raw: raw.map(function (b) { if (typeof b === 'string') return b; var s = ''; for (var i = 0; i < b.length; i++) s += String.fromCharCode(b[i]); return btoa(s); })
            };
          })
        };
      })
    };
    var d = new Date(), pad = function (n) { return (n < 10 ? '0' : '') + n; };
    var name = d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + '-gradia-diagnostic-' + pad(d.getHours()) + pad(d.getMinutes()) + '.json';
    var file = path.join(info.desktop || G.host.documentsDir(), name);
    try { await fsp.writeFile(file, JSON.stringify(doc, null, 2), 'utf8'); }
    catch (e) { return G.ui.alert('Couldn’t save the diagnostic', esc(e.message)); }
    G.ui.status('Saved ' + name + ' to your Desktop', 'ok');
    if (G.child) G.host.reveal(file);
    return G.ui.alert('Diagnostic saved', 'Saved <b>' + esc(name) + '</b> to your Desktop.<br><br>Send that file to Gradia support. It lists the effect settings on the selected layer and nothing else from your project.');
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
    { id: 'gradia-pack', label: 'Gradia pack (.gradia-pack), one file' },
    { id: 'gradia-files', label: 'Gradia files (.gradia), one per gradient' },
    { id: 'css', label: 'CSS (.css)' },
    { id: 'svg', label: 'SVG (.svg)' },
    { id: 'grd', label: 'Photoshop (.grd)' }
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
    apply: apply, capture: capture, saveDiagnostic: saveDiagnostic,
    importFiles: importFiles, importPaths: importPaths, exportList: exportList, cleanTemp: cleanTemp
  };
})(window.Gradia);

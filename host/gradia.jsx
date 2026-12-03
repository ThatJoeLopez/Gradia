/**
 * Gradia host script (ExtendScript, ES3). Loaded by the CEP panel (manifest ScriptPath).
 *
 * Every entry point takes a plain object (the panel passes a JSON literal) and returns a JSON string:
 *   { ok: true, ... } or { ok: false, error: "readable message", code: "..." }
 * Nothing fails silently: per-layer problems are listed in `skipped` with a reason.
 *
 * How gradients reach After Effects (see docs/2026-12-03-gradia-feasibility.md):
 *   Colorama, proGradient : the panel writes a preset (.ffx) holding the gradient; applyPreset adds it. To replace
 *                   the gradient on an existing one, every other setting (values, keyframes, expressions, name,
 *                   on/off, stack position) is copied onto the new instance, then the old one is removed.
 *                   Colorama recolors by brightness, so on a flat solid, shape or text layer Gradia first adds a
 *                   black-to-white Gradient Ramp across the layer; the gradient then shows in one click.
 *   New gradients are fitted to the layer's content (sourceRectAtTime), not the comp.
 *   Shape / Layer Style gradients : scripting cannot write them. The panel writes a tiny AE project whose shape
 *                   gradient holds the colors; it is imported, its Colors property is copied and pasted onto the
 *                   target property (keeping all other settings), and the imported items are removed.
 *   Gradient Ramp / 4-Color Gradient : plain scripting (setValue).
 */
(function (global) {
    if (global.GradiaHost && global.GradiaHost.__version === 3) return;

    // ------------------------------------------------------------------ JSON (ExtendScript has none)
    var ESC_RE = new RegExp('[\\\\"\\u0000-\\u001f\\u2028\\u2029]', 'g');
    function q(s) {
        return '"' + String(s).replace(ESC_RE, function (c) {
            var m = { '"': '\\"', '\\': '\\\\', '\n': '\\n', '\r': '\\r', '\t': '\\t' }[c];
            return m || ('\\u' + ('0000' + c.charCodeAt(0).toString(16)).slice(-4));
        }) + '"';
    }
    function stringify(v) {
        if (v === null || v === undefined) return 'null';
        var t = typeof v;
        if (t === 'number') return isFinite(v) ? String(v) : 'null';
        if (t === 'boolean') return v ? 'true' : 'false';
        if (t === 'string') return q(v);
        if (v instanceof Array) {
            var a = [];
            for (var i = 0; i < v.length; i++) a.push(stringify(v[i]));
            return '[' + a.join(',') + ']';
        }
        var o = [];
        for (var k in v) if (v.hasOwnProperty(k) && typeof v[k] !== 'function' && v[k] !== undefined) o.push(q(k) + ':' + stringify(v[k]));
        return '{' + o.join(',') + '}';
    }
    function ok(obj) { obj = obj || {}; obj.ok = true; return stringify(obj); }
    function fail(msg, code, extra) {
        var o = extra || {}; o.ok = false; o.error = String(msg); if (code) o.code = code; return stringify(o);
    }
    function guarded(fn) {
        return function (args) {
            try { return fn(args || {}); }
            catch (e) { return fail((e && e.message ? e.message : String(e)) + (e && e.line ? ' (line ' + e.line + ')' : ''), 'EXCEPTION'); }
        };
    }

    // ------------------------------------------------------------------ helpers
    var MATCH = {
        colorama: 'APC Colorama',
        progradient: 'irrealix proGradient',
        ramp: 'ADBE Ramp',
        fourColor: 'ADBE 4ColorGradient',
        gfill: 'ADBE Vector Graphic - G-Fill',
        gstroke: 'ADBE Vector Graphic - G-Stroke',
        gradColors: 'ADBE Vector Grad Colors',
        root: 'ADBE Root Vectors Group',
        vgroup: 'ADBE Vector Group',
        vcontents: 'ADBE Vectors Group',
        styles: 'ADBE Layer Styles',
        effects: 'ADBE Effect Parade',
        gradStart: 'ADBE Vector Grad Start Pt',
        gradEnd: 'ADBE Vector Grad End Pt',
        vtransform: 'ADBE Vector Transform Group'
    };
    // effects that already give Colorama something to recolor
    var RAMP_LIKE = { 'ADBE Ramp': 1, 'ADBE 4ColorGradient': 1, 'irrealix proGradient': 1, 'APC Colorama': 1 };
    var STYLE = {
        'style-overlay': { group: 'gradientFill/enabled', prop: 'gradientFill/gradient', label: 'Gradient Overlay', menu: 'Gradient Overlay' },
        'style-outerglow': { group: 'outerGlow/enabled', prop: 'outerGlow/gradient', choice: 'outerGlow/AEColorChoice', label: 'Outer Glow', menu: 'Outer Glow' },
        'style-innerglow': { group: 'innerGlow/enabled', prop: 'innerGlow/gradient', choice: 'innerGlow/AEColorChoice', label: 'Inner Glow', menu: 'Inner Glow' }
    };

    function aeVersion() { return parseFloat(app.version); }

    function activeComp() {
        var c = app.project ? app.project.activeItem : null;
        return (c && c instanceof CompItem) ? c : null;
    }

    function layerKind(layer) {
        if (layer instanceof ShapeLayer) return 'shape';
        if (layer instanceof TextLayer) return 'text';
        if (layer instanceof AVLayer) return 'av';
        if (layer instanceof CameraLayer) return 'camera';
        if (layer instanceof LightLayer) return 'light';
        return 'other';
    }

    /** Depth-first search for a property by match name below a group. */
    function findDeep(group, matchName) {
        if (!group || !group.numProperties) return null;
        for (var i = 1; i <= group.numProperties; i++) {
            var p = group.property(i);
            if (p.matchName === matchName) return p;
            if (p.propertyType !== PropertyType.PROPERTY) {
                var r = findDeep(p, matchName);
                if (r) return r;
            }
        }
        return null;
    }

    /** Path from the layer down: [{matchName, nth}] where nth counts earlier siblings with the same match name. */
    function propPath(prop) {
        var chain = [];
        var p = prop;
        while (p && p.parentProperty) {
            var parent = p.parentProperty, nth = 0;
            for (var i = 1; i < p.propertyIndex; i++) if (parent.property(i).matchName === p.matchName) nth++;
            chain.unshift({ matchName: p.matchName, nth: nth });
            p = parent;
        }
        return chain;
    }
    function pathKey(path) {
        var s = [];
        for (var i = 0; i < path.length; i++) s.push(path[i].matchName + '#' + path[i].nth);
        return s.join('/');
    }

    function deselectAll(comp) {
        var sp = comp.selectedProperties;
        for (var i = sp.length - 1; i >= 0; i--) { try { sp[i].selected = false; } catch (e) { } }
        var sl = comp.selectedLayers;
        for (var j = 0; j < sl.length; j++) sl[j].selected = false;
    }

    function rememberSelection(comp) {
        var ids = [];
        var sl = comp.selectedLayers;
        for (var i = 0; i < sl.length; i++) ids.push(sl[i].index);
        return ids;
    }
    function restoreSelection(comp, idx) {
        try {
            deselectAll(comp);
            for (var i = 0; i < idx.length; i++) if (idx[i] <= comp.numLayers) comp.layer(idx[i]).selected = true;
        } catch (e) { }
    }

    function targetLayers(comp) {
        var sl = comp.selectedLayers, out = [];
        for (var i = 0; i < sl.length; i++) out.push(sl[i]);
        return out;
    }

    function rgba(c) { return [c[0], c[1], c[2], c.length > 3 ? c[3] : 1]; }

    // ------------------------------------------------------------------ layer bounds
    /** The layer's visible content in layer space: {left, top, width, height}, or null. */
    function contentRect(layer, time) {
        try {
            var r = layer.sourceRectAtTime(time, false);
            if (r && r.width > 0 && r.height > 0) return r;
        } catch (e) { }
        try { if (layer.width > 0) return { left: 0, top: 0, width: layer.width, height: layer.height }; } catch (e2) { }
        return null;
    }
    /** Left-middle to right-middle of a rect. */
    function across(r) { return [[r.left, r.top + r.height / 2], [r.left + r.width, r.top + r.height / 2]]; }
    function settable(p) {
        try { return p && p.numKeys === 0 && !(p.expressionEnabled && p.expression); } catch (e) { return false; }
    }
    function setPoints(group, startMatch, endMatch, pts) {
        var a = findDeep(group, startMatch), b = findDeep(group, endMatch);
        if (settable(a) && settable(b)) { a.setValue(pts[0]); b.setValue(pts[1]); return true; }
        return false;
    }

    function fileOf(path) { var f = new File(path); if (!f.exists) throw new Error('Gradia temp file missing: ' + path); return f; }

    // ------------------------------------------------------------------ effect snapshot / restore (Colorama replace)
    function canTouch(p) {
        return p.propertyType === PropertyType.PROPERTY && p.propertyValueType !== PropertyValueType.NO_VALUE &&
            p.propertyValueType !== PropertyValueType.CUSTOM_VALUE;
    }

    function snapshotProps(group, skip, out) {
        for (var i = 1; i <= group.numProperties; i++) {
            var p = group.property(i);
            if (p.propertyType !== PropertyType.PROPERTY) { snapshotProps(p, skip, out); continue; }
            if (!canTouch(p) || skip[p.matchName]) continue;
            var s = { matchName: p.matchName, keys: [] };
            try { s.value = p.value; } catch (e) { continue; }
            try { if (p.canSetExpression && p.expression) { s.expression = p.expression; s.expressionEnabled = p.expressionEnabled; } } catch (e2) { }
            if (p.numKeys > 0) {
                for (var k = 1; k <= p.numKeys; k++) {
                    var key = { time: p.keyTime(k), value: p.keyValue(k) };
                    try {
                        key.inI = p.keyInInterpolationType(k); key.outI = p.keyOutInterpolationType(k);
                        key.inE = p.keyInTemporalEase(k); key.outE = p.keyOutTemporalEase(k);
                        key.cont = p.keyTemporalContinuous(k); key.auto = p.keyTemporalAutoBezier(k);
                    } catch (e3) { }
                    s.keys.push(key);
                }
            }
            out.push(s);
        }
        return out;
    }

    function restoreProps(effect, snaps, problems) {
        for (var i = 0; i < snaps.length; i++) {
            var s = snaps[i], p = findDeep(effect, s.matchName);
            if (!p) continue;
            try {
                if (s.keys.length) {
                    for (var k = 0; k < s.keys.length; k++) p.setValueAtTime(s.keys[k].time, s.keys[k].value);
                    for (k = 0; k < s.keys.length; k++) {
                        var key = s.keys[k], idx = p.nearestKeyIndex(key.time);
                        try {
                            if (key.inE) p.setTemporalEaseAtKey(idx, key.inE, key.outE);
                            if (key.inI) p.setInterpolationTypeAtKey(idx, key.inI, key.outI);
                            p.setTemporalContinuousAtKey(idx, key.cont); p.setTemporalAutoBezierAtKey(idx, key.auto);
                        } catch (e1) { }
                    }
                } else if (p.value !== s.value) {
                    p.setValue(s.value);
                }
                if (s.expression) { p.expression = s.expression; p.expressionEnabled = s.expressionEnabled; }
            } catch (e) { problems.push(s.matchName + ': ' + e.message); }
        }
    }

    // ------------------------------------------------------------------ Colorama
    function findTargetEffects(layer, matchName, selectedKeys) {
        var parade = layer.property(MATCH.effects), all = [], chosen = [];
        if (!parade) return [];
        for (var i = 1; i <= parade.numProperties; i++) {
            var fx = parade.property(i);
            if (fx.matchName !== matchName) continue;
            all.push(fx);
            if (selectedKeys && fx.selected) chosen.push(fx);
        }
        return chosen.length ? chosen : (all.length ? [all[0]] : []);
    }

    var PRESET_EFFECTS = {
        colorama: { match: MATCH.colorama, label: 'Colorama', skip: { 'APC Colorama-0012': 1, 'APC Colorama-0010': 1 } },
        progradient: { match: MATCH.progradient, label: 'proGradient', skip: {} }
    };

    /** Flat layers (solids, shapes, text) have one brightness, so Colorama alone turns them one color. */
    function isFlat(layer) {
        if (layer instanceof ShapeLayer || layer instanceof TextLayer) return true;
        try { return layer.source && layer.source.mainSource instanceof SolidSource; } catch (e) { return false; }
    }
    function hasRampLike(layer) {
        var parade = layer.property(MATCH.effects);
        if (parade) for (var i = 1; i <= parade.numProperties; i++) if (RAMP_LIKE[parade.property(i).matchName]) return true;
        return false;
    }
    /** A black-to-white Gradient Ramp across the layer's content, so Colorama has light and dark to work with. */
    function addBrightnessRamp(comp, layer) {
        var fx = layer.property(MATCH.effects).addProperty(MATCH.ramp);
        findDeep(fx, 'ADBE Ramp-0002').setValue([0, 0, 0, 1]);
        findDeep(fx, 'ADBE Ramp-0004').setValue([1, 1, 1, 1]);
        var r = contentRect(layer, comp.time);
        if (r) setPoints(fx, 'ADBE Ramp-0001', 'ADBE Ramp-0003', across(r));
    }

    function applyPresetEffect(comp, layer, args, report) {
        var def = PRESET_EFFECTS[args.target];
        var preset = fileOf(args.ffxPath);
        var existing = args.mode === 'add' ? [] : findTargetEffects(layer, def.match, true);
        if (!existing.length) {
            var ramp = def.match === MATCH.colorama && isFlat(layer) && !hasRampLike(layer);
            if (ramp) addBrightnessRamp(comp, layer);
            deselectAll(comp); layer.selected = true;
            layer.applyPreset(preset);
            var parade = layer.property(MATCH.effects);
            if (!parade || !parade.numProperties || parade.property(parade.numProperties).matchName !== def.match) {
                throw new Error(def.match === MATCH.progradient ? 'proGradient isn\u2019t installed, or After Effects refused its preset' : 'After Effects refused the ' + def.label + ' preset');
            }
            var added = parade.property(parade.numProperties);
            if (args.effectName) added.name = args.effectName;
            if (def.match === MATCH.progradient) fitProGradient(comp, layer, added);
            report.applied.push({ layer: layer.name, action: ramp ? 'added Gradient Ramp and Colorama' : 'added ' + def.label });
            return;
        }
        // replace the gradient on each targeted effect, keeping everything else
        for (var e = existing.length - 1; e >= 0; e--) {
            var old = existing[e];
            var oldIndex = old.propertyIndex, oldName = old.name, oldEnabled = old.enabled;
            var snaps = snapshotProps(old, def.skip, []);
            deselectAll(comp); layer.selected = true;
            layer.applyPreset(preset);
            var par = layer.property(MATCH.effects);
            var fresh = par.property(par.numProperties);
            if (fresh.matchName !== def.match) throw new Error('After Effects refused the ' + def.label + ' preset');
            var problems = [];
            restoreProps(fresh, snaps, problems);
            par.property(oldIndex).remove();
            fresh = par.property(par.numProperties);
            fresh.moveTo(oldIndex);
            fresh = par.property(oldIndex);
            fresh.name = oldName;
            fresh.enabled = oldEnabled;
            report.applied.push({ layer: layer.name, action: 'replaced the gradient on "' + oldName + '"' });
            if (problems.length) report.warnings.push(layer.name + ': some settings could not be carried over (' + problems.join('; ') + ')');
        }
    }

    /** New proGradient: plain RGB blending (Gradia already baked the gradient) and Start/End across the layer. */
    function fitProGradient(comp, layer, fx) {
        try { var cs = findDeep(fx, 'irrealix proGradient-0052'); if (settable(cs)) cs.setValue(1); } catch (e) { }
        try { var dm = findDeep(fx, 'irrealix proGradient-0023'); if (settable(dm)) dm.setValue(1); } catch (e2) { }
        var r = contentRect(layer, comp.time);
        if (r) try { setPoints(fx, 'irrealix proGradient-0024', 'irrealix proGradient-0025', across(r)); } catch (e3) { }
    }

    // ------------------------------------------------------------------ native gradients via template project
    function importTemplate(path) {
        var io = new ImportOptions(fileOf(path));
        var item = app.project.importFile(io);
        var folder = item instanceof FolderItem ? item : null;
        var comp = null;
        var scan = folder ? folder.items : null;
        if (scan) for (var i = 1; i <= scan.length; i++) if (scan[i] instanceof CompItem) { comp = scan[i]; break; }
        if (!comp && item instanceof CompItem) comp = item;
        if (!comp) { if (item) try { item.remove(); } catch (e) { } throw new Error('Gradia\u2019s helper project didn\u2019t import'); }
        var src = comp.layer(1).property(MATCH.root).property(MATCH.gfill).property(MATCH.gradColors);
        return { folder: folder || item, comp: comp, prop: src };
    }

    function copyPaste(tpl, dstComp, dstProp) {
        tpl.comp.openInViewer();
        deselectAll(tpl.comp);
        tpl.prop.selected = true;
        app.executeCommand(19);          // Edit > Copy
        dstComp.openInViewer();
        try { if (app.activeViewer) app.activeViewer.setActive(); } catch (e) { }
        deselectAll(dstComp);
        dstProp.selected = true;
        app.executeCommand(20);          // Edit > Paste
    }

    /** The shape gradient properties to change on a layer, honouring a property selection. */
    function shapeTargets(layer, kind, mode, report) {
        var want = kind === 'shape-stroke' ? MATCH.gstroke : MATCH.gfill;
        var root = layer.property(MATCH.root), found = [], inSelection = [], selGroups = [];
        (function walk(g) {
            for (var i = 1; i <= g.numProperties; i++) {
                var p = g.property(i);
                if (p.matchName === want) { found.push(p); if (p.selected || isInSelected(p)) inSelection.push(p); }
                else if (p.matchName === MATCH.vgroup || p.matchName === MATCH.vcontents) {
                    if (p.matchName === MATCH.vgroup && p.selected) selGroups.push(p);
                    walk(p);
                }
            }
        })(root);
        if (mode !== 'add') {
            if (inSelection.length) return { props: inSelection, added: 0, fit: inSelection };
            if (found.length && !selGroups.length) return { props: [found[0]], added: 0, fit: [found[0]] };
        }
        // add a new gradient fill/stroke: inside the selected group, else at the root of Contents
        var parent = selGroups.length ? selGroups[0].property(MATCH.vcontents) : root;
        var created = parent.addProperty(want);
        if (!created) throw new Error('Couldn\u2019t add a ' + (kind === 'shape-stroke' ? 'Gradient Stroke' : 'Gradient Fill'));
        return { props: [created.property(MATCH.gradColors)], added: 1, fit: [created], fresh: true };
    }

    /**
     * Put a shape gradient's start and end points across the shape it paints, in the coordinates of the group
     * that holds it. Existing gradients are only fitted while their points are still at the default (0,0)-(100,0),
     * so points someone set by hand are kept.
     */
    function fitShapeGradient(comp, layer, g, fresh) {
        var s = g.property(MATCH.gradStart), e = g.property(MATCH.gradEnd);
        if (!settable(s) || !settable(e)) return;
        if (!fresh) {
            var a = s.value, b = e.value;
            if (!(a[0] === 0 && a[1] === 0 && b[0] === 100 && b[1] === 0)) return;
        }
        // groups from the layer down to the one holding this fill/stroke
        var chain = [], up = g.parentProperty;
        while (up && up.matchName !== MATCH.root) { if (up.matchName === MATCH.vgroup) chain.unshift(up); up = up.parentProperty; }
        // measure only the top-level group that holds it: hide its siblings for a moment
        var root = layer.property(MATCH.root), hidden = [];
        if (chain.length) {
            for (var i = 1; i <= root.numProperties; i++) {
                var sib = root.property(i);
                if (sib.matchName === MATCH.vgroup && sib.propertyIndex !== chain[0].propertyIndex) {
                    try { if (sib.enabled) { sib.enabled = false; hidden.push(sib.propertyIndex); } } catch (x) { }
                }
            }
        }
        var r;
        try { r = contentRect(layer, comp.time); }
        finally { for (var h = 0; h < hidden.length; h++) try { root.property(hidden[h]).enabled = true; } catch (x2) { } }
        if (!r) return;
        var pts = across(r);
        // layer space -> the group's own space (position, anchor and scale; rotation is ignored)
        for (var c = 0; c < chain.length; c++) {
            var tr = chain[c].property(MATCH.vtransform);
            if (!tr) continue;
            var pos = tr.property('ADBE Vector Position').value, anc = tr.property('ADBE Vector Anchor').value, sc = tr.property('ADBE Vector Scale').value;
            for (var k = 0; k < 2; k++) {
                pts[k] = [anc[0] + (pts[k][0] - pos[0]) * 100 / (sc[0] || 100), anc[1] + (pts[k][1] - pos[1]) * 100 / (sc[1] || 100)];
            }
        }
        s.setValue(pts[0]); e.setValue(pts[1]);
    }

    /**
     * Gradient Overlay on a shape layer: the layer is as big as the comp, so "Align with Layer" spans the comp.
     * Scale and offset the overlay so it spans the shape. Only while scale and offset are still at their defaults.
     */
    function fitOverlay(comp, layer, group) {
        if (!(layer instanceof ShapeLayer)) return;
        var sc = group.property('gradientFill/scale'), off = group.property('gradientFill/offset');
        var ang = group.property('gradientFill/angle'), align = group.property('gradientFill/align');
        if (!settable(sc) || !settable(off)) return;
        if (Math.abs(sc.value - 100) > 0.01) return;
        var ov = off.value;
        if (ov && (ov[0] !== 0 || ov[1] !== 0)) return;
        var r = contentRect(layer, comp.time);
        if (!r) return;
        try { if (align && settable(align)) align.setValue(1); } catch (e) { }
        var t = (ang ? ang.value : 90) * Math.PI / 180;
        var ext = function (w, h) { return Math.abs(w * Math.cos(t)) + Math.abs(h * Math.sin(t)); };
        var full = ext(layer.width, layer.height);
        if (full > 0) sc.setValue(Math.max(10, Math.min(150, 100 * ext(r.width, r.height) / full)));
        off.setValue([r.left + r.width / 2 - layer.width / 2, r.top + r.height / 2 - layer.height / 2]);
    }
    function isInSelected(p) {
        var x = p.parentProperty;
        while (x) { if (x.selected && x.matchName === MATCH.vgroup) return true; x = x.parentProperty; }
        return false;
    }

    function styleTarget(comp, layer, kind, mode) {
        var def = STYLE[kind];
        var styles = layer.property(MATCH.styles);
        if (!styles) throw new Error('This kind of layer can\u2019t have Layer Styles');
        var group = styles.property(def.group);
        var active = group && styles.enabled !== false && group.enabled;
        if (!active) {
            // add the style: addProperty where AE allows it, else the Layer > Layer Styles menu command
            var added = false;
            try { group = styles.addProperty(def.group); added = !!group; } catch (e) { }
            if (!added) {
                deselectAll(comp); layer.selected = true;
                var id = app.findMenuCommandId(def.menu);
                if (!id) throw new Error('Couldn\u2019t add ' + def.label + ' by itself. Add it with Layer \u203A Layer Styles \u203A ' + def.label + ', then apply again.');
                app.executeCommand(id);
                styles = layer.property(MATCH.styles);
                group = styles.property(def.group);
            }
            if (!group) throw new Error('Couldn\u2019t add ' + def.label);
            try { group.enabled = true; } catch (e2) { }
        }
        if (def.choice) {           // glows: switch "Color Type" to Gradient
            var choice = group.property(def.choice);
            try { if (choice && choice.value !== 2) choice.setValue(2); } catch (e3) { }
        }
        var prop = group.property(def.prop);
        if (!prop) throw new Error(def.label + ' has no gradient on this layer');
        return { props: [prop], added: active ? 0 : 1, overlay: kind === 'style-overlay' ? group : null };
    }

    function applyNative(comp, layers, args, report) {
        var tpl = importTemplate(args.templatePath);
        try {
            for (var i = 0; i < layers.length; i++) {
                var layer = layers[i];
                try {
                    var t;
                    if (args.target === 'shape-fill' || args.target === 'shape-stroke') {
                        if (!(layer instanceof ShapeLayer)) { report.skipped.push({ layer: layer.name, reason: 'not a shape layer' }); continue; }
                        t = shapeTargets(layer, args.target, args.mode, report);
                    } else {
                        if (!(layer instanceof AVLayer)) { report.skipped.push({ layer: layer.name, reason: 'cameras and lights have no Layer Styles' }); continue; }
                        t = styleTarget(comp, layer, args.target, args.mode);
                    }
                    var notes = [];
                    if (t.fit) for (var f = 0; f < t.fit.length; f++) {
                        try { fitShapeGradient(comp, layer, t.fit[f], !!t.fresh); } catch (fe) { notes.push('couldn\u2019t fit the gradient to the shape (' + fe.message + ')'); }
                    }
                    if (t.overlay) try { fitOverlay(comp, layer, t.overlay); } catch (oe) { notes.push('couldn\u2019t fit the overlay to the shape (' + oe.message + ')'); }
                    if (notes.length) report.warnings.push(layer.name + ': ' + notes.join('; '));
                    var paths = [];
                    for (var k = 0; k < t.props.length; k++) paths.push(propPath(t.props[k]));
                    for (k = 0; k < paths.length; k++) {
                        // re-resolve each time: pasting can invalidate property references
                        var prop = resolve(layer, paths[k]);
                        copyPaste(tpl, comp, prop);
                    }
                    report.applied.push({ layer: layer.name, action: (t.added ? 'added ' : 'replaced ') + paths.length + ' gradient' + (paths.length > 1 ? 's' : '') });
                } catch (e) {
                    report.skipped.push({ layer: layer.name, reason: e.message });
                }
            }
        } finally {
            try { tpl.folder.remove(); } catch (e2) { }
            try { comp.openInViewer(); } catch (e3) { }
        }
    }

    function resolve(layer, path) {
        var g = layer;
        for (var i = 0; i < path.length; i++) {
            var n = -1, found = null;
            for (var j = 1; j <= g.numProperties; j++) {
                if (g.property(j).matchName === path[i].matchName && ++n === path[i].nth) { found = g.property(j); break; }
            }
            if (!found) throw new Error('lost track of ' + path[i].matchName);
            g = found;
        }
        return g;
    }

    // ------------------------------------------------------------------ Gradient Ramp / 4-Color Gradient
    function applyNativeEffect(comp, layer, args, report) {
        var match = args.target === 'ramp' ? MATCH.ramp : MATCH.fourColor;
        var fx = args.mode === 'add' ? [] : findTargetEffects(layer, match, true);
        var action = 'set colors on';
        if (!fx.length) {
            var parade = layer.property(MATCH.effects);
            fx = [parade.addProperty(match)];
            action = 'added';
        }
        for (var i = 0; i < fx.length; i++) {
            var f = fx[i], c = args.colors;
            if (args.target === 'ramp') {
                findDeep(f, 'ADBE Ramp-0002').setValue(rgba(c[0]));
                findDeep(f, 'ADBE Ramp-0004').setValue(rgba(c[1]));
            } else {
                var ids = ['ADBE 4ColorGradient-0002', 'ADBE 4ColorGradient-0004', 'ADBE 4ColorGradient-0006', 'ADBE 4ColorGradient-0008'];
                for (var k = 0; k < 4; k++) findDeep(f, ids[k]).setValue(rgba(c[k]));
            }
            if (args.effectName && action === 'added') f.name = args.effectName;
        }
        report.applied.push({ layer: layer.name, action: action + ' ' + (args.target === 'ramp' ? 'Gradient Ramp' : '4-Color Gradient') });
    }

    // ------------------------------------------------------------------ public API
    var API = {};
    API.__version = 3;

    API.ping = guarded(function () {
        return ok({ aeVersion: app.version, aeMajor: aeVersion(), os: $.os, language: app.isoLanguage, hasLayerId: aeVersion() >= 22 });
    });

    /** Light-weight status for the panel header. */
    API.status = guarded(function () {
        var comp = activeComp();
        if (!comp) return ok({ comp: null, layers: [] });
        var sl = comp.selectedLayers, layers = [];
        for (var i = 0; i < sl.length; i++) layers.push({ index: sl[i].index, name: sl[i].name, kind: layerKind(sl[i]), locked: sl[i].locked });
        return ok({ comp: comp.name, layers: layers });
    });

    /**
     * args: { target, mode: 'replace'|'add', ffxPath, templatePath, colors, effectName, includeLocked }
     */
    API.apply = guarded(function (args) {
        var comp = activeComp();
        if (!comp) return fail('Open a composition and select one or more layers first.', 'NO_COMP');
        var layers = targetLayers(comp);
        if (!layers.length) return fail('Select one or more layers in the timeline first.', 'NO_SELECTION');

        var report = { applied: [], skipped: [], warnings: [] };
        var usable = [];
        for (var i = 0; i < layers.length; i++) {
            var L = layers[i];
            if (L.locked) { report.skipped.push({ layer: L.name, reason: 'locked, so unlock it first' }); continue; }
            var kind = layerKind(L);
            if (kind === 'camera' || kind === 'light' || kind === 'other') { report.skipped.push({ layer: L.name, reason: kind + ' layers can\u2019t hold gradients' }); continue; }
            usable.push(L);
        }
        var sel = rememberSelection(comp);
        app.beginUndoGroup('Gradia: apply ' + (args.presetName || 'gradient'));
        try {
            if (PRESET_EFFECTS[args.target]) {
                for (i = 0; i < usable.length; i++) {
                    try { applyPresetEffect(comp, usable[i], args, report); }
                    catch (e) { report.skipped.push({ layer: usable[i].name, reason: e.message }); }
                }
            } else if (args.target === 'ramp' || args.target === 'fourcolor') {
                for (i = 0; i < usable.length; i++) {
                    try { applyNativeEffect(comp, usable[i], args, report); }
                    catch (e2) { report.skipped.push({ layer: usable[i].name, reason: e2.message }); }
                }
            } else if (args.target === 'shape-fill' || args.target === 'shape-stroke' || STYLE[args.target]) {
                if (usable.length) applyNative(comp, usable, args, report);
            } else {
                return fail('Unknown target ' + args.target, 'BAD_TARGET');
            }
        } finally {
            app.endUndoGroup();
            restoreSelection(comp, sel);
        }
        if (!report.applied.length) return fail(report.skipped.length ? 'Nothing was applied.' : 'Nothing to apply to.', 'NOTHING_APPLIED', report);
        return ok(report);
    });

    /**
     * Find every gradient on the selected layers (or only within the selected properties).
     * Returns candidates: { layerId, layerName, label, kind, target, path, stops? (read directly), reason? }
     */
    API.scan = guarded(function () {
        var comp = activeComp();
        if (!comp) return fail('Open a composition and select a layer, effect or property that has a gradient.', 'NO_COMP');
        var layers = targetLayers(comp);
        if (!layers.length) return fail('Select a layer, effect or property that has a gradient, then click Save from layer.', 'NO_SELECTION');
        if (aeVersion() < 22) return fail('Save from layer needs After Effects 2022 or later.', 'OLD_AE');
        var selected = comp.selectedProperties, selKeys = {};
        for (var s = 0; s < selected.length; s++) selKeys[pathKey(propPath(selected[s]))] = 1;
        var out = [];

        for (var i = 0; i < layers.length; i++) {
            var L = layers[i], cands = [];
            // effects
            var parade = L.property(MATCH.effects);
            if (parade) {
                var counts = {};
                for (var e = 1; e <= parade.numProperties; e++) {
                    var fx = parade.property(e);
                    var nth = counts[fx.matchName] || 0; counts[fx.matchName] = nth + 1;
                    var path = [{ matchName: MATCH.effects, nth: 0 }, { matchName: fx.matchName, nth: nth }];
                    if (fx.matchName === MATCH.colorama) {
                        cands.push({ kind: 'project', target: 'colorama', label: fx.name, path: path });
                    } else if (fx.matchName === MATCH.ramp) {
                        cands.push({ kind: 'direct', target: 'ramp', label: fx.name, path: path,
                            colors: [rgba(findDeep(fx, 'ADBE Ramp-0002').value), rgba(findDeep(fx, 'ADBE Ramp-0004').value)] });
                    } else if (fx.matchName === MATCH.fourColor) {
                        cands.push({ kind: 'direct', target: 'fourcolor', label: fx.name, path: path,
                            colors: [rgba(findDeep(fx, 'ADBE 4ColorGradient-0002').value), rgba(findDeep(fx, 'ADBE 4ColorGradient-0004').value),
                                rgba(findDeep(fx, 'ADBE 4ColorGradient-0006').value), rgba(findDeep(fx, 'ADBE 4ColorGradient-0008').value)] });
                    } else if (fx.matchName === MATCH.progradient) {
                        cands.push({ kind: 'project', target: 'progradient', label: fx.name, path: path });
                    }
                }
            }
            // shape gradients
            if (L instanceof ShapeLayer) {
                (function walk(g) {
                    for (var k = 1; k <= g.numProperties; k++) {
                        var p = g.property(k);
                        if (p.matchName === MATCH.gfill || p.matchName === MATCH.gstroke) {
                            var gp = p.property(MATCH.gradColors);
                            var label = p.name, up = p.parentProperty;
                            while (up && up.matchName !== MATCH.root) { if (up.matchName === MATCH.vgroup) label = up.name + ' > ' + label; up = up.parentProperty; }
                            cands.push({ kind: 'project', target: p.matchName === MATCH.gfill ? 'shape-fill' : 'shape-stroke', label: label, path: propPath(gp) });
                        } else if (p.matchName === MATCH.vgroup || p.matchName === MATCH.vcontents || p.matchName === MATCH.root) {
                            walk(p);
                        }
                    }
                })(L.property(MATCH.root));
            }
            // layer styles
            var styles = L.property(MATCH.styles);
            if (styles && styles.enabled) {
                for (var key in STYLE) {
                    if (!STYLE.hasOwnProperty(key)) continue;
                    var grp = styles.property(STYLE[key].group);
                    if (!grp || !grp.enabled) continue;
                    if (STYLE[key].choice) { var ch = grp.property(STYLE[key].choice); if (ch && ch.value !== 2) continue; }
                    var gprop = grp.property(STYLE[key].prop);
                    if (gprop) cands.push({ kind: 'project', target: key, label: STYLE[key].label, path: propPath(gprop) });
                }
            }
            // narrow to the selected properties when there are any on this layer
            var narrowed = [];
            if (selected.length) {
                for (var c = 0; c < cands.length; c++) {
                    var pk = pathKey(cands[c].path), hit = false;
                    for (var sk in selKeys) {
                        if (!selKeys.hasOwnProperty(sk)) continue;
                        if (pk.indexOf(sk) === 0 || sk.indexOf(pk) === 0) { hit = true; break; }
                    }
                    if (hit) narrowed.push(cands[c]);
                }
            }
            var use = narrowed.length ? narrowed : cands;
            for (var u = 0; u < use.length; u++) {
                use[u].layerId = L.id; use[u].layerName = L.name; use[u].layerIndex = L.index;
                out.push(use[u]);
            }
        }
        var proj = app.project.file;
        return ok({ candidates: out, projectPath: proj ? proj.fsName : null, dirty: app.project.dirty, comp: comp.name });
    });

    /**
     * Diagnostic: every effect on the selected layers with all its settings (match names, types, values).
     * No layer, comp or project names are included.
     */
    function valueTypeName(t) {
        var names = ['NO_VALUE', 'ThreeD_SPATIAL', 'ThreeD', 'TwoD_SPATIAL', 'TwoD', 'OneD', 'COLOR', 'CUSTOM_VALUE', 'MARKER', 'LAYER_INDEX', 'MASK_INDEX', 'SHAPE', 'TEXT_DOCUMENT'];
        for (var i = 0; i < names.length; i++) if (PropertyValueType[names[i]] === t) return names[i];
        return String(t);
    }
    function dumpGroup(g, depth) {
        var list = [];
        for (var k = 1; k <= g.numProperties; k++) {
            var p = g.property(k), d = { index: k, name: p.name, matchName: p.matchName };
            if (p.propertyType === PropertyType.PROPERTY) {
                d.type = valueTypeName(p.propertyValueType);
                if (d.type === 'OneD' || d.type === 'TwoD' || d.type === 'ThreeD' || d.type === 'TwoD_SPATIAL' || d.type === 'ThreeD_SPATIAL' || d.type === 'COLOR') {
                    try { d.value = p.value; } catch (e) { d.value = null; }
                }
                if (p.numKeys) d.keyframes = p.numKeys;
                if (p.expressionEnabled) d.expression = true;
            } else if (depth < 4) {
                d.children = dumpGroup(p, depth + 1);
            }
            list.push(d);
        }
        return list;
    }
    API.inspect = guarded(function () {
        var comp = activeComp();
        if (!comp) return fail('Open a composition and select the layer that has the effect.', 'NO_COMP');
        var layers = targetLayers(comp);
        if (!layers.length) return fail('Select the layer that has the effect, then try again.', 'NO_SELECTION');
        var out = [];
        for (var i = 0; i < layers.length; i++) {
            var L = layers[i], parade = L.property(MATCH.effects), effects = [], counts = {};
            if (parade) {
                for (var e = 1; e <= parade.numProperties; e++) {
                    var fx = parade.property(e), nth = counts[fx.matchName] || 0;
                    counts[fx.matchName] = nth + 1;
                    effects.push({ matchName: fx.matchName, path: [{ matchName: MATCH.effects, nth: 0 }, { matchName: fx.matchName, nth: nth }], settings: dumpGroup(fx, 0) });
                }
            }
            var entry = { layerId: L.id, layerType: layerKind(L), effects: effects };
            var st = L.property(MATCH.styles);
            if (st && st.enabled) entry.layerStyles = dumpGroup(st, 0);
            var r = contentRect(L, comp.time);
            if (r) entry.bounds = { left: r.left, top: r.top, width: r.width, height: r.height };
            try { entry.size = [L.width, L.height]; } catch (e2) { }
            out.push(entry);
        }
        var proj = app.project.file;
        return ok({ layers: out, desktop: Folder.desktop.fsName, projectPath: proj ? proj.fsName : null, dirty: app.project.dirty });
    });

    /** Save the open project so Gradia can read gradients scripting cannot reach. */
    API.saveProject = guarded(function () {
        if (!app.project.file) return fail('Save your project once (File \u203A Save As), then try again. Gradia reads gradients from the saved project file.', 'UNSAVED');
        app.project.save();
        return ok({ projectPath: app.project.file.fsName });
    });

    API.projectInfo = guarded(function () {
        var f = app.project.file;
        return ok({ projectPath: f ? f.fsName : null, dirty: app.project.dirty });
    });

    global.GradiaHost = API;
})($.global);

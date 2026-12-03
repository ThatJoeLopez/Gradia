/**
 * Gradient editor: separate color and opacity stops with midpoints, hex/RGB/HSL entry, interpolation space,
 * undo/redo, quick tools (reverse, randomize, rotate hue, spread evenly) and live disk + bar previews.
 */
(function (G) {
  'use strict';
  var Gr = G.core('gradient'), C = G.core('color'), T = G.core('thumbnail');
  var root, els = {}, st = null;

  var SPACE_LABELS = { srgb: 'RGB (like After Effects)', linear: 'Linear light', oklab: 'OKLab (perceptual)', oklch: 'OKLCH (vivid hues)', hsl: 'HSL' };

  function h(tag, attrs, kids) {
    var e = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      if (attrs[k] == null) return;
      if (k === 'text') e.textContent = attrs[k];
      else if (k === 'html') e.innerHTML = attrs[k];
      else if (k.slice(0, 2) === 'on') e.addEventListener(k.slice(2), attrs[k]);
      else e.setAttribute(k, attrs[k]);
    });
    (kids || []).forEach(function (c) { if (c) e.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); });
    return e;
  }
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }

  function build() {
    root = document.getElementById('editor');
    root.innerHTML = '';
    els.name = h('input', { type: 'text', placeholder: 'Gradient name', 'aria-label': 'Name' });
    els.undo = h('button', { class: 'icon', title: 'Undo (Ctrl+Z)', text: '↶', onclick: undo });
    els.redo = h('button', { class: 'icon', title: 'Redo (Ctrl+Shift+Z)', text: '↷', onclick: redo });
    root.appendChild(h('div', { class: 'ehead' }, [
      h('button', { text: '← Library', title: 'Close the editor', onclick: function () { close(); } }),
      els.name, els.undo, els.redo
    ]));

    els.alphaTrack = h('div', { class: 'track alpha', title: 'Opacity stops: click to add, drag away to remove' });
    els.bar = h('canvas', { class: 'bar' });
    els.colorTrack = h('div', { class: 'track color', title: 'Color stops: click to add, drag away to remove' });
    els.ramp = h('div', { class: 'ramp' }, [els.alphaTrack, els.bar, els.colorTrack]);
    els.disk = h('canvas', { class: 'disk', width: 240, height: 240 });
    els.props = h('div', { class: 'props' });
    els.interp = h('select', { title: 'How colors blend between stops' });
    C.SPACES.forEach(function (s) { els.interp.appendChild(h('option', { value: s, text: SPACE_LABELS[s] || s })); });
    els.interp.addEventListener('change', function () { commit(set(st.g, { interpolation: els.interp.value })); });
    els.hue = h('input', { type: 'range', min: -180, max: 180, step: 1, value: 0, title: 'Rotate all hues' });
    els.hue.addEventListener('input', function () {
      if (!st.hueBase) st.hueBase = st.g;
      st.g = Gr.rotateHue(st.hueBase, +els.hue.value);
      draw(true);
    });
    els.hue.addEventListener('change', function () {
      var base = st.hueBase; st.hueBase = null;
      if (base && +els.hue.value !== 0) { st.history.push(base); st.future = []; }
      els.hue.value = 0;
      draw();
    });
    els.category = h('input', { type: 'text', list: 'e-folders', placeholder: 'Folder (e.g. Warm/Sunsets)' });
    els.folders = h('datalist', { id: 'e-folders' });
    els.tags = h('input', { type: 'text', placeholder: 'tags, comma separated' });
    els.credit = h('input', { type: 'text', placeholder: 'Credit / source (optional)' });
    els.where = h('div', { class: 'note' });

    root.appendChild(h('div', { class: 'ebody' }, [
      els.ramp,
      h('div', { class: 'note', text: 'Top: opacity stops. Bottom: color stops. Click a track to add a stop, drag it away from the bar to remove it. ◆ = midpoint.' }),
      h('div', { class: 'previews' }, [els.disk, h('div', { class: 'bars' }, [els.props])]),
      h('div', { class: 'toolsrow' }, [
        h('span', { class: 'lbl', text: 'Blend' }), els.interp,
        h('button', { text: 'Reverse', onclick: function () { commit(Gr.reverse(st.g)); } }),
        h('button', { text: 'Spread evenly', onclick: function () { commit(Gr.spreadEvenly(st.g)); } }),
        h('button', { text: 'Randomize', title: 'New harmonious colors, same stops', onclick: function () { commit(Gr.randomize(st.g)); } })
      ]),
      h('div', { class: 'toolsrow' }, [h('span', { class: 'lbl', text: 'Hue' }), els.hue]),
      h('div', { class: 'props' }, [
        h('label', { text: 'Folder' }), h('div', {}, [els.category, els.folders]),
        h('label', { text: 'Tags' }), els.tags,
        h('label', { text: 'Credit' }), els.credit
      ]),
      els.where
    ]));

    els.apply = h('button', { text: 'Apply to selection', title: 'Apply this gradient to the selected layers (uses the target picked in the panel header)', onclick: function () { G.actions.apply(current(), { name: current().name }); } });
    els.saveNew = h('button', { text: 'Save as new', onclick: function () { save(true); } });
    els.save = h('button', { class: 'primary', text: 'Save', onclick: function () { save(false); } });
    root.appendChild(h('div', { class: 'efoot' }, [els.apply, h('span', { class: 'grow' }), h('button', { text: 'Cancel', onclick: function () { close(); } }), els.saveNew, els.save]));

    [els.name, els.category, els.tags, els.credit].forEach(function (i) { i.addEventListener('input', updateButtons); });
    bindTrack(els.colorTrack, 'colorStops');
    bindTrack(els.alphaTrack, 'alphaStops');
    root.addEventListener('keydown', onKey);
    if (window.ResizeObserver) new ResizeObserver(function () { if (st) draw(true); }).observe(els.ramp);
  }

  function set(g, changes) { var r = Gr.clone(g); Object.keys(changes).forEach(function (k) { r[k] = changes[k]; }); r.modified = new Date().toISOString(); return r; }

  function commit(next) {
    st.history.push(st.g);
    if (st.history.length > 300) st.history.shift();
    st.future = [];
    st.g = next;
    fixSel();
    draw();
  }
  function undo() { if (!st.history.length) return; st.future.push(st.g); st.g = st.history.pop(); fixSel(); draw(); }
  function redo() { if (!st.future.length) return; st.history.push(st.g); st.g = st.future.pop(); fixSel(); draw(); }
  function fixSel() {
    var list = st.g[st.sel.kind];
    if (st.sel.index >= list.length) st.sel.index = list.length - 1;
    if (st.sel.mid && st.sel.index >= list.length - 1) st.sel.mid = false;
  }

  // ------------------------------------------------------------ drawing
  function draw(light) {
    var g = st.g;
    var w = Math.max(40, Math.round(els.ramp.clientWidth)), hgt = 40;
    if (els.bar.width !== w) { els.bar.width = w; els.bar.height = hgt; }
    var lut = T.makeLut(g);
    els.bar.getContext('2d').putImageData(new ImageData(T.renderBar(g, w, hgt, { lut: lut }), w, hgt), 0, 0);
    var px = 240;
    els.disk.getContext('2d').putImageData(new ImageData(T.renderDisk(g, px, { mode: G.settings.get('thumbMode'), hole: G.settings.get('thumbHole'), lut: lut }), px, px), 0, 0);
    drawStops(els.colorTrack, 'colorStops');
    drawStops(els.alphaTrack, 'alphaStops');
    if (!light) { drawProps(); els.interp.value = g.interpolation; }
    updateButtons();
  }

  function stopColor(kind, s) {
    if (kind === 'colorStops') return C.toHex(s.color);
    var v = Math.round(s.alpha * 255);
    return 'rgb(' + v + ',' + v + ',' + v + ')';
  }

  function drawStops(track, kind) {
    track.innerHTML = '';
    var list = st.g[kind];
    list.forEach(function (s, i) {
      var sel = st.sel.kind === kind && st.sel.index === i && !st.sel.mid;
      var el = h('div', { class: 'stop' + (sel ? ' sel' : ''), title: kind === 'colorStops' ? C.toHex(s.color) + ' at ' + pct(s.pos) : 'Opacity ' + pct(s.alpha) + ' at ' + pct(s.pos) });
      el.style.left = (s.pos * 100) + '%';
      var sw = h('div', { class: 'sw' });
      sw.style.background = stopColor(kind, s);
      el.appendChild(sw);
      el.dataset.index = i;
      track.appendChild(el);
      if (i < list.length - 1) {
        var n = list[i + 1];
        if (n.pos - s.pos < 0.02) return;
        var m = h('div', { class: 'mid' + (st.sel.kind === kind && st.sel.index === i && st.sel.mid ? ' sel' : ''), title: 'Midpoint ' + pct(s.mid) });
        m.style.left = ((s.pos + (n.pos - s.pos) * s.mid) * 100) + '%';
        m.dataset.mid = i;
        track.appendChild(m);
      }
    });
  }

  function pct(v) { return Math.round(v * 1000) / 10 + '%'; }

  function num(label, value, min, max, step, onchange) {
    var i = h('input', { type: 'number', min: min, max: max, step: step || 1, value: value, 'aria-label': label, title: label });
    i.addEventListener('change', function () {
      var v = parseFloat(i.value);
      if (!isFinite(v)) { i.value = value; return; }
      onchange(Math.max(min, Math.min(max, v)));
    });
    return i;
  }

  function drawProps() {
    var p = els.props, sel = st.sel, list = st.g[sel.kind], s = list[sel.index];
    p.innerHTML = '';
    if (!s) return;
    function update(fn) { var r = Gr.clone(st.g); fn(r[sel.kind][sel.index], r); r[sel.kind].sort(function (a, b) { return a.pos - b.pos; }); r.modified = new Date().toISOString(); commit(r); }

    if (sel.mid) {
      p.appendChild(h('label', { text: 'Midpoint' }));
      p.appendChild(h('div', { class: 'inline' }, [num('Midpoint %', Math.round(s.mid * 100), 5, 95, 1, function (v) { update(function (x) { x.mid = v / 100; }); }), '%  ',
        h('button', { text: 'Reset', onclick: function () { update(function (x) { x.mid = 0.5; }); } })]));
      return;
    }
    var keepIdx = function (fn) {
      return function (v) {
        var r = Gr.clone(st.g), stop = r[sel.kind][sel.index];
        fn(stop, v);
        r[sel.kind].sort(function (a, b) { return a.pos - b.pos; });
        st.sel.index = r[sel.kind].indexOf(stop);
        r.modified = new Date().toISOString();
        commit(r);
      };
    };
    if (sel.kind === 'colorStops') {
      var rgb = s.color.map(C.to255), hsl = C.rgbToHsl(s.color);
      var picker = h('input', { type: 'color', value: C.toHex(s.color), title: 'Pick a color' });
      picker.addEventListener('change', function () { var x = C.parseHex(picker.value); if (x) update(function (t) { t.color = x.rgb; }); });
      var hex = h('input', { type: 'text', value: C.toHex(s.color).slice(1).toUpperCase(), size: 8, title: 'Hex', 'aria-label': 'Hex' });
      hex.addEventListener('change', function () {
        var x = C.parseHex(hex.value);
        if (!x) { hex.value = C.toHex(s.color).slice(1).toUpperCase(); G.ui.status('Not a hex color: ' + hex.value, 'warn'); return; }
        update(function (t) { t.color = x.rgb; });
      });
      p.appendChild(h('label', { text: 'Color' }));
      p.appendChild(h('div', { class: 'inline' }, [picker, '#', hex]));
      p.appendChild(h('label', { text: 'RGB' }));
      p.appendChild(h('div', { class: 'inline' }, [0, 1, 2].map(function (c) {
        return num('RGB'[c], rgb[c], 0, 255, 1, function (v) { update(function (t) { t.color[c] = v / 255; }); });
      })));
      p.appendChild(h('label', { text: 'HSL' }));
      p.appendChild(h('div', { class: 'inline' }, [
        num('Hue °', Math.round(hsl[0]), 0, 360, 1, function (v) { update(function (t) { var q = C.rgbToHsl(t.color); q[0] = v; t.color = C.hslToRgb(q); }); }),
        num('Saturation %', Math.round(hsl[1] * 100), 0, 100, 1, function (v) { update(function (t) { var q = C.rgbToHsl(t.color); q[1] = v / 100; t.color = C.hslToRgb(q); }); }),
        num('Lightness %', Math.round(hsl[2] * 100), 0, 100, 1, function (v) { update(function (t) { var q = C.rgbToHsl(t.color); q[2] = v / 100; t.color = C.hslToRgb(q); }); })
      ]));
    } else {
      p.appendChild(h('label', { text: 'Opacity' }));
      p.appendChild(h('div', { class: 'inline' }, [num('Opacity %', Math.round(s.alpha * 1000) / 10, 0, 100, 1, function (v) { update(function (t) { t.alpha = v / 100; }); }), '%']));
    }
    p.appendChild(h('label', { text: 'Location' }));
    p.appendChild(h('div', { class: 'inline' }, [
      num('Location %', Math.round(s.pos * 1000) / 10, 0, 100, 0.1, keepIdx(function (t, v) { t.pos = v / 100; })), '%  ',
      h('button', { class: 'danger', text: 'Delete stop', title: 'Delete (Del)', disabled: list.length <= 1 ? 'disabled' : null, onclick: deleteSel })
    ]));
    if (list.length <= 1) p.lastChild.lastChild.disabled = true;
  }

  function deleteSel() {
    var list = st.g[st.sel.kind];
    if (st.sel.mid) return;
    if (list.length <= 1) { G.ui.status('A gradient needs at least one stop of each kind.', 'warn'); return; }
    commit(Gr.removeStop(st.g, st.sel.kind, st.sel.index));
  }

  // ------------------------------------------------------------ pointer interaction
  function bindTrack(track, kind) {
    track.addEventListener('pointerdown', function (e) {
      if (e.button !== 0) return;
      var rect = els.ramp.getBoundingClientRect();
      var posAt = function (x) { return Math.max(0, Math.min(1, (x - rect.left) / rect.width)); };
      var stopEl = e.target.closest('.stop'), midEl = e.target.closest('.mid');
      var before = st.g, work = Gr.clone(st.g), list = work[kind], moved = false, removing = false;

      if (!stopEl && !midEl) {   // add a stop where the track was clicked
        var pos = posAt(e.clientX);
        var r = kind === 'colorStops' ? Gr.addColorStop(st.g, pos) : Gr.addAlphaStop(st.g, pos);
        var idx = 0;
        r[kind].forEach(function (s, i) { if (Math.abs(s.pos - pos) < 1e-9) idx = i; });
        st.sel = { kind: kind, index: idx, mid: false };
        commit(r);
        return;
      }
      e.preventDefault();
      track.setPointerCapture(e.pointerId);
      var isMid = !!midEl, index = +(isMid ? midEl.dataset.mid : stopEl.dataset.index);
      var stop = list[index];
      st.sel = { kind: kind, index: index, mid: isMid };
      st.g = work;
      draw();
      var y0 = e.clientY;

      function move(ev) {
        moved = true;
        var x = posAt(ev.clientX);
        if (isMid) {
          var a = list[index], b = list[index + 1];
          if (b.pos - a.pos > 1e-6) a.mid = Math.max(0.05, Math.min(0.95, (x - a.pos) / (b.pos - a.pos)));
        } else {
          stop.pos = x;
          list.sort(function (p, q) { return p.pos - q.pos; });
          st.sel.index = list.indexOf(stop);
          removing = list.length > 1 && Math.abs(ev.clientY - y0) > 40;
        }
        work.modified = new Date().toISOString();
        draw(true);
        var el = track.querySelectorAll('.stop')[st.sel.index];
        if (el && removing) el.style.opacity = 0.25;
        G.ui.status(isMid ? 'Midpoint ' + pct(list[index].mid) : removing ? 'Release to delete this stop' : 'Location ' + pct(stop.pos));
      }
      function up() {
        track.removeEventListener('pointermove', move);
        track.removeEventListener('pointerup', up);
        track.removeEventListener('pointercancel', up);
        G.ui.status('');
        if (!moved) { st.g = before; draw(); return; }
        if (removing) { list.splice(list.indexOf(stop), 1); st.sel.index = Math.max(0, st.sel.index - 1); }
        st.history.push(before); st.future = [];
        fixSel();
        draw();
      }
      track.addEventListener('pointermove', move);
      track.addEventListener('pointerup', up);
      track.addEventListener('pointercancel', up);
    });
  }

  function onKey(e) {
    var inField = /INPUT|SELECT|TEXTAREA/.test(document.activeElement && document.activeElement.tagName);
    var mod = e.ctrlKey || e.metaKey;
    if (mod && (e.key === 'z' || e.key === 'Z')) { if (!inField || !e.target.value) { e.preventDefault(); if (e.shiftKey) redo(); else undo(); } return; }
    if (mod && (e.key === 'y' || e.key === 'Y')) { e.preventDefault(); redo(); return; }
    if (mod && (e.key === 's' || e.key === 'S')) { e.preventDefault(); save(false); return; }
    if (e.key === 'Escape') { close(); return; }
    if (inField) return;
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); deleteSel(); }
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      var list = st.g[st.sel.kind];
      if (st.sel.mid) return;
      e.preventDefault();
      var d = (e.key === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? 0.1 : 0.01);
      var r = Gr.clone(st.g), s = r[st.sel.kind][st.sel.index];
      s.pos = Math.max(0, Math.min(1, s.pos + d));
      r[st.sel.kind].sort(function (a, b) { return a.pos - b.pos; });
      st.sel.index = r[st.sel.kind].indexOf(s);
      commit(r);
      void list;
    }
  }

  // ------------------------------------------------------------ open / save / close
  function current() {
    var g = Gr.clone(st.g);
    g.name = els.name.value.trim() || 'Untitled';
    g.category = els.category.value.trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    g.tags = els.tags.value.split(',').map(function (t) { return t.trim(); }).filter(Boolean);
    g.credit = els.credit.value.trim();
    return Gr.normalize(g);
  }

  function isDirty() {
    if (!st) return false;
    var a = current(), b = st.original;
    var strip = function (g) { var c = Gr.clone(g); delete c.modified; delete c.created; return JSON.stringify(c); };
    return strip(a) !== strip(b);
  }

  function updateButtons() {
    if (!st) return;
    els.undo.disabled = !st.history.length;
    els.redo.disabled = !st.future.length;
    var dirty = isDirty();
    els.save.disabled = !dirty && !!st.key;
    els.save.textContent = st.writable || !st.key ? 'Save' : 'Save to My Library';
  }

  /**
   * Open the editor.
   * opts: { key (library entry), sourceId, isNew }
   */
  function open(preset, opts) {
    opts = opts || {};
    if (!root) build();
    var lib = G.library, entry = opts.key ? lib.get(opts.key) : null;
    var src = entry ? lib.source(entry.sourceId) : null;
    var g = Gr.normalize(Gr.clone(preset));
    st = {
      g: g, original: Gr.clone(g), history: [], future: [], sel: { kind: 'colorStops', index: 0, mid: false },
      key: entry ? entry.key : null, sourceId: entry ? entry.sourceId : (opts.sourceId || 'personal'), writable: !!(src && src.writable),
      onClose: opts.onClose
    };
    els.name.value = g.name;
    els.category.value = g.category;
    els.tags.value = g.tags.join(', ');
    els.credit.value = g.credit || '';
    els.folders.innerHTML = '';
    var targetSource = st.writable ? st.sourceId : 'personal';
    lib.folders(targetSource).forEach(function (f) { els.folders.appendChild(h('option', { value: f })); });
    els.where.innerHTML = entry
      ? 'In <b>' + esc(src.label) + '</b>' + (st.writable ? '' : ' (read-only: saving makes a copy in My Library)')
      : 'New gradient: saved to <b>My Library</b>';
    root.classList.remove('hidden');
    draw();
    if (opts.selectName) { els.name.focus(); els.name.select(); } else els.ramp.focus && root.focus();
  }

  async function save(asNew) {
    var g = current(), lib = G.library, res;
    try {
      if (!asNew && st.key && st.writable) {
        res = await lib.update(st.key, {
          name: g.name, category: g.category, tags: g.tags, credit: g.credit, interpolation: g.interpolation,
          colorStops: g.colorStops, alphaStops: g.alphaStops
        });
      } else {
        var target = asNew && st.writable ? st.sourceId : 'personal';
        var p = Gr.clone(g);
        p.id = Gr.newId();
        p.created = p.modified = new Date().toISOString();
        if (asNew || st.key) p.name = lib.uniqueName(target, p.category, p.name);
        res = await lib.save(p, { sourceId: target });
      }
    } catch (e) {
      G.ui.status('Could not save: ' + e.message, 'error');
      return;
    }
    st.key = res.entry.key;
    st.sourceId = res.entry.sourceId;
    st.writable = true;
    st.original = Gr.clone(res.entry.preset);
    st.g = Gr.clone(res.entry.preset);
    els.name.value = st.g.name;
    if (res.conflict) G.ui.alert('Saved as a copy', 'Someone else changed this gradient in the shared folder while you were editing. Their version is kept, and yours was saved next to it as <b>' + esc(res.entry.preset.name) + '</b>.');
    else G.ui.status('Saved “' + res.entry.preset.name + '”', 'ok');
    G.app.reload({ reveal: res.entry.key });
    draw();
  }

  async function close(force) {
    if (!st) return;
    if (!force && isDirty()) {
      var choice = await G.ui.confirm('Unsaved changes', 'Save the changes to “' + esc(els.name.value) + '” before closing?', [
        { id: 'cancel', label: 'Keep editing' }, { id: 'discard', label: 'Discard', cls: 'danger' }, { id: 'save', label: 'Save', cls: 'primary' }
      ]);
      if (choice === 'cancel' || !choice) return;
      if (choice === 'save') { await save(false); if (isDirty()) return; }
    }
    root.classList.add('hidden');
    var cb = st.onClose; st = null;
    if (cb) cb();
    document.getElementById('gridwrap').focus();
  }

  G.editor = { open: open, close: close, isOpen: function () { return !!st; } };
})(window.Gradia);

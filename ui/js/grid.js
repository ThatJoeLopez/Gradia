/**
 * Virtualized thumbnail grid. Only the rows in view (plus a small margin) exist in the DOM; thumbnails are
 * rendered in small time slices and kept in an LRU cache, so thousands of presets scroll smoothly and the
 * size slider re-renders instantly.
 */
(function (G) {
  'use strict';
  var T = G.core('thumbnail');

  function LRU(max) {
    var m = new Map();
    return {
      get: function (k) { var v = m.get(k); if (v !== undefined) { m.delete(k); m.set(k, v); } return v; },
      set: function (k, v) { m.delete(k); m.set(k, v); if (m.size > max) m.delete(m.keys().next().value); },
      clear: function () { m.clear(); }
    };
  }
  var lutCache = LRU(4000);
  function lutFor(p) {
    var k = p.id + '@' + p.modified;
    var l = lutCache.get(k);
    if (!l) { l = T.makeLut(p); lutCache.set(k, l); }
    return l;
  }

  /** Draw a disk thumbnail into a canvas (device-pixel sharp). */
  function drawDisk(canvas, preset, size, opts) {
    var dpr = Math.min(2, window.devicePixelRatio || 1), px = Math.round(size * dpr);
    if (canvas.width !== px) { canvas.width = px; canvas.height = px; }
    canvas.style.width = canvas.style.height = size + 'px';
    var img = T.renderDisk(preset, px, { mode: opts.mode, hole: opts.hole, lut: lutFor(preset) });
    canvas.getContext('2d').putImageData(new ImageData(img, px, px), 0, 0);
  }

  function Grid(opts) {
    this.wrap = opts.wrap;
    this.inner = opts.inner;
    this.cb = opts;               // onActivate(item, ev), onSelect(keys), onContext(item, ev), onHover(item|null, el)
    this.items = [];
    this.size = 72;
    this.mode = 'conic';
    this.hole = 0.3;
    this.selected = new Set();
    this.anchor = -1;
    this.focus = -1;
    this.cells = new Map();       // index -> element
    this.thumbs = LRU(1500);      // key -> ImageData
    this.queue = [];
    this.badges = {};
    var self = this;
    this.wrap.addEventListener('scroll', function () { self.render(); });
    if (window.ResizeObserver) new ResizeObserver(function () { self.layout(); }).observe(this.wrap);
    else window.addEventListener('resize', function () { self.layout(); });
    this.wrap.addEventListener('keydown', function (e) { self.onKey(e); });
    this.wrap.addEventListener('mousedown', function (e) {
      if (e.target === self.wrap || e.target === self.inner) { self.select([], -1); }
    });
  }

  Grid.prototype.setItems = function (items, keepScroll) {
    this.items = items;
    var keys = {};
    items.forEach(function (it) { keys[it.key] = 1; });
    var sel = this.selected;
    sel.forEach(function (k) { if (!keys[k]) sel.delete(k); });
    if (!keepScroll) this.wrap.scrollTop = 0;
    this.clearCells();
    this.layout();
  };

  Grid.prototype.setLook = function (size, mode, hole) {
    var changed = size !== this.size || mode !== this.mode || hole !== this.hole;
    if (!changed) return;
    // keep the first visible item in view while resizing
    var first = this.cols ? Math.floor(this.wrap.scrollTop / this.cellH) * this.cols : 0;
    this.size = size; this.mode = mode; this.hole = hole;
    this.clearCells();
    this.layout();
    if (this.cols) this.wrap.scrollTop = Math.floor(first / this.cols) * this.cellH;
    this.render();
  };

  Grid.prototype.clearCells = function () {
    this.cells.forEach(function (el) { el.remove(); });
    this.cells.clear();
    this.queue = [];
  };

  Grid.prototype.layout = function () {
    var w = this.wrap.clientWidth - 8;
    this.cellW = this.size + 18;
    this.cellH = this.size + (this.size >= 48 ? 38 : 22);
    this.cols = Math.max(1, Math.floor(w / this.cellW));
    this.padX = Math.max(4, Math.floor((w - this.cols * this.cellW) / 2) + 4);
    var rows = Math.ceil(this.items.length / this.cols);
    this.inner.style.height = (rows * this.cellH + 8) + 'px';
    this.cells.forEach(function (el) { el.remove(); });
    this.cells.clear();
    this.render();
  };

  Grid.prototype.render = function () {
    if (!this.items.length) return;
    var top = this.wrap.scrollTop, h = this.wrap.clientHeight;
    var r0 = Math.max(0, Math.floor(top / this.cellH) - 2);
    var r1 = Math.ceil((top + h) / this.cellH) + 2;
    var i0 = r0 * this.cols, i1 = Math.min(this.items.length, r1 * this.cols);
    var self = this;
    this.cells.forEach(function (el, i) { if (i < i0 || i >= i1) { el.remove(); self.cells.delete(i); } });
    for (var i = i0; i < i1; i++) if (!this.cells.has(i)) this.cells.set(i, this.makeCell(i));
    this.pump();
  };

  Grid.prototype.thumbKey = function (p) {
    return p.id + '@' + p.modified + '/' + this.size + '/' + this.mode + '/' + this.hole;
  };

  Grid.prototype.makeCell = function (i) {
    var it = this.items[i], p = it.preset, self = this;
    var el = document.createElement('div');
    el.className = 'cell' + (this.selected.has(it.key) ? ' sel' : '');
    el.style.left = (this.padX + (i % this.cols) * this.cellW) + 'px';
    el.style.top = (4 + Math.floor(i / this.cols) * this.cellH) + 'px';
    el.style.width = this.cellW + 'px';
    el.dataset.index = i;
    el.draggable = true;
    var c = document.createElement('canvas');
    c.style.width = c.style.height = this.size + 'px';
    el.appendChild(c);
    if (this.size >= 48) {
      var n = document.createElement('div');
      n.className = 'name';
      n.textContent = p.name;
      el.appendChild(n);
    }
    if (it.favorite) { var f = document.createElement('span'); f.className = 'fav'; f.textContent = '★'; el.appendChild(f); }
    if (it.badge && this.size >= 56) { var b = document.createElement('span'); b.className = 'src'; b.textContent = it.badge; el.appendChild(b); }
    el.title = this.cb.hoverPreview && this.cb.hoverPreview() ? '' : p.name;
    var key = this.thumbKey(p), img = this.thumbs.get(key);
    if (img) this.paint(c, img);
    else this.queue.push({ i: i, canvas: c, key: key });

    el.addEventListener('mousedown', function (e) {
      if (e.button !== 0) return;
      self.clickSelect(i, e);
    });
    el.addEventListener('click', function (e) { if (!e.ctrlKey && !e.metaKey && !e.shiftKey) self.cb.onActivate(it, e, 'click'); });
    el.addEventListener('dblclick', function (e) { self.cb.onActivate(it, e, 'dblclick'); });
    el.addEventListener('contextmenu', function (e) {
      e.preventDefault();
      if (!self.selected.has(it.key)) self.select([it.key], i);
      self.cb.onContext(it, e);
    });
    el.addEventListener('mouseenter', function () { self.cb.onHover(it, el); });
    el.addEventListener('mouseleave', function () { self.cb.onHover(null, el); });
    el.addEventListener('dragstart', function (e) {
      if (!self.selected.has(it.key)) self.select([it.key], i);
      e.dataTransfer.setData('application/x-gradia-keys', JSON.stringify(Array.from(self.selected)));
      e.dataTransfer.effectAllowed = 'move';
      self.cb.onHover(null, el);
    });
    this.inner.appendChild(el);
    return el;
  };

  Grid.prototype.paint = function (canvas, img) {
    if (canvas.width !== img.width) { canvas.width = img.width; canvas.height = img.height; }
    canvas.getContext('2d').putImageData(img, 0, 0);
  };

  /** Render queued thumbnails in ~8 ms slices so scrolling never stalls. */
  Grid.prototype.pump = function () {
    if (this.pumping) return;
    this.pumping = true;
    var self = this;
    requestAnimationFrame(function step() {
      var t0 = performance.now();
      var dpr = Math.min(2, window.devicePixelRatio || 1), px = Math.round(self.size * dpr);
      while (self.queue.length && performance.now() - t0 < 8) {
        var job = self.queue.shift();
        if (!self.cells.has(job.i) || !job.canvas.isConnected) continue;
        var img = self.thumbs.get(job.key);
        if (!img) {
          var p = self.items[job.i].preset;
          try {
            img = new ImageData(T.renderDisk(p, px, { mode: self.mode, hole: self.hole, lut: lutFor(p) }), px, px);
          } catch (e) { continue; }
          self.thumbs.set(job.key, img);
        }
        self.paint(job.canvas, img);
      }
      if (self.queue.length) requestAnimationFrame(step); else self.pumping = false;
    });
  };

  // ------------------------------------------------------------ selection and keyboard
  Grid.prototype.clickSelect = function (i, e) {
    var key = this.items[i].key;
    if (e.shiftKey && this.anchor >= 0) {
      var a = Math.min(this.anchor, i), b = Math.max(this.anchor, i), keys = [];
      for (var k = a; k <= b; k++) keys.push(this.items[k].key);
      if (e.ctrlKey || e.metaKey) this.selected.forEach(function (x) { keys.push(x); });
      this.select(keys, this.anchor, i);
    } else if (e.ctrlKey || e.metaKey) {
      var s = new Set(this.selected);
      if (s.has(key)) s.delete(key); else s.add(key);
      this.select(Array.from(s), i);
    } else if (!this.selected.has(key) || this.selected.size > 1) {
      this.select([key], i);
    }
    this.focus = i;
    this.wrap.focus({ preventScroll: true });
  };

  Grid.prototype.select = function (keys, anchor, focus) {
    this.selected = new Set(keys);
    if (anchor !== undefined) this.anchor = anchor;
    this.focus = focus !== undefined ? focus : (anchor !== undefined ? anchor : this.focus);
    var self = this;
    this.cells.forEach(function (el, i) { el.classList.toggle('sel', self.selected.has(self.items[i].key)); });
    this.cb.onSelect(Array.from(this.selected));
  };

  Grid.prototype.selectedItems = function () {
    var s = this.selected;
    return this.items.filter(function (it) { return s.has(it.key); });
  };

  Grid.prototype.scrollToIndex = function (i) {
    var y = Math.floor(i / this.cols) * this.cellH;
    if (y < this.wrap.scrollTop) this.wrap.scrollTop = y;
    else if (y + this.cellH > this.wrap.scrollTop + this.wrap.clientHeight) this.wrap.scrollTop = y + this.cellH - this.wrap.clientHeight;
  };

  Grid.prototype.revealKey = function (key) {
    for (var i = 0; i < this.items.length; i++) {
      if (this.items[i].key === key) {
        this.select([key], i); this.scrollToIndex(i); this.render();
        var modal = document.getElementById('modal');
        if ((!modal || modal.classList.contains('hidden')) && !(G.editor && G.editor.isOpen())) this.wrap.focus({ preventScroll: true });
        return true;
      }
    }
    return false;
  };

  Grid.prototype.flash = function (key) {
    var self = this;
    this.cells.forEach(function (el, i) {
      if (self.items[i].key !== key) return;
      el.classList.remove('applied'); void el.offsetWidth; el.classList.add('applied');
    });
  };

  Grid.prototype.onKey = function (e) {
    if (!this.items.length) return;
    var n = this.items.length, i = this.focus < 0 ? 0 : this.focus, step = 0;
    if (e.key === 'ArrowRight') step = 1;
    else if (e.key === 'ArrowLeft') step = -1;
    else if (e.key === 'ArrowDown') step = this.cols;
    else if (e.key === 'ArrowUp') step = -this.cols;
    else if (e.key === 'Home') step = -i;
    else if (e.key === 'End') step = n - 1 - i;
    else if ((e.key === 'a' || e.key === 'A') && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      this.select(this.items.map(function (x) { return x.key; }), 0);
      return;
    } else {
      if (this.cb.onKey) this.cb.onKey(e, this.focus >= 0 ? this.items[this.focus] : null);
      return;
    }
    e.preventDefault();
    var j = Math.max(0, Math.min(n - 1, i + step));
    if (e.shiftKey && this.anchor >= 0) {
      var a = Math.min(this.anchor, j), b = Math.max(this.anchor, j), keys = [];
      for (var k = a; k <= b; k++) keys.push(this.items[k].key);
      this.select(keys, this.anchor, j);
    } else this.select([this.items[j].key], j);
    this.scrollToIndex(j);
    this.render();
  };

  G.Grid = Grid;
  G.drawDisk = drawDisk;
  G.lutFor = lutFor;
})(window.Gradia);

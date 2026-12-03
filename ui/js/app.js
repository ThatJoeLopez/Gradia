/**
 * Panel wiring: library sources, the grid with folder sections, the hideable sidebar (folders, favorites,
 * recents, tags), search and sort, context menus, dialogs, settings and team-folder polling.
 */
(function (G) {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function plural(n, w) { return n.toLocaleString() + ' ' + w + (n === 1 ? '' : 's'); }

  // ================================================================ UI helpers (status, dialogs, menus)
  var statusTimer = null;
  var ui = {
    status: function (msg, level) {
      var el = $('status');
      el.textContent = msg || '';
      el.className = level || '';
      el.title = msg || '';
      clearTimeout(statusTimer);
      if (msg && (level === 'ok' || !level)) statusTimer = setTimeout(function () { if (el.textContent === msg) { el.textContent = ''; el.className = ''; } }, level === 'ok' ? 6000 : 15000);
    },

    /**
     * Modal dialog. o: { title, body (html|Element), buttons: [{id,label,cls}], onOpen(dlg), onButton(id, dlg) -> false keeps it open }
     * Resolves with the button id, or null when dismissed (Esc / click outside).
     */
    dialog: function (o) {
      return new Promise(function (resolve) {
        var modal = $('modal'), dlg = modal.querySelector('.dialog');
        dlg.innerHTML = '';
        var h2 = document.createElement('h2'); h2.textContent = o.title || ''; dlg.appendChild(h2);
        var content = document.createElement('div'); content.className = 'content';
        if (typeof o.body === 'string') content.innerHTML = o.body; else if (o.body) content.appendChild(o.body);
        dlg.appendChild(content);
        var actions = document.createElement('div'); actions.className = 'actions';
        var buttons = o.buttons || [{ id: 'ok', label: 'OK', cls: 'primary' }];
        var prevFocus = document.activeElement;
        function done(id) {
          if (id && o.onButton && o.onButton(id, dlg) === false) return;
          modal.classList.add('hidden');
          document.removeEventListener('keydown', key, true);
          modal.onmousedown = null;
          resolve(id);
          if (prevFocus && prevFocus.focus) prevFocus.focus();
        }
        buttons.forEach(function (b) {
          var btn = document.createElement('button');
          btn.textContent = b.label; if (b.cls) btn.className = b.cls; btn.dataset.id = b.id;
          if (b.left) btn.style.marginRight = 'auto';
          btn.onclick = function () { done(b.id); };
          actions.appendChild(btn);
        });
        dlg.appendChild(actions);
        function key(e) {
          if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); done(null); }
          else if (e.key === 'Enter' && !/TEXTAREA|BUTTON/.test(e.target.tagName)) {
            var p = actions.querySelector('button.primary');
            if (p) { e.preventDefault(); e.stopPropagation(); p.click(); }
          }
        }
        document.addEventListener('keydown', key, true);
        modal.onmousedown = function (e) { if (e.target === modal) done(null); };
        modal.classList.remove('hidden');
        if (o.onOpen) o.onOpen(dlg);
        var first = dlg.querySelector('input[type=text],input:not([type]),select');
        (first || actions.querySelector('button.primary') || actions.lastChild).focus();
      });
    },

    alert: function (title, html) { return ui.dialog({ title: title, body: html }); },

    confirm: function (title, html, buttons, beforeClose) {
      return ui.dialog({
        title: title, body: html,
        buttons: buttons || [{ id: 'cancel', label: 'Cancel' }, { id: 'ok', label: 'OK', cls: 'primary' }],
        onButton: function (id, dlg) { if (beforeClose) beforeClose(dlg, id); }
      });
    },

    prompt: function (title, label, value, okLabel) {
      var input;
      return ui.dialog({
        title: title,
        body: '<div class="row"><label>' + esc(label) + '</label><input type="text" id="prompt-in"></div>',
        buttons: [{ id: 'cancel', label: 'Cancel' }, { id: 'ok', label: okLabel || 'OK', cls: 'primary' }],
        onOpen: function (dlg) { input = dlg.querySelector('#prompt-in'); input.value = value || ''; setTimeout(function () { input.focus(); input.select(); }, 0); }
      }).then(function (id) { return id === 'ok' ? input.value.trim() : null; });
    },

    /** Context / overflow menu. items: [{label, act, disabled, hint}] or '-' */
    menu: function (items, x, y) {
      var m = $('ctx');
      m.innerHTML = '';
      items.forEach(function (it) {
        if (it === '-') { var s = document.createElement('div'); s.className = 'sep'; m.appendChild(s); return; }
        var d = document.createElement('div');
        d.className = 'mi' + (it.disabled ? ' disabled' : '');
        d.textContent = it.label;
        if (it.hint) d.title = it.hint;
        d.onclick = function () { hideMenu(); it.act(); };
        m.appendChild(d);
      });
      m.classList.remove('hidden');
      var r = m.getBoundingClientRect();
      m.style.left = Math.max(4, Math.min(x, window.innerWidth - r.width - 4)) + 'px';
      m.style.top = Math.max(4, Math.min(y, window.innerHeight - r.height - 4)) + 'px';
    }
  };
  function hideMenu() { $('ctx').classList.add('hidden'); }
  document.addEventListener('mousedown', function (e) { if (!$('ctx').contains(e.target)) hideMenu(); });
  window.addEventListener('blur', hideMenu);
  G.ui = ui;

  // ================================================================ library
  var lib, starterPresets = [];
  var view = { type: 'all' }, tagFilter = null, query = '';
  var grid, items = [], shownCount = 0;

  function sourcesConfig() {
    var s = G.settings, list = [{ id: 'personal', label: 'My Library', dir: s.libraryDir(), writable: true }];
    if (s.get('teamDir')) list.push({ id: 'team', label: 'Team', dir: s.get('teamDir'), writable: true, shared: true });
    if (starterPresets.length) list.push({ id: 'starter', label: 'Starter', presets: starterPresets, writable: false });
    return list;
  }

  function loadStarter() {
    var codec = G.core('codecs/gradia'), out = [];
    function add(text, file) {
      try { out = out.concat(codec.parse(text, { baseName: 'Starter' }).presets); }
      catch (e) { console.warn('Starter pack unreadable: ' + file, e); }
    }
    try {
      if (G.dev) {
        ['starter/starter.gradia-pack', 'starter-gradients/starter.gradia-pack'].some(function (rel) {
          try { add(G.devText('../' + rel), rel); return true; } catch (e) { return false; }
        });
      } else {
        var dir = G.path.join(G.root, 'starter');
        G.fs.readdirSync(dir).filter(function (f) { return /\.gradia-pack$/i.test(f); }).sort().forEach(function (f) {
          add(G.fs.readFileSync(G.path.join(dir, f), 'utf8'), f);
        });
      }
    } catch (e) { /* no starter pack bundled */ }
    starterPresets = out;
  }

  async function initLibrary() {
    lib = G.core('library').createLibrary({ fs: G.fs, path: G.path, stateFile: G.path.join(G.host.userDataDir(), 'state.json') });
    G.library = lib;
    lib.setSources(sourcesConfig());
    await lib.load();
  }

  async function reconfigure() {
    lib.setSources(sourcesConfig());
    ui.status('Loading library…');
    await lib.refresh();
    ui.status('');
    if (view.sourceId && !lib.source(view.sourceId)) view = { type: 'all' };
    render();
    teamSig = null;
  }

  // ================================================================ filtering and sorting
  function parseQuery(q) {
    var tags = [], words = [];
    String(q || '').toLowerCase().split(/\s+/).filter(Boolean).forEach(function (w) {
      if (w.indexOf('tag:') === 0 && w.length > 4) tags.push(w.slice(4)); else words.push(w);
    });
    return { tags: tags, words: words };
  }

  function inFolder(e, folder) {
    var c = e.preset.category || '';
    return !folder || c === folder || c.indexOf(folder + '/') === 0;
  }

  function filtered() {
    var st = lib.state(), favs = st.favorites, recents = st.recents, q = parseQuery(query);
    var srcOrder = {}, srcLabel = {};
    lib.sources().forEach(function (s, i) { srcOrder[s.id] = i; srcLabel[s.id] = s.label; });
    var list = lib.entries().filter(function (e) {
      if (view.type === 'favorites' && !favs[e.key]) return false;
      if (view.type === 'recents' && recents.indexOf(e.key) < 0) return false;
      if (view.type === 'folder' && (e.sourceId !== view.sourceId || !inFolder(e, view.folder))) return false;
      var p = e.preset, tags = p.tags.map(function (t) { return t.toLowerCase(); });
      if (tagFilter && tags.indexOf(tagFilter.toLowerCase()) < 0) return false;
      for (var t = 0; t < q.tags.length; t++) if (!tags.some(function (x) { return x.indexOf(q.tags[t]) === 0; })) return false;
      if (q.words.length) {
        var hay = (p.name + ' ' + p.category + ' ' + tags.join(' ') + ' ' + (p.credit || '') + ' ' + srcLabel[e.sourceId]).toLowerCase();
        for (var w = 0; w < q.words.length; w++) if (hay.indexOf(q.words[w]) < 0) return false;
      }
      return true;
    });
    var sort = view.type === 'recents' ? 'recent' : G.settings.get('sort');
    var byName = function (a, b) { return a.preset.name.localeCompare(b.preset.name, undefined, { numeric: true, sensitivity: 'base' }); };
    var cmp;
    if (sort === 'name') cmp = byName;
    else if (sort === 'recent') {
      var rank = {}; recents.forEach(function (k, i) { rank[k] = i; });
      cmp = function (a, b) { var x = rank[a.key], y = rank[b.key]; x = x == null ? 1e9 : x; y = y == null ? 1e9 : y; return x - y || byName(a, b); };
    } else if (sort === 'newest') cmp = function (a, b) { return String(b.preset.created).localeCompare(String(a.preset.created)) || byName(a, b); };
    else {
      // bundled packs keep their own order (category order and order within a category); folders sort by name
      var pos = {};
      lib.entries().forEach(function (e, i) { pos[e.key] = i; });
      cmp = function (a, b) {
        if (a.sourceId !== b.sourceId) return srcOrder[a.sourceId] - srcOrder[b.sourceId];
        if (!a.file && !b.file) return pos[a.key] - pos[b.key];
        return String(a.preset.category).localeCompare(String(b.preset.category), undefined, { numeric: true, sensitivity: 'base' }) || byName(a, b);
      };
    }
    list.sort(cmp);
    var showBadge = view.type !== 'folder';
    return list.map(function (e) {
      var s = lib.source(e.sourceId);
      return { key: e.key, preset: e.preset, sourceId: e.sourceId, favorite: !!favs[e.key], badge: showBadge && e.sourceId !== 'personal' ? s.label : '' };
    });
  }

  // ================================================================ rendering
  /**
   * Group items by source and folder when sorted "By folder". Folded sections keep their heading but no
   * items. Returns { items, sections } (sections null when there is no grouping).
   */
  function sectioned(list) {
    var grouped = G.settings.get('sort') === 'library' && view.type !== 'recents' && view.type !== 'favorites' && !query && !tagFilter;
    if (!grouped) return { items: list, sections: null };
    var groups = [], byKey = {}, folded = G.settings.get('collapsed');
    list.forEach(function (it) {
      var cat = it.preset.category || '', key = it.sourceId + '|' + cat, g = byKey[key];
      if (!g) {
        var src = lib.source(it.sourceId), label;
        if (view.type === 'folder') {
          var rel = view.folder && cat.indexOf(view.folder) === 0 ? cat.slice(view.folder.length).replace(/^\//, '') : cat;
          label = rel ? rel.split('/').join(' › ') : (view.folder ? view.folder.split('/').pop() : src.label);
        } else label = src.label + (cat ? ' › ' + cat.split('/').join(' › ') : '');
        g = byKey[key] = { key: key, label: label, list: [] };
        groups.push(g);
      }
      it.badge = '';   // the section heading already names the source
      g.list.push(it);
    });
    var out = [], sections = [];
    groups.forEach(function (g) {
      var c = !!folded[g.key];
      sections.push({ key: g.key, label: g.label, start: out.length, n: c ? 0 : g.list.length, total: g.list.length, collapsed: c });
      if (!c) out.push.apply(out, g.list);
    });
    return { items: out, sections: sections };
  }

  function toggleSection(key) {
    var c = Object.assign({}, G.settings.get('collapsed'));
    if (c[key]) delete c[key]; else c[key] = true;
    G.settings.set('collapsed', c);
    render({ keepScroll: true });
  }

  function render(opts) {
    opts = opts || {};
    var list = filtered(), sec = sectioned(list);
    items = sec.items; shownCount = list.length;
    grid.setItems(items, opts.keepScroll, sec.sections);
    renderSidebar();
    var total = lib.entries().length;
    $('count').textContent = list.length === total ? plural(total, 'gradient') : list.length.toLocaleString() + ' of ' + plural(total, 'gradient');
    var empty = $('empty');
    if (!list.length) {
      empty.innerHTML = !total
        ? 'No gradients yet.<br>Click <b>＋</b> to make one, <b>Save from layer</b> to grab one from After Effects, or <b>⋯ › Import</b> to bring in CSS, SVG, .grd or .gradia files.'
        : query || tagFilter ? 'Nothing matches “' + esc(query || 'tag:' + tagFilter) + '”.' : view.type === 'favorites' ? 'No favorites yet. Right-click a gradient and choose Add to Favorites, or press F.' : view.type === 'recents' ? 'Gradients you apply show up here.' : 'This folder is empty.';
      empty.classList.remove('hidden');
    } else empty.classList.add('hidden');
  }

  function navItem(label, count, active, onclick, opts) {
    opts = opts || {};
    var d = document.createElement('div');
    d.className = 'nav-item' + (active ? ' on' : '');
    if (opts.depth) d.style.paddingLeft = (8 + opts.depth * 12) + 'px';
    var l = document.createElement('span'); l.textContent = label; l.style.overflow = 'hidden'; l.style.textOverflow = 'ellipsis';
    d.appendChild(l);
    if (count != null) { var n = document.createElement('span'); n.className = 'n'; n.textContent = count; d.appendChild(n); }
    d.title = opts.title || label;
    d.onclick = onclick;
    if (opts.drop) {
      d.addEventListener('dragover', function (e) { if (e.dataTransfer.types.indexOf('application/x-gradia-keys') >= 0) { e.preventDefault(); d.classList.add('drop'); } });
      d.addEventListener('dragleave', function () { d.classList.remove('drop'); });
      d.addEventListener('drop', function (e) {
        e.preventDefault(); d.classList.remove('drop');
        var keys = JSON.parse(e.dataTransfer.getData('application/x-gradia-keys') || '[]');
        moveKeys(keys, opts.drop.sourceId, opts.drop.folder);
      });
    }
    if (opts.context) d.addEventListener('contextmenu', function (e) { e.preventDefault(); opts.context(e); });
    return d;
  }

  function setView(v) { view = v; tagFilter = v.type === 'tag' ? v.tag : null; if (v.type === 'tag') view = { type: 'all' }; render(); }

  function renderSidebar() {
    var sb = $('sidebar'), scroll = sb.scrollTop;
    sb.innerHTML = '';
    var all = lib.entries(), st = lib.state();
    var isV = function (t) { return view.type === t && !tagFilter; };
    sb.appendChild(navItem('All gradients', all.length, isV('all'), function () { setView({ type: 'all' }); }));
    sb.appendChild(navItem('Favorites', all.filter(function (e) { return st.favorites[e.key]; }).length, isV('favorites'), function () { setView({ type: 'favorites' }); }));
    sb.appendChild(navItem('Recently used', all.filter(function (e) { return st.recents.indexOf(e.key) >= 0; }).length, isV('recents'), function () { setView({ type: 'recents' }); }));

    lib.sources().forEach(function (s) {
      var head = document.createElement('div');
      head.className = 'nav-head';
      head.innerHTML = '<span>' + esc(s.label) + '</span>' + (s.shared ? '<span class="badge" title="' + esc(s.dir) + '">shared</span>' : '');
      if (s.writable) {
        var add = document.createElement('span');
        add.className = 'add'; add.textContent = '＋'; add.title = 'New folder in ' + s.label;
        add.onclick = function () { newFolder(s.id, view.type === 'folder' && view.sourceId === s.id ? view.folder : ''); };
        head.appendChild(add);
      }
      sb.appendChild(head);
      var mine = all.filter(function (e) { return e.sourceId === s.id; });
      var problems = lib.problems().filter(function (p) { return p.source === s.id && !p.file; });
      if (problems.length) {
        var w = document.createElement('div');
        w.className = 'nav-item warn'; w.textContent = '⚠ Can’t reach this folder'; w.title = problems[0].reason;
        sb.appendChild(w);
      }
      sb.appendChild(navItem('Everything', mine.length, view.type === 'folder' && view.sourceId === s.id && !view.folder && !tagFilter,
        function () { setView({ type: 'folder', sourceId: s.id, folder: '' }); }, { drop: { sourceId: s.id, folder: '' } }));
      lib.folders(s.id).forEach(function (f) {
        var parts = f.split('/');
        var n = mine.filter(function (e) { return inFolder(e, f); }).length;
        sb.appendChild(navItem(parts[parts.length - 1], n, view.type === 'folder' && view.sourceId === s.id && view.folder === f && !tagFilter,
          function () { setView({ type: 'folder', sourceId: s.id, folder: f }); },
          { depth: parts.length, title: s.label + ' › ' + parts.join(' › '), drop: { sourceId: s.id, folder: f }, context: s.writable ? function (e) { folderMenu(s, f, e); } : null }));
      });
    });

    var counts = {};
    all.forEach(function (e) { e.preset.tags.forEach(function (t) { counts[t] = (counts[t] || 0) + 1; }); });
    var tags = Object.keys(counts).sort(function (a, b) { return counts[b] - counts[a] || a.localeCompare(b); }).slice(0, 40);
    if (tags.length) {
      var th = document.createElement('div'); th.className = 'nav-head'; th.textContent = 'Tags'; sb.appendChild(th);
      var cloud = document.createElement('div'); cloud.className = 'tagcloud';
      tags.forEach(function (t) {
        var x = document.createElement('span');
        x.className = 'tag' + (tagFilter === t ? ' on' : ''); x.textContent = t; x.title = counts[t] + ' gradients';
        x.onclick = function () { if (tagFilter === t) { tagFilter = null; render(); } else setView({ type: 'tag', tag: t }); };
        cloud.appendChild(x);
      });
      sb.appendChild(cloud);
    }
    sb.scrollTop = scroll;
  }

  // ================================================================ library operations
  function entriesFor(keys) { return keys.map(function (k) { return lib.get(k); }).filter(Boolean); }
  function writable(e) { var s = lib.source(e.sourceId); return !!(s && s.writable); }

  async function run(label, fn) {
    try { return await fn(); }
    catch (e) { ui.alert(label, esc(e.message)); return null; }
  }

  async function moveKeys(keys, sourceId, folder) {
    var es = entriesFor(keys), moved = 0, copied = 0, last = null;
    var Gr = G.core('gradient');
    await run('Couldn’t move', async function () {
      for (var i = 0; i < es.length; i++) {
        var e = es[i];
        if (e.sourceId === sourceId && (e.preset.category || '') === folder) continue;
        var r;
        if (!writable(e)) {         // read-only source: copy instead of move
          var p = Gr.clone(e.preset); p.id = Gr.newId(); p.category = folder; p.name = lib.uniqueName(sourceId, folder, p.name);
          r = await lib.save(p, { sourceId: sourceId }); copied++;
        } else { r = await lib.move(e.key, folder, sourceId); moved++; }
        last = r.entry.key;
      }
    });
    var where = lib.source(sourceId).label + (folder ? ' › ' + folder.split('/').join(' › ') : '');
    if (moved || copied) ui.status((moved ? 'Moved ' + plural(moved, 'gradient') : '') + (moved && copied ? ', ' : '') + (copied ? 'Copied ' + plural(copied, 'gradient') : '') + ' to ' + where, 'ok');
    render({ keepScroll: true });
    if (last) grid.revealKey(last);
  }

  async function newFolder(sourceId, parent) {
    var name = await ui.prompt('New folder', 'Folder name', '', 'Create');
    if (!name) return;
    name = name.replace(/[\\/]+/g, '-');
    var cat = parent ? parent + '/' + name : name;
    await run('Couldn’t create the folder', function () { return lib.createFolder(sourceId, cat); });
    setView({ type: 'folder', sourceId: sourceId, folder: cat });
  }

  function folderMenu(s, f, e) {
    ui.menu([
      { label: 'New subfolder…', act: function () { newFolder(s.id, f); } },
      { label: 'Export this folder…', act: function () { exportDialog(lib.entries().filter(function (x) { return x.sourceId === s.id && inFolder(x, f); }), f.split('/').pop()); } },
      { label: 'Show in ' + (G.platform === 'win32' ? 'Explorer' : 'Finder'), act: function () { G.host.reveal(G.path.join.apply(G.path, [s.dir].concat(f.split('/')))); } }
    ], e.clientX, e.clientY);
  }

  async function renameKey(key) {
    var e = lib.get(key);
    if (!e) return;
    if (!writable(e)) return ui.status('Starter gradients can’t be renamed. Duplicate it to My Library first.', 'warn');
    var name = await ui.prompt('Rename', 'Name', e.preset.name, 'Rename');
    if (!name || name === e.preset.name) return;
    var r = await run('Couldn’t rename', function () { return lib.rename(key, name); });
    if (r) { conflictNote(r); render({ keepScroll: true }); grid.revealKey(r.entry.key); if (!r.conflict) ui.status('Renamed to “' + r.entry.preset.name + '”', 'ok'); }
  }

  function conflictNote(r) {
    if (r && r.conflict) ui.alert('Saved as a copy', 'Someone on your team changed this gradient at the same time. Gradia kept their version and saved yours next to it as <b>' + esc(r.entry.preset.name) + '</b>.');
  }

  async function duplicateKeys(keys) {
    var last = null;
    await run('Couldn’t duplicate', async function () {
      for (var i = 0; i < keys.length; i++) last = (await lib.duplicate(keys[i])).entry.key;
    });
    render({ keepScroll: true });
    if (last) grid.revealKey(last);
    ui.status('Duplicated ' + plural(keys.length, 'gradient'), 'ok');
  }

  async function deleteKeys(keys) {
    var es = entriesFor(keys).filter(writable);
    if (!es.length) return ui.status('Starter gradients can’t be deleted.', 'warn');
    var shared = es.some(function (e) { return lib.source(e.sourceId).shared; });
    var ok = await ui.confirm(es.length === 1 ? 'Delete “' + esc(es[0].preset.name) + '”?' : 'Delete ' + es.length + ' gradients?',
      'Gradia moves them to the <b>.gradia-trash</b> folder inside your library, so you can still get them back.' + (shared ? '<br><br>This also removes them for everyone on your team.' : '') +
      (keys.length > es.length ? '<br><br>' + plural(keys.length - es.length, 'Starter gradient') + ' will stay.' : ''),
      [{ id: 'cancel', label: 'Cancel' }, { id: 'delete', label: 'Delete', cls: 'danger primary' }]);
    if (ok !== 'delete') return;
    await run('Couldn’t delete', async function () { for (var i = 0; i < es.length; i++) await lib.remove(es[i].key); });
    await lib.saveState().catch(function () {});
    render({ keepScroll: true });
    ui.status('Deleted ' + plural(es.length, 'gradient'), 'ok');
  }

  async function toggleFavorites(keys) {
    var st = lib.state(), allFav = keys.every(function (k) { return st.favorites[k]; });
    for (var i = 0; i < keys.length; i++) if (!!st.favorites[keys[i]] === allFav) await lib.toggleFavorite(keys[i]);
    render({ keepScroll: true });
  }

  async function moveDialog(keys) {
    var opts = [];
    lib.sources().filter(function (s) { return s.writable; }).forEach(function (s) {
      opts.push({ sourceId: s.id, folder: '', label: s.label });
      lib.folders(s.id).forEach(function (f) { opts.push({ sourceId: s.id, folder: f, label: s.label + ' › ' + f.split('/').join(' › ') }); });
    });
    var sel;
    var id = await ui.dialog({
      title: keys.length === 1 ? 'Move “' + esc(lib.get(keys[0]).preset.name) + '”' : 'Move ' + keys.length + ' gradients',
      body: '<div class="row"><label>Move to</label><select id="mv"></select></div><div class="row"><label>New folder</label><input type="text" id="mvnew" placeholder="Optional, for example Clients/Acme"></div>' +
        '<div class="note">Starter gradients are copied, not moved.</div>',
      buttons: [{ id: 'cancel', label: 'Cancel' }, { id: 'ok', label: 'Move', cls: 'primary' }],
      onOpen: function (dlg) {
        sel = dlg.querySelector('#mv');
        opts.forEach(function (o, i) { var op = document.createElement('option'); op.value = i; op.textContent = o.label; sel.appendChild(op); });
      },
      onButton: function (b, dlg) {
        if (b !== 'ok') return;
        var nf = dlg.querySelector('#mvnew').value.trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
        var o = opts[+sel.value];
        sel.dataset.result = JSON.stringify({ sourceId: o.sourceId, folder: nf ? (o.folder ? o.folder + '/' + nf : nf) : o.folder });
      }
    });
    if (id === 'ok') { var r = JSON.parse(sel.dataset.result); await moveKeys(keys, r.sourceId, r.folder); }
  }

  // ================================================================ apply / activate
  var lastApply = { key: null, t: 0 };
  function applyItem(it) {
    var now = Date.now();
    if (lastApply.key === it.key && now - lastApply.t < 700) return;
    lastApply = { key: it.key, t: now };
    grid.flash(it.key);
    G.actions.apply(it.preset, { key: it.key }).then(function (res) { if (res && res.ok && view.type === 'recents') render({ keepScroll: true }); });
  }

  function onActivate(it, e, kind) {
    var mode = G.settings.get('clickToApply');
    if ((mode === 'single' && kind === 'click') || (mode === 'double' && kind === 'dblclick')) applyItem(it);
  }

  function openEditor(key) {
    var e = lib.get(key);
    if (e) G.editor.open(e.preset, { key: key });
  }

  function itemMenu(it, ev) {
    var keys = Array.from(grid.selected), one = keys.length === 1, e = lib.get(it.key);
    var t = G.actions.target(G.settings.get('target')), mode = G.settings.get('mode'), other = mode === 'replace' ? 'add' : 'replace';
    var anyWritable = entriesFor(keys).some(writable), fav = keys.every(function (k) { return lib.state().favorites[k]; });
    ui.menu([
      { label: 'Apply to ' + t.label + (mode === 'replace' ? '' : ' (add new)'), act: function () { applyItem(it); }, disabled: !one },
      { label: other === 'add' ? 'Apply as a new one' : 'Apply, replacing the existing one', act: function () { G.actions.apply(it.preset, { key: it.key, mode: other }); }, disabled: !one },
      '-',
      { label: 'Edit…', act: function () { openEditor(it.key); }, disabled: !one },
      { label: 'Rename…', act: function () { renameKey(it.key); }, disabled: !one || !writable(e) },
      { label: one && !writable(e) ? 'Duplicate to My Library' : 'Duplicate', act: function () { duplicateKeys(keys); } },
      { label: 'Move to folder…', act: function () { moveDialog(keys); } },
      { label: fav ? 'Remove from Favorites' : 'Add to Favorites', act: function () { toggleFavorites(keys); } },
      '-',
      { label: one ? 'Export…' : 'Export ' + keys.length + ' gradients…', act: function () { exportDialog(entriesFor(keys)); } },
      { label: 'Show in ' + (G.platform === 'win32' ? 'Explorer' : 'Finder'), act: function () { G.host.reveal(e.file); }, disabled: !one || !e.file || !G.child },
      '-',
      { label: one ? 'Delete' : 'Delete ' + keys.length + ' gradients', act: function () { deleteKeys(keys); }, disabled: !anyWritable }
    ], ev.clientX, ev.clientY);
  }

  function onGridKey(e, focusItem) {
    var keys = Array.from(grid.selected);
    if (!keys.length) return;
    if (e.key === 'Enter') { e.preventDefault(); if (focusItem) applyItem(focusItem); }
    else if (e.key === 'F2') { e.preventDefault(); renameKey(keys[0]); }
    else if (e.key === 'Delete' || (e.key === 'Backspace' && (e.metaKey || e.ctrlKey))) { e.preventDefault(); deleteKeys(keys); }
    else if (e.key === 'e' || e.key === 'E') { e.preventDefault(); openEditor(keys[0]); }
    else if (e.key === 'f' || e.key === 'F') { if (!e.ctrlKey && !e.metaKey) { e.preventDefault(); toggleFavorites(keys); } }
    else if ((e.key === 'd' || e.key === 'D') && (e.ctrlKey || e.metaKey)) { e.preventDefault(); duplicateKeys(keys); }
  }

  // ================================================================ dialogs: export, settings, capture picker, import report
  function exportDialog(preset, label) {
    var selection = preset || entriesFor(Array.from(grid.selected));
    var scopes = [];
    if (selection.length) scopes.push({ id: 'sel', label: (label ? 'Folder “' + label + '”' : 'Selected gradients') + ' (' + selection.length + ')', list: selection });
    if (!preset) {
      scopes.push({ id: 'view', label: 'What’s showing now (' + items.length + ')', list: items.map(function (i) { return lib.get(i.key); }) });
      scopes.push({ id: 'all', label: 'Everything (' + lib.entries().length + ')', list: lib.entries() });
    }
    var fmt, scope;
    return ui.dialog({
      title: 'Export gradients',
      body: '<div class="row"><label>What</label><select id="x-scope"></select></div>' +
        '<div class="row"><label>Format</label><select id="x-fmt"></select></div>' +
        '<div class="note">.gradia and .gradia-pack keep everything, including folders and tags. CSS, SVG and .grd keep the colors and stops.</div>',
      buttons: [{ id: 'cancel', label: 'Cancel' }, { id: 'ok', label: 'Export…', cls: 'primary' }],
      onOpen: function (dlg) {
        scope = dlg.querySelector('#x-scope'); fmt = dlg.querySelector('#x-fmt');
        scopes.forEach(function (s, i) { var o = document.createElement('option'); o.value = i; o.textContent = s.label; scope.appendChild(o); });
        G.actions.FORMATS.forEach(function (f) { var o = document.createElement('option'); o.value = f.id; o.textContent = f.label; fmt.appendChild(o); });
      }
    }).then(function (id) {
      if (id !== 'ok') return;
      var s = scopes[+scope.value];
      return G.actions.exportList(s.list, fmt.value, { cssKind: 'linear', name: label || (s.id === 'all' ? 'Gradia library' : null) })
        .catch(function (e) { ui.alert('Export didn’t work', esc(e.message)); });
    });
  }

  G.ui.capturePicker = function (results) {
    var body = document.createElement('div');
    var ok = results.filter(function (r) { return r.gradient; });
    body.innerHTML = '<div class="note">' + (results.length === 1 ? 'Name it. It goes in <b>My Library › Captured</b>.' : 'Found ' + results.length + ' gradients. Tick the ones to keep and name them. They go in <b>My Library › Captured</b>.') + '</div>';
    var list = document.createElement('div'); list.className = 'list';
    results.forEach(function (r, i) {
      var row = document.createElement('div'); row.className = 'li';
      if (r.gradient) {
        var cb = document.createElement('input'); cb.type = 'checkbox'; cb.checked = true; cb.dataset.i = i; if (results.length === 1) cb.style.display = 'none';
        var c = document.createElement('canvas'); G.drawDisk(c, r.gradient, 40, { mode: G.settings.get('thumbMode'), hole: G.HOLE });
        var col = document.createElement('div'); col.style.flex = '1'; col.style.minWidth = '0';
        var name = document.createElement('input'); name.type = 'text'; name.value = r.name; name.dataset.i = i; name.style.width = '100%';
        var meta = document.createElement('div'); meta.className = 'meta';
        meta.textContent = r.cand.layerName + ' › ' + r.cand.label + (r.note ? '. ' + r.note : '');
        col.appendChild(name); col.appendChild(meta);
        row.appendChild(cb); row.appendChild(c); row.appendChild(col);
      } else {
        var m = document.createElement('div'); m.style.flex = '1';
        m.innerHTML = '<b>' + esc(r.cand.layerName + ' › ' + r.cand.label) + '</b><div class="meta err">' + esc(r.error) + '</div>';
        row.appendChild(m);
        if (r.unsupported) {
          var b = document.createElement('button'); b.textContent = 'Save diagnostic';
          b.onclick = function () { G.actions.saveDiagnostic(); };
          row.appendChild(b);
        }
      }
      list.appendChild(row);
    });
    body.appendChild(list);
    var oe = document.createElement('label'); oe.className = 'row';
    oe.innerHTML = '<input type="checkbox" id="cap-edit"' + (ok.length === 1 ? ' checked' : '') + '> Open it in the editor after saving';
    if (ok.length) body.appendChild(oe);
    var picked = null;
    return ui.dialog({
      title: results.length === 1 ? 'Save gradient from layer' : 'Save gradients from layers',
      body: body,
      buttons: ok.length ? [{ id: 'cancel', label: 'Cancel' }, { id: 'save', label: ok.length > 1 ? 'Save selected' : 'Save', cls: 'primary' }] : [{ id: 'cancel', label: 'Close', cls: 'primary' }],
      onButton: function (id, dlg) {
        if (id !== 'save') return;
        picked = [];
        dlg.querySelectorAll('input[type=checkbox][data-i]').forEach(function (cb) {
          if (!cb.checked) return;
          var r = results[+cb.dataset.i];
          r.name = dlg.querySelector('input[type=text][data-i="' + cb.dataset.i + '"]').value.trim() || r.name;
          picked.push(r);
        });
        if (!picked.length) { ui.status('Tick at least one gradient.', 'warn'); return false; }
        picked.openEditor = !!(dlg.querySelector('#cap-edit') || {}).checked;
      }
    }).then(function (id) { return id === 'save' ? picked : null; });
  };

  G.ui.importReport = function (r) {
    var fm = Object.keys(r.formats).map(function (k) { return r.formats[k] + ' from ' + k.toUpperCase(); }).join(', ');
    var groups = {};
    r.skipped.forEach(function (s) { (groups[s.reason] = groups[s.reason] || []).push(s.name); });
    var html = '<div><b>Imported ' + plural(r.imported, 'gradient') + '</b> from ' + plural(r.files, 'file') + (fm ? ' (' + esc(fm) + ')' : '') + '.</div>' +
      (r.imported ? '<div class="note">They’re in <b>My Library › Imported</b>.</div>' : '') +
      (r.ignored ? '<div class="note">Ignored ' + plural(r.ignored, 'file') + ' that weren’t gradient files.</div>' : '');
    var reasons = Object.keys(groups);
    if (reasons.length) {
      html += '<div class="skip"><b>Skipped ' + r.skipped.length + '</b>:</div><div class="list">' + reasons.map(function (reason) {
        var names = groups[reason];
        return '<div class="li"><div><div>' + esc(reason) + ' <span class="meta">(' + names.length + ')</span></div><div class="meta">' +
          esc(names.slice(0, 12).join(', ')) + (names.length > 12 ? ', … and ' + (names.length - 12) + ' more' : '') + '</div></div></div>';
      }).join('') + '</div>';
    }
    return ui.alert(r.imported ? 'Import finished' : 'Nothing imported', html);
  };

  function settingsDialog() {
    var s = G.settings;
    var body = '' +
      '<div class="row"><label>Apply with</label><select id="s-click"><option value="double">Double-click</option><option value="single">Single click</option></select></div>' +
      '<div class="row"><label>Team folder</label><input type="text" id="s-team" placeholder="None"><button id="s-team-b">Browse…</button><button id="s-team-x" class="icon" title="Clear">✕</button></div>' +
      '<div class="note">Optional. Pick a folder your whole team can open, like a network drive or Dropbox, and everyone sees the same gradients.</div>' +
      '<div class="row"><label>Your library</label><span class="path" id="s-lib"></span><button id="s-lib-b">Open</button></div>' +
      '<div class="note">Gradia ' + esc(G.VERSION) + '</div>';
    var get = {};
    return ui.dialog({
      title: 'Settings', body: body,
      buttons: [{ id: 'reset', label: 'Reset settings', left: true }, { id: 'cancel', label: 'Cancel' }, { id: 'ok', label: 'Save', cls: 'primary' }],
      onOpen: function (dlg) {
        var q = function (id) { return dlg.querySelector('#' + id); };
        q('s-click').value = s.get('clickToApply'); q('s-team').value = s.get('teamDir');
        q('s-lib').textContent = s.libraryDir(); q('s-lib').title = s.libraryDir();
        q('s-lib-b').onclick = function () { G.host.reveal(s.libraryDir()); };
        q('s-lib-b').disabled = !G.child;
        q('s-team-b').onclick = function () { G.host.openDialog({ folder: true, title: 'Team folder', initial: q('s-team').value }).then(function (p) { if (p) q('s-team').value = p[0]; }); };
        q('s-team-x').onclick = function () { q('s-team').value = ''; };
        get.q = q;
      },
      onButton: function (id) {
        if (id === 'ok') get.values = { clickToApply: get.q('s-click').value, teamDir: get.q('s-team').value.trim() };
      }
    }).then(async function (id) {
      if (id === 'reset') {
        var sure = await ui.confirm('Reset settings?', 'This puts every setting back to how it was when you installed Gradia. Your gradients stay where they are.',
          [{ id: 'cancel', label: 'Cancel' }, { id: 'reset', label: 'Reset', cls: 'primary' }]);
        if (sure !== 'reset') return;
        s.reset();
        syncControls();
        $('sidebar').classList.add('collapsed');
        ui.status('Settings reset', 'ok');
        return reconfigure();
      }
      if (id !== 'ok') return;
      var teamChanged = get.values.teamDir !== s.get('teamDir');
      s.set('clickToApply', get.values.clickToApply);
      s.set('teamDir', get.values.teamDir);
      s.flush();
      if (teamChanged) return reconfigure();
    });
  }

  function aboutDialog() {
    ui.alert('About Gradia', '<b>Gradia ' + esc(G.VERSION) + '</b>, a gradient library for After Effects.' +
      '<div class="note">Keys: Enter applies, E edits, F2 renames, F adds to Favorites, Del deletes, Ctrl+D duplicates, Ctrl+F searches.</div>' +
      '<div class="note">Third-party notices are in THIRD_PARTY_NOTICES.md in the extension folder.</div>');
  }

  function mainMenu(ev) {
    var r = ev.currentTarget.getBoundingClientRect();
    ui.menu([
      { label: 'Import files…', act: function () { G.actions.importFiles(false); } },
      { label: 'Import a folder…', act: function () { G.actions.importFiles(true); } },
      { label: 'Export…', act: function () { exportDialog(); } },
      '-',
      { label: 'New folder…', act: function () { newFolder('personal', view.type === 'folder' && view.sourceId === 'personal' ? view.folder : ''); } },
      { label: 'Open library folder', act: function () { G.host.reveal(G.settings.libraryDir()); }, disabled: !G.child },
      '-',
      { label: 'Save diagnostic', act: function () { G.actions.saveDiagnostic().catch(function (e) { ui.alert('Couldn’t save the diagnostic', esc(e.message)); }); }, hint: 'For effects Gradia can’t read yet, like proGradient. Select the layer first.' },
      { label: 'Settings…', act: settingsDialog },
      { label: 'About Gradia', act: aboutDialog }
    ], r.right - 190, r.bottom + 4);
  }

  // ================================================================ header controls
  var lastSub = {};   // group -> target id last used in that group

  function renderTargets() {
    var s = G.settings, cur = G.actions.target(s.get('target')) || G.actions.target('colorama'), groups = [], subs = [];
    lastSub[cur.group] = cur.id;
    G.actions.TARGETS.forEach(function (t) {
      if (groups.indexOf(t.group) < 0) groups.push(t.group);
      if (t.group === cur.group && t.sub) subs.push(t);
    });
    var box = $('targets'); box.innerHTML = '';
    groups.forEach(function (g) {
      var first = G.actions.TARGETS.filter(function (t) { return t.group === g; })[0];
      var b = document.createElement('button');
      b.textContent = g;
      b.className = 'pill' + (g === cur.group ? ' on' : '') + (first.unsupported ? ' soon' : '');
      if (first.unsupported) b.title = 'Not supported yet. Select a layer with ' + g + ' and use ⋯ › Save diagnostic to help add it.';
      b.onclick = function () { pickTarget(lastSub[g] || first.id); };
      box.appendChild(b);
    });
    var sb = $('subtargets'); sb.innerHTML = '';
    sb.classList.toggle('hidden', !subs.length);
    subs.forEach(function (t) {
      var b = document.createElement('button');
      b.textContent = t.sub; b.className = 'pill small' + (t.id === cur.id ? ' on' : '');
      b.onclick = function () { pickTarget(t.id); };
      sb.appendChild(b);
    });
  }

  function pickTarget(id) {
    G.settings.set('target', id);
    renderTargets();
    var t = G.actions.target(id);
    if (t.unsupported) ui.status(t.label + ' isn’t supported yet. Use ⋯ › Save diagnostic to help add it.', 'warn');
    else ui.status('');
  }

  /** Bring every header control in line with the current settings (also used after Reset). */
  function syncControls() {
    var s = G.settings;
    renderTargets();
    $('mode').querySelectorAll('button').forEach(function (b) { b.classList.toggle('on', b.dataset.mode === s.get('mode')); });
    $('thumbmode').querySelectorAll('button').forEach(function (b) { b.classList.toggle('on', b.dataset.v === s.get('thumbMode')); });
    $('sort').value = s.get('sort');
    $('size').value = s.get('thumbSize');
    $('btn-side').classList.toggle('on', !!s.get('sidebar'));
    grid.setLook(s.get('thumbSize'), s.get('thumbMode'));
  }

  function toggleViewPop(show) {
    var pop = $('viewpop'), btn = $('btn-view');
    if (show === undefined) show = pop.classList.contains('hidden');
    if (!show) { pop.classList.add('hidden'); return; }
    pop.classList.remove('hidden');
    var r = btn.getBoundingClientRect(), w = pop.offsetWidth;
    pop.style.left = Math.max(4, Math.min(r.right - w, window.innerWidth - w - 4)) + 'px';
    pop.style.top = (r.bottom + 4) + 'px';
  }

  function initHeader() {
    var s = G.settings;
    $('mode').querySelectorAll('button').forEach(function (b) { b.onclick = function () { s.set('mode', b.dataset.mode); syncControls(); }; });
    $('btn-capture').onclick = function () { G.actions.capture().catch(function (e) { ui.alert('Couldn’t save from the layer', esc(e.message)); }); };
    $('btn-new').onclick = function () {
      var Gr = G.core('gradient');
      var cat = view.type === 'folder' && view.sourceId === 'personal' ? view.folder : '';
      G.editor.open(Gr.create({ name: 'New gradient', category: cat, colorStops: [{ pos: 0, color: [0.08, 0.1, 0.35] }, { pos: 0.5, color: [0.85, 0.25, 0.45] }, { pos: 1, color: [1, 0.8, 0.35] }] }), { selectName: true });
    };
    $('btn-menu').onclick = mainMenu;
    $('btn-side').onclick = function () {
      var on = !s.get('sidebar');
      s.set('sidebar', on);
      $('sidebar').classList.toggle('collapsed', !on);
      syncControls();
    };
    $('btn-view').onclick = function () { toggleViewPop(); };
    document.addEventListener('mousedown', function (e) {
      if (!$('viewpop').contains(e.target) && e.target !== $('btn-view')) toggleViewPop(false);
    });
    var search = $('search'), t = null;
    search.oninput = function () { clearTimeout(t); t = setTimeout(function () { query = search.value; render(); }, 120); };
    search.onkeydown = function (e) { if (e.key === 'Escape') { search.value = ''; query = ''; render(); } if (e.key === 'ArrowDown') { $('gridwrap').focus(); } };
    $('sort').onchange = function () { s.set('sort', $('sort').value); if (view.type === 'recents') view = { type: 'all' }; render(); };
    $('thumbmode').querySelectorAll('button').forEach(function (b) { b.onclick = function () { s.set('thumbMode', b.dataset.v); syncControls(); }; });
    $('size').oninput = function () { s.set('thumbSize', +$('size').value); syncControls(); };
    document.addEventListener('keydown', function (e) {
      if ((e.ctrlKey || e.metaKey) && (e.key === 'f' || e.key === 'F') && !G.editor.isOpen()) { e.preventDefault(); search.focus(); search.select(); }
    });
    // files dropped onto the panel are imported (CEP exposes their paths)
    var wrap = $('gridwrap');
    wrap.addEventListener('dragover', function (e) { if (e.dataTransfer.types.indexOf('Files') >= 0) e.preventDefault(); });
    wrap.addEventListener('drop', function (e) {
      var files = Array.from(e.dataTransfer.files || []).map(function (f) { return f.path; }).filter(Boolean);
      if (!files.length) return;
      e.preventDefault();
      G.actions.importPaths(files);
    });
  }

  // ================================================================ old library folder (1.0.0 let people choose one)
  async function countGradia(dir, depth) {
    var n = 0, list;
    try { list = await G.fs.promises.readdir(dir, { withFileTypes: true }); } catch (e) { return 0; }
    for (var i = 0; i < list.length; i++) {
      var it = list[i];
      if (it.name[0] === '.') continue;
      if (it.isDirectory() && depth < 12) n += await countGradia(G.path.join(dir, it.name), depth + 1);
      else if (/\.gradia$/i.test(it.name)) n++;
    }
    return n;
  }
  async function copyGradia(from, to, depth) {
    var fsp = G.fs.promises, n = 0, list = await fsp.readdir(from, { withFileTypes: true });
    await fsp.mkdir(to, { recursive: true });
    for (var i = 0; i < list.length; i++) {
      var it = list[i], a = G.path.join(from, it.name), b = G.path.join(to, it.name);
      if (it.name[0] === '.') continue;
      if (it.isDirectory() && depth < 12) n += await copyGradia(a, b, depth + 1);
      else if (/\.gradia$/i.test(it.name)) {
        try { await fsp.stat(b); } catch (e) { await fsp.copyFile(a, b); n++; }
      }
    }
    return n;
  }
  async function offerLegacyLibrary() {
    var old = G.settings.legacyLibraryDir();
    if (!old) return;
    var n = await countGradia(old, 0);
    if (!n) { G.settings.clearLegacy(); return; }
    var lib = G.settings.libraryDir();
    var answer = await ui.confirm('Bring your gradients over?',
      'Gradia now keeps your library in one place:<div class="path">' + esc(lib) + '</div>' +
      'You had picked a different folder with ' + plural(n, 'gradient') + ':<div class="path">' + esc(old) + '</div>' +
      'Copy them into your library? The originals stay where they are.',
      [{ id: 'skip', label: 'Don’t copy' }, { id: 'copy', label: 'Copy ' + plural(n, 'gradient'), cls: 'primary' }]);
    G.settings.clearLegacy();
    if (answer !== 'copy') return;
    try {
      var copied = await copyGradia(old, lib, 0);
      await reconfigure();
      ui.status('Copied ' + plural(copied, 'gradient') + ' into your library', 'ok');
    } catch (e) { ui.alert('Couldn’t copy', esc(e.message)); }
  }

  // ================================================================ shared folder polling
  var teamSig = null, polling = false;
  async function dirSignature(dir) {
    var fsp = G.fs.promises, parts = [];
    async function walk(d, depth) {
      var st = await fsp.stat(d);
      parts.push(d + ':' + st.mtimeMs);
      if (depth > 8) return;
      var items = await fsp.readdir(d, { withFileTypes: true });
      for (var i = 0; i < items.length; i++) if (items[i].isDirectory() && items[i].name[0] !== '.') await walk(G.path.join(d, items[i].name), depth + 1);
    }
    try { await walk(dir, 0); } catch (e) { parts.push('error:' + e.code); }
    return parts.join('|');
  }
  async function pollTeam() {
    var dir = G.settings.get('teamDir');
    if (!dir || polling || document.hidden) return;
    polling = true;
    try {
      var sig = await dirSignature(dir);
      if (teamSig !== null && sig !== teamSig) {
        // never reload under the editor: its save checks for concurrent edits against what it loaded
        if (G.editor.isOpen() || !$('modal').classList.contains('hidden')) return;
        var changed = await lib.refresh();
        if (changed) { render({ keepScroll: true }); ui.status('Team gradients updated', 'ok'); }
      }
      teamSig = sig;
    } finally { polling = false; }
  }

  // ================================================================ start
  async function start() {
    if (G.fatal) { $('status').textContent = G.fatal; $('status').className = 'error'; return; }
    G.settings.load();
    grid = new G.Grid({
      wrap: $('gridwrap'), inner: $('grid'), onActivate: onActivate, onSelect: function () {}, onContext: itemMenu, onKey: onGridKey,
      onToggleSection: toggleSection
    });
    initHeader();
    $('sidebar').classList.toggle('collapsed', !G.settings.get('sidebar'));
    syncControls();
    loadStarter();
    try { await initLibrary(); }
    catch (e) { ui.alert('Couldn’t load your library', esc(e.message)); return; }
    render();
    var problems = lib.problems();
    if (problems.length) ui.status('Couldn’t read ' + plural(problems.length, 'library file') + ' (' + problems[0].reason + ')', 'warn');
    else ui.status('Ready', 'ok');
    G.host.call('ping').then(function (r) {
      if (!r.ok) ui.status('Not connected to After Effects: ' + r.error, 'error');
      else if (r.aeMajor < 24) ui.status('Gradia needs After Effects 2024 or later. This is version ' + r.aeVersion + '.', 'warn');
    });
    offerLegacyLibrary();
    G.actions.cleanTemp();
    setInterval(pollTeam, 15000);
    window.addEventListener('focus', pollTeam);
    pollTeam();
  }

  G.app = {
    reload: function (o) {
      o = o || {};
      if (o.reveal) {
        var e = lib.get(o.reveal);
        var visible = e && filtered().some(function (it) { return it.key === o.reveal; });
        if (e && !visible) { view = { type: 'folder', sourceId: e.sourceId, folder: e.preset.category || '' }; tagFilter = null; query = ''; $('search').value = ''; }
      }
      render({ keepScroll: true });
      if (o.reveal && grid.revealKey(o.reveal) && !G.editor.isOpen()) $('gridwrap').focus({ preventScroll: true });
    },
    render: render
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})(window.Gradia);

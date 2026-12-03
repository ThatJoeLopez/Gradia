/**
 * Boot: gives every panel module one way to reach the shared core (../../core) and Node's fs/path/os.
 *
 *  - Inside After Effects (CEP, Node enabled in mixed context): real Node `require` with absolute paths
 *    under the extension folder.
 *  - In a plain browser (development only): a small synchronous CommonJS loader plus the in-memory
 *    file system and mock host from ui/dev/. The packaged extension never ships ui/dev.
 */
(function (global) {
  'use strict';
  var G = global.Gradia = global.Gradia || {};
  var cep = global.__adobe_cep__;
  var nodeReq = typeof global.require === 'function' && global.process && global.process.versions && global.process.versions.node
    ? global.require : null;

  G.inCEP = !!cep;
  G.hasNode = !!nodeReq;
  G.platform = nodeReq ? global.process.platform : (/Win/.test(navigator.platform) ? 'win32' : 'darwin');

  /** CEP system path ('extension', 'userData', 'myDocuments') as a plain file path. */
  G.systemPath = function (kind) {
    if (!cep) return null;
    var p = decodeURI(cep.getSystemPath(kind));
    return G.platform === 'win32' ? p.replace(/^file:\/\/\//, '') : p.replace(/^file:\/\//, '');
  };

  if (G.inCEP && G.hasNode) {
    var path = nodeReq('path');
    G.root = path.normalize(G.systemPath('extension'));
    G.fs = nodeReq('fs');
    G.path = path;
    G.os = nodeReq('os');
    G.child = nodeReq('child_process');
    var cache = {};
    G.core = function (name) {
      if (!cache[name]) cache[name] = nodeReq(path.join(G.root, 'core', name));
      return cache[name];
    };
    G.readBinary = function (rel) { return new Uint8Array(G.fs.readFileSync(path.join(G.root, rel))); };
    return;
  }

  if (G.inCEP && !G.hasNode) {
    G.fatal = 'Gradia needs Node.js, which After Effects did not enable for this panel. Reinstall Gradia; if this keeps happening, see the install guide (Troubleshooting).';
    return;
  }

  // ---------------------------------------------------------------- browser development mode
  G.dev = true;
  G.root = '..';
  var modules = {};
  function xhrText(url) {
    var x = new XMLHttpRequest();
    x.open('GET', url, false);
    x.send(null);
    if (x.status && x.status !== 200) throw new Error('Cannot load ' + url + ' (' + x.status + ')');
    return x.responseText;
  }
  function norm(p) {
    var out = [];
    p.split('/').forEach(function (s) {
      if (s === '..' && out.length && out[out.length - 1] !== '..') out.pop();
      else if (s && s !== '.') out.push(s);
    });
    return out.join('/');
  }
  function load(id) {
    if (modules[id]) return modules[id].exports;
    var src = xhrText('../' + id + '.js');
    var module = { exports: {} };
    modules[id] = module;
    var dir = id.split('/').slice(0, -1).join('/');
    var req = function (r) {
      if (r[0] !== '.') throw new Error('Gradia dev loader: only relative requires (' + r + ')');
      return load(norm(dir + '/' + r.replace(/\.js$/, '')));
    };
    /* eslint-disable no-new-func */
    new Function('module', 'exports', 'require', src + '\n//# sourceURL=' + id + '.js')(module, module.exports, req);
    return module.exports;
  }
  G.core = function (name) { return load('core/' + name); };
  G.readBinary = function (rel) {
    var x = new XMLHttpRequest();
    x.open('GET', '../' + rel, false);
    x.overrideMimeType('text/plain; charset=x-user-defined');
    x.send(null);
    if (x.status && x.status !== 200) throw new Error('Cannot load ' + rel);
    var s = x.responseText, b = new Uint8Array(s.length);
    for (var i = 0; i < s.length; i++) b[i] = s.charCodeAt(i) & 0xff;
    return b;
  };
  G.devText = xhrText;
  // in-memory fs/path/os and the mock After Effects host (development only)
  document.write('<script src="dev/dev-shim.js"><\/script>');
})(window);

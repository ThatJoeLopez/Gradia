/**
 * Bridge to After Effects: calls GradiaHost.<fn>(args) in ExtendScript and resolves with the parsed result.
 * Every result is { ok: true, ... } or { ok: false, error, code }. Transport failures resolve as ok:false too,
 * so callers have exactly one error path.
 */
(function (G) {
  'use strict';
  var cep = window.__adobe_cep__;

  var LS = new RegExp(String.fromCharCode(0x2028), 'g'), PS = new RegExp(String.fromCharCode(0x2029), 'g');
  function literal(v) {
    // JSON is a valid ExtendScript object literal once the two JS-only line terminators are escaped
    return JSON.stringify(v === undefined ? {} : v).replace(LS, '\\u2028').replace(PS, '\\u2029');
  }

  function jsxPath() {
    return G.path.join(G.root, 'host', 'gradia.jsx').replace(/\\/g, '/');
  }

  function evalScript(script) {
    return new Promise(function (resolve) {
      if (!cep) {
        // development: the mock host answers
        if (!G.mockHost) return resolve('{"ok":false,"error":"No After Effects connection","code":"NO_HOST"}');
        return setTimeout(function () { resolve(G.mockHost.eval(script)); }, 30);
      }
      cep.evalScript(script, resolve);
    });
  }

  /**
   * Call one host entry point. The host script is (re)loaded on demand, because another extension can reset
   * the shared ExtendScript engine.
   */
  function call(fn, args) {
    var script = '(function(){try{' +
      'if(typeof GradiaHost==="undefined"||GradiaHost.__version!==2){$.evalFile(new File(' + JSON.stringify(cep ? jsxPath() : '') + '));}' +
      'return GradiaHost.' + fn + '(' + literal(args) + ');' +
      '}catch(e){return \'{"ok":false,"code":"HOST_LOAD","error":"\'+String(e.message||e).replace(/["\\\\\\r\\n\\t]/g," ")+\'"}\';}})()';
    return evalScript(script).then(function (res) {
      if (res === 'EvalScript error.' || res == null || res === '') {
        return { ok: false, code: 'EVAL', error: 'After Effects did not answer. If a dialog is open in After Effects, close it and try again.' };
      }
      try { return JSON.parse(res); }
      catch (e) { return { ok: false, code: 'BAD_REPLY', error: 'Unexpected reply from After Effects: ' + String(res).slice(0, 200) }; }
    });
  }

  // ------------------------------------------------------------ file dialogs and shell helpers
  function openDialog(opts) {
    opts = opts || {};
    if (window.cep && window.cep.fs) {
      var r = window.cep.fs.showOpenDialogEx(!!opts.multiple, !!opts.folder, opts.title || 'Open', opts.initial || '', opts.types || []);
      return Promise.resolve(r && !r.err && r.data && r.data.length ? r.data : null);
    }
    return G.mockHost ? G.mockHost.openDialog(opts) : Promise.resolve(null);
  }

  function saveDialog(opts) {
    opts = opts || {};
    if (window.cep && window.cep.fs) {
      var r = window.cep.fs.showSaveDialogEx(opts.title || 'Save', opts.initial || '', opts.types || [], opts.name || '');
      return Promise.resolve(r && !r.err && r.data ? r.data : null);
    }
    return G.mockHost ? G.mockHost.saveDialog(opts) : Promise.resolve(null);
  }

  /** Show a file (or folder) in Explorer / Finder. */
  function reveal(p) {
    if (!G.child) return false;
    try {
      if (G.platform === 'win32') G.child.spawn('explorer.exe', ['/select,', p], { detached: true });
      else G.child.spawn('open', ['-R', p], { detached: true });
      return true;
    } catch (e) { return false; }
  }

  function openUrl(url) {
    if (window.cep && window.cep.util && window.cep.util.openURLInDefaultBrowser) window.cep.util.openURLInDefaultBrowser(url);
    else window.open(url, '_blank');
  }

  function userDataDir() {
    if (G.inCEP) return G.path.join(G.systemPath('userData'), 'Gradia');
    return '/userdata/Gradia';
  }
  function documentsDir() {
    if (G.inCEP) return G.systemPath('myDocuments') || G.path.join(G.os.homedir(), 'Documents');
    return '/documents';
  }
  function tempDir() { return G.path.join(G.os.tmpdir(), 'Gradia'); }

  G.host = {
    call: call, openDialog: openDialog, saveDialog: saveDialog, reveal: reveal, openUrl: openUrl,
    userDataDir: userDataDir, documentsDir: documentsDir, tempDir: tempDir
  };
})(window.Gradia);

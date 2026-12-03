'use strict';
/**
 * Reading and patching After Effects project files (.aep).
 *
 * Capture ("Save from layer") reads gradients that scripting cannot read (Colorama palette, shape and Layer Style
 * gradients) from the saved project: find the layer by its id (ExtendScript Layer.id, AE 22+, == first u32 of
 * the layer's 'ldta'), then follow the property path the host reports (match names + occurrence).
 *
 * Inside a property group (LIST 'tdgp') each child is a 'tdmn' match name followed by the chunk(s) that hold it:
 * a LIST 'tdgp' (group), LIST 'tdbs' (plain property), LIST 'GCst' (gradient), LIST 'sspc' (effect), and for
 * effects with arbitrary data a LIST 'aRbs' after the 'tdbs'.
 *
 * Apply for shape/Layer Style gradients imports a small AE-saved project whose gradient XML is patched (see
 * buildGradientProject) and copies the gradient from there.
 */
var R = require('./riff');
var gxml = require('./gradient-xml');
var colorama = require('./colorama');

function layerId(layr) {
  var ldta = layr.kids.filter(function (k) { return k.id === 'ldta'; })[0];
  return ldta ? R.u32(ldta.data, 0) : -1;
}

function findLayerById(root, id) {
  var hits = R.findAll(root, function (c) { return c.id === 'LIST' && c.type === 'Layr'; })
    .filter(function (h) { return layerId(h.chunk) === id; });
  return hits.length ? hits[0].chunk : null;
}

function firstList(kids, type) {
  for (var i = 0; i < kids.length; i++) if (kids[i].id === 'LIST' && (!type || kids[i].type === type)) return kids[i];
  return null;
}

/** Children of a property group, descending through an effect block to its parameter group. */
function groupKids(container) {
  if (container.type === 'sspc') {
    var g = firstList(container.kids, 'tdgp');
    return g ? g.kids : [];
  }
  return container.kids || [];
}

/** The chunks that follow the nth (0-based) occurrence of matchName in a group, up to the next 'tdmn'. */
function childEntry(container, matchName, nth) {
  var kids = groupKids(container), seen = 0;
  for (var i = 0; i < kids.length; i++) {
    if (kids[i].id === 'tdmn' && R.cstr(kids[i].data) === matchName) {
      if (seen++ === (nth || 0)) {
        var out = [];
        for (var j = i + 1; j < kids.length && kids[j].id !== 'tdmn'; j++) out.push(kids[j]);
        return out;
      }
    }
  }
  return null;
}

/**
 * Resolve a property path under a layer. path: [{ matchName, nth }] from the layer's top level down.
 * Returns the chunks holding the final property, or throws a readable error.
 */
function resolvePath(layr, path) {
  var container = firstList(layr.kids, 'tdgp');
  if (!container) throw new Error('The saved project has no properties for this layer');
  var entry = null;
  for (var s = 0; s < path.length; s++) {
    entry = childEntry(container, path[s].matchName, path[s].nth);
    if (!entry) throw new Error('Property "' + path[s].matchName + '" not found in the saved project (save the project and try again)');
    if (s < path.length - 1) {
      container = firstList(entry);
      if (!container) throw new Error('Property "' + path[s].matchName + '" is not a group');
    }
  }
  return entry;
}

function gradientXmlFrom(entry) {
  var gcst = firstList(entry, 'GCst');
  if (!gcst) return null;
  var gcky = firstList(gcst.kids, 'GCky');
  var texts = gcky ? gcky.kids.filter(function (k) { return k.id === 'Utf8'; }) : [];
  if (!texts.length) throw new Error('The gradient has no stored color data');
  return { xml: R.utf8Decode(texts[0].data), keyframes: texts.length };
}

/**
 * Read the gradient at a layer + path from project bytes.
 * Returns { kind: 'native', stops: {color, alpha}, keyframes } | { kind: 'colorama', gradient }.
 */
function readGradient(bytes, id, path) {
  var doc = R.parse(bytes);
  var layr = findLayerById(doc.root, id);
  if (!layr) throw new Error('Layer not found in the saved project. Save the project, then capture again.');
  var entry = resolvePath(layr, path);
  var x = gradientXmlFrom(entry);
  if (x) {
    var p = gxml.parse(x.xml);
    return { kind: 'native', stops: { color: p.color, alpha: p.alpha }, keyframes: x.keyframes };
  }
  // effect values live in the effect block's LIST 'tdgp' (its LIST 'parT' holds defaults, which are ignored)
  var sspc = firstList(entry, 'sspc');
  var scope = sspc ? (firstList(sspc.kids, 'tdgp') || sspc) : { id: 'LIST', type: 'tmp', kids: entry };
  var arbs = R.findAll(scope, function (c) { return c.id === 'aRbp'; });
  var last = path[path.length - 1].matchName;
  if (last === 'APC Colorama' || /^APC Colorama-/.test(last)) {
    if (!arbs.length) throw new Error('Colorama palette data not found');
    return { kind: 'colorama', gradient: colorama.decode(arbs[0].chunk.data) };
  }
  var err = new Error('No readable gradient data for "' + last + '"');
  err.code = 'UNSUPPORTED';
  err.raw = arbs.map(function (h) { return h.chunk.data; });
  throw err;
}

/** Raw arbitrary-data blocks ('aRbp') of the effect at a layer + path, for diagnostics. */
function rawBlocks(bytes, id, path) {
  var doc = R.parse(bytes);
  var layr = findLayerById(doc.root, id);
  if (!layr) throw new Error('Layer not found in the saved project.');
  var entry = resolvePath(layr, path);
  var sspc = firstList(entry, 'sspc');
  var scope = sspc ? (firstList(sspc.kids, 'tdgp') || sspc) : { id: 'LIST', type: 'tmp', kids: entry };
  return R.findAll(scope, function (c) { return c.id === 'aRbp'; }).map(function (h) { return h.chunk.data; });
}

/** Version byte of a project (head[1]): 0x5f = AE 2024, 0x60 = 2025, 0x61 = 2026. */
function projectVersionByte(bytes) {
  var doc = R.parse(bytes);
  var head = doc.root.kids.filter(function (k) { return k.id === 'head'; })[0];
  return head ? head.data[1] : -1;
}

/**
 * Patch the bundled AE-saved template project (one comp, one shape layer with a Gradient Stroke and a Gradient
 * Fill) so every gradient in it holds `native` stops. Also lowers the version byte so AE 2024 opens it, and
 * resets project color settings / expression engine to AE defaults so importing it raises no warnings.
 */
function buildGradientProject(templateBytes, native) {
  var doc = R.parse(templateBytes);
  var root = doc.root, patched = 0;
  R.walk(root, function (c) {
    if (c.id === 'LIST' && c.type === 'GCky') {
      c.kids.forEach(function (k) {
        if (k.id !== 'Utf8') return;
        var old = R.utf8Decode(k.data);
        var version = (/<key>Gradient Colors<\/key>\s*<string>([^<]*)<\/string>/.exec(old) || [])[1];
        k.data = R.utf8Encode(gxml.build(native, version));
        patched++;
      });
    }
  });
  if (!patched) throw new Error('Template project has no gradient to patch');
  root.kids.forEach(function (k, i) {
    if (k.id === 'head') { k.data = new Uint8Array(k.data); k.data[1] = Math.min(k.data[1], 0x5f); }
    if (k.id === 'Utf8') {
      var t = R.utf8Decode(k.data);
      if (/^\{"colorManagementSystem"/.test(t)) k.data = R.utf8Encode('{"colorManagementSystem":0}');
    }
    if (k.id === 'LIST' && k.type === 'ExEn') {
      k.kids.forEach(function (u) { if (u.id === 'Utf8') u.data = R.utf8Encode('javascript-1.0'); });
    }
  });
  return R.write(doc);
}

module.exports = {
  findLayerById: findLayerById, resolvePath: resolvePath, readGradient: readGradient, rawBlocks: rawBlocks,
  buildGradientProject: buildGradientProject, projectVersionByte: projectVersionByte, layerId: layerId
};

/**
 * Extension points for licence activation and update checks. Neither is implemented yet: they are the seams
 * where a licence server (e.g. Gumroad's licence API) and an update feed plug in later.
 * Nothing here talks to the network, collects data, or limits features.
 */
(function (G) {
  'use strict';
  var license = {
    /** @returns {{state: 'unlicensed'|'active'|'expired', email?: string}} */
    status: function () { return { state: 'unlicensed' }; },
    /** Activate with a licence key. Implement: verify with the store, cache the result in userData. */
    activate: function (key) { return Promise.reject(new Error('Licence activation is not available in this build.')); },
    deactivate: function () { return Promise.resolve(); }
  };
  var updates = {
    /** Implement: fetch a small JSON feed and compare with the bundle version. */
    check: function () { return Promise.resolve({ available: false }); }
  };
  G.license = license;
  G.updates = updates;
  G.VERSION = '1.0.1';
})(window.Gradia);

'use strict';
// Incremento 12: monta a tela numa página isolada (sidebar.html, panel.html, status.html, log.html).
// A bancada (workbench.html) monta as mesmas telas em áreas; aqui a área é a página inteira.
(function () {
  var kind = String((document.body && document.body.className) || '').split(/\s+/)[0];
  var telas = window.AidlcScreens || {};

  function apiDaPagina() {
    if (typeof window.acquireVsCodeApi === 'function') {
      var vs = window.acquireVsCodeApi();
      return {
        postMessage: function (m) { vs.postMessage(m); },
        getState: function () { return vs.getState(); },
        setState: function (s) { return vs.setState(s); },
        onMessage: function (fn) { window.addEventListener('message', function (ev) { fn(ev.data); }); },
      };
    }
    var aidlc = window.aidlc;
    return {
      postMessage: function (m) { aidlc.post(m); },
      getState: function () { return undefined; },
      setState: function (s) { return s; },
      onMessage: function (fn) { aidlc.onMessage(fn); },
    };
  }

  var api = apiDaPagina();
  if (kind === 'sidebar' || kind === 'panel') {
    var U = window.UI.createApp({
      root: document.getElementById('app'), pane: kind, api: api, layer: document.body,
      scroller: document.scrollingElement || document.documentElement,
    });
    Object.assign(window.UI, U); // compatibilidade: window.UI.confirm etc. continuam valendo na página isolada
    if (telas.tour) telas.tour(U, kind);
    telas[kind](U);
  } else if (typeof telas[kind] === 'function') {
    telas[kind]({ root: document.body, api: api, layer: document.body });
  }
})();

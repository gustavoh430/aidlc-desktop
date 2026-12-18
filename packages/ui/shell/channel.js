'use strict';
// Adaptador de canal: faz as telas (que chamam acquireVsCodeApi) funcionarem
// sobre a ponte window.aidlc do Electron. Se o canal do VS Code já existir,
// ou se não houver ponte, não faz nada.
(function () {
  if (typeof window.acquireVsCodeApi === 'function') return;
  var aidlc = window.aidlc;
  if (!aidlc) return;

  function chave() {
    var cls = (document.body && document.body.className) || 'panel';
    return 'aidlc-' + String(cls).split(/\s+/)[0];
  }

  aidlc.onMessage(function (data) {
    window.dispatchEvent(new MessageEvent('message', { data: data }));
  });

  window.acquireVsCodeApi = function () {
    return {
      postMessage: function (msg) { aidlc.post(msg); },
      getState: function () {
        try {
          var bruto = sessionStorage.getItem(chave());
          return bruto == null ? undefined : JSON.parse(bruto);
        } catch (e) { return undefined; }
      },
      setState: function (s) {
        try { sessionStorage.setItem(chave(), JSON.stringify(s)); } catch (e) { /* cota cheia: ignora */ }
        return s;
      },
    };
  };
})();
